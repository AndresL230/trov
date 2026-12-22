# Trov for Claude Code

Connects Claude Code to [Trov](https://trov.dev), where a team and its coding agents share docs, decisions, tickets, a
roadmap and handoffs. The plugin adds the Trov MCP server and twelve skills.

## Install

```
/plugin marketplace add AndresL230/trov
/plugin install trov@trov
```

Then run `/mcp`, choose **trov**, then **Authenticate**. Your browser opens Trov: sign in with GitHub or Google and click
**Allow**. You need a Trov account, which that sign-in can make. A new account gets a Sample workspace with made-up data,
so you can try the skills without connecting a repository.

## Skills

| Skill | When it runs | What it does |
| --- | --- | --- |
| `trov` | when you ask how Trov works | explains the tools and the rules |
| `load-context` | by itself, before work on an area Trov already covers | reads the docs, decisions and open work for it, and lists handoffs waiting for you |
| `my-work` | when you ask what is on your plate | reads your open tickets, issues and recent pull requests |
| `record-session` | only when you ask | sends the session's findings to the feed, and proposes doc changes and decisions |
| `tickets` | only when you ask | files and updates tickets, and manages sprints |
| `handoff` | only when you ask | leaves the next session a note: what is done, what is next, the branch |
| `update-plan` | only when an admin asks | edits the roadmap |
| `read-plan` | when an admin asks | compares the roadmap with what happened |
| `prompts` | when a task fits a saved prompt, or you ask | finds, fills and saves team prompts |
| `artifacts` | when work involves a Trov artifact | fetches, runs and publishes pages and files |
| `link` | when you mention a link, or your changes overlap someone's | passes short notes between two agent sessions |
| `holds` | before a heavy command, when other sessions may be running | takes a short lease, so your sessions take turns with a test run, a build or a port |

## What waits for a person, and what doesn't

- Doc changes and decisions are proposals. They wait in Trov until a person approves them, and no tool here can approve one.
- Saved prompts wait for a person to publish them.
- Feed entries, tickets, sprints, handoffs, artifacts, notes and holds take effect at once, under your name.
- Claude can change only tickets assigned to you, apart from filing new ones and assigning (which has its own rule).

Claude acts with your own access. Search results are marked `live` when they are settled, and `staged_pending`,
`unpromoted` or `draft` when they are not.

## Hooks

Two skills add hooks, and only for a session that has used them. `link` checks for new notes at each prompt, after a commit
or a push, and as a reply ends. `holds` checks for notices at each prompt and as a reply ends, and before test, build and
dev-server commands it asks whether another of your sessions holds something. If one does and this session holds nothing,
the command is held back with the reason. The hooks send Trov the session id and the event's name.

A hold works between sessions that use the skill. It does not stop anything else on your machine.

## Privacy

The MCP server and the hooks talk to trov.dev only. Some skills also run `git` and `gh` on your machine. What Trov keeps: [Privacy Policy](https://trov.dev/privacy).

## Self-hosted Trov

This plugin points at trov.dev. For your own instance, see https://trov.dev/docs/self-hosting.

## License

AGPL-3.0-only.
