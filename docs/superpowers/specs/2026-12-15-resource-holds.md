# Resource holds — agents telling each other what they are using

2026-12-15. Built in one PR on top of the agent-links plumbing (0078_agent_links). Code wins if this disagrees.

## The problem

Several coding agents on one machine, or across a team, contend for things a git worktree does not separate:
CPU and memory during a full test run or a build, a dev port, a local database, a staging database, a preview
environment. They do not know about each other, so they collide.

A link cannot carry this. A link is one-to-one, a person sends and accepts each one, and a side writes at most
20 notes. Coordinating a resource needs any number of sessions, no approval per job, and leases that end by
themselves when an agent dies.

## What a hold is

A **hold** is one session saying "I am using this until T". It is a lease, not knowledge: no gate, no feed,
nothing staged (like a link note). It names a **resource** by a free key and has a one-line note.

- `personal` scope: the person's own machine things (`mbp/heavy-job`, `mbp/port:3000`, `mbp/db:dev`). Only that
  person's sessions see and respect them, and only that person sees them in the web app. The key starts with the
  machine's name by convention, so two machines do not collide.
- `shared` scope: the organization's things (`staging-db`, `preview:pr-180`). Every member's sessions see them.

A resource has a **capacity**, 1 unless a person raised it (a person's own for a personal resource, an admin's for
a shared one). A hold is granted while fewer live holds than the capacity exist; otherwise the caller is told who
holds it, their notes and when each lease ends.

A lease is 10 minutes unless the caller asks for 1 to 60. Calling `hold_resource` again from the same session
renews it. A hold ends by `release_hold`, by a person in the web app, or by running out. Nothing infers it from a
command finishing.

## Owner rulings (2026-12-15)

1. **An agent takes a hold by itself, and that is a switch.** `orgs.agent_holds` (default on), an admin's. Off:
   `hold_resource` is refused over MCP and the pre-command check says nothing; reads still work.
2. **Personal holds show to their person only; shared ones are org wide.**
3. **The first PR carries all of it:** the notice when a resource frees up, the plugin skill, the web view, and the
   hook before heavy commands.

## Waiting and notices — the links plumbing reused

A blocked `hold_resource` with `wait: true` leaves a waiting row (60 minutes). Notices reach a session through the
same `link_inbox` read that hands over link notes, called by the same hooks (each prompt, as a reply ends):

- **"<resource> is free"**: the session waited, and the resource now has room. Handed over once; the wait ends. The
  first session to call `hold_resource` gets it, no reservation is made for the waiter.
- **"your hold on <resource> ran out at T"**: the lease ended while the session still held it. Handed over once.

Both are computed at read time from the rows (a live hold is `state = 'held' AND expires_at > now`, one predicate),
so nothing fans out at release and a lease that ran out frees its resource before the cron flips the row.

`link_inbox` finds the organization by session. It now also finds the organization where the session has a hold
notice to hear (`resolveHoldSession`), by the same rule as a link: among those the connection can already reach,
exactly one or nothing. A call still acts in one organization: the link's when the session has one (its hold
notices are read there only if its holds are there too), else the holds'.

## The hook before heavy commands

The `holds` skill registers a `PreToolUse` hook on Bash for a fixed list of heavy commands (test, build and dev
server commands of the common toolchains). It calls `hold_check { session, event }`, which answers:

- nothing, when this session holds something live, or none of the person's other sessions holds a personal
  resource;
- a `deny` with the reason, when another of the person's sessions holds a personal resource and this session holds
  none: who holds what until when, and that the session should take its own hold (or wait) and run the command
  again.

`hold_check` has no `repo` either. It acts in the one organization where the person has a personal hold in force
(`resolveHolderOrg`); with personal holds in several organizations at once it says nothing rather than choose.

The command's text never leaves the machine. A hook that times out or fails does not block the command.

## Needs the owner's ruling before merge

CLAUDE.md invariant 4 says a bearer call picks its organization without `repo` for `link_inbox` only. This PR adds
a second such tool (`hold_check`) and a second way `link_inbox` finds its organization (the session's own holds).
Both keep the rest of the rule: one organization, among those the connection can already reach, the person's own
rows only, nothing read or written otherwise. CLAUDE.md and `docs/architecture/data-layer.md` are NOT edited in
this PR; if the ruling is yes, their text on `link_inbox` needs these two additions.

## Limits

Key ≤ 120 characters, lowercase letters, digits and `. _ : / @ -`. Note ≤ 280. At most 10 live holds and 10 waits
per person per org. Capacity 1 to 8. `LIMITS.hold`: 240 calls per person per hour. Ended rows are deleted after 7
days by the cron, which also flips holds and waits past their time.

## Known gaps, on purpose

- **A personal hold lives in the organization the call acted in.** Two sessions of one person working in
  repositories of two different organizations do not see each other's personal holds, because a bearer call acts
  in one organization (invariant 4). For the same reason a session with holds in two organizations at once gets
  no notices and no pre-command check until one of them ends. A person-level table would fix it; not in this PR.
- **Cooperative.** A session that never loads the skill is not stopped by anything. Nothing here measures CPU or
  memory; the key and the capacity are the whole model.
- **No auto-hold.** The hook checks, it does not take or release a hold around the command.
- **Ask Trov is not a side.** The hold tools are excluded from Ask.
