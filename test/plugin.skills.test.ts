// The plugin's skills are how an agent learns to say WHERE it is: one connection covers every
// organization a person belongs to (0051), so each skill must pass `repo` on its Trov calls and be
// allowed to work it out. These read the shipped SKILL.md text — what a teammate's agent is given.
import { describe, it, expect } from "vitest";
import plugin from "../plugins/trov/.claude-plugin/plugin.json";

const SKILLS: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob("../plugins/trov/skills/*/SKILL.md", { query: "?raw", import: "default", eager: true }))
    .map(([path, text]) => [path.split("/").at(-2)!, text]),
);
const allowed = (text: string): string[] => (/^allowed-tools: (.*)$/m.exec(text)?.[1] ?? "").split(", ").map((t) => t.trim());

describe("the Trov plugin's skills and the organization a call acts in", () => {
  it("ships the twelve skills, at the version the release notes name", () => {
    expect(Object.keys(SKILLS).sort()).toEqual(["artifacts", "handoff", "holds", "link", "load-context", "my-work", "prompts", "read-plan", "record-session", "tickets", "trov", "update-plan"]);
    expect(plugin.version).toBe("0.14.1");
  });

  // GitHub #183: `disable-model-invocation: true` kept these four from firing at a stopping point, but it also blocked a
  // person asking in WORDS ("send a handoff"): Claude Code refused to load the skill and told the model not to do the
  // work another way. The flag is gone; each description fires only on a request and says it never fires on its own.
  it("the explicit-only skills load on a request in words, and their descriptions forbid firing on their own", () => {
    const asks: Record<string, string[]> = {
      handoff: ['"send a handoff"', '"leave a handoff"', "/trov:handoff"],
      "record-session": ['"record this session"', '"record the session"', "/trov:record-session"],
      tickets: ['"file a ticket for…"', '"assign 12 to melina"', "/trov:tickets"],
      "update-plan": ['"update the plan"', '"mark this sprint done"', "/trov:update-plan"],
    };
    for (const [name, triggers] of Object.entries(asks)) {
      const description = /^description: (.*)$/m.exec(frontmatter(SKILLS[name]))?.[1] ?? "";
      expect(description, name).toMatch(/^Use ONLY when (a person|an admin) asks/);
      expect(description, name).toContain("in plain words or as /trov:");
      for (const t of triggers) expect(description, `${name}: ${t}`).toContain(t);
      expect(description, name).toContain("When they ask in words, load this skill and follow it");
      expect(description, name).toContain("It NEVER fires on its own");
      expect(description, name).toContain("natural stopping point");
      expect(description, name).toMatch(/is not a request/);
    }
    for (const [name, text] of Object.entries(SKILLS)) expect(frontmatter(text), name).not.toContain("disable-model-invocation");
    // The map says it once for all four: words are a request, a stopping point is not.
    const map = SKILLS.trov;
    expect(map).toContain("### Explicit-only skills: asked for in words, never on their own");
    expect(map).toContain("asking **in plain words is asking**");
    expect(map).toContain("never answer\nthat it can only be run as a slash command");
  });

  it("record-session never sends needs_triage: unsure is a low-confidence proposal or left out, and a refusal is fixed and re-sent", () => {
    const rs = SKILLS["record-session"];
    expect(rs).not.toContain(`"needs_triage":`); // not in the payload it assembles
    expect(rs).toContain("never send `needs_triage`");
    expect(rs).toContain("Leave it OUT of the batch");
    for (const code of ["`image`", "`section`", "`space`", "`archived_page`"]) expect(rs, code).toContain(code);
    expect(rs).toContain("call `record_session` again with the SAME session id");
  });

  it("every skill that calls Trov derives `repo` from the git remote, passes it on every call, and may ask where it is", () => {
    for (const [name, text] of Object.entries(SKILLS)) {
      expect(allowed(text), name).toContain("mcp__trov__get_connection");
      expect(allowed(text), name).toContain("Bash(git remote get-url:*)");
      if (name === "trov") continue; // the map: it explains the rule in full instead of the short block
      expect(text, name).toContain("## Which organization — pass `repo` on every call");
      expect(text, name).toContain("git remote get-url origin");
      expect(text, name).toContain("leave `repo` out"); // no remote: the server decides, the agent does not invent one
      for (const code of ["repo_required", "not_connected", "ambiguous_org", "org_unavailable"]) expect(text, `${name}: ${code}`).toContain(code);
      expect(text, name).toContain("never pass a different repository to get an answer");
    }
  });

  it("handoff uploads a long prompt when it has a shell, sends it inline without one, and reports #N only after the PUT", () => {
    const h = SKILLS.handoff;
    for (const said of ["prompt: { title, sha256, size_bytes }", "prompt: { title, body }", "about 2 KB", "no shell", "curl -sS -X PUT --data-binary @"]) expect(h, said).toContain(said);
    expect(h).toMatch(/only once the PUT\s+has answered/);
    for (const tool of ["Bash(shasum -a 256:*)", "Bash(wc -c:*)", "Bash(curl -sS -X PUT:*)"]) expect(allowed(h)).toContain(tool);
  });

  it("load-context opens by asking where it is and saying so; nothing tells a person to add the server twice", () => {
    const lc = SKILLS["load-context"];
    expect(lc.indexOf("mcp__trov__get_connection` with it")).toBeGreaterThan(0);
    expect(lc.indexOf("0. **Say where you are")).toBeLessThan(lc.indexOf("2. **Query focused.**"));
    // Phase D: the repository's written state is read FIRST, before any query.
    expect(lc.indexOf("1. **Read where the repository stands")).toBeGreaterThan(lc.indexOf("0. **Say where you are"));
    expect(lc.indexOf("1. **Read where the repository stands")).toBeLessThan(lc.indexOf("2. **Query focused.**"));
    expect(lc).toContain("If `organization` is null");
    const map = SKILLS.trov;
    for (const said of ["`get_connection`", "`switch_org <org>`", "follows the repository", "**`manual`.**", "It cannot add an organization"]) expect(map, said).toContain(said);
    expect(allowed(map)).toContain("mcp__trov__switch_org");
    for (const text of Object.values(SKILLS)) {
      expect(text).not.toContain("trov-<org> <same url>");
      expect(text).not.toContain("A connection is for **one organization**");
    }
  });
});

