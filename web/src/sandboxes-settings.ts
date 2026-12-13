// Org settings › Sandboxes (`#org/sandboxes`) — the views: the org's profiles and its two rules, and the profile
// editor that opens over the tab. Pure: props in, markup out (the controller is web/src/sandboxes-actions.ts; the
// routes `GET /sandbox-settings`, `PUT /sandbox-settings/rules`, `PUT|DELETE /sandbox-profiles/:key`).
//
// Anyone in the org can READ the tab (an agent's person should know what `profile: "api"` boots); only an admin or an
// owner can change it — the server checks again (`hasRole(ctx, "admin")`). A profile's env values are plain text,
// shown to everyone here: the form says so, and secrets are a later step.
import type { PersonSummary } from "@shared/people";
import { SANDBOX_NAME_HINT, type SandboxProfileView, type SandboxSettingsPage, type SandboxSize } from "@shared/sandboxes-core";
import { esc, attr, surface } from "./ui";
import { kindMark } from "./marks";
import { segmented } from "./segmented";
import { dropdown, type DropdownProps, type DropdownUi } from "./dropdown";
import { O_FIELD, O_HEAD, O_HELP, O_LABEL, accentBtn, dangerLink, goLink, orgEmpty, orgHead, quietBtn, tabLead, loadingNote, textField } from "./org-ui";
import { SIZE_WORDS, accessLine, whenOf, type ProfileDraft, type SandboxesUi } from "./sandboxes";

