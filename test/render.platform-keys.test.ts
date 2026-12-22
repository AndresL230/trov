/**
 * Platform › Instance › Keys (web/src/platform-keys.ts), as the web app draws it:
 *
 *  • a block per group with its state as a mark (Set in Cloudflare, Set here, Incomplete, Not set), never a pill
 *  • a key set in Cloudflare has no field and says it is changed there
 *  • every field is write-only: no `value` attribute in any state; a saved key shows its last 4 characters at most
 *  • Save is off until something is typed; Clear only where something is saved, behind confirmModal
 *  • without TROV_KEK nothing can be saved; the mail group says what NOTIFICATIONS_MODE does
 *  • only on a self-hosted instance's Instance tab
 * Pure: HTML-string assertions over the views.
 */
import { afterEach, describe, expect, it } from "vitest";
import { HOSTED_INSTANCE_CONFIG, setInstanceConfig, type InstanceConfig } from "../web/src/instance";
import { initialPlat, platformDialogs, platformView, type PlatState } from "../web/src/platform";
import { groupState, initialKeysUi, keysDialog, keysSection, type KeysUi } from "../web/src/platform-keys";
import { INSTANCE_KEY_GROUP_SPECS, INSTANCE_KEY_GROUPS, type InstanceKeyDTO, type InstanceKeyName, type InstanceKeySource, type InstanceKeysDTO } from "@shared/instance-keys-core";
import type { InstanceStatus } from "@shared/instance-status-core";

const SELF: InstanceConfig = { ...HOSTED_INSTANCE_CONFIG, selfHosted: true, billing: false, sandboxes: false, legalEntity: null, legalPages: false };
afterEach(() => setInstanceConfig(HOSTED_INSTANCE_CONFIG));

function dto(src: Partial<Record<InstanceKeyName, InstanceKeySource>>, o: Partial<InstanceKeysDTO> = {}, hints: Partial<Record<InstanceKeyName, string>> = {}, rewrap: InstanceKeyName[] = []): InstanceKeysDTO {
  return {
    available: true, mailModeVar: null, write: { allowed: true, blocked: null },
    groups: INSTANCE_KEY_GROUP_SPECS.map((g) => ({
      id: g.id,
      keys: g.keys.map((k): InstanceKeyDTO => {
        const source = src[k.name] ?? "none";
        return { name: k.name, source, hint: source === "stored" ? hints[k.name] ?? "" : "", updated_at: source === "stored" ? "2026-12-20T10:00:00.000Z" : null, updated_by: source === "stored" ? "AnyaL512" : null, rewrap: rewrap.includes(k.name) };
      }),
    })),
    ...o,
  };
}
const ui = (data: InstanceKeysDTO | null, over: Partial<KeysUi> = {}): KeysUi => ({ ...initialKeysUi(), list: { status: data ? "ok" : "loading", data }, ...over });
const groupOf = (html: string, id: string): string => {
  const at = html.indexOf(`data-ikey-group="${id}"`);
  const next = html.indexOf("data-ikey-group=", at + 10);
  return html.slice(at, next === -1 ? undefined : next);
};

