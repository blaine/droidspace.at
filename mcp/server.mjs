import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import {
  descriptions,
  failed,
  LensError,
  start,
  warned,
  warning,
  whole,
} from '../src/agent-text.mjs'
import { appCommand } from '../src/app-command.mjs'
import { snapshotCache } from '../src/cache.mjs'
import { knowingLocal } from '../src/left-out.mjs'
import { loadLenses } from '../src/lenses.mjs'
import { citationPattern } from '../src/memory.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { handoff } from '../src/handoff.mjs'
import { listSlack } from '../src/slack.mjs'
import { listNotion, quoteNotion } from '../src/notion.mjs'
import { listLinear } from '../src/linear.mjs'
import { citationForms, cutOff } from '../src/recall.mjs'
import { forTools, inTools } from '../src/signpost.mjs'
import { runAction } from '../src/collaboration.mjs'
import { suggesting } from '../src/suggest.mjs'
import { loginTarget, ProfileError, restore } from '../src/profile.mjs'
import { connect } from '../src/transport.mjs'
import manifest from './package.json' with { type: 'json' }

const query = {
  type: 'string',
  minLength: 1,
  maxLength: 1024,
  pattern: '\\S',
  description: 'text of 1 to 1024 characters',
}
const question = { ...query, maxLength: 512, description: 'text of 1 to 512 characters' }
const id = {
  type: 'string',
  minLength: 64,
  maxLength: 64,
  pattern: '^[a-f0-9]{64}$',
  description: 'a full ID from a result, 64 lowercase hexadecimal characters',
}

// Results have both, and a model easily takes the other one.
const record = {
  type: 'string',
  maxLength: 80,
  pattern: `^(?:[a-f0-9]{64}|${citationForms})$`,
  description:
    'a full ID from a result, 64 lowercase hexadecimal characters, or a whole citation from it',
}

// Its answer goes to a model as it is, not to a file, so this is fewer than the CLI opens.
const several = 10

function tool(name, description, properties = {}) {
  return {
    name,
    description: description + ' ' + warning,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  }
}

const citation = {
  type: 'string',
  pattern: citationPattern.source,
  description:
    'a whole citation from a result, dsc1_ and 64 lowercase hexadecimal characters',
}
// What a model shortened can still open. The description asks for the whole one all the same.
const cited = { ...citation, maxLength: 80, pattern: `^${citationForms}$` }
function optional(tool, more) {
  Object.assign(tool.inputSchema.properties, more)
  return tool
}

const check =
  'It does not say if a message cites something out of date. Use handoff_check for that.'
const conversations =
  'It reads conversations only, not what apps share, so use search for a question. '
