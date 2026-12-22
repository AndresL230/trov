// Titles and hints on tools/list (src/mcp-annotations.ts). A client that asks the person before a call that may write
// (ChatGPT, claude.ai) runs the reads without asking and always asks for a destructive one, so a hint must be TRUE: a
// tool marked read-only never writes, a use count or a delivered note included, and one marked not destructive only adds.
import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildTrovMcpServer } from "../src/mcp";
import { ANNOTATED_TOOLS, toolAnnotations, toolEffect } from "../src/mcp-annotations";
import { catalogTenant } from "../src/data/context";
import type { Env } from "../src/env";

/** tools/list for an admin, the sandbox tools included (they are listed only with a SANDBOX binding and the switch on). */
async function listed() {
  const server = buildTrovMcpServer({ SANDBOX: {} } as unknown as Env, catalogTenant("admin"), { origin: "https://example.com", orgSlug: null, sandboxes: true });
  const client = new Client({ name: "t", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
    await server.close();
  }
}
const named = (effect: string) => ANNOTATED_TOOLS.filter((n) => toolEffect(n) === effect).sort();

describe("MCP tool annotations", () => {
  it("every registered tool has a line of its own: a title, and hints that agree", async () => {
    const tools = await listed();
    const names = tools.map((t) => t.name);
    expect(names.filter((n) => toolEffect(n) === null), "tools with no line in src/mcp-annotations.ts").toEqual([]);
    expect(ANNOTATED_TOOLS.filter((n) => !names.includes(n)), "lines for tools nothing registers").toEqual([]);
    for (const t of tools) {
      const want = toolAnnotations(t.name);
      expect(t.title, t.name).toBe(want.title);
      expect(t.annotations, t.name).toEqual(want);
      // A title for a person: words, not the tool's name; short enough for a permission prompt.
      expect(want.title, t.name).toMatch(/^[A-Z][A-Za-z' ]{4,44}$/);
      // The rule of Claude's connector directory: read-only, or destructive where it can change or delete.
      expect(t.annotations!.readOnlyHint && t.annotations!.destructiveHint, t.name).toBe(false);
      expect(t.name.length, t.name).toBeLessThanOrEqual(64);
    }
    expect(new Set(tools.map((t) => t.title)).size).toBe(tools.length);
  });

  // Held by name: moving a tool between these lists is a claim about what its writer does.
  it("the tools that only read", () => {
    expect(named("read")).toEqual([
      "artifact_get", "artifact_list", "get_connection", "get_doc", "get_events", "get_feed", "get_handoff", "get_my_work",
      "get_repo_dashboard", "get_roadmap", "get_sprint", "get_ticket", "hold_check", "list_docs", "list_handoffs", "list_holds",
      "list_links", "list_people", "list_spaces", "list_sprints", "list_tags", "list_tickets", "query", "sandbox_get", "sandbox_list",
      "sandbox_list_files", "sandbox_list_profiles", "sandbox_logs", "sandbox_read_file", "search_prompts",
    ]);
  });
  it("the tools that only add: nothing already there is replaced, ended or removed", () => {
    expect(named("add")).toEqual([
      "add_sprint_resource", "add_ticket_comment", "add_ticket_link", "append_feed", "create_sprint", "create_ticket", "get_prompt",
      "hold_resource", "link_inbox", "propose_doc_update", "record_session", "request_link", "sandbox_create", "sandbox_preview_url",
      "sandbox_start", "send_handoff", "send_link_note", "set_ticket_parent", "upload_asset",
    ]);
  });
  it("everything else says destructive, and so does a tool nobody has classified", () => {
    expect(named("change")).toEqual([
      "artifact_update", "assign_ticket", "claim_handoff", "close_link", "complete_sprint", "delete_sprint", "edit_ticket", "expire_handoff",
      "join_link", "release_hold", "sandbox_configure", "sandbox_delete", "sandbox_exec", "sandbox_run_background", "sandbox_stop",
      "sandbox_write_file", "save_prompt", "set_sprint_active", "set_ticket_sprint", "switch_org", "transition_ticket", "update_plan",
    ]);
    expect(toolAnnotations("a_new_tool")).toEqual({ title: "a_new_tool", readOnlyHint: false, destructiveHint: true });
  });

  it("titles and hints stay a small part of the list a client loads", async () => {
    const tools = await listed();
    const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
    const bare = tools.map(({ title: _t, annotations: _a, ...rest }) => rest);
    expect(bytes(tools) - bytes(bare)).toBeLessThan(170 * tools.length);
  });
});