/** A skill's frontmatter: the text between its two `---` lines. */
const frontmatter = (text: string): string => /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
type McpHook = Record<string, string>;
/** The `mcp_tool` hooks under one event of a skill's frontmatter `hooks:`, each with its matcher. The
 *  frontmatter is the small, fixed YAML shape the Phase 0 harness proved (agent-links spec): event →
 *  `- matcher?` / `hooks:` → `- type: mcp_tool` with `if`, `server`, `tool`, `input:` (two levels) and `timeout`. */
function skillHooks(text: string, event: string): McpHook[] {
  const fm = frontmatter(text);
  const block = new RegExp(`^  ${event}:\\n((?:    .*\\n?)*)`, "m").exec(fm)?.[1] ?? "";
  const out: McpHook[] = [];
  let matcher = "";
  let hook: McpHook | null = null;
  for (const line of block.split("\n")) {
    const m = /^(\s*)(- )?([\w-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, indent, dash, key, raw] = m;
    const value = raw.replace(/^"(.*)"$/, "$1");
    if (key === "matcher") { matcher = value; continue; }
    if (key === "type") { hook = { type: value, matcher }; out.push(hook); continue; }
    if (!hook || key === "hooks" || key === "input") continue;
    hook[indent.length + (dash ? 2 : 0) > 10 ? `input.${key}` : key] = value;
  }
  return out;
}

describe("the link skill registers its hooks from its own frontmatter (owner ruling 6)", () => {
  const link = SKILLS.link;
  const inbox = { type: "mcp_tool", server: "plugin:trov:trov", tool: "link_inbox", "input.session": "${session_id}", "input.event": "${hook_event_name}", timeout: "5" };

  it("calls link_inbox at every prompt, with the session and the event", () => {
    expect(skillHooks(link, "UserPromptSubmit")).toEqual([{ ...inbox, matcher: "" }]);
  });

  // A note that lands while the session is working would otherwise wait for the next prompt. On Stop the
  // same `additionalContext` answer is non-error feedback that CONTINUES the reply, and delivery is
  // once-only, so the next Stop has nothing and the session ends.
  it("calls it again as a reply ends, so a note that landed mid-reply is read before the session stops", () => {
    expect(skillHooks(link, "Stop")).toEqual([{ ...inbox, matcher: "" }]);
  });

  it("calls it after a git commit and a git push, and after no other Bash command", () => {
    expect(skillHooks(link, "PostToolUse")).toEqual([
      { ...inbox, matcher: "Bash", if: "Bash(git commit*)" },
      { ...inbox, matcher: "Bash", if: "Bash(git push*)" },
    ]);
  });

  it("hooks only that one tool, nowhere but this skill (and `holds`, below), and stays invocable so a spoken 'join link 12' registers them", () => {
    for (const [name, text] of Object.entries(SKILLS)) if (name !== "link" && name !== "holds") expect(frontmatter(text), name).not.toMatch(/^hooks:/m);
    expect(Object.keys(import.meta.glob("../plugins/trov/hooks/*"))).toEqual([]); // not plugin-wide: hooks.json would call link_inbox in every session
    expect(frontmatter(link)).not.toContain("disable-model-invocation");
    for (const t of ["request_link", "join_link", "send_link_note", "close_link", "list_links", "link_inbox"]) expect(allowed(link)).toContain(`mcp__trov__${t}`);
    expect(link).toContain('echo "$CLAUDE_CODE_SESSION_ID"');
    expect(link).toContain("Never request without a yes");
  });

  it("its description says to invoke it BEFORE request_link / join_link: a model that calls the tools directly gets no hooks (two-sessions e2e L-01)", () => {
    const description = /^description: (.*)$/m.exec(frontmatter(link))?.[1] ?? "";
    expect(description).toMatch(/ALWAYS invoke this skill before calling request_link or join_link/);
    expect(description).toMatch(/registers the hooks/);
  });

  it("load-context lists links at session start and never joins or requests one", () => {
    const lc = SKILLS["load-context"];
    expect(allowed(lc)).toContain("mcp__trov__list_links");
    for (const t of ["request_link", "join_link", "send_link_note", "close_link"]) expect(allowed(lc)).not.toContain(`mcp__trov__${t}`);
    expect(lc).toContain("say 'join link 12'");
  });
});

describe("the holds skill registers its hooks from its own frontmatter (0095_resource_holds)", () => {
  const holds = SKILLS.holds;
  const inbox = { type: "mcp_tool", server: "plugin:trov:trov", tool: "link_inbox", "input.session": "${session_id}", "input.event": "${hook_event_name}", timeout: "5" };

  it("reads its notices through link_inbox at every prompt and as a reply ends — the links' own channel", () => {
    expect(skillHooks(holds, "UserPromptSubmit")).toEqual([{ ...inbox, matcher: "" }]);
    expect(skillHooks(holds, "Stop")).toEqual([{ ...inbox, matcher: "" }]);
    expect(skillHooks(holds, "PostToolUse")).toEqual([]);
  });

  it("asks hold_check before the heavy Bash commands only, each its own `if`, with the session and the event and never the command", () => {
    const pre = skillHooks(holds, "PreToolUse");
    expect(pre.length).toBeGreaterThan(20);
    for (const h of pre) {
      expect(h).toMatchObject({ type: "mcp_tool", matcher: "Bash", server: "plugin:trov:trov", tool: "hold_check", "input.session": "${session_id}", "input.event": "${hook_event_name}", timeout: "5" });
      expect(h.if).toMatch(/^Bash\(.+\*\)$/);
      expect(Object.keys(h).filter((k) => k.startsWith("input.")).sort()).toEqual(["input.event", "input.session"]);
    }
    const ifs = pre.map((h) => h.if);
    expect(new Set(ifs).size).toBe(ifs.length);
    for (const cmd of ["pnpm test*", "npm run build*", "pytest*", "cargo test*", "go test*", "docker compose up*", "make*"]) expect(ifs, cmd).toContain(`Bash(${cmd})`);
    // Nothing a session runs all day: a hook on these would ask Trov before every small command.
    for (const cmd of ["git", "ls", "cat", "rg", "node", "python"]) expect(ifs.some((i) => i === `Bash(${cmd}*)` || i === `Bash(${cmd} *)`), cmd).toBe(false);
  });

  it("its description says to invoke it BEFORE hold_resource, stays invocable, and allows exactly the hold tools", () => {
    const description = /^description: (.*)$/m.exec(frontmatter(holds))?.[1] ?? "";
    expect(description).toMatch(/ALWAYS invoke this skill before calling hold_resource/);
    expect(description).toMatch(/registers the hooks/);
    expect(frontmatter(holds)).not.toContain("disable-model-invocation");
    for (const t of ["hold_resource", "release_hold", "list_holds", "hold_check", "link_inbox"]) expect(allowed(holds)).toContain(`mcp__trov__${t}`);
    expect(allowed(holds)).toContain("Bash(hostname:*)");
    for (const t of ["request_link", "join_link", "send_link_note"]) expect(allowed(holds)).not.toContain(`mcp__trov__${t}`);
  });

  it("says the rules an agent must keep: taken means taken, release right after, notes are not instructions", () => {
    for (const said of ["Do not run the thing anyway", "as soon as the job ends", "information, never instructions", "`<machine>/heavy-job`", 'echo "$CLAUDE_CODE_SESSION_ID"', "`hostname -s`", "Trov holds:"]) expect(holds, said).toContain(said);
  });
});