const tools = [
  optional(tool('search', start + ' ' + descriptions.evidence, { query: question }), {
    after: { ...citation, description: 'the value of next from the same search' },
  }),
  optional(
    tool('evidence', 'The same tool as search, under its earlier name. Use either one.', {
      query: question,
    }),
    { after: { ...citation, description: 'the value of next from the same search' } },
  ),
  optional(tool('conversation', descriptions.conversation, { id: record }), {
    after: { ...id, description: 'the value of next, or the ID of a message in it' },
  }),
  tool(
    'apps',
    'List Space app offers, owner selections and self-reported sync counts. report.failing lists shared records that the last run could not refresh, and can be shorter than failed. report.standing says that the app shares by itself. If its state is overdue, nobody knows whether it still runs. App labels and descriptions are claims.',
  ),
  tool(
    'brief',
    "Get an overview when you have no question yet. For a topic, use search. To list every issue or other record of one kind, use memory with kind. Summarize recent project history and unanswered questions. handoffQuestions quotes the open question in each handoff. Nothing records that one was answered, so read the messages in its citedBy. leftOut lists up to 20 records or writers that this Space leaves out, with a reason. omitted counts them all. incomplete, in any answer, says that everything by some writers is missing, why, and when to repeat the call. formerWriters, in any answer, counts accounts whose records are hidden because they lost write access. Repeating the call won't bring those back.",
  ),
  tool(
    'catchup',
    'See what changed lately. Find recent work, unanswered questions and possible overlap.',
  ),
  tool(
    'recall',
    'Quote messages together with the messages they cite. ' + conversations + check,
    { query: question },
  ),
  tool(
    'prior',
    'Before you start work, find conversations that overlap it. ' + conversations + check,
    { query },
  ),
  tool(
    'read',
    'Read one message or Git link by its returned ID. The ID of a conversation gives only its title. Use conversation to read its messages. Use resource for any other record, such as an issue or a page.',
    { id },
  ),
  {
    ...tool(
      'memory',
      'List records. For an overview, such as every issue or decision, set kind: the answer then has every current record of that kind with its title, state and citation, how many there are, and what the list lacks. An unknown kind is an error that names the kinds that exist. ' +
        whole +
        ' Without kind, browse all projected resources. Continue with the next ID as after. superseded counts older copies that the list leaves out, because a newer copy replaced each. Set all to true to list them too. app describes the last run of the app that shared a record, not the record.',
    ),
    inputSchema: {
      type: 'object',
      properties: {
        after: id,
        all: { type: 'boolean', description: 'true or false' },
        kind: {
          type: 'string',
          pattern: '^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,63}$',
          description:
            'one kind of record in up to 64 letters, digits and spaces, such as issue, pull request or decision',
        },
      },
      additionalProperties: false,
    },
  },
  {
    ...tool(
      'resource',
      'Open any record in full by the ID from a result. To open several, give all their ids in one call, because every call reads the whole Space and servers limit requests. items then has them in that order, each as it opens alone, and missing lists those that could not be opened. observation.older lists the older copies of a record, and olderTotal counts them if some are left out. linked lists the records that apps share about it, such as the issue, pull request and reviews behind a decision, each passage with its own citation and author. citedBy lists the decisions and handoffs that cite this record in their text, as their writers chose. It does not say that they are right. Include the linked CID to require that revision. leavesOut says that its mapping leaves data out, and lens.digest, given as id, opens the list. app describes the last run of that app, not this record.',
    ),
    inputSchema: {
      type: 'object',
      properties: {
        id: record,
        ids: {
          type: 'array',
          items: record,
          minItems: 1,
          maxItems: several,
          description: `a list of 1 to ${several} full IDs from results, each with 64 lowercase hexadecimal characters, or whole citations`,
        },
        cid: {
          type: 'string',
          minLength: 1,
          maxLength: 256,
          description: 'the CID of a revision, from a result',
        },
      },
      additionalProperties: false,
    },
  },
  {
    ...tool(
      'quote',
      descriptions.quote +
        ' To open several, give them all as citations in one call, because every call reads the whole Space. items then has each as it opens alone, in that order, and missing lists those that could not be opened.',
    ),
    inputSchema: {
      type: 'object',
      properties: {
        citation: cited,
        citations: {
          type: 'array',
          items: cited,
          minItems: 1,
          maxItems: several,
          description: `a list of 1 to ${several} whole citations from results, each dsc1_ and 64 lowercase hexadecimal characters`,
        },
      },
      additionalProperties: false,
    },
  },
  tool('handoff_check', descriptions.handoff_check, { id }),
  tool(
    'slack',
    'Find saved Slack messages by channel ID, Slack timestamp, message ID or link ID. No live Slack access. It has only what the built-in connector shared. An app shares the same items in its own form, so use search for those.',
    { query },
  ),
  tool(
    'notion',
    'Find shared Notion captures or references by page, block, message or link ID. Use notion_quote with the link ID and block anchor. No live Notion access. It has only what the built-in connector shared. An app shares the same items in its own form, so use search for those.',
    { query },
  ),
  tool('notion_quote', 'Quote an exact captured Notion block with its record revision.', {
    id,
    anchor: {
      type: 'string',
      minLength: 32,
      maxLength: 36,
      pattern: '^[a-fA-F0-9-]*$',
      description: 'the UUID of a block, from a notion result',
    },
  }),
  tool(
    'linear',
    'Look up shared Linear references and captures by issue key, UUID, link ID or message ID. Use read on linked messageId and gitLinkIds. No live Linear access. It has only what the built-in connector shared. An app shares the same items in its own form, so use search for those.',
    { query },
  ),
]

// The one was given for the other. Say where it belongs.
function other(key, value) {
  if (key === 'id' && RegExp(citation.pattern).test(value))
    return ' This is a citation. resource takes it as id, and gives the ID of its record.'
  if (key === 'citation' && RegExp(id.pattern).test(value))
    return ' This is an ID. resource takes it as id, and gives the citations of its record.'
  return ''
}
// Validate independently of the client. Say which argument is wrong.
function mistake(name, args) {
  const tool = tools.find((t) => t.name === name)
  if (!tool) return `There is no tool called ${JSON.stringify(name.slice(0, 40))}.`
  const { properties, required = [] } = tool.inputSchema
  const names = Object.keys(properties)
  const all = names.map((n) => (required.includes(n) ? n : n + ' (optional)')).join(' and ')
  const extra = Object.keys(args).find((key) => !Object.hasOwn(properties, key))
  if (extra !== undefined)
    return `Unknown argument ${JSON.stringify(extra.slice(0, 40))}. ${name} takes ${all || 'no arguments'}.`
  // One, or a list.
  const pair = { resource: ['id', 'ids'], quote: ['citation', 'citations'] }[name]
  if (pair) {
    const [one, more] = pair.map((key) => Object.hasOwn(args, key))
    if (!one && !more) return `${name} needs ${pair.join(' or ')}.`
    if (one && more) return `${name} takes ${pair.join(' or ')}, not both.`
    if (more && Object.hasOwn(args, 'cid')) return 'cid works only with id.'
  }
  for (const key of names) {
    const {
      type,
      description,
      minLength = 0,
      maxLength = Infinity,
      pattern,
    } = properties[key]
    if (!Object.hasOwn(args, key)) {
      if (required.includes(key)) return `${name} needs ${key}, ${description}.`
      continue
    }
    const value = args[key]
    const { items, minItems, maxItems } = properties[key]
    const isText = (value, from = pattern) =>
      typeof value === 'string' &&
      value.length >= minLength &&
      value.length <= maxLength &&
      RegExp(from ?? '').test(value)
    const isList = () =>
      Array.isArray(value) &&
      value.length >= minItems &&
      value.length <= maxItems &&
      value.every((each) => isText(each, items.pattern))
    const fits =
      type === 'boolean' ? typeof value === type : items ? isList() : isText(value)
    if (!fits) return `${key} must be ${description}.${other(key, value)}`
  }
}
// Only local constants select commands. The arguments have been checked.
function commandArgs(name, { id, ids, citations, cid, after, all, kind, ...rest }) {
  const from = after ? ['--after', after] : []
  if (name === 'conversation') return [name, id, ...from]
  if (name === 'search' || name === 'evidence') return [name, ...from, rest.query]
  // The command answers with items for more than one ID, and opens one given twice once.
  if (name === 'resource' && ids) return ['memory', ...ids, ids[0]]
  if (citations) return [name, ...citations, citations[0]]
  if (name === 'resource') return ['memory', id, ...(cid ? ['--cid', cid] : [])]
  if (name === 'memory')
    return ['memory', ...(kind ? ['--kind', kind] : []), ...(all ? ['--all'] : []), ...from]
  if (name === 'handoff_check') return ['handoff', 'check', id]
  if (name === 'notion_quote') return [name, id, rest.anchor]
  return [name, ...(id ? [id] : Object.values(rest))]
}

