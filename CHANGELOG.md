# Releases

## 0.10.0-preview.18

**Update first: consoles, then every reader, before an owner installs a new version of an app.** Readers are the `droidspace` command, the MCP server and the bb plugin of everyone in the Space. An app can now say when each comment was written. An older Droidspace refuses such an app's mapping, and its reader then sees none of that app's records. It also goes on finding words that somebody edited out of an issue. Apps and their operators come last.

- **Did you make an app with `npm run app:new`? Update it.** The starter app in preview.17 can share an item again that somebody withdrew. [What to copy](#if-you-made-an-app-from-the-starter).
- Scripts that read `memory`, `quote`, `leads` or exit codes, or call MCP tools, [may need a change](#for-scripts).
- If you come from preview.16 or earlier, do what [preview.17](#0100-preview17) says too.

What matters most:

- The command refuses to share a likely password, key or token.
- A search leaves out older versions, so it no longer finds what somebody edited out of an issue. The writer can also take back only those versions.
- Whole questions find more. A result shows what later messages say about it, and says if its conversation goes on.
- An answer says when it lacks everything by some writers.
- The console has one search box for the whole Space.
- bb says whether your next message is shared, and with whom, and tells you when more is shared than before.
- You can write down a decision in bb, without the command.
- Before owners take away write access, they see what disappears.
- A Space no longer stops because its owner shared too much.

### For everyone

#### Wherever you read

- **An answer says when it lacks everything by some writers, and why.** `incomplete` names the reason, such as a server that takes no more requests for now, and how long to wait. Until then, what isn't found may still be there. An agent is told to answer with what is here, and to say what may be missing. [What it says](docs/interfaces.md#9-one-bad-record-stops-nobody-else).
- **An answer says if an account that shared here lost write access.** Nothing it shared is shown then, so an older record can look undisputed although somebody had corrected it. `formerWriters` counts these accounts. [What it counts](docs/interfaces.md#if-a-writer-loses-write-access).
- **Whole questions find more.** A reply is also found by the words of its question and the title of its conversation, and rare words count for more. In our test with invented records, the right one was among the first three in the console for 31 of 35 questions of one sentence, and before for 15. [How it works](docs/memory.md#search-every-application).
- **A result says if more followed.** The next message of a conversation usually cites nothing, so an answer could show a proposal and say nothing of the message after it. Now the first result of each conversation has `goesOn`: how many later messages the answer lacks, the citation of the last one, and how to read on. A result from an issue or another record of an app has it for the comments that the answer lacks. It calls them later only if that is sure, and otherwise says that their order isn't known. What followed can be about something else, and Droidspace doesn't judge that. [How to read it](docs/memory.md#see-more-results-or-read-around-one).
- **A search leaves out older versions.** When somebody edits a detail out of an issue, the app shares a new version, and the older one stays. A search still found the detail in it, and listed the same issue several times. Now older versions are no results and no leads, in the command, over MCP, in bb and in the console. A search doesn't find an earlier figure any more either: open the record, and read what `observation.older` names. If two versions have the same time, or one has a time that can't be read, nobody can tell which is older, and a search finds both. Nothing is removed. [How it works](docs/memory.md#search-every-application).
- **What links to an older version doesn't quote its old words.** A decision that cites it keeps the link and the citation, with only the passages that the newest version still has, under that one's title. The same goes for `commits`, `threads-for`, `why --space`, the review of an app and the console. For its own words, open the older version by its ID or a citation.
- **A citation that was cut short opens, if only one here fits.** Agents shorten citations although every answer asks for the whole one, and then nobody could open them. At least 8 characters after `dsc1_` are enough for `quote`, `open`, `memory` and `conversation`, over MCP and in bb. `corrected` has the whole citation. If another one fits too, or if the read lacks a writer, none opens and the error says why. [How it works](docs/memory.md#open-a-citation-that-was-cut-short).
- **An opened issue is shorter.** The mappings of the whole Space, and the list of what the app leaves out, were the same for each issue. The record now only says that something is left out, and [its mapping lists it](docs/memory.md#see-what-a-mapping-leaves-out). Words, citations, writers, times and links are as before. A quotation is shorter too.
- **A decision stays readable if a message that it cites was shared again.** Until now, it disappeared for everyone when somebody withdrew the message and shared it once more. Now only the link to it is cut, and [says that the source changed](docs/memory.md#if-a-source-changed). The words that are there now are never shown as cited. The same goes for answers, handoffs and Git links. `quote` and `handoff check` are as strict as before, and archives still leave these records out.
- **See when a comment was written or last changed,** if the app says so, in [`createdAt` and `updatedAt`](docs/memory.md#say-when-a-passage-was-written). If the owner allowed names, [`authorName` and `authorLabel`](docs/memory.md#say-who-wrote-a-passage) are what the app says about its writer. Nobody checks them, and a search for words doesn't look in them.
- **"audience changed" is explained where you see it.** Someone got or lost access after the owner approved the app. What it shared stays readable, but it can share nothing new until the owner reviews it again. [What it means](docs/apps.md#after-a-change-of-access).
- If a Space has stopped, everyone reads why, and that only the owner can change it.
- Looking up names ends after 3.5 seconds. It could hold up a command for 25.

#### bb

- **The line at the top of a thread says whether your next message is shared, and with whom.** It used to say "Sharing unverified" or "unknown". Now it also gives the reason for a pause, or says that bb can't tell and how to be sure. bb checks again when you send, and that check decides. [What each line means](plugin/README.md#check-what-youre-sharing).
- **bb tells you when sharing or lookups were turned on, or when more is shared than before,** because a request to the bb server can do that without your click. More is shared if a section was opened to threads of other projects, or if a filter lets more through. A dot in the sidebar leads to a button that takes it back. If sharing was on and is off again, a notice says from when to when and how many messages went to which Space. It comes for 14 days. Notices prevent nothing, and a click in the same browser brings none. [What they can't tell](plugin/README.md#if-something-was-turned-on).
- **bb works again if the name of one person can't be looked up.** Since preview.15, one reader, writer or owner without a handle that bb could find left the whole panel with "Could not check Space access. Sharing status is unknown", for every Space. Sharing itself went on. Now such a person is listed by their account ID.
- **Saving the filter changes only the kinds that you changed.** The form in Settings saved all three as they were when you opened it. If somebody had made another kind stricter meanwhile, that was undone.
- **bb says what a confirmation proves.** Nothing is shared until the preview is confirmed, but bb can't tell its user from an agent or the `bb` command on the same server. The skill tells agents to leave every confirmation to you. That is a rule, not a lock. [More](plugin/README.md#browse-a-space).
- **Write down a decision, without the command.** Writers see **Write down a decision** on each message. The decision cites that message and, if it is an answer, the one that it answers. **Add to the decision** on other messages of the conversation adds more, up to ten in all. They stand above the field while you write. The preview shows them below your text, with what was said about them later and who can read the decision. Compare them with your text, because bb can't tell whether it fits. If one of these changes, nothing is shared and you see a new preview. [How it works](docs/conversation.md#write-down-a-decision).
- **An agent sees what a message rests on.** When it opens a decision or another message with `droidspace_open`, `relations` has the first words of each message that it cites, with a citation to open, or says that one is gone or has changed. `kind` says whether the message is a decision, a question or something else. If a cited message was shared again, the answer says that it didn't check the citations in the text.
- **A lookup no longer says that the Space can't be reached when its answer is just too long.** It failed again each time. Now the answer is cut to fit. It says so at the start, in `cut`, with how to find the rest. A search also has room for more results, because `droidspace_evidence` leaves out where each record is stored and how it was read, and gives each ID only once.
- **bb no longer skips a message in silence if the shared section was renamed or deleted.** The thread gets a note with the reason, and how to share again. After a deletion, only threads that shared something before get it.
- **The panel keeps what you type.** It used to disappear for a moment whenever something was shared, turned on or watched. It still has to if a connection or access changes. Your text then comes back, except in **Private return address**.
- **A slow Space no longer leaves the panel empty** after 30 seconds. The panel says that it is still reading.
- Text fields and choices have a clear edge. Panels that are only for reading close with a click beside them, or with a button at the end.
- bb says why it stopped a question or a reply, and how many exchanges it skipped for want of room. It never sends those later. It no longer takes the ID of a security advisory for an app password.

#### Console

- **One search box covers the whole Space,** in place of "Project history" and "Project memory". It finds messages and what apps shared, by words, account name, repository or commit ID, and opens a citation. If nothing matches, it says that the answer may be here in other words, and shows up to five records apart that share some of yours. [How it works](docs/browser.md#find-and-verify-a-record).
- **An opened decision shows what was said about it later,** in whole words, with the account and the date. "What this decision cited" shows its sources and how old they were. [How it works](docs/memory.md#see-what-was-said-about-a-message-later).
- **The console needs less data to open.** Its own files are compressed on the way. So are messages, if all writers in the Space can also read it, but never what apps shared. [Why](docs/browser.md#access-and-lifetime).
- If a pasted citation was cut short, the search box lists what fits, and you choose. The form to join a Space no longer shows "null".

#### Command

- **It refuses to share a likely password, key or token,** in `share`, questions, replies, observations, decisions, alternatives and handoffs. The refusal names the line and the kind, never the text. It misses some secrets. `check-draft` lists them too, as `possible-secret`. [How it works](docs/decisions.md#a-text-with-a-likely-secret-is-refused).
- **A record with a key isn't copied into a Space.** `apps capture`, `catalog capture`, `github`, `linear`, `slack` and `notion` refuse a private key or a whole key in a known format, and name the field and the line. A sync goes on with the other records. What was shared before stays. [How it works](docs/decisions.md#records-copied-from-another-service).
- **A search shows what later messages say about a result.** `followups` has the words of the latest three, not only their IDs. `replies` on a question counts its replies and shows the latest one that isn't among the results. [How it works](docs/memory.md#see-what-was-said-about-a-message-later).
- **`note` says that the project's own files go before a record,** which can be about something else. In our test, a small model followed such a decision and changed the project's own README to match. An agent can still get it wrong.
- **A cut text says so in the text,** with `… [cut off: open it before you rely on this]`, because the rest can say the opposite. A cut title ends with `…`. The note isn't part of the source, and `check-draft` refuses a quotation with it.
- **Open up to 20 records or citations at once.** `memory ID ID…` and `quote CITATION CITATION…` make no more requests than for a single one. [How it works](docs/memory.md#open-several-records-at-once).
- **`droidspace open` opens a citation or an ID.** It does the same as `quote` for a citation, and as `memory` for an ID. [How it works](docs/cli.md).
- **List every record of a kind.** `memory --kind issue` gives the title, state and citation of each current issue, and what the list lacks. A kind that doesn't exist here is an error that names those that do. [How it works](docs/memory.md#list-every-record-of-one-kind).
- **See the words behind a link.** `memory ID` shows the first words and a citation of what a record links to and of later messages that cite it, not only IDs.
- **Take back only the words that somebody edited out.** `withdraw` still takes every version of an item. `withdraw list --edited FIELDS` names your items whose older versions have words in these fields that the current one lacks, and `withdraw ID --edited FIELDS` takes back only those versions, after a preview that lists each. It needs the same separate sign-in. It can't tell a detail that somebody took out from a corrected typing error, so open the versions before you approve. It refuses if the order of any version is unknown, and names what it couldn't compare. [How it works](docs/interfaces.md#take-back-only-words-that-were-edited-out).
- **`--names` adds the name of the account that shared a record,** to `memory ID`, `quote`, `conversation` and `read`. It asks the server of the person's domain. [What a name means](docs/cli.md#2-invite-a-writer).
- **Cite an issue or a comment directly in a decision.** `decision` and `alternative` take `dsc1_…` citations in the text and refuse one that doesn't open. `--new TITLE` opens the conversation too. If your text only names an issue, the preview offers its citation. [Record a choice](docs/decisions.md).
- **A decision or a handoff with a cut citation is refused.** A handoff was published until now if a whole one stood beside it. The refusal names the citation that fits, if only one does, and so does `check-draft`, in `use`. It changes nothing in your text. Questions, answers and shared conversations may still quote a cut one.
- **Agents are asked to look first, and to offer a decision.** [The setup guide](README.md#start-a-space-with-a-teammate) has lines for your project's own instructions, such as `AGENTS.md`. Agents are told to wait for your yes to the preview. They can still skip all this.
- **Before you withdraw something, the preview says what goes and what stays.** `goes` lists the versions, and `linkedRecords` what points to them and whether it repeats your words, as far as Droidspace can compare. Records by other people stay. [What it covers](docs/interfaces.md#11-a-writer-can-withdraw-what-they-shared).
- **Take back records that are too large to read.** If you shared so much that readers get nothing by you, `withdraw list` shows how much has to go, and `withdraw ID` works too.
- **Check the whole text that you send, with its lists.** `check-draft` says in `covers` how many lines it saw. A citation that doesn't open is fine if your text says so, but the check still exits with 2.
- **A mistake gets a useful answer.** A misplaced citation or ID gets the right command, and `memory` and `conversation` take a citation in place of an ID. An ID with the CID of another version says which ID to use. `COMMAND --help` explains one command. `share` says in the preview if a turn key is taken.
- **A dropped connection no longer stops a command.** If the answer to a write is lost, Droidspace asks the log of the account's own server, and sends the record again only if the log shows that it never arrived. So what somebody withdrew in that moment doesn't come back. If the log can't tell, the command fails as before. The console, bb and apps get the same.
- `linear list`, `slack list` and `notion list` say that they leave out what an app shared, and which command finds it. `brief` and `catchup` list records with a missing reference in `incompleteIds`. `login` says which role you got. Every message says that `speaker` is only a role, never a person.

#### MCP

Searches and opened records have the same new fields as with the command.

- **Open up to 10 records or citations with one call,** with `ids` in `resource` and `citations` in `quote`. `memory` with `kind` lists every record of a kind.
- **An answer only names what is there.** Some told an agent to use a command, a flag or a file that MCP and the lookups in bb don't have.
- **Easier to set up.** [The guide](mcp/README.md#setup) says which packages the tests need, and where the configuration goes in Claude Code.

### For owners

- **Before you remove a writer or make them a reader, you see what disappears.** The review counts the records, and lists the decisions and the messages about other people's decisions. Read those with care, because one can be a correction. If a kind of record goes too, it says how to keep what others shared. In the console, you have ten minutes. [What it counts](docs/interfaces.md#if-a-writer-loses-write-access).
- **Giving write access back isn't enough to bring somebody's records back.** They can stay missing for everyone and look withdrawn, until the person shares a new exchange. Only their own `droidspace` tells them so.
- **After you change anyone's access, review each app again.** Until then no app can share anything new, and automatic sharing stops, also if you only added a reader. This isn't new, but the previews of `grant` and `remove` now say it, and `apps list` gives the command. An app whose operator can no longer write needs that access back, or another operator. [What to do](docs/apps.md#after-a-change-of-access).
- **A Space no longer stops because you shared too much.** New shares by the owner are refused at three quarters of what readers can load, also by an app that runs with your account. So better give each app its own. An older version or another program can still pass the limit. [How it works](docs/interfaces.md#if-the-owners-records-are-too-large).
- **If your Space has stopped, you can bring it back** with `droidspace withdraw list` and `withdraw ID`. Until it can be read again, you can't add or remove members.
- If you run an app yourself, the console says "you", and no longer tells you to ask yourself before you install.

### For scripts

- **Exit code 5 is new.** A server takes no more requests for now, and nothing was written. It used to be 1. If something may already be written, the code is still 1.
- **A limit that hides only another writer doesn't end the command.** Look for `incomplete` before you rely on an empty result. If the ID or citation that you asked for isn't found then, the code is 1.
- **`droidspace memory` lists only current copies,** in a new order. `superseded` counts the older ones that it leaves out. If your script looks for those, add `--all`. An opened record names its older copies in `observation.older`.
- **An opened record no longer has `catalog`.** In the answers of `memory ID` and `quote`, a record of an app has `leavesOut` instead of `losses`. `droidspace memory DIGEST`, with the `digest` from the record's `lens`, gives the list. `droidspace catalog list`, and `memory` without an ID, still have the whole catalog. Over MCP, `resource` and `quote` give only the `cid` of an app record's `ref`, and [leave out more](docs/memory.md#see-what-a-mapping-leaves-out).
- **`total` of a search no longer counts older versions.**
- **A `verified` citation in `handoff check` can lack its `text`,** if the newest version no longer has these words. `about` says so, and `quote` still opens it.
- **A link to a message that isn't there in the cited version** can have `changed` beside its `status` `unavailable-or-changed`, and in an opened record `thereNow`. `droidspace read` can have `changedSources`. Records with such a link used to be missing, with the reason `revision` in `leftOut`. That reason is gone.
- **`goesOn` is new** on messages in the answers of `search`, `memory ID` and `quote`, and on records of an app in those of `search` and `quote`.
- **`leads` can stand beside results,** up to five. A lead that is a reply has its `question` beside it. It used to be the question with its `reply`. A search with a match has a `note` too.
- **After a withdrawal, the answer has no `title` any more.** It also gives the command to log out, because other programs of yours could delete with that sign-in.
- **New reasons in `unreadable` and `leftOut`:** `too-many-requests`, which used to be `unavailable`, and `unlisted` for your own account. More than 32 MiB by one account is now `too-large`, not `unavailable`.
- A published decision, handoff, question, reply or Git link comes with its `citation`.
- **If you call the `scope` or `filter` of the bb plugin:** the answer is an ID instead of `true` if more is shared after it.

### For app developers and operators

#### If you made an app from the starter

An app made with `npm run app:new` from preview.17 keeps these faults until you change it. A new Droidspace doesn't repair it.

- **It can bring back what somebody withdrew.** If the answer to an item's first record was lost, the app looks once, and sends the item again if it isn't there yet. If the record arrived after that look, and somebody withdrew it before the next sync, the item comes back by itself.
- **It can take everything that it shared for withdrawn** after one failed read, and stop updating it.
- **It shows all of what Droidspace writes to stderr,** which can have paths of your computer.

What to do:

1. Update Droidspace for the app's account. An older one can't say what became of a record, so the app would ask you after every lost answer.
2. Copy `lost.mjs`, `manager.mjs`, `port.mjs`, `sync.mjs`, `app.mjs` and `store.mjs` from `starter/src` into the app's `src`. If you changed one of them, compare it instead. `lost.mjs` is new, and stays as it is. Your source, mapping, presets and state stay, and so does the connection. The owner has nothing to review.
3. Copy `local`, `lost`, `sequences` and `sync.test.mjs`, `manager.mjs` and `practice.mjs` from `starter/test` too, and run `npm test`. The test of what `connect` says about reports fails if your presets have no `namesSource`. Leave that test out, or add the field and offer the app again.
4. Run `sync`, then look at `undecided` in `status`. If nobody can tell whether an item was withdrawn, it waits there, and reports count it as remaining. That includes an item whose answer was lost just before the update. If nobody withdrew it, `share` it by hand.

[What an app has to keep, also without the starter](docs/build-an-app.md#if-the-answer-to-a-write-is-lost).

#### For every app

- **`apps history` says what became of a record.** The previews of `apps capture` and `catalog capture` have `rev`, a position in the log of the account's server. After a lost answer, `apps history KEY… --since REV` says if the record is there, if somebody withdrew it, or if nothing happened to it since. It reads only the app's own repository in this Space, and shows no text. [How to use it](docs/interfaces.md#after-a-capture-without-an-answer).
- **An app can tell why Droidspace refused something.** With exit code 2, stdout has `{"refused": "…"}`, unless it is a terminal. Show only that. For a record it says which field is wrong and why, such as `comments[1].body is empty`, and never repeats what is in it. [What a program gets](docs/interfaces.md#7-the-port-between-an-app-and-a-manager).
- **Before you take a record for withdrawn, check that the read was complete for your account,** on each page. A limit on your own records ends the command with code 5. For everything else, look in `incomplete`. With the reason `unlisted`, [the app's operator may have to act](docs/interfaces.md#7-the-port-between-an-app-and-a-manager).
- **A mapping can name `createdAt` and `updatedAt`** for a passage. Older readers refuse such a mapping, so your readers update first. [How to map them](docs/lenses.md).
- **Take back old reports of an app that you run.** With one every five minutes, an account reaches the limit of what readers can load after about 173 days. `droidspace withdraw reports` deletes up to 4,000 at once, but keeps the newest run and the newest stop of each installation. It needs the new sign-in `withdraw:reports`. [How it works](docs/interfaces.md#old-reports-of-an-app).
- Reports of a new app from the starter say that it shares automatically, and until when to expect the next one.
- Practice Spaces, demos and tests now remove their servers' temporary folders. Folders from earlier runs stay until you delete them.

## 0.10.0-preview.17

**Update first: consoles, then every reader, before an owner offers or installs an app.** Readers are the `droidspace` command, the MCP server and the bb plugin of everyone in the Space. Apps and their operators come last. Preview.16 and earlier don't show what apps share. A build from between the two releases can show more than the owner allowed. After a console's update, people authorize a Space again when they open it. Their list of Spaces stays.

- **The owner decides what each app may share, and readers hold it to that.** An app offers choices, such as "Reference only" or "Issue and comments", and the owner picks one. Droidspace then holds back every other part from readers, whoever wrote it, also in earlier records. A choice can hide titles too. The limit covers what Droidspace shows. The whole record is still in its writer's repository, where another program with access can read it. See [Space apps](docs/apps.md) and [the exact rules](docs/interfaces.md#10-a-choice-limits-what-anyone-is-shown).
- **Scripts that use `droidspace search` need a change.** It now covers what apps share as well as conversations, and returns `matches`, `partials` and `leads`, best first, instead of `items`. For the old result, with `items`, use `droidspace search --messages`. The MCP `search` tool changed in the same way and takes up to 512 characters.
- **Take back what you shared.** `droidspace withdraw ID` deletes a record of your own with all its versions. It needs a separate `withdraw:COLLECTION` sign-in, which can do nothing else but read. Copies that people already made may remain. [How it works](docs/cli.md#5-take-back-what-you-shared).
- **Check a text before you share it.** `droidspace check-draft FILE` finds citations that were cut short and quoted words that differ from the source. It lists what it couldn't check. [What it covers](docs/memory.md#check-a-text-before-you-share-it).
- **Agents in bb can look up earlier work, if you allow it.** Lookups are off until you turn them on for a project under Settings → Project sharing. Agents in its threads can then search the Space, read the messages around a result and open a citation. A lookup only reads, and sends nothing about the thread to the Space. What an agent reads enters its thread. [What to know first](plugin/README.md#let-agents-look-things-up).
- **Hand work over.** `droidspace handoff` publishes a result with its evidence, and refuses citations that don't resolve. `handoff check` tells the next person which still hold. A narrow `handoff` sign-in lets an agent leave handoffs only.
- Read the messages around a result with `droidspace conversation ID`, and see further results with `--after`.
- Publishing the same handoff, question, reply, decision or link again succeeds with its ID and writes nothing new. It used to say "Request failed".
- One bad record or one unavailable writer no longer stops everyone from publishing. `brief` lists what was left out, and why.
- **For scripts:** a refusal exits with 2 and any other failure with 1. Results are on one line when piped. `brief` shows up to three items of each kind instead of five, without empty fields and `ref`. `read` still gives those.
- **For app developers:** `npm run app:new` starts an app from a tested copy, and `npm run practice` runs a Space without accounts to try it in. An app's report can say that it shares automatically and until when to expect its next word. It can name its project if the owner's choice allows that. Older versions of the `droidspace` command refuse such a report. [Build an app](docs/build-an-app.md).
- **Experimental:** [lenses](docs/lenses.md) that let every reader understand a new kind of record, and connectors for [GitHub](docs/github.md), [Linear](docs/linear.md), [Notion](docs/notion.md) and [Slack](docs/slack.md).
- The bb plugin's installer also updates an installation in a folder with an earlier name, such as `bb-plugin-droidspace-preview3`.

## 0.10.0-preview.16

- **Quick updates:** bb notices a teammate's message within seconds instead of up to a minute, for Spaces connected through a console. The console can see which Spaces are active and who writes, never the text. To turn this off, clear **Quick updates** in bb's plugin settings. Upgrade consoles first. Until then, bb keeps checking every minute.

## 0.10.0-preview.15

- **Security:** refuse oversized identity and OAuth documents. In earlier releases a stranger could crash a console with one request, without signing in. Upgrade consoles first.
- **Sharing changes on upgrade:** existing shared sections now share file paths, internal links, IP addresses and email addresses, which used to skip the exchange. Tighten a sensitive section under Settings → Filter after upgrading.
- Remove likely secrets from shared exchanges instead of skipping them, and recognize many more secret formats. Choose for each shared section whether to share, remove or skip file paths and internal addresses.
- Say why an exchange was skipped, or what was removed from it, in Settings and `bb droidspace status`.
- Download only what changed when bb refreshes or restarts. Verified history is kept encrypted on disk and deleted when access is denied or the Space is disconnected.
- Keep a teammate's exchange when the owner writes at the same time. Only a changed member list or policy asks for approval again.
- Leave out and count unusable records and unavailable writers instead of hiding everyone's history.
- Report the exact build at `/build.json` on consoles and in `bb droidspace status`. Add encrypted backup and tested recovery scripts for hosts.

## 0.10.0-preview.14

- Use bb’s built-in timestamps alone in mirrored threads. Preserve the original prompt and reply times in Space records without scanning bb’s event history for display.

## 0.10.0-preview.13

- Preserve prompt and reply times when sharing from bb. Display local source times on matched mirror messages, including the sharing time available for older imports.

## 0.10.0-preview.12

- Combine native bb mirrors and sharing indicators with separate Settings and History tabs, sharing dialogs, writer registration repair and publication diagnostics.
- Use the same shared section for cross-project diagnostics and publishing. Keep denied requests private across section moves.
- Allow eligible GitHub references and common slash phrases through the excerpt filter.

## 0.10.0-preview.11

- Show outgoing sharing and readers above the composer, in thread headers and in a searchable sidebar thread overview across Spaces. Native row metadata distinguishes active, inherited, uncertain and previous sharing.
- Tie publishing to the original request and completion when bb events overlap. Refresh open mirrors when existing records become complete exchanges.

## 0.10.0-preview.10

- Import shared prompt and assistant exchanges through the Droidspace bridge into bb’s native timeline. Imported copies remain after access loss. Existing mirrors require a one-time import.

## 0.10.0-preview.9

- Add individual incoming conversations to a local project in bb’s built-in thread list. Approved titles persist locally. The read-only preview follows authorized Space history and never publishes turns.
- Allow the local installer to forward explicit `--yes` confirmation to bb for a reviewed, noninteractive install.

## 0.10.0-preview.8

- Show project mismatches in the native thread list and header. Optionally allow threads from any project in an approved shared section. Existing sections retain their current restrictions.

## 0.10.0-preview.7

- Use Choose a Space on local and self-hosted bb servers. The browser asks for the code displayed in bb. Upgrade the dashboard and plugin together.

## 0.10.0-preview.6

- Review invitations without losing the current Space. Preserve the invited role when opening or pasting a link.
- Select saved Spaces and join from a remembered account in bb without a separate dashboard grant.
- Optionally keep a local reconnect shortcut on disconnect. Review fresh access before restoring the connection.

## 0.10.0-preview.5

- Choose a Space and continue to account authorization in the same browser visit. The hosted bb server prepares sign-in in the background. Return to bb to check readers and confirm. Automatic sharing remains opt-in.

## 0.10.0-preview.4

- Connect from the bb app through an external browser. When the browser
  cannot identify bb, enter the six characters from the app to confirm.

## 0.10.0-preview.3

- Allow mobile bb pairing when the browser pauses or reloads the original
  tab. Compare the server and matching characters before confirming.

## 0.10.0-preview.2

- Connect an open dashboard Space to a hosted bb tab in the same browser
  without copying a setup link. Verify the destination before transfer.
  Readers are checked again before saving. Sharing remains opt-in.
- Add an operator command to publish and verify the five project Lexicons.

## 0.10.0-preview.1

- New projects use the `at.droidspace.project` Lexicons. Upgrade the console,
  CLI and bb plugin before creating or joining a new project. Existing
  Spaces keep their original addresses, OAuth scopes and record identities.
  See [project compatibility](docs/records.md) before opening an older project.

## 0.9.0-preview.2

- Resume bb sign-in when the original tab returns or the panel reopens. Show
  interrupted setup explicitly and keep final approval manual.

## 0.9.0-preview.1

- Browse authorized project history in the console. Trace citations, Git
  links and replies. Improved mobile layout, focus and sign-in guidance.
- Find quotations with Evidence in bb or recall in the CLI. Catch up on
  changes and inspect potential overlaps. Trace local Git review ranges.
- Preview a checkout’s suggested Space offline and join with reader OAuth.
- Offer six read-only history tools via an optional stdio MCP package.

## 0.8.0-preview.1

- Connect multiple accounts and Spaces in bb with separate project consent.
- Follow conversations, track unread contributions locally, ask reviewed
  questions and reply. Copy approved context manually into a private thread.
- Use a short prompt-derived title and check recent publication receipts.
- Find prior work, cite decisions and alternatives, trace commits and lines,
  and export a reviewed private archive for offline inspection.
- Bound verified reads, support opt-in federated discovery and package
  a bb onboarding skill. Add an offline release rehearsal.

## 0.7.0-preview.5

- The native thread header distinguishes future sharing from published copies
  and opens sharing controls for the thread’s own project.
- Incoming includes teammates’ replies to your threads. Search opens the
  matching contribution in context and restores your place on return.

## 0.7.0-preview.4

- Redesigned the bb panel around recent conversations, reader visibility,
  verified handles and filters for decisions and Git links.

## 0.7.0-preview.3

- Standalone bb Git package generator and browser pairing for remote servers.
- Separate OAuth session on bb with explicit audience review before connection.
- Read-only `droidspace brief` for onboarding agents.

## 0.7.0-preview.2

- Team-hosted [web console](web/README.md) with a disposable three-PDS demo.
- Browser sign-in, private project creation, member review and invitation links.
- Separate per-user bb setup with a roster check. The web console operator
  must be trusted with project history. No schema migration is required.

## 0.7.0-preview.1

First standalone source preview for small groups evaluating project history.

- One private Space per project with independently authored conversations,
  pinned citations, Git links and reviewed questions and replies.
- Browser OAuth profiles for owners, writers and readers. Owner-managed
  invitations, access checks and a credential-free local demo.
- Optional bb plugin with native thread indicators, search, explicit section
  sharing and a source installer with upgrade rollback.

Use a new project for evaluation. Existing deployments remain independent.
There is no automatic import, backfill, schema migration, cross-client
compatibility promise or production support commitment.

Review the [known dependency advisory](SECURITY.md#known-dependency-advisory)
before evaluating the preview outside a trusted group.