export interface SandboxSettingsProps {
  ui: SandboxesUi;
  role: "owner" | "admin" | "member" | null;
  now: number;
  person(handle: string): PersonSummary | null;
  dd: DropdownUi;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const isAdmin = (p: SandboxSettingsProps): boolean => p.role === "owner" || p.role === "admin";
/** A card's own layout; its look (background, hairline, radius, shadow) is `surface()`'s. */
const CARD = "padding:18px 20px;display:flex;flex-direction:column;gap:10px;min-width:0";
const H3 = "margin:0;font-size:13.5px;font-weight:600;color:var(--fg)";
const P = "margin:0;font-size:12.5px;line-height:1.55;color:var(--fg-55)";
const SMALL = "margin:0;font-size:11.5px;line-height:1.5;color:var(--fg-40)";

/** The draft of a new profile, or of an existing one to edit. */
export function draftOf(p: SandboxProfileView | null, repos: readonly string[]): ProfileDraft {
  if (!p) {
    return {
      isNew: true, key: "", name: "", description: "", repo: repos[0] ?? "", branch: "main", size: "small", image: "", setup: [""], start_cmd: "", port: "",
      env: [], auto_stop: "60", delete_days: "7", saving: false, error: null,
    };
  }
  return {
    isNew: false, key: p.key, name: p.name, description: p.description, repo: p.repo ?? "", branch: p.branch, size: p.size, image: p.image ?? "",
    setup: p.setup.length ? [...p.setup] : [""], start_cmd: p.start_cmd ?? "", port: p.port === null ? "" : String(p.port),
    env: Object.entries(p.env).map(([k, v]) => ({ k, v })), auto_stop: String(p.auto_stop), delete_days: String(p.delete_days), saving: false, error: null,
  };
}

/** The draft as the route's body (`checkSandboxProfile` on the server says what is wrong, in words). */
export function draftBody(d: ProfileDraft) {
  const env: Record<string, string> = {};
  for (const { k, v } of d.env) if (k.trim()) env[k.trim()] = v;
  const n = (s: string) => (s.trim() === "" ? null : Number(s.trim()));
  return {
    name: d.name.trim(), description: d.description.trim(), repo: d.repo || null, branch: d.branch.trim() || "main", size: d.size,
    image: d.image.trim() || null, setup: d.setup.map((x) => x.trim()).filter(Boolean), start_cmd: d.start_cmd.trim() || null,
    port: n(d.port), env, auto_stop: n(d.auto_stop) ?? 60, delete_days: n(d.delete_days) ?? 7,
  };
}

// ── the tab ──────────────────────────────────────────────────────────────────

function lastBoot(p: SandboxProfileView, now: number): string {
  const b = p.boots[0];
  if (!b) return kindMark("Not booted yet", "waiting", 12.5, "No sandbox has been created from this profile.");
  const when = whenOf(b.at, now);
  if (b.boot_state === "failed") return kindMark(`Last boot failed · ${when}`, "bad", 12.5, "A step of the boot failed. Its output is on the sandbox in Monitor › Sandboxes.");
  if (b.boot_state === "booting" || b.boot_state === "pending") return kindMark(`Booting · ${when}`, "waiting", 12.5, "Its boot is still running.");
  return `<span style="font-size:12.5px;font-weight:500;color:var(--fg-70)">Last boot ${esc(when)}</span>`;
}

function profileRow(p: SandboxProfileView, props: SandboxSettingsProps): string {
  const facts = [
    p.repo ? `<span style="font-family:var(--code);color:var(--fg-70)">${esc(p.repo)}</span> @ ${esc(p.branch)}` : "No repository",
    esc(SIZE_WORDS[p.size].label),
    esc(plural(p.setup.length, "setup step")),
    p.start_cmd && p.port ? `opens :${p.port}` : "",
  ].filter(Boolean).join(" · ");
  const by = props.person(p.boots[0]?.by ?? "")?.name ?? p.boots[0]?.by;
  return `<li style="display:flex;align-items:center;flex-wrap:wrap;gap:12px 28px;padding:14px 16px;border-bottom:1px solid var(--border);margin-bottom:-1px">
    <div style="flex:1 1 280px;min-width:0;display:flex;flex-direction:column;gap:5px">
      <div style="display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 10px"><span style="font-size:14px;font-weight:600;letter-spacing:-0.005em">${esc(p.name)}</span><code style="font-family:var(--code);font-size:11.5px;color:var(--fg-40)">profile: "${esc(p.key)}"</code></div>
      ${p.description ? `<span style="font-size:12.5px;line-height:1.5;color:var(--fg-55)">${esc(p.description)}</span>` : ""}
      <span style="font-size:12px;color:var(--fg-40)">${facts}</span>
    </div>
    <div style="flex:0 1 240px;min-width:180px;display:flex;flex-direction:column;gap:4px">
      ${lastBoot(p, props.now)}
      <span style="font-size:11.5px;color:var(--fg-40)">${p.boots.length ? `${esc(plural(p.boots.length, "recent boot"))}${by ? ` · last by ${esc(by)}` : ""}` : `Added ${esc(whenOf(p.created_at, props.now))}`}</span>
    </div>
    ${quietBtn(isAdmin(props) ? "Edit" : "View", "sbxProfileOpen", { arg: p.key, extra: "margin-left:auto", label: `${isAdmin(props) ? "Edit" : "View"} ${p.name}` })}
  </li>`;
}

function rulesCards(page: SandboxSettingsPage, props: SandboxSettingsProps): string {
  const admin = isAdmin(props);
  const lock = !admin || props.ui.rulesBusy;
  const who = segmented({
    id: "sbx-who", ariaLabel: "Who can stop, start or delete a sandbox", act: "sbxRuleAct", value: page.rules.members_act ? "anyone" : "admins", size: "sm", inertOn: true,
    options: [{ value: "anyone", label: "Anyone here", locked: lock }, { value: "admins", label: "Admins and owners", locked: lock }],
  });
  const pub = segmented({
    id: "sbx-pub", ariaLabel: "Public previews", act: "sbxRulePublic", value: page.rules.public_previews ? "on" : "off", size: "sm", inertOn: true,
    options: [{ value: "off", label: "Signed links only", locked: lock }, { value: "on", label: "Agents may make them public", locked: lock }],
  });
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
    <section aria-labelledby="sbx-who-h"${surface(CARD)}>
      <h3 id="sbx-who-h" style="${H3}">Who can stop, start or delete one</h3>
      <div>${who}</div>
      <p style="${P}">${page.rules.members_act
        ? "Everyone in the organization can stop, start or delete any sandbox in Monitor, whoever created it."
        : "Members see every sandbox and what its agent did, but only admins and owners can stop, start or delete one."}</p>
      <p style="${SMALL}">An agent can always stop and delete the organization's sandboxes.</p>
    </section>
    <section aria-labelledby="sbx-pub-h"${surface(CARD)}>
      <h3 id="sbx-pub-h" style="${H3}">Public previews</h3>
      <div>${pub}</div>
      <p style="${P}">${page.rules.public_previews
        ? "Agents may make a sandbox public: its preview links become plain addresses anyone can open, and they don't expire. A public sandbox shows a Public mark in Monitor."
        : "Every preview link an agent hands out is signed and expires. An agent that asks for a public sandbox is told no."}</p>
    </section>
    <section aria-labelledby="sbx-def-h"${surface(CARD)}>
      <h3 id="sbx-def-h" style="${H3}">Without a profile</h3>
      <dl style="margin:0;display:grid;grid-template-columns:90px minmax(0,1fr);gap:9px 12px;font-size:12.5px;line-height:1.45">
        <dt style="color:var(--fg-40)">Machine</dt><dd style="margin:0;color:var(--fg-70)">The runner's default size</dd>
        <dt style="color:var(--fg-40)">Image</dt><dd style="margin:0;color:var(--fg-70)">Debian with Python and Node</dd>
        <dt style="color:var(--fg-40)">Auto-stop</dt><dd style="margin:0;color:var(--fg-70)">After 60 idle minutes</dd>
        <dt style="color:var(--fg-40)">Deleted</dt><dd style="margin:0;color:var(--fg-70)">A week after it stops</dd>
      </dl>
      <p style="${SMALL}">The agent clones and sets it up itself. It can ask for more CPU, memory or disk.</p>
    </section>
    <section aria-labelledby="sbx-sec-h" style="border:1px dashed var(--border-strong);border-radius:10px;padding:18px 20px;display:flex;flex-direction:column;gap:8px;min-width:0">
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px"><h3 id="sbx-sec-h" style="${H3};color:var(--fg-70)">Secrets</h3><span style="font-size:11.5px;color:var(--fg-40)">Coming next</span></div>
      <p style="${P}">Keys a profile needs at boot, like a database URL or an API token. The runner will keep them and put them into the machine; Trov won't store them, and no agent will be able to read them back.</p>
    </section>
  </div>`;
}

export function sandboxSettingsTab(props: SandboxSettingsProps): string {
  const ui = props.ui;
  if (ui.edit) return profileEditor(props, ui.edit);
  const page = ui.settings.data;
  if (!page) {
    if (ui.settings.status === "error") return `<div role="alert" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12.5px;color:var(--fg-55);padding:10px 0">Couldn't load the sandbox settings. Check your connection, then ${quietBtn("Try again", "sbxSettingsReload")}</div>`;
    return loadingNote("sandbox profiles", { rows: 3, trail: 64 });
  }
  const admin = isAdmin(props);
  const used = ui.page.data?.used ?? null;
  const access = page.access.status === "on"
    ? used === null ? (page.access.cap === null ? "No limit on this plan" : `<strong>${page.access.cap}</strong> at a time on this plan`) : accessLine(page.access, used)
    : accessLine(page.access, 0);
  const lead = tabLead(
    `<strong>${page.profiles.length}</strong> ${page.profiles.length === 1 ? "profile" : "profiles"} · ${access}. Agents boot from a profile by its key; what they do after that is in Monitor.`,
    `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">${goLink("Open Sandboxes in Monitor", "goSandboxes")}${admin ? accentBtn("New profile", "sbxProfileNew") : ""}</div>`,
  );
  const list = page.profiles.length
    ? `<div class="cnpy-surface" style="overflow:hidden"><ul style="list-style:none;margin:0;padding:0">${page.profiles.map((p) => profileRow(p, props)).join("")}</ul></div>`
    : orgEmpty("No profiles yet", "A profile is what an agent boots from: a repository and branch, the setup steps, and the command that starts the app. With one, \"spin up an api sandbox\" gives the agent a machine that is ready to use.", admin ? accentBtn("New profile", "sbxProfileNew") : "", 2);
  return `${lead}
    ${orgHead("Profiles", "what an agent asks for by key", page.profiles.length)}
    ${list}
    <p style="${SMALL};margin-top:9px">An agent with no profile gets a plain machine and sets it up itself. <span style="font-family:var(--code)">sandbox_list_profiles</span> shows agents each profile's key, repository, steps and the names of its variables, never their values.</p>
    <div style="margin-top:30px">${orgHead("Rules", admin ? "" : "Only admins and owners change these")}</div>
    ${rulesCards(page, props)}`;
}

