/**
 * Render tests — the email-notification surfaces from Canopy.dc.html:
 * Settings › Email notifications and Maintenance › NOTIFICATIONS (policy /
 * schedule / outbox). Pure functions,
 * mock-fed props, HTML-string assertions (pattern: render.review.test.ts).
 */
import { SENDER_NAME_HELP, senderNamePart, senderNameProblem } from "@shared/sender";
import { describe, it, expect, afterEach } from "vitest";
import { setApiOrg } from "../web/src/api";
import { emailNotificationsSection, notificationsAdminSections, notifDropdowns } from "../web/src/notifications";
import { esc } from "../web/src/ui";
import { STILL_SENT, STILL_SENT_SENTENCE, UNSUBSCRIBE_STOPS } from "@shared/email-unsubscribe";
import css from "../web/src/trov.css?raw";
import { digestsNoticeModal } from "../web/src/render";
import { emailTab } from "../web/src/platform-email";
import mainSrc from "../web/src/main.ts?raw";
import type { PrefsView, PolicyKindView } from "@shared/notifications";
import type { NotificationOutboxRow, NotificationSettingsRow } from "@shared/rows";

const prefs = (over: Partial<PrefsView> = {}): PrefsView => ({
  email: "joel@mossgrove.dev",
  unsubscribed: false,
  kinds: [
    { id: "my_work", label: "My Work", description: "Your merged PRs.", allowedCadences: ["daily", "weekly", "off"], cadence: "weekly", orgDefault: "daily", inherited: false },
    { id: "review_queue", label: "Review queue", description: "Waiting on you.", allowedCadences: ["daily", "off"], cadence: "daily", orgDefault: "daily", inherited: true },
  ],
  onlyWhenNeeded: false,
  stopped: false,
  ...over,
});

describe("digests are opt-in (0099)", () => {
  it("Settings says they are off until picked; stopped by the operator, it says so and keeps the choices on screen", () => {
    const base = { loading: false, error: null, emailEditing: false, emailDraft: "" };
    const on = emailNotificationsSection({ ...base, prefs: prefs() });
    expect(on).toContain("Digests are off until you pick Daily or Weekly.");
    expect(on).not.toContain("data-digests-stopped");
    const off = emailNotificationsSection({ ...base, prefs: prefs({ stopped: true }) });
    expect(off).toContain("data-digests-stopped");
    expect(off).toContain("Your choices are kept.");
  });
  it("the note to people who were here before: two answers, neither destructive, and it closes on Escape without leaving the page", () => {
    const m = digestsNoticeModal();
    expect(m).toContain("Email digests are now off by default");
    expect(m).toContain('data-confirm-tone="neutral"');
    expect(m).toContain('data-confirm-cancel="digestsNoticeClose"');
    expect(m).toContain('data-confirm-act="digestsNoticeSettings"');
  });
  it("Platform › Email: one switch, saying what it stops and what it doesn't", () => {
    const on = emailTab({ status: "ok", data: { digests: true }, busy: false });
    expect(on).toMatch(/data-act="platDigests" role="switch" aria-checked="true"/);
    expect(on).toContain("Invitations and other one-off emails are not affected.");
    expect(emailTab({ status: "ok", data: { digests: false }, busy: false })).toContain("Stopped for everyone, in every organization.");
  });
});

