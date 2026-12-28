# Droidspace roadmap

A team keeps its project memory in one private Space, stored with its own accounts. Independent apps and agents contribute to the same AT Protocol Space. Anyone on the team can follow the evidence across tools, choose a different reader or build a new one. Droidspace is the first conversation app and the initial manager. The wider ecosystem can take a name later.

The [product brief](product.md) says who this serves and how we accept it. [Delivery status](status.md) records what works, the evidence for it and the open gaps.

## The next demonstration

Two teammates create a Space, connect a real Linear project and GitHub repository, and share agent conversations. A fresh agent with authorized Space access reconstructs a feature without a briefing from either person. It cites the issue, relevant exchanges, decision, review and commit, identifies who said what and flags anything missing or contradicted by later evidence. A human can follow every citation. An unrelated question produces an honest lack of evidence.

Rehearse with fixtures first. Distinguish a successful rehearsal from a live run with team-approved sources. Keep the demonstration repeatable with an ordinary client and document any dependence on local state.

## Work in parallel

- **Make installation turnkey.** From a Space, discover an app, review the operator and capabilities, authorize at the app, choose a narrow scope, preview material and readers, approve and verify the first result. Show progress, last success and actionable failures. Support inspection, pause, upgrade, recovery and disconnect. Keep credentials at the app. Owners choose what the team shares and operators control execution. Use declarative settings that humans and agents can inspect. A new app should need no custom manager UI.
- **Make Linear a working reference app.** Build on the separate single-issue publisher. Add OAuth, project selection, optional comments, incremental updates, restart and reconciliation, and visible health. Confirm edits, removal, repeated delivery and access loss. Exercise an independent GitHub publisher alongside it. Both should run hosted or self-hosted and keep their own release cycles.
- **Make project memory explorable.** Follow one question from discussion to issue, investigation, decision, review and Git history, then back when evidence changes. Start with exact search and pinned source passages. Add an optional feed-backed index for discovery. Test semantic and exact retrieval against the same evidence. Preserve writer, source identity, revisions, links and losses across projections. A search hit is a lead until verified.
- **Prove independent implementation.** Write a portable protocol guide, minimal scaffold and conformance examples. Give a fresh developer or agent only the published interface and fixtures. They should be able to offer, install, report on, search, cite and disconnect a new source without a central registry, core imports or a Droidspace patch. Record every undocumented assumption.

## Build on the shared feed experiment

**Parked since 27 December 2026.** A feed keeps a second copy of the text outside the Space, and nobody has asked for one yet. It would mainly bring Droidspace records into a search that a team already has. Whoever takes this up again starts with [what a feed has to follow](interfaces.md#8-the-passage-lens-is-the-canonical-mapping). The rest of this section is the plan as it was.

A private trial demonstrated member-authorized PDS reads through jetstream-spaces and forward Panproto lenses into message, document and link records, consumed by Diderot. Search over real test messages and restart recovery worked. The source formats for project tools were stand-ins. The trial used polling, one output per input and a single reader's access boundary. Near matches appeared for unrelated queries, and duplicate submissions were visible.

Next, run the real Linear app record shape through that path using synthetic issues. Retrieve a precise comment and trace it to a linked decision and commit. Check revision replacement, deletion, resync, stale cursors with archive recovery, lens changes and duplicate replay. Distinguish repeated events from distinct records containing the same text. Test an unrelated query and a revoked reader. Treat the feed vocabulary as provisional. Keep source records authoritative, indexes rebuildable and Diderot optional. Do not expose a shared reader's entire index to people with different access. Demonstrate authorized retrieval before connecting team data.

## Make every project thread a collaborator

Each thread starts by looking for relevant prior work through Droidspace where authorized. At handoff, leave a compact result, evidence with revision, remaining question and a next action discoverable by a successor. Use existing sharing approval or prepare a handoff for review. Keep a record of what was found through Droidspace, what required bb or Git, and the specific product change that would remove each fallback. No extra sharing is implied by starting work.

The project manager tracks attempts, successful retrievals, verified handoffs and blockers per workstream. The test is a second thread independently finding, citing and improving the first thread's work from the Space without a copied prompt or a bb-only link. Count that only when the successor confirms it. Treat friction as product work.

## Broaden coverage as the evidence supports it

- Expand independent GitHub reviews, discussions and commits, Slack channels and threads, Notion page trees with stable block citations, then community sources such as Discourse, Colibri and Tangled. Extract common tooling from working apps. Keep source-specific parsing outside clients.
- Improve Droidspace's own thread sharing, continuous sync, receipts, recovery, audience visibility and native bb mirrors. Pursue upstream improvements where needed. Extend to Claude Code, Codex, Antigravity and other harnesses. Keep addressed questions, handoffs and replies distinct from permission to execute.
- Keep Git history portable and make links across tools inspectable. Handle reopened issues, stale evidence and competing interpretations explicitly. Allow new lenses and alternate search providers without rewriting the original record.

## Ownership

Project management owns sequencing, dependencies, evidence and this roadmap. Product management owns user outcomes, scope and acceptance scenarios. Technical architecture owns interfaces, implementation, verification and integration. Visual design owns how it looks, and experience design how it works for the person using it, including the words. Marketing owns positioning and what we say outside, within what [delivery status](status.md) can prove. Each can delegate bounded work. Keep progress tied to reproducible results and open gaps, with no calendar commitments.