// ── the profile editor ───────────────────────────────────────────────────────

const LABEL = (id: string, text: string) => `<label for="${attr(id)}" style="${O_LABEL}">${esc(text)}</label>`;
const input = (o: { id: string; act: string; arg?: string; value: string; mono?: boolean; disabled: boolean; placeholder?: string; width?: string; numeric?: boolean; label?: string }) =>
  `<input id="${attr(o.id)}" data-act="${attr(o.act)}"${o.arg !== undefined ? ` data-arg="${attr(o.arg)}"` : ""} data-field="${attr(o.id)}" value="${attr(o.value)}"${o.placeholder ? ` placeholder="${attr(o.placeholder)}"` : ""}${o.numeric ? ' inputmode="numeric"' : ""}${o.disabled ? " disabled" : ""}${o.label ? ` aria-label="${attr(o.label)}"` : ""} autocomplete="off" autocapitalize="off" spellcheck="false" class="cnpy-input" style="${O_FIELD};${o.width ? `width:${o.width};` : ""}${o.mono ? "font-family:var(--code);font-size:12.5px;" : ""}" />`;
const X_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>`;
const removeBtn = (act: string, arg: string, label: string, disabled: boolean) =>
  `<button type="button" data-act="${attr(act)}" data-arg="${attr(arg)}" aria-label="${attr(label)}"${disabled ? " disabled" : ""} class="cnpy-iconbtn" style="flex:none;width:32px;height:34px;border-radius:8px;border:1px solid var(--border);display:grid;place-items:center;color:var(--fg-55)">${X_ICON}</button>`;
const section = (id: string, title: string, body: string, aside = "") =>
  `<section aria-labelledby="${attr(id)}">
    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:0 0 9px"><h2 id="${attr(id)}" style="${O_HEAD};margin:0">${esc(title)}</h2>${aside ? `<span style="font-size:11.5px;color:var(--fg-40)">${esc(aside)}</span>` : ""}</div>
    <div${surface(`${CARD};gap:16px`)}>${body}</div>
  </section>`;

/** The repository picker's dropdown (its menu is drawn by `sandboxSettingsDropdowns`). */
function repoDropdown(d: ProfileDraft, repos: readonly string[], disabled: boolean): DropdownProps {
  const all = d.repo && !repos.includes(d.repo) ? [d.repo, ...repos] : [...repos];
  return {
    id: "sbx-repo", act: "sbxProfileRepo", value: d.repo, labelledBy: "sbx-repo-l", fill: true, disabled,
    options: [...all.map((r) => ({ value: r, label: r, hint: repos.includes(r) ? undefined : "Not connected in Repositories any more" })), { value: "", label: "No repository", hint: "A plain machine; the setup steps run in the home folder." }],
  };
}

/** The dropdowns of the tab showing (`orgOverlays` / render.ts draws the open one's menu). */
export function sandboxSettingsDropdowns(ui: SandboxesUi): DropdownProps[] {
  if (!ui.edit) return [];
  return [repoDropdown(ui.edit, ui.settings.data?.repos ?? [], false)];
}

function profileEditor(props: SandboxSettingsProps, d: ProfileDraft): string {
  const admin = isAdmin(props);
  const ro = !admin || d.saving;
  const page = props.ui.settings.data;
  const existing = d.isNew ? null : page?.profiles.find((p) => p.key === d.key) ?? null;
  const title = d.isNew ? "New profile" : existing?.name ?? d.name;
  const crumb = `<nav aria-label="Breadcrumb" style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--fg-55);margin:0 0 14px">
    <button type="button" data-act="sbxProfileClose" class="cnpy-mutelink" style="padding:0;font-size:13px;color:var(--fg-55)">Sandboxes</button><span aria-hidden="true" style="color:var(--fg-40)">›</span><span>Profiles</span><span aria-hidden="true" style="color:var(--fg-40)">›</span><span style="color:var(--fg);font-weight:500">${esc(title || "Untitled")}</span>
  </nav>`;
  const summary = d.isNew
    ? "A profile is what an agent boots from by its key. Changes apply to sandboxes created after you save."
    : `<strong>${esc(existing?.name ?? d.name)}</strong> boots ${d.repo ? `<span style="font-family:var(--code);color:var(--fg-70)">${esc(d.repo)}</span>` : "a plain machine"}${d.start_cmd && d.port ? ` and opens :${esc(d.port)}` : ""}. Changes apply to sandboxes created after you save.`;
  const actions = admin
    ? `<div style="display:flex;align-items:center;gap:10px;flex:none">${d.isNew ? "" : dangerLink("Delete profile…", "sbxProfileDelAsk", { disabled: d.saving })}${quietBtn("Cancel", "sbxProfileClose", { disabled: d.saving })}${accentBtn(d.saving ? "Saving…" : "Save", "sbxProfileSave", { disabled: d.saving, busy: d.saving })}</div>`
    : `<div style="flex:none">${quietBtn("Back", "sbxProfileClose")}</div>`;

  const profile = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px 18px">
      ${textField({ id: "sbx-p-name", label: "Name", act: "sbxProfileField", arg: "name", value: d.name, field: "sbx-p-name", placeholder: "API", max: 80, disabled: ro })}
      ${textField({ id: "sbx-p-key", label: "Key", act: "sbxProfileField", arg: "key", value: d.key, field: "sbx-p-key", placeholder: "api", max: 40, disabled: ro || !d.isNew,
        help: d.isNew ? `Agents ask for it by this: ${esc(SANDBOX_NAME_HINT)}. It can't change once saved.` : "Agents ask for it by this. It can't change; a new key is a new profile." })}
    </div>
    <div class="cnpy-org-field">
      ${LABEL("sbx-p-desc", "What it's for")}
      <textarea id="sbx-p-desc" data-act="sbxProfileField" data-arg="description" data-field="sbx-p-desc" rows="2" maxlength="500"${ro ? " disabled" : ""} class="cnpy-input" style="${O_FIELD};height:auto;margin-top:7px;padding:9px 11px;line-height:1.5;resize:vertical">${esc(d.description)}</textarea>
      <div style="${O_HELP}">Agents read this to pick a profile, so say what it's good for.</div>
    </div>`;

  const repos = page?.repos ?? [];
  const source = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px 18px">
      <div class="cnpy-org-field">
        <span id="sbx-repo-l" style="${O_LABEL}">Repository</span>
        <div style="margin-top:7px">${dropdown(repoDropdown(d, repos, ro), props.dd)}</div>
        <div style="${O_HELP}">${repos.length ? `One of the ${plural(repos.length, "repository", "repositories")} connected in Repositories. A private one is cloned with the GitHub App.` : "No repository is connected yet: connect one in Repositories."}</div>
      </div>
      ${textField({ id: "sbx-p-branch", label: "Branch", act: "sbxProfileField", arg: "branch", value: d.branch, field: "sbx-p-branch", placeholder: "main", disabled: ro || !d.repo, help: "An agent can ask for another branch." })}
    </div>
    <div class="cnpy-org-field">
      <span style="${O_LABEL}">Size</span>
      <div style="margin-top:7px">${segmented({
        id: "sbx-size", ariaLabel: "Size", act: "sbxProfileSize", value: d.size, size: "sm", inertOn: true,
        options: (Object.keys(SIZE_WORDS) as SandboxSize[]).map((k) => ({ value: k, label: SIZE_WORDS[k].label, locked: ro })),
      })}</div>
      <div style="${O_HELP};font-variant-numeric:tabular-nums">${esc(SIZE_WORDS[d.size].line)}</div>
    </div>
    <div class="cnpy-org-field" style="max-width:460px">
      ${LABEL("sbx-p-image", "Image")}
      <div style="margin-top:7px">${input({ id: "sbx-p-image", act: "sbxProfileField", arg: "image", value: d.image, mono: true, disabled: ro, placeholder: "Debian with Python and Node" })}</div>
      <div style="${O_HELP}">Empty uses the size above. A Daytona snapshot with your dependencies baked in boots faster, and sets its own size.</div>
    </div>`;

  const steps = d.setup.map((cmd, i) => `<li style="display:flex;align-items:center;gap:10px">
      <span style="width:16px;flex:none;text-align:right;font-size:12px;color:var(--fg-40);font-variant-numeric:tabular-nums">${i + 1}</span>
      ${input({ id: `sbx-step-${i}`, act: "sbxStep", arg: String(i), value: cmd, mono: true, disabled: ro, placeholder: i === 0 ? "npm ci" : "", label: `Setup step ${i + 1}` })}
      ${admin ? removeBtn("sbxStepDel", String(i), `Remove step ${i + 1}`, ro) : ""}
    </li>`).join("");
  const boot = `<div class="cnpy-org-field">
      <span style="${O_LABEL}">Setup steps</span>
      <ol style="list-style:none;margin:7px 0 0;padding:0;display:flex;flex-direction:column;gap:6px">${steps}</ol>
      ${admin ? `<div style="margin:8px 0 0 26px">${quietBtn("Add a step", "sbxStepAdd", { disabled: ro || d.setup.length >= 20 })}</div>` : ""}
      <div style="${O_HELP}">They run in the repository's folder, in order. If one fails, the boot stops there, the sandbox stays up, and the agent gets that step's output.</div>
    </div>
    <div style="display:grid;grid-template-columns:minmax(0,3fr) minmax(110px,1fr);gap:16px 18px">
      <div class="cnpy-org-field">${LABEL("sbx-p-start", "Start")}<div style="margin-top:7px">${input({ id: "sbx-p-start", act: "sbxProfileField", arg: "start_cmd", value: d.start_cmd, mono: true, disabled: ro, placeholder: "npm run dev -- --host 0.0.0.0" })}</div><div style="${O_HELP}">Left running in the background. Empty for a machine that only runs commands.</div></div>
      <div class="cnpy-org-field">${LABEL("sbx-p-port", "Port")}<div style="margin-top:7px">${input({ id: "sbx-p-port", act: "sbxProfileField", arg: "port", value: d.port, mono: true, numeric: true, disabled: ro, placeholder: "8000" })}</div><div style="${O_HELP}">Ready when it answers.</div></div>
    </div>`;

  const envRows = d.env.map((e, i) => `<div style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr) ${admin ? "32px" : ""};gap:8px">
      ${input({ id: `sbx-env-k-${i}`, act: "sbxEnvK", arg: String(i), value: e.k, mono: true, disabled: ro, placeholder: "NAME", label: `Variable ${i + 1} name` })}
      ${input({ id: `sbx-env-v-${i}`, act: "sbxEnvV", arg: String(i), value: e.v, mono: true, disabled: ro, placeholder: "value", label: `Variable ${i + 1} value` })}
      ${admin ? removeBtn("sbxEnvDel", String(i), `Remove ${e.k || `variable ${i + 1}`}`, ro) : ""}
    </div>`).join("");
  const env = `${d.env.length ? `<div style="display:flex;flex-direction:column;gap:6px">${envRows}</div>` : `<p style="${P}">No variables.</p>`}
    ${admin ? `<div>${quietBtn("Add a variable", "sbxEnvAdd", { disabled: ro || d.env.length >= 40 })}</div>` : ""}
    <p style="${SMALL}">Plain values: everyone in the organization can read them here. No keys or passwords: secrets are coming next.</p>`;

  const lifetime = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px 18px">
      <div class="cnpy-org-field">${LABEL("sbx-p-stop", "Stop when idle for")}<div style="display:flex;align-items:center;gap:8px;margin-top:7px">${input({ id: "sbx-p-stop", act: "sbxProfileField", arg: "auto_stop", value: d.auto_stop, numeric: true, disabled: ro, width: "80px" })}<span style="font-size:13px;color:var(--fg-55)">minutes</span></div><div style="${O_HELP}">0 never stops it. Opening a preview isn't activity; an agent's tool call is.</div></div>
      <div class="cnpy-org-field">${LABEL("sbx-p-del", "Delete after stopped for")}<div style="display:flex;align-items:center;gap:8px;margin-top:7px">${input({ id: "sbx-p-del", act: "sbxProfileField", arg: "delete_days", value: d.delete_days, numeric: true, disabled: ro, width: "80px" })}<span style="font-size:13px;color:var(--fg-55)">days</span></div><div style="${O_HELP}">1 to 30. Its disk goes with it; Trov keeps the record under Deleted.</div></div>
    </div>`;

  const key = d.key || "key";
  const agentSees = `<section aria-labelledby="sbx-a-h">
      <h2 id="sbx-a-h" style="${O_HEAD};margin:0 0 9px">What an agent asks</h2>
      <div${surface("overflow:hidden")}>
        <div style="padding:12px 14px;border-bottom:1px solid var(--border);font-family:var(--code);font-size:12px;line-height:1.6"><span style="color:var(--accent)">sandbox_create</span><span style="color:var(--fg-55)">({ profile: </span><span style="color:var(--fg)">"${esc(key)}"</span><span style="color:var(--fg-55)"> })</span></div>
        <p style="margin:0;padding:12px 14px;background:var(--bg);font-size:12px;line-height:1.6;color:var(--fg-70)">It gets the sandbox's name and id at once, and <span style="font-family:var(--code)">sandbox_get</span> shows the boot step by step until it reads <span style="font-family:var(--code)">ready</span>. If a step fails, it gets the step and its last lines of output.</p>
      </div>
    </section>`;
  const boots = existing?.boots ?? [];
  const recent = existing ? `<section aria-labelledby="sbx-r-h">
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:0 0 9px"><h2 id="sbx-r-h" style="${O_HEAD};margin:0">Recent boots</h2><span style="font-size:11.5px;color:var(--fg-40)">from Trov's own record</span></div>
      ${boots.length ? `<ul${surface("list-style:none;margin:0;padding:0;overflow:hidden")}>${boots.map((b) => {
        const by = props.person(b.by)?.name ?? b.by;
        const mark = b.boot_state === "failed" ? kindMark("Failed", "bad", 12) : b.boot_state === "booting" || b.boot_state === "pending" ? kindMark("Booting", "waiting", 12) : b.boot_state === "ready" ? kindMark("Ready", "good", 12) : "";
        return `<li style="display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--border);margin-bottom:-1px"><span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px"><span style="font-size:12.5px;font-weight:500;color:var(--fg)">${esc(b.name)} <span style="font-weight:400;color:var(--fg-40)">· ${esc(by)}</span></span>${mark}</span><span style="flex:none;font-size:11.5px;color:var(--fg-40);white-space:nowrap">${esc(whenOf(b.at, props.now))}</span></li>`;
      }).join("")}</ul>` : `<p style="${P}">No sandbox has booted from it yet.</p>`}
    </section>` : "";

  return `${crumb}
    <div class="cnpy-lead"><p class="cnpy-lead-t">${summary}</p>${actions}</div>
    ${d.error ? `<div role="alert" style="font-size:12.5px;line-height:1.5;color:var(--red);margin:-10px 0 16px">${esc(d.error)}</div>` : ""}
    <div style="display:flex;flex-wrap:wrap;align-items:flex-start;gap:20px 24px">
      <div style="flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:22px">
        ${section("sbx-s-p", "Profile", profile)}
        ${section("sbx-s-m", "Source and machine", source)}
        ${section("sbx-s-b", "Boot", boot, "runs in order")}
        ${section("sbx-s-e", "Environment", env)}
        ${section("sbx-s-l", "Lifetime", lifetime)}
      </div>
      <aside style="flex:1 1 300px;min-width:0;display:flex;flex-direction:column;gap:22px">${agentSees}${recent}</aside>
    </div>`;
}
