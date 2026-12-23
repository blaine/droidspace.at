import { defineRpcContract } from '@get-bb/plugin-sdk'
import { experimental_defineHostEntry } from '@get-bb/plugin-sdk/host'
import {
  BRIDGE_REQUEST_METHODS as methods,
  BRIDGE_NOTIFICATION_METHODS as events,
  BRIDGE_JSON_RPC_ERRORS as errors,
  PROVIDER_BRIDGE_PROTOCOL_VERSION,
  THREAD_DELTA_GRAMMAR_V3 as grammar,
  THREAD_DELTA_NOTIFICATION_METHOD,
  createBridgeIo,
  experimental_defineProviderBridge,
  initializeParamsSchema,
  modelListParamsSchema,
  providerMaintenanceParamsSchema,
  threadStartParamsSchema,
  threadResumeParamsSchema,
  threadStopParamsSchema,
  turnStartParamsSchema,
  type ThreadDelta,
  type ClientTurnRequestId,
} from '@get-bb/plugin-sdk/provider-bridge'
import { randomUUID } from 'node:crypto'
import { model } from './mirror-model.ts'

export default experimental_defineHostEntry({
  contract: defineRpcContract({}),
  handlers: {},
})
const io = createBridgeIo<{ jsonrpc: '2.0' } & Record<string, unknown>>()
const sessions = new Set<string>()
function emit(threadId: string, deltas: ThreadDelta[]) {
  io.send({
    jsonrpc: '2.0',
    method: THREAD_DELTA_NOTIFICATION_METHOD,
    params: { threadId, deltas },
  })
}

// Only replay the response paired with this exact input by the server.
function finish(
  threadId: string,
  params: { input?: unknown[]; options: { providerOptions?: Record<string, unknown> } },
  request?: ClientTurnRequestId,
) {
  const key = { providerItemId: randomUUID() }
  const exchange = params.options.providerOptions?.exchange as
    { prompt?: string; reply?: string } | undefined
  const prompt = params.input
    ?.filter((item: any) => item.type === 'text')
    .map((item: any) => item.text)
    .join('')
  const text =
    prompt && exchange?.prompt === prompt && typeof exchange.reply === 'string'
      ? exchange.reply
      : 'Read-only shared thread. Nothing was sent to the Space.'
  const deltas: ThreadDelta[] = []
  if (request !== undefined)
    deltas.push({ kind: 'input.accepted', clientRequestId: request })
  deltas.push(
    { kind: 'turn.open' },
    {
      kind: 'item.open',
      key,
      item: { type: 'agentMessage', text: '' },
      presentation: {
        label: { pending: 'Opening', completed: 'Read only' },
        icon: { glyph: 'Eye' },
      },
    },
    { kind: 'item.textDelta', key, channel: 'agentMessage', text },
    { kind: 'item.textClose', key, channel: 'agentMessage', text },
    { kind: 'turn.boundary', status: 'completed' },
  )
  emit(threadId, deltas)
}

export function handleLine(line: string) {
  let rpc
  try {
    rpc = JSON.parse(line)
  } catch {
    return
  }
  if (
    !rpc ||
    typeof rpc.method !== 'string' ||
    !['number', 'string'].includes(typeof rpc.id)
  )
    return
  const { id, method, params } = rpc
  const invalid = () => io.sendError(id, errors.INVALID_PARAMS, 'Invalid mirror request')
  switch (method) {
    case methods.initialize:
      if (!initializeParamsSchema.safeParse(params).success) return invalid()
      return io.sendResult(id, {
        protocolVersion: PROVIDER_BRIDGE_PROTOCOL_VERSION,
        capabilities: {
          grammarVersions: [grammar, grammar],
          sessionRestore: true,
          threadArchive: false,
          threadRename: false,
          threadGoalClear: false,
          fork: 'none',
          approvalEnforcedBy: 'runtime',
          steerMode: 'queue',
        },
      })
    case methods.modelList:
      if (!modelListParamsSchema.safeParse(params).success) return invalid()
      return io.sendResult(id, {
        models: [{ ...model, model: model.id }],
        selectedOnlyModels: [],
      })
    case methods.providerHealth:
      if (!providerMaintenanceParamsSchema.safeParse(params).success) return invalid()
      return io.sendResult(id, {
        supported: true,
        health: {
          status: 'ready',
          statusMessage: null,
          accountEmail: null,
          planLabel: null,
          installedVersion: null,
          minimumSupportedVersion: null,
          canInstall: false,
          canUpdate: false,
          loginCommand: null,
        },
      })
    case methods.threadResume:
    case methods.threadStart: {
      const start = method === methods.threadStart
      const parsed = (
        start ? threadStartParamsSchema : threadResumeParamsSchema
      ).safeParse(params)
      if (!parsed.success) return invalid()
      const threadId = parsed.data.threadId
      const providerThreadId = start ? randomUUID() : params.providerThreadId
      sessions.add(threadId)
      io.send({
        jsonrpc: '2.0',
        method: events.threadIdentity,
        params: { threadId, providerThreadId },
      })
      emit(threadId, [{ kind: 'session.reset' }])
      io.sendResult(id, { providerThreadId, sessionRestorable: true })
      if (start && params.input?.length) finish(threadId, params)
      return
    }
    case methods.turnStart: {
      const parsed = turnStartParamsSchema.safeParse(params)
      if (!parsed.success || !sessions.has(parsed.data.threadId)) return invalid()
      io.sendResult(id, {})
      return finish(parsed.data.threadId, params, parsed.data.clientRequestId)
    }
    case methods.threadStop:
      if (!threadStopParamsSchema.safeParse(params).success) return invalid()
      sessions.delete(params.threadId)
      return io.sendResult(id, {})
    default:
      return io.sendError(id, errors.METHOD_NOT_FOUND, 'Unsupported mirror method')
  }
}
export const experimental_providerBridge = experimental_defineProviderBridge({
  handleLine,
})
