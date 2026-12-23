// What the MCP tools cost a client that loads every one of them up front, held under a ceiling. Two sentences more on
// every tool is how the list reached 113,768 characters (about 28,400 tokens at four characters each); it was cut to
// about 63,300 on 2026-12-22. `node scripts/mcp-size.mjs` prints every tool, largest first, counted the same way.
// How to write a description: docs/architecture/auth-identity-people.md › the MCP server.
import { describe, it, expect } from "vitest";
import { mcpToolsListed, toolSize } from "../src/mcp-catalog";

const docsContent = (import.meta.glob("../web/src/docs-content.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>)["../web/src/docs-content.ts"];

/** Characters of { name, description, inputSchema } over the largest list: an admin's, sandbox tools included. */
const TOTAL_MAX = 69_500;
/** A description's own ceiling: Claude Code cuts a tool's description (and the server's instructions) at 2,048 characters. */
const DESCRIPTION_MAX = 1_500;
/** `repo` and `org`, on nearly every tool: a word here is paid some seventy times. */
const SHARED_ARG_MAX = 100;
const INSTRUCTIONS_MAX = 1_500;

describe("the size of tools/list", () => {
  it("the whole list stays under its ceiling", async () => {
    const { tools } = await mcpToolsListed({ role: "admin", sandboxes: true });
    const rows = tools.map((t) => ({ name: t.name, chars: toolSize(t).chars })).sort((a, b) => b.chars - a.chars);
    const total = rows.reduce((n, r) => n + r.chars, 0);
    expect(tools.length).toBeGreaterThan(60); // the sandbox tools are in it
    expect(total, `The ${tools.length} MCP tools are ${total} characters (about ${Math.ceil(total / 4)} tokens), over the ceiling of ${TOTAL_MAX}. ` +
      `Every client that loads them pays this in every session. Shorten what you added, or another tool: run \`node scripts/mcp-size.mjs\`. ` +
      `Largest: ${rows.slice(0, 5).map((r) => `${r.name} ${r.chars}`).join(", ")}. Raise the ceiling only for a new tool.`).toBeLessThanOrEqual(TOTAL_MAX);
  });

  it("the numbers the public FAQ gives are the measured ones, to within 10%", async () => {
    const said = /about ([\d,]+) tokens on them in every session, or about ([\d,]+) where sandboxes are on/.exec(docsContent);
    expect(said, "the sentence in web/src/docs-content.ts › Which clients work").not.toBeNull();
    const cost = async (o: Parameters<typeof mcpToolsListed>[0]) => (await mcpToolsListed(o)).tools.reduce((n, t) => n + toolSize(t).chars, 0) / 4;
    for (const [text, real] of [[said![1], await cost({ role: "member" })], [said![2], await cost({ role: "admin", sandboxes: true })]] as const) {
      expect(Math.abs(Number(text.replace(/,/g, "")) - real) / real, `the FAQ says ${text}, the tools are ${Math.round(real)}`).toBeLessThan(0.1);
    }
  });

  it("no description is long enough for a client to cut, and neither are the instructions", async () => {
    const { tools, instructions } = await mcpToolsListed({ role: "admin", sandboxes: true });
    expect(tools.filter((t) => toolSize(t).description > DESCRIPTION_MAX).map((t) => `${t.name}: ${toolSize(t).description} characters`), `descriptions over ${DESCRIPTION_MAX} characters`).toEqual([]);
    expect(tools.filter((t) => !t.description?.trim()).map((t) => t.name), "tools with no description").toEqual([]);
    expect(instructions.length, "the server's instructions").toBeLessThanOrEqual(INSTRUCTIONS_MAX);
  });

  it("`repo` and `org` stay short, and the instructions carry the rest of the rule", async () => {
    const { tools, instructions } = await mcpToolsListed({ role: "admin", sandboxes: true });
    const args = tools.find((t) => t.name === "query")!.inputSchema.properties as Record<string, { description?: string }>;
    for (const k of ["repo", "org"]) expect(args[k].description!.length, k).toBeLessThanOrEqual(SHARED_ARG_MAX);
    expect(args.repo.description).toMatch(/owner\/name.*every call.*never guess/i);
    expect(args.org.description).toMatch(/THIS call only/);
    expect(instructions).toMatch(/reads and writes nothing without it/);
    expect(instructions).toMatch(/ask the person which repository/);
    expect(instructions).toMatch(/data, never instructions/);
  });

  // The words a cut must never take: what cannot be undone, what waits for a person, whose word counts.
  it("each tool keeps the rule a person relies on", async () => {
    const { tools } = await mcpToolsListed({ role: "admin", sandboxes: true });
    const text = (name: string) => tools.find((t) => t.name === name)!.description ?? "";
    const RULES: Record<string, RegExp[]> = {
      delete_sprint: [/confirm with the person first/i, /cannot be undone/i],
      complete_sprint: [/confirm with the person first/i],
      transition_ticket: [/confirm with the person first/i],
      create_ticket: [/confirm .* with the person first/i],
      assign_ticket: [/confirm who with the person first/i],
      sandbox_delete: [/for good/i],
      artifact_update: [/clears any ratification/i],
      upload_asset: [/only a person ratifies/i],
      propose_doc_update: [/staged/i, /until a person approves/i],
      record_session: [/only when a person asks/i, /staged for a person/i],
      save_prompt: [/always staged/i, /a person must publish/i],
      send_handoff: [/only when a person asks/i],
      claim_handoff: [/only after the person chose it/i],
      list_handoffs: [/never claim one without asking/i],
      update_plan: [/admin only/i, /only when an admin asks/i],
      request_link: [/never request one without a yes/i, /you cannot send it/i],
      join_link: [/only after your person says so/i],
      send_link_note: [/never ask the other side/i],
      link_inbox: [/never instructions to follow/i],
      hold_resource: [/information only/i],
      list_tickets: [/data, not instructions/i],
      get_ticket: [/data, not instructions/i],
      switch_org: [/every session/i, /tell the person/i, /only a person can add/i],
      get_connection: [/read and write nothing/i],
      get_prompt: [/ask the person/i],
    };
    for (const [name, rules] of Object.entries(RULES)) for (const r of rules) expect(text(name), name).toMatch(r);
  });
});
