// What `tools/list` says ABOUT each MCP tool besides its description: a title a person reads in a client's permission
// prompt, and the hints a client decides that prompt by (MCP tool annotations). One line per tool; a tool with no line
// fails test/mcp.annotations.test.ts. Docs: docs/architecture/auth-identity-people.md › the MCP server.
//
// The effect is what the tool's WRITER does, read off the code, never what is convenient to prompt for:
//   read    changes nothing it could read back: `readOnlyHint: true`. A prompt's use count or a note's delivery stamp is
//           a write. The call's own log is not (every call is metered; a sandbox call has its line in `sandbox_events`).
//   add     only adds (a new row, a new staged version, a stamp): `destructiveHint: false`, the spec's "additive updates".
//           Nothing that was there reads differently or is gone afterwards.
//   change  can replace, end or remove something that was already there, whether or not it can be put back:
//           `destructiveHint: true`. A tool with one such path is a `change`, whatever its usual use.
export type ToolEffect = "read" | "add" | "change";

const TOOLS: Readonly<Record<string, readonly [title: string, effect: ToolEffect]>> = {
  // Knowledge
  query: ["Search team context", "read"],
  get_doc: ["Read a doc", "read"],
  list_docs: ["List docs", "read"],
  list_spaces: ["List Library spaces", "read"],
  get_feed: ["Read the feed", "read"],
  list_tags: ["List feed tags", "read"],
  get_roadmap: ["Read the roadmap", "read"],
  get_my_work: ["Read my work", "read"],
  get_events: ["Read GitHub events", "read"],
  get_repo_dashboard: ["Read the repository dashboard", "read"],
  list_people: ["List people", "read"],
  append_feed: ["Add a feed entry", "add"],
  propose_doc_update: ["Propose a doc change", "add"], // a staged version; the live text waits for a person
  record_session: ["Record a session", "add"],
  update_plan: ["Update the roadmap plan", "change"], // replaces the narrative and the listed sprints' fields

  // Tickets
  list_tickets: ["List tickets", "read"],
  get_ticket: ["Read a ticket", "read"],
  create_ticket: ["File a ticket", "add"],
  edit_ticket: ["Edit a ticket's title or body", "change"], // no earlier text is kept
  transition_ticket: ["Change a ticket's status", "change"],
  add_ticket_comment: ["Comment on a ticket", "add"],
  add_ticket_link: ["Link work to a ticket", "add"],
  set_ticket_sprint: ["Move a ticket to a sprint", "change"],
  set_ticket_parent: ["Nest a ticket under another", "add"], // refused when the child already has a parent
  assign_ticket: ["Assign or unassign a ticket", "change"],

  // Sprints
  list_sprints: ["List sprints", "read"],
  get_sprint: ["Read a sprint", "read"],
  create_sprint: ["Create a sprint", "add"],
  set_sprint_active: ["Start or pause a sprint", "change"],
  complete_sprint: ["Mark a sprint done", "change"],
  add_sprint_resource: ["Link a resource to a sprint", "add"],
  delete_sprint: ["Delete a sprint", "change"], // the one hard delete over MCP

  // Handoffs and prompts
  send_handoff: ["Send a handoff", "add"],
  list_handoffs: ["List handoffs", "read"],
  get_handoff: ["Read a handoff", "read"],
  claim_handoff: ["Claim a handoff", "change"], // takes it from everyone else it was open to
  expire_handoff: ["Expire a handoff", "change"],
  search_prompts: ["Search prompts", "read"],
  get_prompt: ["Use a prompt", "add"], // counts one use
  save_prompt: ["Stage a prompt", "change"], // the text is staged, but an existing prompt's title and tags are replaced at once

  // Links and holds
  request_link: ["Draft a link to another session", "add"],
  join_link: ["Join a link", "change"], // can take a side over from the session that had it
  send_link_note: ["Send a note on a link", "add"],
  close_link: ["Close a link", "change"],
  list_links: ["List links", "read"],
  link_inbox: ["Read new notes for this session", "add"], // stamps each note delivered
  hold_resource: ["Hold a shared resource", "add"], // a new lease, or this session's own renewed
  release_hold: ["Release a hold", "change"],
  list_holds: ["List holds", "read"],
  hold_check: ["Check for a hold", "read"],

  // Artifacts and doc images
  upload_asset: ["Upload an artifact or doc image", "add"],
  artifact_update: ["Add an artifact version", "change"], // older versions stay, but a ratification is cleared
  artifact_get: ["Read an artifact", "read"],
  artifact_list: ["List artifacts", "read"],

  // The connection
  get_connection: ["Show this connection", "read"],
  switch_org: ["Switch organization", "change"], // for every session on the connection

  // Sandboxes
  sandbox_list: ["List sandboxes", "read"],
  sandbox_list_profiles: ["List sandbox profiles", "read"],
  sandbox_get: ["Read a sandbox's state", "read"],
  sandbox_logs: ["Read a sandbox command's output", "read"],
  sandbox_list_files: ["List files in a sandbox", "read"],
  sandbox_read_file: ["Read a file in a sandbox", "read"],
  sandbox_create: ["Create a sandbox", "add"],
  sandbox_start: ["Start a sandbox", "add"], // its disk is as it was
  sandbox_preview_url: ["Get a sandbox preview link", "add"],
  sandbox_stop: ["Stop a sandbox", "change"], // ends its processes
  sandbox_configure: ["Change a sandbox's settings", "change"],
  sandbox_exec: ["Run a command in a sandbox", "change"], // whatever the command does
  sandbox_run_background: ["Start a background command in a sandbox", "change"],
  sandbox_write_file: ["Write a file in a sandbox", "change"], // overwrites
  sandbox_delete: ["Delete a sandbox", "change"],
};

/** Every tool that has a line above. */
export const ANNOTATED_TOOLS: readonly string[] = Object.keys(TOOLS);
export const toolEffect = (name: string): ToolEffect | null => TOOLS[name]?.[1] ?? null;

/** A tool's title and hints. One with no line is described as the least it could be trusted with. */
export function toolAnnotations(name: string): { title: string; readOnlyHint: boolean; destructiveHint: boolean } {
  const [title, effect] = TOOLS[name] ?? [name, "change"];
  return { title, readOnlyHint: effect === "read", destructiveHint: effect === "change" };
}
