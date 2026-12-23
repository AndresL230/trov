// The last two files of an export: README.txt for the person who opens it, manifest.json for a program. Both say what
// is here, what is not and why, and whether everything that should be here is (docs/architecture/organizations.md › 9.).
import type { ExportJob } from "./build";

/** What an export never holds, in the product's words (the per-table reasons are ./tables.ts). */
export const NOT_INCLUDED: readonly { what: string; why: string }[] = [
  { what: "Other people's private things", why: "their private artifacts, and projects you are not in. You can't open them in Trov either." },
  { what: "Handoffs between two other people", why: "they are not in your Handoffs. The feed says each one was sent." },
  { what: "Ask Trov conversations", why: "each belongs to the person who had it. Export your own from the conversation's menu." },
  { what: "Links between agents, and items waiting in Unplaced", why: "Unplaced items are not part of the record until someone places them; links are messages between two people's agents." },
  { what: "Rejected decisions and deleted prompts and artifacts", why: "they are out of the app too. Rejected versions of a page are in its history." },
  { what: "Passwords, tokens, keys and integration settings", why: "never exported, by anyone." },
  { what: "Email addresses, invitations and email settings", why: "people.json lists what Org settings, Members shows." },
  { what: "GitHub activity, deploys, summaries and suggestions", why: "copied from GitHub or your host, or worked out by Trov from what is here." },
  { what: "Billing", why: "your invoices are at Stripe: Org settings, General, Manage billing." },
];

const FILES: readonly [string, string][] = [
  ["docs/", "every page as Markdown, in its space and under its parent page. docs/index.json lists them, docs/spaces.json lists the spaces. Archived pages are in each space's _archived folder."],
  ["docs-history/", "every version of each page, with who proposed it and what became of it."],
  ["images/", "the images the pages show."],
  ["tickets.json", "tickets with their comments, links, assignees and history."],
  ["tickets.csv", "the same tickets for a spreadsheet, without descriptions and comments. A cell that would run as a formula starts with an apostrophe."],
  ["decisions.json", "decisions, drafts included."],
  ["feed.json", "the feed, newest first."],
  ["roadmap/", "the roadmap as it is now (roadmap.md), every earlier version, and the sprints."],
  ["handoffs.json", "handoffs you sent, handoffs sent to you, and those left for anyone."],
  ["prompts.json", "prompts with every version."],
  ["projects.json", "the projects you can open: details, instructions, members and pins."],
  ["artifacts/", "every artifact you can open, one folder each, one file per version. artifacts/index.json lists them."],
  ["people.json", "the members: handle, name, role."],
  ["tags.json", "the tag list."],
  ["manifest.json", "this page for a program: counts, and what is missing."],
];

/** How many missing files README.txt names; manifest.json names them all. */
const NAMED = 100;

const wrap = (s: string, indent: string, width = 92): string => {
  const out: string[] = [];
  let line = "";
  for (const w of s.split(" ")) {
    if (line && line.length + w.length + 1 > width - indent.length) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  return [...out, line].map((l) => `${indent}${l}`).join("\n");
};

export function readmeOf(job: ExportJob, app: string): string {
  const b = job.budget;
  const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
  const when = `${job.at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const parts: string[] = [
    `${oneLine(job.org.name)}: export from Trov`,
    "",
    `Made ${when} for @${job.ctx.userId}, an owner.`,
    `The organization is at ${app}`,
    "",
    b.complete ? "COMPLETE: everything listed below is here." : "NOT COMPLETE: some of it did not fit or could not be read. See \"What is missing\".",
    "Changes made in Trov while the file was being written may or may not be in it.",
  ];
  if (!b.complete) {
    parts.push("", "WHAT IS MISSING", "");
    if (b.cut.size) {
      parts.push(wrap("The export reached its size limit, so these stop before their end:", ""));
      for (const c of b.cut) parts.push(`  - ${c}`);
      parts.push(wrap(`They are all still in Trov: ${app}. If you need them as files, write to us from Settings, Contact support.`, ""));
    }
    if (b.missing.length) {
      if (b.cut.size) parts.push("");
      parts.push(`${b.missing.length} ${b.missing.length === 1 ? "file is" : "files are"} left out. Open each one in Trov, signed in, to save it:`);
      for (const m of b.missing.slice(0, NAMED)) parts.push(`  - ${m.path}`, `    ${m.what}: ${m.why}`, `    ${m.open}`);
      if (b.missing.length > NAMED) parts.push(`  ...and ${b.missing.length - NAMED} more, all listed in manifest.json.`);
    }
  }
  parts.push("", "WHAT IS HERE", "");
  for (const [file, what] of FILES) if (file !== "images/" || b.counts.images) parts.push(file, wrap(what, "    "));
  parts.push("", "WHAT IS NOT, AND WHY", "");
  for (const n of NOT_INCLUDED) parts.push(n.what, wrap(n.why, "    "));
  parts.push("", wrap("Times are UTC. Tickets and handoffs carry the number they have in Trov. People are named by handle; people.json has their names.", ""), "");
  return parts.join("\n");
}

export function manifestOf(job: ExportJob): string {
  const b = job.budget;
  return `${JSON.stringify({
    format: "trov-export", version: 1,
    organization: job.org, exported_at: job.at.toISOString(), exported_by: job.ctx.userId,
    complete: b.complete, counts: b.counts,
    cut_short: [...b.cut], files_left_out: b.missing, not_included: NOT_INCLUDED,
  }, null, 2)}\n`;
}