describe("the Keys section", () => {
  it("one block per group, each state a mark with a tooltip; never a pill", () => {
    const h = keysSection(ui(dto({
      GITHUB_CLIENT_ID: "env", GITHUB_CLIENT_SECRET: "env",
      ANTHROPIC_API_KEY: "stored",
      GITHUB_APP_ID: "stored",
    })));
    for (const g of INSTANCE_KEY_GROUPS) expect(h).toContain(`data-ikey-group="${g}"`);
    expect(groupOf(h, "github_signin")).toContain("Set in Cloudflare");
    expect(groupOf(h, "github_signin")).toContain('data-ikey-state="env"');
    expect(groupOf(h, "ai")).toContain('data-ikey-state="stored"');
    expect(groupOf(h, "ai")).toContain("Set here");
    expect(groupOf(h, "github_app")).toContain('data-ikey-state="partial"');
    expect(groupOf(h, "google_signin")).toContain('data-ikey-state="none"');
    for (const g of INSTANCE_KEY_GROUPS) expect(groupOf(h, g), g).toContain("data-mtip");
    expect(h).not.toMatch(/text-transform:\s*uppercase/);
    expect(h).not.toContain("●");
  });

  it("a key set in Cloudflare has no field and says where to change it", () => {
    const g = groupOf(keysSection(ui(dto({ GITHUB_CLIENT_ID: "env", GITHUB_CLIENT_SECRET: "env" }))), "github_signin");
    expect(g).not.toContain("data-ikey-input");
    expect(g).toContain("can't be changed here");
    expect(g).not.toContain('data-act="platKeySave"'); // nothing here to save
    expect(g).not.toContain('data-act="platKeyClearArm"');
  });

  it("write-only: no field ever carries a value; a saved key shows its last 4 at most", () => {
    const h = keysSection(ui(dto({ ANTHROPIC_API_KEY: "stored", GITHUB_APP_PRIVATE_KEY: "stored", MAIL_FROM: "stored" }, {}, { ANTHROPIC_API_KEY: "9z9z", MAIL_FROM: "test" }), { typed: { ai: true } }));
    const fields = h.match(/<(input|textarea)\b[^>]*data-ikey-input[^>]*>/g) ?? [];
    expect(fields.length).toBeGreaterThan(5);
    for (const f of fields) expect(f).not.toMatch(/\svalue=/);
    expect(h).toContain("Saved (ends in 9z9z)");
    expect(h).toMatch(/<input[^>]*data-ikey-input="ANTHROPIC_API_KEY"[^>]*type="password"/);
    expect(h).toMatch(/<textarea[^>]*data-ikey-input="GITHUB_APP_PRIVATE_KEY"/);
    expect(h).toMatch(/<input[^>]*data-ikey-input="GITHUB_APP_ID"[^>]*type="text"/);
    expect(groupOf(h, "ai")).toContain("Saved by @AnyaL512 on 2026-12-20");
  });

  it("Save is off until something is typed; Clear only where something is saved", () => {
    const d = dto({ ANTHROPIC_API_KEY: "stored" });
    const idle = keysSection(ui(d));
    expect(groupOf(idle, "ai")).toMatch(/data-act="platKeySave" data-arg="ai"[^>]*disabled/);
    expect(groupOf(idle, "ai")).toContain('data-act="platKeyClearArm"');
    expect(groupOf(idle, "mail")).not.toContain('data-act="platKeyClearArm"');
    const typed = keysSection(ui(d, { typed: { ai: true } }));
    expect(groupOf(typed, "ai")).not.toMatch(/data-act="platKeySave" data-arg="ai"[^>]*disabled/);
    const busy = keysSection(ui(d, { typed: { ai: true }, busy: "ai" }));
    expect(groupOf(busy, "ai")).toContain("Saving…");
  });

  it("a refusal sits under its field, naming the rule", () => {
    const h = keysSection(ui(dto({}), { typed: { ai: true }, error: { group: "ai", field: "ANTHROPIC_API_KEY", message: "API key is not an Anthropic API key (it starts with sk-ant-)." } }));
    expect(groupOf(h, "ai")).toContain('role="alert"');
    expect(groupOf(h, "ai")).toContain("it starts with sk-ant-");
    expect(h).toMatch(/data-ikey-input="ANTHROPIC_API_KEY"[^>]*aria-invalid="true"/);
  });

  it("without TROV_KEK: says so, and every field is off", () => {
    const h = keysSection(ui(dto({}, { available: false })));
    expect(h).toContain("TROV_KEK missing");
    for (const f of h.match(/<(input|textarea)\b[^>]*data-ikey-input[^>]*>/g) ?? []) expect(f).toContain(" disabled");
  });

  it("the mail group says what NOTIFICATIONS_MODE does", () => {
    expect(groupOf(keysSection(ui(dto({}))), "mail")).toContain("Saving a Resend key here turns sending on");
    expect(groupOf(keysSection(ui(dto({}, { mailModeVar: "local" }))), "mail")).toContain("so no mail is sent");
  });

  it("loading and a failed read", () => {
    expect(keysSection(ui(null))).toContain("Loading the keys");
    expect(keysSection(ui(null, { list: { status: "error", data: null } }))).toContain('data-act="platKeysReload"');
  });

  it("Clear asks first, with confirmModal", () => {
    expect(keysDialog(ui(dto({})))).toBe("");
    const m = keysDialog(ui(dto({ GOOGLE_CLIENT_ID: "stored" }), { clearArm: "google_signin" }));
    expect(m).toContain('role="alertdialog"');
    expect(m).toContain("Clear the saved Google sign-in keys?");
    expect(m).toContain('data-act="platKeyClearGo"');
    expect(m).toContain("Keys set in Cloudflare stay as they are.");
  });

  it("a saved key that can't be read: a warn mark, one line to paste it again, no hint, and Clear stays", () => {
    const h = keysSection(ui(dto({ GOOGLE_CLIENT_ID: "unreadable", GOOGLE_CLIENT_SECRET: "unreadable", GITHUB_CLIENT_ID: "env", GITHUB_CLIENT_SECRET: "env" })));
    const g = groupOf(h, "google_signin");
    expect(g).toContain('data-ikey-state="unreadable"');
    expect(g).toMatch(/Can(&#39;|&#x27;|')t be read/);
    expect(g).toContain("data-mtip");
    expect(g).toContain('data-ikey-source="unreadable"');
    expect(g.match(/data-ikey-unreadable/g)?.length).toBe(2);
    expect(g).toContain("Paste it again.");
    expect(g).toContain('data-act="platKeyClearArm"');
    expect(g).not.toContain("ends in");
  });

  it("a superadmin who is not a TROV_ADMINS operator: read-only, one line saying why, no field, Save or Clear", () => {
    const h = keysSection(ui(dto({ ANTHROPIC_API_KEY: "stored", GOOGLE_CLIENT_ID: "unreadable" }, { write: { allowed: false, blocked: "not_operator" } }, { ANTHROPIC_API_KEY: "9z9z" })));
    expect(h).toContain("data-ikeys-readonly");
    expect(h).toContain("TROV_ADMINS");
    expect(h).not.toContain("data-ikey-input");
    expect(h).not.toContain('data-act="platKeySave"');
    expect(h).not.toContain('data-act="platKeyClearArm"');
    expect(groupOf(h, "ai")).toContain("Set here (ends in 9z9z)");
    expect(groupOf(h, "google_signin")).toMatch(/Saved, but can(&#39;|&#x27;|')t be read/);
  });

  it("an operator whose sign-in is older than 15 minutes: told to sign in again, every control off", () => {
    const h = keysSection(ui(dto({ ANTHROPIC_API_KEY: "stored" }, { write: { allowed: false, blocked: "sign_in_again" } }), { typed: { ai: true } }));
    expect(h).toContain("data-ikeys-signin");
    expect(h).toContain("Sign out and sign in again");
    const inputs = h.match(/<(input|textarea) [^>]*data-ikey-input[^>]*>/g) ?? [];
    expect(inputs.length).toBeGreaterThan(0);
    for (const i of inputs) expect(i).toContain(" disabled");
    expect(groupOf(h, "ai")).toMatch(/data-act="platKeySave"[^>]*disabled|disabled[^>]*data-act="platKeySave"/);
  });

  it("keys still under TROV_KEK_PREVIOUS: one line and a Re-encrypt button (operators only)", () => {
    const d = dto({ ANTHROPIC_API_KEY: "stored", RESEND_API_KEY: "stored" }, {}, {}, ["ANTHROPIC_API_KEY", "RESEND_API_KEY"]);
    const h = keysSection(ui(d));
    expect(h).toContain("data-ikeys-rewrap");
    expect(h).toContain("2 saved keys are");
    expect(h).toContain('data-act="platKeysRewrap"');
    const ro = keysSection(ui({ ...d, write: { allowed: false, blocked: "not_operator" } }));
    expect(ro).toContain("data-ikeys-rewrap");
    expect(ro).not.toContain('data-act="platKeysRewrap"');
    expect(keysSection(ui(dto({ ANTHROPIC_API_KEY: "stored" })))).not.toContain("data-ikeys-rewrap");
  });

  it("groupState: an optional key does not hold a group back", () => {
    const mail = INSTANCE_KEY_GROUP_SPECS.find((g) => g.id === "mail")!;
    const keys = dto({ RESEND_API_KEY: "env" }).groups.find((g) => g.id === "mail")!.keys;
    expect(groupState(mail, keys)).toBe("env");
  });
});

describe("where it shows", () => {
  const STATUS: InstanceStatus = {
    origin: { value: "https://trov.acme.test", source: "config", workersDev: false }, signIn: { github: true, google: false },
    signup: { mode: "open", entries: [] }, admins: { count: 0, entries: [] },
    mail: { mode: "local", from: "hello@trov.dev", resendKey: false, supportInbox: null },
    ai: false, githubApp: false, sandboxes: false, cron: { budget: 900, fromVar: false },
    secrets: { cookieSecret: true, kek: true }, sourceRepo: "https://github.com/acme/trov", legalEntity: null,
    sharing: { instance: false, reports: false },
  };
  const plat = (over: Partial<PlatState> = {}): PlatState => ({ ...initialPlat(), superadmin: true, ...over });

  it("self-hosted: under the status rows of Platform › Instance, and its dialog", () => {
    setInstanceConfig(SELF);
    const p = plat({ tab: "instance", instance: { status: "ok", data: STATUS }, keys: ui(dto({ ANTHROPIC_API_KEY: "stored" }), { clearArm: "ai" }) });
    const h = platformView(p);
    expect(h).toContain("data-instance-status");
    expect(h).toContain("data-instance-keys");
    expect(h.indexOf("data-instance-status")).toBeLessThan(h.indexOf("data-instance-keys"));
    expect(platformDialogs(p, "platform")).toContain("Clear the saved Anthropic keys?");
  });
  it("trov.dev: nowhere", () => {
    const p = plat({ tab: "instance", instance: { status: "ok", data: STATUS }, keys: ui(dto({}), { clearArm: "ai" }) });
    expect(platformView(p)).not.toContain("data-instance-keys");
    expect(platformDialogs(p, "platform")).toBe("");
  });
});
