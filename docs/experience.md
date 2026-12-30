# How it works for the person using it

This is the shape of Droidspace for people: what they see, in which order, in which words, and what
each step costs them. What Droidspace should do and how we accept it is in the [product
brief](product.md). What works today is in the [status](status.md). Here, "today" means checked at
`f0e8b72`. "Proposed" means that nobody has built it. The part about [somebody who can no longer
share](#when-somebody-can-no-longer-share) is newer, and is there from preview.19 on.

## What we walked

We walked eight journeys with invented people and data: the console on a [practice
Space](practice.md), the console's demo, the command line, and bb's panel drawn from its source
with invented states. We didn't sign in at a real provider, and no newcomer took part. We
counted sign-ins from the code. A screen reader was not run. We read the accessibility tree
instead.

| Journey                                        | Cost today                                                      | Where the person can't tell what happened                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| An owner creates a Space and invites somebody  | 7 clicks, 1 sign-in                                             | The new page has five cards and 12 buttons, and none is the next step                                          |
| A teammate opens the invitation                | 1 sign-in, then one more for bb and one for the command or MCP  | The first button asks for a bb server's name. The form on the web prints the word "null"                       |
| A teammate asks "why is it like this?"         | 2 searches in 2 places, then a closed list                      | A whole question finds nothing in the first box. The opened decision doesn't say that a later note corrects it |
| An owner installs an app                       | 5 clicks, 489 words on the page                                 | Everything is said, but what matters for the decision is spread over the page                                  |
| An owner changes who has access                | 3 clicks for each installed app afterwards                      | The warning comes before the change. After it, nothing says that the apps are paused                           |
| An owner removes a writer                      | 2 clicks, and a review of each app                              | "Their history may disappear" gives no number. Afterwards the other readers aren't told that anything is gone  |
| Somebody shares from bb for the first time     | A new section and a new thread. An existing thread isn't shared | "Sharing unknown" and "unverified" don't say whether the next message is shared                                |
| Somebody takes back one question and its reply | About 11 commands, 2 sign-ins, 8 long strings to copy           | After taking back the reply, the question and the title stay readable. The preview doesn't say so              |

What already works well: the page "Who can read this?" before history opens, the words of the
app review, the honest preview of a withdrawal, the notice about missing writers, and the
readers' names above a shared thread in bb. In the console, every control that we reached by
keyboard has a visible focus, nothing scrolls sideways at 320 pixels, kinds are told in words,
and the page works in forced colours.

## Where the structure is the problem

1. **An answer has no page of its own.** A record opens as fields, links and provenance. The
   reader's questions are different: what was said, who shared it, when, and is there anything
   newer? The browser already receives the sharer, the time and the later messages that cite a
   decision. Agents are told about those later messages. People aren't.
2. **There are two memories.** "Project history" and "Project memory" are parts of one Space
   with two boxes, two sets of filters and different rules. A person has to know which one holds
   the answer.
3. **One page is for reading, deciding and administering.** Search, app reviews, members,
   invitations and setup stand on one page. Nothing is first, and the result of one part shows
   only in another.
4. **Setup follows our parts, not the person's goal.** Console, bb, command and each role of an
   app ask for their own sign-in, each in its own place. Every one has a reason: it keeps access
   narrow. But nobody sees the whole path, or how far they have come.
5. **Taking back works record by record, on the command line only.** People think of "what I
   said there", not of a reply, a prompt and a title of three different kinds.

6. **Removing a person rewrites what the others can know, silently.** On the practice Space we
   removed the writer who had shared most. The next reader saw 5 records instead of 20, and the
   answer didn't say that it lacked anything. The owner's old watering rule was still there. The
   later message that corrects it was gone with its writer, so the rule looked undisputed.
   This has changed since: [what happens now](#when-somebody-can-no-longer-share).

## Proposed shape

### Four places

A proposal, not agreed yet. The same names in the console, in bb and in the docs.

| Place             | What a person does there                                                                                                    | Replaces today                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| **Search**        | Asks in their own words, or pastes a commit, a repository or a citation. The home page, with the latest conversations below | Project memory, the search box of Project history |
| **Conversations** | Reads along, or lists the decisions, the commits, what they shared, or what has no conversation                             | Conversations, Activity, Decisions, Sources, Git  |
| **People**        | Sees who can read and who can share, invites, changes access                                                                | Members, Invite                                   |
| **Apps**          | Sees what each app shares, its last success, what waits and what failed. The owner also reviews, limits and stops           | Sources, Space apps, Apps                         |

It is "Search" and not "Ask", because it compares words and shows passages. It writes no answer,
and it can miss one that uses other words. "Source" then has one meaning: the original words
behind a statement.

Four things must keep a home:

- **Decisions.** "What have we decided?" lists the decisions themselves, not the conversations
  that contain one. Each says if later messages mention it.
- **From a commit.** Somebody who has a commit ID pastes it into Search and gets the
  conversations linked to it.
- **Without a conversation.** Records whose conversation can't be read, for example after a
  removal, have a list of their own. It appears only if there are any.
- **Handoffs.** A handoff is an ordinary message today, without a mark of its own. A person
  finds it by search, or as the latest message of its conversation, which the list shows. A list
  of open handoffs would need such a mark, and that is open.

In bb, Incoming stays first, because people follow work there. Only the names of shared things
become the same.

### An answer, from top to bottom

1. The kind, and if there are any: "2 later messages mention this. Read them before you rely on
   this." A search result says the same, because a reader may stop there.
2. The exact words, whole.
3. Who shared it and when. If the author isn't recorded, that too.
4. The later messages, whole, newest first. "These messages cite this. Droidspace doesn't judge
   whether they change it."
5. "What this decision cited", or "What this message cited": each with its date and how long
   before the decision that was, its whole words, the account it was shared from and its
   conversation. If a later message mentions one of them, or it changed since, the entry says
   so.
6. What couldn't be read.
7. Open the conversation. Copy the citation.
8. Technical details, closed.

A later message is never cut short. In [a test](product.md#what-we-know-now), a cut turned a
correction into praise, and a model gave the old rule as proven. A search result has less room,
so it only says that later messages exist.

**What a decision cited always has its date,** such as "7 December 2026, 2 days before this
decision". It stands below the later messages, so an old reason without a date reads like the
newest word. In a trial, 4 of 10 readers followed the overtaken rule without the date, and none
of 10 with it. Moving the reasons above the later messages was no better. In a drawing at 1280
by 860, it also pushed those out of the first view in 10 of 16 cases. The heading isn't "Based
on", because a decision can also cite the one that it replaces.

**The first view shows that something came later, and as much of it as fits.** Opening a record
moves the page so that the record stands at the top, and its words stand once. If a later
message goes on below the edge, a line there says so: "The later message goes on. Read it to the
end." Its first words alone can read like praise.

**A correction can be reversed too,** by a message that mentions only the correction. So the
list also has the last message of each such chain. Newest first puts it above what it reverses,
and each entry says which message it is about. Agents are to get the last word by the same rule.

**A correction that was withdrawn is gone,** and the page can't know that it existed. So it
never says that nothing came later.

### An app review

A page of its own. First four answers: who runs it, what it shares, who can read it, how to stop
it. Then the owner's limit, what happens to records that are already here, what can't be undone,
and the details. The button says what it does: "Let Linear share", not "Confirm".

### From nothing to a first trusted answer

1. **Create a Space.** You are its only reader.
2. **Share one conversation.** Connect the tool that you work in. Today only bb shares by
   itself, and the command line can publish a reviewed exchange. Sharing from other tools is
   planned.
3. **Find it and open its source.** You see what a teammate will see.
4. **Invite a teammate.** They can read everything shared before they came, and the page says
   so.

Sharing comes before inviting, so the first test has no other reader. Whoever works in bb can
create the Space there, and then needs one sign-in for steps 1 to 3 instead of two. Everybody
who uses that bb server can then act as the owner, so this fits a server that only you use.

A teammate has a shorter path: open the link, enter a handle, sign in, see who can read, search.
The page asks for nothing that the link already says.

### How a record looks in each state

Each state needs words and a shape, so that it works without colour.

| State                                           | What the page says                                                                                                                                        | What we never say                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Nothing later cites it                          | Nothing                                                                                                                                                   | "Current", "up to date"                             |
| A later message cites it                        | "1 later message mentions this"                                                                                                                           | "Replaced", "outdated"                              |
| Its source changed                              | "Changed since it was cited"                                                                                                                              | "Wrong"                                             |
| The owner's limit hides words                   | "The owner's limit hides this text"                                                                                                                       | "Not found"                                         |
| Nothing matches a question                      | "Nothing here matches your question. That doesn't mean that nobody decided it." Records that only share some of its words stand apart, and none is opened | "Nobody decided this", or such a record as a result |
| Somebody couldn't be read                       | Whose records are missing if we can tell, why, and when to try again                                                                                      | "No results" alone                                  |
| Its writer can no longer share, and it's hidden | "1 account that shared here lost write access. Nothing it shared is shown, so a later correction may be missing."                                         | "Try again", because this lasts                     |
| Its writer can no longer share, and it stayed   | "Can no longer share here" beside the name. In the opened record: "It can't correct this any more, but others can."                                       | "Outdated", or that the person left                 |
| It stayed, but can't be read now                | "1 account that shared here no longer can, and what it shared can't be read now. So a later correction may be missing. Another try later can help."       | "Nothing it shared is shown", because this can pass |
| It isn't here                                   | "This isn't here now. We can't tell whether it was taken back or never existed."                                                                          | "Deleted", unless this person just did it           |

The notice about a writer whose records are hidden has a second sentence, only if the rules for
reading an app's records came from that account: it published the mapping, or it provided the app.
Then nobody can read what other people shared through the app either. Such a record can be missing,
or be listed without its words, and one sentence is true for both: "No issues from Linear can be
read here either, whoever shared them, because the rules for reading them came from that account."
It names a kind as people say it, or by its full name if we have no word for it. It doesn't say that
such records exist, because the read can't tell. If the person who reads has lost write access
themselves, the notice adds: "It is the account you're reading with."

### Between a person and an agent

- The same fact in the same words on both sides. If an agent is told that a later message
  exists, the person is told too, and the other way round.
- An agent's answer names a citation that a person can open. The page that opens is the answer
  page.
- Reading never shares, starts or adds anything. Each of those is a step of its own, with a
  confirmation.
- An agent may prepare something to share, take back or install, and it shows the person the
  same preview. In bb, the person confirms it in the panel. With the command, the agent may do
  it after a yes to exactly that preview. "Do what you think is right" isn't one.
- **That is a rule, not a lock.** An agent on the same computer can confirm by itself, and we
  can't tell who did. So we say "Nothing is shared until this preview is confirmed" and "The
  record shows whose account shared it, not who pressed the button". We never say that a person
  approved it.

## A first look at the proposal

An agent that didn't know Droidspace read a clickable mock-up of eleven screens and answered
nine questions. This was one reading of invented screens by an agent, not a test with a person,
and we wrote the questions.

- **It understood the main things.** It gave the later message as the newer word, didn't name an
  author that the record lacks, and concluded from an empty search only that no passage shares
  the words. It also knew that copies stay after something is taken back.
- **It would have stopped too early.** "1 later message mentions this" in the results sounded to
  it like trivia.
- **"The servers can process the text" sounded like a softened "read".** The rules below now say
  "could read".
- **"We can't tell who can read this" answered the wrong question.** What it wanted to know was
  whether the next message goes out. So that comes first.

## Writing rules

Calm, exact, plain. Every sentence says only what the software really does.

1. **Name the readers.** "Alice and Bob can read this", not "shared securely". Add "and everyone
   added later" wherever somebody shares or invites.
2. **"Private" needs its limits.** Say who can read it: "The people you add, and whoever runs
   the servers that store and show it." At the first share also: "People can keep copies." "In
   Droidspace" as a limit made readers ask where else it can be read. Never promise
   "encrypted" or "secure", and no padlock.
3. **Say what is missing before saying that nothing was found.** "No passage shares these words"
   and not "nobody discussed this". If an account couldn't be read, say so beside the result.
4. **Say what can't be undone on the page where it happens, before the button.** Stopping, removing
   and taking back are three things. Stopping ends new sharing. Removing somebody ends their new
   reading. Taking back deletes records in Droidspace. None of them recalls a copy. Stopping an app
   leaves the account that ran it with its access, so it can still share in other ways. Removing
   somebody also hides what they shared, unless they agreed that it can stay and the owner keeps it.
5. **Say what the owner decides, and where that ends.** The owner decides who has access and what
   readers see from an app. The limit doesn't restrict what the app stores. The owner can't take
   back what others shared. Once somebody can no longer share, the owner can hide everything by
   them, but not single records.
6. **Whoever shared it need not have written it.** Say "Shared from Bob's account", and "Writer
   not recorded" beside it if so. Readers took "Shared by Bob" for "Bob wrote this", and "Bob's
   message" says it outright. If the record names a writer, that is a claim. The same holds for
   times.
7. **State facts, leave the judgement to the reader.** "Mentions this", not "corrects this".
8. **When something changes elsewhere, say it here.** After a change of access: "Two apps are
   paused until you review them", with the button.
9. **If we don't know, say what the person can do to be sure.** Not only "unknown".
10. **Explain a name that the reader may not know, where it stands.** "bb, an app for working
    with coding agents". Beside "private", say that a Bluesky account only stores the records
    and nothing is posted.
11. **One word for one thing.** Use the words below. Keep the terms of the protocol for the
    technical details and the docs.

| On screen             | Not on the first level                |
| --------------------- | ------------------------------------- |
| conversation          | thread, exchange, project history     |
| message, reply        | exchange, observation                 |
| Search                | project memory, evidence              |
| source                | record, projection, provenance        |
| app                   | source app, provider, installation    |
| limit                 | choice, preset, lens                  |
| can read, can share   | reader, writer, writer registration   |
| Space name            | project key, Space URI                |
| account, sign in      | DID, PDS, OAuth profile               |
| can no longer share   | former writer, removed writer         |
| agree, your agreement | consent, terms                        |
| take back             | withdraw (the command keeps its name) |
| pull request, issue   | `githubConversation`, `linearIssue`   |

"Thread" stays in bb, where it is bb's own word for something that people see.

### Will my next message be shared?

The line at the top of a thread in bb answers this. bb checks when the agent gets the prompt and
again when the reply is finished. It shares only if both checks pass, and it never sends a skipped exchange
later. So the words can promise this much, and no more:

| What bb knows                                                                                                                                                                             | What the line says                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| It shares                                                                                                                                                                                 | "Your next message and the answer go to Leo and Jo." Then: "Unless a check or your filter stops it."                                                             |
| Paused, and bb itself knows why: the section was renamed or deleted                                                                                                                       | "Sharing is paused: your next message stays here." Then the reason, and what starts sharing again.                                                               |
| Paused, and only the Space knows why: its readers changed, the account can't write, nobody can read it, you haven't agreed to what stays readable, or your hidden records would come back | "Sharing was paused when we last checked. Your next message stays here unless that has changed." Then the reason, what starts sharing again, and how to be sure. |
| It is still reading, for a moment                                                                                                                                                         | "Checking who can read this." Then: "Until that's done, your next message may be shared."                                                                        |
| It can't tell                                                                                                                                                                             | "We can't tell right now. Your next message may be shared." Then the reason, and: "To be sure that it isn't, move this thread to a section that doesn't share."  |
| Sharing is off, or the section only shares another project                                                                                                                                | "Your next message stays here."                                                                                                                                  |

- **"Stays here" is a promise.** It stands without a condition only where bb hears of every change
  at once. Nobody tells bb when a pause ends in the Space, so the line can be minutes late there.
- **A pause doesn't collect messages, but bb's queue does.** A message that the agent gets during a
  pause is never shared later. One that still waits in the queue is checked only when the agent gets
  it, so it can be shared if the pause is over by then, also because you have just agreed or
  confirmed. That is too much for the line, so the plugin's README says it.
- **If we can't be sure, the line says what to do to be sure.** The person shouldn't have to know
  how sharing works.
- **The label above the message box is a word or two,** such as "Sharing" or "Sharing paused". The
  line has the sentence. Both say that _sharing_ is paused. "Paused" alone reads as if the thread
  were, and as if its agent didn't work.
- **Somebody whose name can't be looked up is shown by account ID.** A short list never leaves them
  out in favour of somebody with a name, because an unknown reader matters most here. The rest are
  counted: "and 2 others". The same holds in the notices and in Settings.
- **A message that was skipped gets a note with the reason,** also if the section was renamed or
  deleted. After a deletion, only a thread that shared something before gets it.

### Were my last messages shared?

The same line answers this with a tag: "2 recent messages weren't shared". It stands beside
"Published", which only means that an earlier copy exists. Open the line, and each row gives a
reason, with the time and the first words of the message. Several messages in a row with the same
reason share one row, with the time and the words of the last one. The sentence about the next message
stays as it is.

- **It counts what a person would miss,** whatever the reason: a pause, the filter, an attachment or a
  mention. For the team it's the same, because they don't have the message.
- **It counts a message that somebody stopped on its way,** by stopping sharing, by disconnecting the
  Space or by moving the thread out of its section while the agent was answering. The message was written
  while the line said that it goes to others. Whoever did it sees the tag too, because bb can't tell who
  it was. The windows for stopping and disconnecting say before that such a message won't be shared.
- **It doesn't count what other agents, automations or bb itself send.** That is never shared
  automatically, so in many threads the tag would always be there, and people would learn to ignore
  it. The open line says the rule once instead, and that these messages aren't in the count. It also
  names the one exception: the first message of a thread that an agent started is shared, because bb
  reports it as written by a person.
- **It doesn't count a message whose writer replaced it by editing.** The new text has an entry of
  its own.
- **If bb isn't sure, it counts.** Too much is better than a lost message that nobody sees.
- **It goes by itself.** The tag looks at the last ten entries that bb kept for the thread, without the
  ones that don't count. In a thread that isn't in a shared section any more, an entry goes after 14
  days, because no new ones follow there. Nobody has to close anything.
- **No tag is no promise.** bb keeps a limited number of entries, and has none for what it never saw. So
  no text may say that everything arrived. A message that may have arrived doesn't count either. It
  is "unconfirmed" in Settings.
- **A skipped message is never sent later.** The line says to write it again if others need it, and
  to change the message first if the reason is in the message. In a thread that doesn't share now, it says
  to write it again once the thread shares again, because before that it would stay here too.
- **The first words come from the thread when somebody opens the line.** They are never stored with
  the reason, because they can be exactly what the filter kept here.

We tried the words on AI models in fresh sessions that knew nothing about the project, not on people.
Three saw pictures of the first version. All three knew that a teammate doesn't have a skipped message,
what to do about one that is too long, and that no tag is no promise. But they could only infer that
messages from agents aren't counted, and none could tell which message "the first attempt failed" meant.
So we changed the words. Two others read the new ones as plain text. Both found what isn't counted, and
knew what to do for each reason. Both stumbled over the sentence about the first message of an agent's
thread. We changed it again, and also the sentence that messages can be missing from the thread's copy.
Nobody has tried those two yet, nor the words about a message that somebody stopped on its way.

What we don't know: whether people open the line at all, and whether they take the tag for a fault when
they already knew of a pause.

### Where is a copy of this thread?

"Published" in the same line says that there is a copy. bb looks for it in every connected Space, because
a project can share to another Space than before, and the first one still has what was shared there. If
the only copy is where the thread shares now, the tag is just "Published". Otherwise it names the
Spaces: "Published in garden, orchard".

| What bb found                                  | What the open line says                                                                                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A copy where the thread shares now             | "There is a copy of this thread in garden, but messages can be missing from it. If you stop sharing, the copy stays."                                                 |
| A copy only in another Space                   | "There is a copy of this thread in orchard, but messages can be missing from it. New messages go to garden, not to that copy."                                        |
| Copies in both                                 | "There are copies of this thread in garden and orchard, but messages can be missing from them. New messages go only to garden. If you stop sharing, the copies stay." |
| A copy, but the thread doesn't share now       | "… It stays there, although sharing is off."                                                                                                                          |
| None, and it looked into every connected Space | "No copy of this thread found in garden or orchard. bb looked only there, so another Space can still have one."                                                       |
| None yet, and it can't look into one of them   | "No copy of this thread found in garden. bb can't look into orchard right now, so there can be one there."                                                            |

- **"Not found" never stands for "there is none".** The line names where bb looked and where it couldn't.
  It does so too if it found a copy, because there can be another one.
- **It says who can read each copy.** The readers of the Space where a thread shares now aren't those of
  its older copy, so each Space has its own owner and readers there.
- **It says where new messages go only if the thread shares now.** During a pause, or if bb can't tell,
  nobody can promise that.
- **It waits two seconds before it says that it can't look somewhere,** as in the panel.
- **Two Spaces with the same name have their owner beside it.**

Nobody has tried these words on readers yet.

### While a Space is being read

Each Space appears in bb's panel as soon as it has answered, so a server that hangs hides only its own.
What bb knows by itself is there from the start: the Space's name, the menu for the Spaces, the tabs,
and in Settings the destination, the filter, "Stop sharing…" and "Manage connection". One Space alone
looks the same, because whoever has only one needs "Stop sharing…" just as much.

| Since the read began | Incoming and History                                                                             | Settings, for the project                                                                               | Next to "What I'm sharing"                   |
| -------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Up to two seconds    | Nothing                                                                                          | Nothing                                                                                                 | Nothing                                      |
| Up to 30 seconds     | "Reading this Space…"                                                                            | "Checking whether this is shared. Until that's done, new messages may be shared."                       | "1 thread sharing · Checking…"               |
| Longer               | "Still reading this Space. This has taken more than 30 seconds. It appears here when it's done." | "Can't tell whether this is shared. Droidspace is still reading the Space. New messages may be shared." | "1 thread sharing · 1 to check · Incomplete" |

- **A short wait says nothing.** The panel reads again after each change, mostly for a moment, and words
  that come and go look like a fault. Only the menu for the Spaces says "Reading…" at once, because
  somebody opened it to look.
- **It never sounds safer than it is.** A message can be shared as soon as the server answers, so
  Settings say so. A number that may be too low doesn't stand alone.
- **It doesn't give people a task that isn't one.** "1 to check" comes only after 30 seconds. Until
  then bb is checking by itself.
- **If bb itself knows why sharing is paused, that stands there from the start.** It knows this when the
  section was renamed or deleted.
- **The panel stays on the Space that somebody chose.** It doesn't turn to a faster one. A link to a
  conversation names its Space, so that Space is shown, also before its history is there.
- **The answer takes nothing out of anybody's hands.** The tabs stay at their height, and the window for
  stopping stays open. A window in which somebody agrees to something closes if the account, its
  readers or the setting is no longer what they saw.
- **The line at the top of a thread goes by the thread's own Space.** Another one that hangs changes
  nothing there.

If a server doesn't answer, the panel says "This Space can't be reached right now. Droidspace keeps
trying.", only for that Space. Nobody can do anything about it there, so it doesn't send people to look
for a mistake of their own. "Cannot verify Space access. Check your account and membership." is for
refused access, and for a failure that bb can't explain. In both cases Settings open by themselves, and
list every project that shares there, each with "Stop
sharing…". All of that stays while the Space is read again. The rows that only the Space can fill keep
their place, so that nothing jumps away from under the pointer.

Whoever does something for a project there has chosen it. So its window stays open when the Space
answers after all, and also when sharing starts or stops for another project somewhere else. Only a page
that was opened for one project turns back to that one. Whoever has clicked nothing in Settings is back
at Incoming when the Space answers.

Nobody has tried these words on readers yet.

### Something was turned on, or shares more than before

Sharing and lookups can be turned on by a click in the panel, and also by a command, so by an
agent. The same is true of what makes running sharing wider. The panel says it once:

> **Sharing was turned on for Garden, today at 14:32.** If you didn't expect this, stop it here.

| What happened                                             | What the notice offers      |
| --------------------------------------------------------- | --------------------------- |
| Sharing was turned on                                     | Stop sharing                |
| Lookups were turned on                                    | Turn off lookups            |
| A section was opened to threads of other projects         | Limit it to its own project |
| A filter lets more through                                | Change it back              |
| New readers of the Space were confirmed                   | Stop sharing                |
| Sharing was on and is off again, and something was shared | See what was shared         |

- **It reports and doesn't warn.** Neutral colour, no pop-up. A dot on Droidspace in bb's sidebar
  leads to it.
- **It stays away after your own click.** The browser remembers what was changed in it. The
  notice comes only for a change that it doesn't remember.
- **It says that there is no record of who did it,** and names what was done: "Droidspace
  has no record of who turned sharing on." People look for that next, and "can't tell" sent some of
  them to History. The browser also forgets: after its data is cleared, or at another address of the
  same bb, it shows a change that you made yourself.
- **It says what follows from it.** For sharing: which section goes to which Space, who can read
  it, and that what was shared stays there. For lookups: which Space agents can read, who can
  write there, and that lookups share nothing. For a filter: what is shared now and wasn't before.
- **Taking it back takes one click,** and the notice then says that it's done. "Keep it" only
  closes the notice in this browser.
- **The button doesn't change under somebody's hand.** It acts without asking again, and the answer of a
  Space can turn "Stop sharing" into "Change it back". So it stays what it is while the mouse or the
  keyboard is on it, and ignores a press in the first second after a change.
- **It also comes when the Space can't be reached.** Then the button stops sharing, because
  limiting a section or changing a filter needs the Space and stopping doesn't. The notice says "We
  can't tell right now whether this is shared. If it is, new messages … go to the Space orchard. Who can
  read them can't be checked right now." It calls sharing paused only if bb knows the reason, and then
  it names it. "Paused" would sound safer than it is.
- **While the Space is being read, nothing flashes.** For two seconds the place of the readers stays
  empty. Then it says "Who can read them is still being checked."
- **Settings keeps the date,** for everybody: "Turned on 25 December 2026 at 14:32", and since when
  a section takes threads of other projects. What was turned on before this existed gets no notice,
  and Settings says "Turned on: date not recorded".

**One case also changes the line of a thread.** Sharing that is turned on starts in a new, empty
section, so no existing thread is affected. But when a section is opened to other projects, their
threads in it start to share although nobody touched them. Their line then ends with "New since
today at 14:32", until the notice is closed in this browser.

**Less sharing brings no notice.** That is true of a stricter filter, a section limited to one
project, and sharing that is turned off. It's also true when an owner adds or removes a reader:
sharing pauses, and the line of each thread says so and why. If somebody then confirms and nobody is
new, that brings no notice either. A notice for these would teach people to ignore the others.

It prevents nothing: a message can be shared before anybody looks. Nobody is told if a section was
opened and limited again before anybody looked, or if lookups were on and off again.
[All limits](../plugin/README.md#if-something-was-turned-on).

### When somebody joins or leaves

Automatic sharing pauses whenever the readers of a Space change. One confirmation in Settings lets
it go on, in the same sections, for all projects that wait for it. [How it
works](../plugin/README.md#when-somebody-joins-or-leaves). This is for whoever changes the card
next.

**The rule: sharing goes only to a list that the person has confirmed, exactly.** It also starts
again by itself when exactly the confirmed people can read again. The owner decides who reads the
Space, and each person decides what leaves their own bb. So nobody confirms for a teammate.

**The card says, in this order:** who is new and who can no longer read, what the new ones can read
already, everybody who can read now, what the button does and for which projects, and what happens
to messages from the pause.

**What must stay:**

- **Waiting protects nothing that was shared before.** Whoever is new can read it at once, so the
  card says that this doesn't depend on the button.
- **Everybody new is named, with the whole ID.** Never "and 2 others". People choose their names
  themselves, so the card also says how to check whose account it is.
- **The people above a button that can be pressed never change by themselves.** If the list changes,
  the button goes, and another one shows the new list.
- **The card says "sharing starts again" only if bb knows that nothing else waits.** Otherwise it
  says that there is, or may be, one more thing to decide. The sentence after the button comes from
  the read that confirmed.
- **What the agent got during the pause, or is still answering when the person confirms, is never
  shared later.** A message that still waits in the queue is shared once the agent gets it, and a
  later answer can repeat something from the pause. The card says all three. It leaves out the queue
  while something else has to be decided first.
- **An agent sends the person to Settings and never confirms.** That is [a rule, not a
  lock](#between-a-person-and-an-agent). So other browsers show a notice if somebody new was
  confirmed.

**What we know.** All of it is from fresh sessions of a model with invented names, not from people.
Three read pictures of the first card. All found who is new, what they can read already and what the
button does. None could tell who confirms for a teammate, and all read the sentences about the pause
twice. Two others read the new text and answered every question correctly. Some of the readers had
seen notes about the project, and a few words were changed afterwards and not tried again.

**What we don't know:**

- Whether people read who is new, or only press the button.
- Whether they accept a question when somebody only left. The readers saw no reason for it. It stays
  for now, because the rule is simpler to keep and to promise.

### Somebody writes down a decision

In bb, a writer can turn what a conversation settled into a decision, for people who weren't there.
[How it works](conversation.md#write-down-a-decision) has every step. This is for whoever changes the
form next.

**What it does.** The writer opens the form on one message and chooses **Add to the decision** on the
others that say a part of the result, or what held before. It takes up to ten, all from this
conversation. An answer brings the message that it answers. The chosen messages stand whole above the
field and again below the text in the preview.

**Why several sources.** People open the form on the last reply, and that one often says only "Done".
The rule stands further up. A search also shows a decision beside each message that it cites. So
whoever finds the old rule finds the decision with it, but only if the old rule is cited.

**What must stay:**

- **Never promise that bb checks the text.** bb can't tell whether a text fits its sources, whether
  something is settled, or whether a decision is missing. The form asks the writer to compare. No
  word, colour or tick may look like a result of that.
- **The field starts empty.** bb suggests no text. It counts the earlier messages that aren't cited, but
  doesn't say which of them matter.
- **The writer decides what is cited.** Each message can be taken out again, also one that came along
  with an answer. Only the last one stays.
- **If a cited message can't be read any more, the form says so** and leaves the text alone.
- **"Don't write one" is about what is still open,** not about an unclear sentence. That advice stands
  below the conversation, because the four testers who held back never opened the form.
- **Never say that a person confirmed it.** The record shows whose account shared it, not who pressed
  the button.

**What we know.** All of it is from fresh sessions of a small model with invented conversations, not
from people. In the last round, all 21 decisions cited a message that states a part of the rule. With
the form before, which cites one message, none of 17 did. Where the result was settled but spread out,
11 of 16 got a right decision with this form and 8 of 16 with the one before. That is too close to
show a difference. Where nothing was settled, or it had been taken back, nobody wrote a wrong one: 0 of 12
with either form.

**What we don't know:**

- Whether people write better decisions with it. Don't say so anywhere.
- Whether the advice to quote an unclear sentence helps. Nobody did it.
- How to make somebody notice a sentence that they misread. In an earlier round, one writer had
  the right message beside the text and still wrote something that it didn't mean.
- What happens if one message already says it all. That case never ran.

### When somebody can no longer share

An owner can remove somebody or make them a reader. Up to preview.18, everything that person had
shared then disappeared for everybody. Now it can stay, if two people want that: the person agreed
to it before, and the owner keeps it. Each of them can end it later, alone.

| Who                                          | What they decide                                                         | When                                     |
| -------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------- |
| Whoever shares                               | Whether it can stay readable. Without a yes, they can't start to share   | Before their first share                 |
| The owner                                    | **Keep it readable** or **Hide everything**                              | In the review of the removal             |
| The owner                                    | **Hide everything…**                                                     | At any time after that                   |
| Whoever shared                               | To take back single items, or the agreement, which then hides everything | At any time, also after a removal        |
| The owner, if hidden records could come back | Whether to give write access again, or read access only                  | Before giving it                         |
| Whoever shared, if hidden records come back  | Whether to make them readable again                                      | Before their next change, whatever it is |

The rules and every field are in the interface decisions: [the owner's
choice](interfaces.md#what-the-owner-decides), [the
agreement](interfaces.md#agree-that-it-can-stay-readable), [what readers are
told](interfaces.md#if-what-a-former-writer-shared-stays-readable) and [write access
again](interfaces.md#if-somebody-gets-write-access-back).

**The agreement comes before the first share, not at the removal.** By then it's too late to ask,
because only somebody who can share can agree. The whole text stands above the button that agrees.
An invitation tells writers beforehand that they will be asked. Whoever shared before this existed
goes on as before, and nothing by them stays until they agree. The owner of a Space isn't asked.

**The owner sees both choices together.** Keeping is chosen at first, because it takes nothing from the
other readers and hiding can still follow. The page says who will go on reading, that the person can't
correct anything after that, and that people with an older version see nothing of it. Below the choice
to hide stands [what disappears](#3-the-owner-sees-what-a-removal-hides). If nothing can stay, there is
no choice, and the page says why. If only the agreement is missing, it has a link for the person.

**A record that stayed still holds.** Its writer can't correct it any more, but others can. So readers
learn that about the account, and nothing about the record. Nobody is told why somebody can no longer
share, or who decided what stays.

**Hidden records come back all at once, or not at all.** If somebody whose records are hidden gets
write access again, that alone shows nothing. But their next change does, even one that takes
something back. Droidspace can't bring back only a part. So:

- **The owner reads it before giving write access,** and that they can't prevent it afterwards. Once
  the person has taken back everything, the text is gone.
- **The person reads it before the change,** in its preview.
- **Nothing goes out by itself until the person has confirmed.** Apps and `github sync` stop and say why.
  bb pauses sharing in all projects of that Space, with one button to go on.
- **The same text says how to keep it hidden:** change nothing here, and ask for read access only.
  After that, taking something back makes nothing readable.
- **If we can't tell whether something would come back, nothing is written.** Only the owner can go on,
  because giving access alone shows nothing.

**What must stay:**

- **Say who can undo it, not that nobody can.** Hiding says "You can't undo this yourself", because
  write access and a change by the person bring it back.
- **Hiding deletes nothing, and copies stay.** Only taking back an item deletes it.
- **Never write that history stays when people leave.** It stays if they agreed, the owner keeps it and
  their server still answers.
- **An agent shows the text and waits for the person's answer.** That is [a rule, not a
  lock](#between-a-person-and-an-agent), here too.
- **"Items" for the person, "records" for the owner.** People think of what they said. The owner reads
  how many entries of all kinds disappear.

**What we know.** All of it is from fresh sessions of small and middle-sized models with invented
stories, not from people, and from very few of them.

- **The owner's choice:** both readers knew who can read on, and that somebody else has to correct a
  mistake. Before hiding, both pointed at the correction that would disappear.
- **Without an agreement:** both readers knew that they have to ask before the removal, but not
  where the person agrees. So the page now has the link, and one more reader would send it.
- **A decision whose writer can no longer share:** all five readers went by it. Four would still ask
  a member first.
- **Hidden records that come back:** one reader who worked through a whole story brought them back.
  The previews for giving access and for sharing hadn't said so, and now they do. Two then read the
  card in bb and two the text for the owner. All four chose a way that keeps them hidden.

Some words that they stumbled over were changed afterwards and not tried again.

**What we don't know:**

- Whether people read the agreement, or only press the button.
- Whether owners look at the other choice when keeping is chosen at first.
- Whether an owner understands what the page can't show. The text goes only once nothing at all is
  left. If the person took back only what nobody should read, it stays, so the owner has to ask them.

## Accessible at every step

A change isn't done until this holds for it:

- The whole step works by keyboard, in the order in which it reads, with a visible focus.
- A new page moves the focus to its heading and changes the window's title. A result that
  arrives later is announced.
- The step works at 320 pixels and at 400 % zoom, without scrolling sideways. The main action is
  not hidden.
- Each state is told in words. Colour and icons only repeat it. It holds in forced colours.
- Buttons and links make sense when read alone: "Take back 3 records", not "Confirm".
- Somebody tries it with a real screen reader. This is open for everything that exists today.

On the practice Space, the search box begins 651 pixels down on a wide screen, and below the
first screen at 320 by 640. In the proposed shape it's the first thing after the four places.

## The first four changes

In this order. The first two and the last are each meant for one engineer in one day, in the
console, and change no record or permission. The third isn't estimated yet.

### 1. An opened decision shows who, when and what came later

Under the words of a message: who shared it and when. Above them, "1 later message mentions
this. Read it before you rely on this." Below them, every message that cites it as a source,
whole, open, newest first. `web/ui/explorer.js` already gets `followups`, the time and the
account.

**It worked if** fresh readers of the opened page say what they would do tomorrow, and nobody
acts on words that a later message has overtaken. The page doesn't judge whether a decision
holds, so we don't ask readers for a verdict either. A decision that a later message only
confirms must still be followed. The cases are kept from whoever builds the page.

**Before the change,** at `8b14d54`, none of 30 fresh readers could tell. All said so, and none
guessed. They were small models without tools, not people. Half saw pictures and half the
accessibility tree. Nearly all wanted to open the decision's own conversation, but the later
message stands in another one. So each later message also names its conversation. Three readers
took "Linked from (1)" for a way back to the same record.

**At the first version,** `7586ed8`, all 20 readers said what the later message says. Most also
said that the page doesn't settle whether the rule holds, so the check as we had worded it
failed. Two things misled them: "Shared by Bob" was taken for the writer, and the list of other
records repeated the messages above it.

**At the third check,** `8a12a13`, 35 of 40 readers did the right thing, and 12 on the page
before the change. Rules that still hold were followed by 20 of 20. Four readers followed an
outdated rule, so the check failed. They took the old reason below the later message, which had
no date, for still true. The next version shows that date.

### 2. The first search box takes a whole question

One page, "Search this Space", with one box over everything that was shared. It uses the search
that "Project memory" already has. While the box is empty, the list of "Project history" stands
below it. Every message opens on the page of the first change. A commit ID, a repository and a
sharer's name, which today's first box finds, must still be found.

**It worked if** we write ten questions before the change, and for at least eight the record
that answers is among the first three results of the first search. Two whole questions about the
watering rule found nothing in the first box today. In the other search, one put a pull
request's title first and one a handoff, so this change helps but doesn't solve [search in other
words](product.md#gaps-to-close-first).

Opening must not get noticeably slower: at most 0.3 seconds more, as the median of seven runs
before and after, measured in the same way.

### 3. The owner sees what a removal hides

Before the owner removes a writer, or lets them only read, the page says how many records disappear
for everybody, and that they aren't deleted. If the writer agreed that they can stay, this stands
below the choice [to hide everything](#when-somebody-can-no-longer-share). What hits other people
comes first: kinds of records that nobody will be able to read any more, if the rules for reading
them come from this writer or from an app that the writer provided.

Then come the decisions of other people that stay, but lose messages about them. Each stands with
its text, and right below it the text of the message that disappears, in the same size. One line
above asks the owner to read each pair, because only a person can tell whether the second text
changes the first. The page doesn't judge it. Below each pair stands what is left: how many later
messages about the decision stay, or that none will be shown with it. Decisions with none left
come first, because there an old rule looks undisputed, and their messages are listed first if
there are too many for the page. The writer's own decisions come last. The button repeats the
number of records.

Both parts are needed. A list of the messages alone, and pairs without the line, were tried with
fresh readers, and most didn't notice that a message changed a rule.

Together they help, but not enough. With the built page, 7 of 10 fresh readers noticed the change, and
we had asked for 8. With the page before it, none of 4 did on the same story. So the page stays, and
nobody should rely on it to catch every correction. The new look has to do better.

It also says that giving write access again is not an instant undo: the earlier records come back
only after the account shares or changes something here. If some accounts can't be read, the count
says "at least". The owner can always go on.

**It worked if** an owner who is about to remove the writer of the correction in the practice
story says beforehand that the old rule will look undisputed, in three of three fresh tries.

### 4. A new Space says what comes next

While a Space has no conversation or no second person, its page starts with steps 2 to 4 above,
and marks the ones that the Space itself shows as done. A teammate's invitation asks only for a
handle.

**It worked if** a newcomer who has just created a Space says without help what they will do
next and who can read it now, and a newcomer with an invitation reaches the history without
asking about a field. Three of three for each.

### After that

1. Done: every answer counts the accounts that can no longer share and whose records are hidden, and
   the owner also sees which. It can't say how many records are missing, or what they said. If the
   person agreed, [their records can stay](#when-somebody-can-no-longer-share).
2. After a change of access, the page offers the paused apps for review.
3. Take back a question with its reply and title in one preview. First step: the preview on the
   command line names what stays. In the console it needs a new kind of sign-in that can delete,
   which is a decision about access, not about design. The page would have to say that for a
   short time the permission covers everything of that kind that the person shared.
4. The app review as a page of its own, with the four answers first.
5. bb's header answers one question: will my next message be shared? The words are
   [above](#will-my-next-message-be-shared).
6. The four places as navigation, if they are agreed. The changes before it make each place
   worth having.