describe("Only when something needs me (Phase E)", () => {
  it("is a switch in Settings › Email notifications, reflecting the person's choice", () => {
    const off = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(off).toContain("Only when something needs me");
    expect(off).toMatch(/data-act="toggleOnlyWhenNeeded"[^>]*aria-checked="false"/);
    const on = emailNotificationsSection({ prefs: prefs({ onlyWhenNeeded: true }), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(on).toMatch(/data-act="toggleOnlyWhenNeeded"[^>]*aria-checked="true"/);
  });

  // Q46 (owner ruling 2026-10-16).
  it("applies to the daily only, and says so; while unsubscribed it stays, dimmed, with the reason — aria-disabled, never hidden", () => {
    const on = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(on).toContain("Send the daily digest only when");
    expect(on).toContain("The weekly always comes.");
    expect(on).not.toContain("data-only-needed-why");
    expect(on).toContain('data-only-needed-row="on"');
    const unsub = emailNotificationsSection({ prefs: prefs({ unsubscribed: true, onlyWhenNeeded: true }), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(unsub).toMatch(/data-only-needed-row="unsubscribed" style="[^"]*opacity:\.45/);
    expect(unsub).toMatch(/<div id="only-needed-why" data-only-needed-why[^>]*>Not in use while you(&#39;|')re unsubscribed from Trov email\.<\/div>|<div id="only-needed-why" data-only-needed-why[^>]*>Not in use while you're unsubscribed from Trov email\.<\/div>/);
    expect(unsub).toMatch(/<button aria-disabled="true" aria-describedby="only-needed-why" data-act="toggleOnlyWhenNeeded"[^>]*aria-checked="true"/);
    expect(unsub).not.toMatch(/data-act="toggleOnlyWhenNeeded"[^>]* disabled[ >]/);
    expect(mainSrc).toContain("if (state.notifPrefs.data?.unsubscribed) return; // dimmed with its reason while unsubscribed");
  });

  it("moves like every switch: its knob slides and its track fades (inline .15s), and both stand still under reduced motion", () => {
    const html = emailNotificationsSection({ prefs: prefs({ onlyWhenNeeded: true }), loading: false, error: null, emailEditing: false, emailDraft: "" });
    const sw = /<button data-act="toggleOnlyWhenNeeded"[^>]*>[\s\S]*?<\/button>/.exec(html)![0];
    expect(sw).toContain("transition:background-color .15s ease,border-color .15s ease");
    expect(sw).toContain("transition:left .15s ease,background .15s ease");
    expect(css).toContain('@media (prefers-reduced-motion: reduce) { button[role="switch"], button[role="switch"] > span { transition:none !important; } }');
  });
});

describe("emailNotificationsSection", () => {
  it("shows the address in view mode with an Edit action, and the edit form when editing", () => {
    const view = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).toContain("joel@mossgrove.dev");
    expect(view).toContain('data-act="emailStartEdit"');
    expect(view).not.toContain('data-act="emailSave"');
    const edit = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: true, emailDraft: "new@x.dev" });
    expect(edit).toContain('data-act="emailSave"');
    expect(edit).toContain('value="new@x.dev"');
    expect(edit).toContain("Save empty to remove the address");
  });

  it("shows the no-address card when the address is null", () => {
    const view = emailNotificationsSection({ prefs: prefs({ email: null }), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).toContain("No email on file");
    expect(view).toContain('data-act="emailSave"');
  });

  it("renders one row per kind with segment buttons from allowedCadences, Org default when inherited, Reset when overridden", () => {
    const view = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).toContain('data-act="setKindCadence" data-arg="my_work:weekly"');
    expect(view).toContain('data-act="setKindCadence" data-arg="review_queue:off"');
    expect(view).not.toContain('data-arg="review_queue:weekly"');
    expect(view).toContain('data-act="resetKind" data-arg="my_work"');
    expect(view.match(/>Org default</g)).toHaveLength(1);
    expect(view).toContain("Kinds turned off org-wide don't appear here at all");
  });

  it("marks the resolved cadence as the active segment", () => {
    const view = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: false, emailDraft: "" });
    // The shared segmented() switch, one per kind (a unique, stable id each).
    expect(view).toContain('data-seg="cadence-my_work"');
    expect(view).toContain('class="cnpy-seg-btn is-on" data-act="setKindCadence" data-arg="my_work:weekly" aria-pressed="true"');
    expect(view).toContain('class="cnpy-seg-btn" data-act="setKindCadence" data-arg="my_work:daily" aria-pressed="false"');
  });

  it("dims the list and checks the switch when unsubscribed", () => {
    const view = emailNotificationsSection({ prefs: prefs({ unsubscribed: true }), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).toContain('aria-checked="true"');
    expect(view).toContain("pointer-events:none");
  });

  it("escapes a hostile address and label", () => {
    const view = emailNotificationsSection({ prefs: prefs({ email: `<img src=x onerror=alert(1)>`, kinds: [{ ...prefs().kinds[0], label: "<b>x</b>" }] }), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).not.toContain("<img src=x");
    expect(view).not.toContain("<b>x</b>");
  });

  it("renders a loading state before prefs arrive", () => {
    expect(emailNotificationsSection({ prefs: null, loading: true, error: null, emailEditing: false, emailDraft: "" })).toContain("Loading");
  });
});

// Phase 5b (§5's Settings bullet): Settings iterates the registry, so the
// "Ticket queue" row costs the SPA nothing — it appears the moment Phase 6
// registers the `ticketq` kind. This pins that: a prefs view carrying the kind
// renders its row with the full Daily / Weekly / Off segment.
describe("emailNotificationsSection — the Ticket queue row (registry-driven)", () => {
  const ticketq = {
    id: "ticketq",
    label: "Ticket queue",
    description: "New and unassigned tickets across the org.",
    allowedCadences: ["daily", "weekly", "off"] as const,
    cadence: "daily" as const,
    orgDefault: "daily" as const,
    inherited: true,
  };

  it("renders a Ticket queue row with Daily/Weekly/Off segments and the Org default marker", () => {
    const view = emailNotificationsSection({
      prefs: prefs({ kinds: [{ ...ticketq, allowedCadences: [...ticketq.allowedCadences] }] }),
      loading: false, error: null, emailEditing: false, emailDraft: "",
    });
    expect(view).toContain("Ticket queue");
    expect(view).toContain("New and unassigned tickets across the org.");
    expect(view).toContain('data-act="setKindCadence" data-arg="ticketq:daily"');
    expect(view).toContain('data-act="setKindCadence" data-arg="ticketq:weekly"');
    expect(view).toContain('data-act="setKindCadence" data-arg="ticketq:off"');
    expect(view).toContain(">Org default<");
    expect(view).not.toContain('data-act="resetKind" data-arg="ticketq"'); // inherited → nothing to reset
  });

  it("is absent from Settings when the org disabled it (the prefs view omits disabled kinds)", () => {
    const view = emailNotificationsSection({ prefs: prefs({ kinds: [] }), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).not.toContain("Ticket queue");
  });
});

describe("emailNotificationsSection — what Unsubscribe stops, and what still arrives", () => {
  it("says it stops every digest, and names exactly the one-off mail that still arrives and why — never \"nothing of any kind\"", () => {
    const view = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).toContain("Unsubscribe from Trov email");
    expect(view).toContain(esc(UNSUBSCRIBE_STOPS));
    expect(view).toContain(esc(STILL_SENT_SENTENCE));
    for (const item of STILL_SENT) expect(view).toContain(esc(item));
    expect(view).not.toMatch(/nothing of any kind/i);
    expect(STILL_SENT_SENTENCE).toBe("Still sent, because each is a one-off about something you or an admin just did: an invitation to join an organization, a test digest you send yourself and word that an organization you were given or paid for is ready.");
  });

  it("no longer links an in-app unsubscribe screen: the email's link opens the Worker's page", () => {
    const view = emailNotificationsSection({ prefs: prefs(), loading: false, error: null, emailEditing: false, emailDraft: "" });
    expect(view).not.toContain("previewUnsub");
    expect(view).toContain("works without signing in");
  });
});

describe("notificationsAdminSections", () => {
  const policy: PolicyKindView[] = [
    { id: "my_work", label: "My Work", description: "d", allowedCadences: ["daily", "weekly", "off"], registryDefault: "daily", enabled: true, default_cadence: "daily", updated_at: null, updated_by: null },
    { id: "review_queue", label: "Review queue", description: "d", allowedCadences: ["daily", "off"], registryDefault: "daily", enabled: false, default_cadence: "daily", updated_at: null, updated_by: null },
  ];
  const settings: NotificationSettingsRow = { org_id: "org_saplinglearn", send_hour: 8, timezone: "America/New_York", from_address: "Trov <c@mail.example>" };
  const outbox: NotificationOutboxRow[] = [
    { idempotency_key: "joel:daily:2026-09-11", user_id: "joel", cadence: "daily", window_id: "2026-09-11", kinds: '["my_work"]', status: "sent", resend_id: "em_1", error: null, created_at: "2026-09-11T12:00:00Z", sent_at: "2026-09-11T12:00:01Z" },
    { idempotency_key: "dev:daily:2026-09-11", user_id: "dev", cadence: "daily", window_id: "2026-09-11", kinds: '["my_work"]', status: "failed", resend_id: null, error: "send: resend 422: mailbox unavailable", created_at: "2026-09-11T12:00:00Z", sent_at: null },
  ];

  it("policy rows carry a switch and a cadence dropdown of the allowed cadences, Off among them, disabled when off", () => {
    const v = notificationsAdminSections({ policy, settings, outbox: [], outboxExpanded: null, fromDraft: null });
    // The lead says the state in one sentence; the section is an eyebrow, like every other.
    expect(v).toContain("<strong>1 of 2</strong> digests offered");
    expect(v).toMatch(/class="cnpy-sechead"><h2[^>]*>Digests<\/h2>/);
    expect(v).toContain('aria-label="My Work: send org-wide"');
    expect(v).toContain('aria-label="My Work: default cadence: Daily"');
    expect(v).toContain('data-act="policyToggle" data-arg="my_work"');
    expect(v).not.toContain("<select");
    const dds = notifDropdowns({ policy, settings });
    const mw = dds.find((d) => d.id === "policy-cad-my_work")!;
    expect(mw).toMatchObject({ act: "policyCadence", arg: "my_work", disabled: false });
    expect(mw.options.map((o) => o.value)).toContain("weekly");
    const rq = dds.find((d) => d.id === "policy-cad-review_queue")!;
    expect(rq.options.map((o) => o.value)).not.toContain("weekly");
    expect(rq.disabled).toBe(true);
    expect(v).toMatch(/id="policy-cad-review_queue"[^>]* disabled/);
  });

  it("schedule shows the current hour, timezone and from address as editable controls", () => {
    const v = notificationsAdminSections({ policy, settings, outbox: [], outboxExpanded: null, fromDraft: null });
    expect(v).toMatch(/<h2[^>]*>Schedule and sender<\/h2>/);
    expect(v).toContain("sent at <strong>08:00</strong> America/New_York as <strong>Trov</strong>");
    expect(v).toMatch(/id="sched-hour"[^>]*aria-labelledby="sched-hour-l sched-hour"><span class="cnpy-dd-v">08:00<\/span>/);
    expect(v).toMatch(/id="sched-tz"[^>]*aria-labelledby="sched-tz-l sched-tz"><span class="cnpy-dd-v">America\/New_York<\/span>/);
    const dds = notifDropdowns({ policy, settings });
    expect(dds.find((d) => d.id === "sched-hour")).toMatchObject({ act: "schedHour", value: "8" });
    expect(dds.find((d) => d.id === "sched-hour")!.options).toHaveLength(24);
    expect(dds.find((d) => d.id === "sched-tz")).toMatchObject({ act: "schedTz", value: "America/New_York" });
    // The sender field takes a NAME only — whatever address is stored, the one shown is the platform's.
    expect(v).toMatch(/<label for="sched-from"[^>]*>Sender name<\/label>/);
    expect(v).toMatch(/<input id="sched-from" data-act="schedFrom"[^>]*maxlength="64"[^>]*value="Trov"/);
    expect(v).not.toContain("c@mail.example");
    expect(v).toContain("Trov &lt;hello@trov.dev&gt;");
    expect(v).toContain("The address is Trov's and can't be changed.");
    expect(v).not.toContain("FROM ADDRESS");
  });

  it("the sender name echoes into the fixed address while typing, and a refused name is said under the field", () => {
    const typing = notificationsAdminSections({ policy, settings, outbox: [], outboxExpanded: null, fromDraft: "Acme Robotics" });
    expect(typing).toContain('value="Acme Robotics"');
    expect(typing).toContain("Acme Robotics &lt;hello@trov.dev&gt;");
    expect(typing).not.toContain("data-sender-error");
    const bad = notificationsAdminSections({ policy, settings, outbox: [], outboxExpanded: null, fromDraft: "Trov Security", fromError: SENDER_NAME_HELP.reserved });
    expect(bad).toMatch(/<input id="sched-from"[^>]*aria-invalid="true"/);
    expect(bad).toMatch(/<div role="alert" data-sender-error[^>]*>A sender name can&#39;t contain &quot;trov&quot; unless it is exactly &quot;Trov&quot;\.<\/div>/);
  });

  it("the sender-name rule is the Worker's own (shared/sender.ts): letters, digits, space and . & ' + _ -, 64 at most, no 'trov' unless exactly Trov", () => {
    for (const ok of ["Trov", "Acme Robotics", "R&D - Team_2", "O'Neil + Co.", "a".repeat(64)]) expect(senderNameProblem(ok), ok).toBeNull();
    expect(senderNameProblem("")).toBe("empty");
    expect(senderNameProblem("a".repeat(65))).toBe("too_long");
    for (const bad of ["Acme <x@y.z>", "Acme, Inc", "Zoë", "a@b", 'Say "hi"', "line\nbreak", "semi;colon"]) expect(senderNameProblem(bad), bad).toBe("characters");
    for (const bad of ["Trov Security", "trov", "T.r.o.v", "The TROV team"]) expect(senderNameProblem(bad), bad).toBe("reserved");
    expect(senderNamePart("Acme Robotics <hello@trov.dev>")).toBe("Acme Robotics");
    expect(senderNamePart("someone@example.com")).toBe("");
    expect(senderNamePart('"Quoted Name" <x@y.z>')).toBe("Quoted Name");
    expect(Object.keys(SENDER_NAME_HELP).sort()).toEqual(["characters", "empty", "reserved", "too_long"]);
  });

  it("outbox lists rows newest first with status; a failed row expands to its error", () => {
    const collapsed = notificationsAdminSections({ policy, settings, outbox, outboxExpanded: null, fromDraft: null });
    expect(collapsed).toMatch(/<h2[^>]*>Outbox<\/h2><span class="cnpy-badge" data-n="2">2<\/span>/);
    // A failure is in the lead (seen without scrolling) and on its row, in words.
    expect(collapsed).toContain("data-outbox-failed");
    expect(collapsed).toContain("1 recent send failed");
    expect(collapsed).toMatch(/data-status="failed">[\s\S]*?>Failed<\/span>/);
    expect(collapsed).toMatch(/data-status="sent">[\s\S]*?>Sent<\/span>/);
    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).toContain('data-act="outboxToggle" data-arg="dev:daily:2026-09-11"');
    expect(collapsed).not.toContain("mailbox unavailable");
    const expanded = notificationsAdminSections({ policy, settings, outbox, outboxExpanded: "dev:daily:2026-09-11", fromDraft: null });
    expect(expanded).toContain("mailbox unavailable");
  });

  it("outbox empty state", () => {
    const v = notificationsAdminSections({ policy, settings, outbox: [], outboxExpanded: null, fromDraft: null });
    expect(v).toContain("No sends yet");
  });
});

describe("Org settings › Notifications — preview + test send controls", () => {
  afterEach(() => setApiOrg(null));
  it("offers preview links for daily, weekly and sample, and test-send buttons for both cadences", () => {
    const sections = () => notificationsAdminSections({ policy: [], settings: { org_id: "org_saplinglearn", send_hour: 8, timezone: "UTC", from_address: "a@b.co" }, outbox: [], outboxExpanded: null, fromDraft: null });
    // The preview is the ORG's digest: its links are under the org on screen, like every request.
    setApiOrg("acme");
    const v = sections();
    expect(v).toContain('href="/api/o/acme/notifications/preview?cadence=daily"');
    expect(v).toContain('href="/api/o/acme/notifications/preview?cadence=weekly"');
    expect(v).toContain('href="/api/o/acme/notifications/preview?sample=index"'); // Phase E: every sample shape
    expect(v).not.toContain('href="/api/notifications/');
    // With no org open the links are inert, never the unprefixed alias.
    setApiOrg(null);
    expect(sections()).not.toContain("/notifications/preview");
    expect(v).toContain('data-act="testSend" data-arg="daily"');
    expect(v).toContain('data-act="testSend" data-arg="weekly"');
  });
});