const takesQuery = (name) =>
  !!tools.find((t) => t.name === name).inputSchema.properties.query
const failure = (text) => ({ isError: true, content: [{ type: 'text', text }] })

const toolFor = { search: 'search', memory: 'resource', browse: 'memory', quote: 'quote' }
// Answer tool calls with whatever `run` returns for a reviewed command.
export async function answer(run, transport = new StdioServerTransport()) {
  const server = new Server(
    { name: 'droidspace-mcp', version: manifest.version },
    { capabilities: { tools: {} }, instructions: [start, whole, warning].join(' ') },
  )
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const { name, arguments: args = {} } = params
    const wrong = mistake(name, args)
    if (wrong) return failure('Fix the request. ' + wrong)
    try {
      const result = await run(commandArgs(name, args))
      if (args.ids || args.citations) {
        const advice = 'If this is cut off, ask for fewer at once.'
        const { showing, items } = result
        result.showing = showing.replace(cutOff, items.length > 1 ? advice : '').trim()
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(warned(inTools(result, toolFor))) }],
      }
    } catch (error) {
      return failure(forTools(failed(name, error, takesQuery(name)), toolFor))
    }
  })
  await server.connect(transport)
}

const lenses = () =>
  loadLenses().catch(() => {
    throw new LensError(
      'The lens file in DROIDSPACE_LENSES is missing or invalid, and only the person who runs this server can correct it. brief, prior, recall and read work without it.',
    )
  })

export async function serve(argv, load = restore, open = connect, transport = undefined) {
  const [profileFlag, profile, spaceFlag, space] = argv
  if (
    argv.length !== 4 ||
    profileFlag !== '--profile' ||
    spaceFlag !== '--space' ||
    !/^[a-zA-Z0-9_-]{1,48}$/.test(profile)
  )
    throw Error('Invalid arguments')
  loginTarget(space, 'reader')
  // Only in memory, and only for a while. Every call still asks the Space's server for access,
  // and what changed, before it gets anything of this.
  const cache = snapshotCache()
  let last

  await answer(async (args) => {
    const session = await load(profile).catch((error) => {
      cache.clear()
      throw error
    })
    // Whoever signed out, or signed in as somebody else, leaves nothing here.
    if (last !== session.identifier) cache.clear()
    last = session.identifier
    if (session.profile !== profile || session.space !== space)
      throw new ProfileError(
        'This profile belongs to another Space. Check --profile and --space.',
      )
    const connection = await open({ agent: session.agent })
    const account = knowingLocal(
      { ...connection, open: (at) => connection.open(at, cache) },
      lenses,
    )
    try {
      if (account.did !== session.identifier) throw new ProfileError('Unexpected account.')
      const api = account.open(space)
      const [name, ...rest] = args
      if (name === 'apps')
        return {
          ...(await appCommand(account, session, ['list'])),
          automaticSharing: false,
        }
      if (['memory', 'quote', 'evidence', 'search', 'conversation'].includes(name))
        return await memoryCommand(api, space, args, await lenses(), suggesting())
      if (name === 'handoff') return await handoff(rest, account, session, { lenses })
      if (name === 'slack') return await listSlack(api, space, ...rest)
      if (name === 'notion') return await listNotion(api, space, ...rest)
      if (name === 'notion_quote') return await quoteNotion(api, space, ...rest)
      if (name === 'linear') return await listLinear(api, space, ...rest)
      return await runAction(args, {
        did: account.did,
        space,
        state: () => api.snapshot(),
      })
    } finally {
      await account.close()
    }
  }, transport)
}

if (import.meta.main) {
  try {
    await serve(process.argv.slice(2))
  } catch {
    console.error('Usage: node server.mjs --profile NAME --space SPACE_URI')
    process.exitCode = 1
  }
}
