# Email notifications

<!-- Moved verbatim out of CLAUDE.md (2026-10-07). This is the detailed reference; CLAUDE.md keeps only what applies to every change. Keep it current when you change the area. A reference to another section ("see Core invariant", "the Repo dashboard section below") now means another file in this folder — see the table at the bottom of CLAUDE.md. -->

## Email notifications — a read-side projection, never a writer (spec: `docs/superpowers/specs/2026-09-11-canopy-email.md`)

Digests are assembled from D1 and sent via Resend; the pipeline never writes to the store (only to its own
`notification_*` tables). Everything lives in `src/notifications/`:

- **Registry in code, not D1** (`registry.ts` + `shared/notifications.ts`): one `NotificationKind` per digest
  section, in the e-mail's order — `my_work` ("Your brief", see The digest's shape), `week_recap` ("This week",
  weekly only), then the queues' ONE line each: `review_queue` ("Review"), `roadmap_plan` ("Sprint"), `ticketq`
  ("Tickets"). A renderer is a **pure read**
  (`render(ctx, userId, window)` → `Section | null` — `ctx` is the org's tenant context; null = nothing to say, dropped). Adding a kind = one entry +
  one renderer; `notification_policy` rows are PER ORG, seeded from the registry: `createOrg` writes one row
  per kind for a new org, and the digest cron tops each org up with any kind it has no row for
  (`ensureNotificationPolicySeeded` in `policy.ts`, called by `runOrgNotifications`: INSERT OR IGNORE, never
  overwrites, memoized per org for the isolate's lifetime). There is no seed at Worker start-up any more.
- **Off by default** (0099_digests_opt_in, owner ruling 2026-12-22): every kind's `defaultCadence` is `off`, and the
  migration set every org's stored default to `off`. Someone gets a digest only by picking a cadence in Settings, or
  because an admin set the org's default after that (a person's own pref still wins). `runDigest` claims no outbox row
  for a person whose run carries no kind, and the pre-warm marks only people whose digest will carry something
  (`digestRecipients(ctx, p, cadence, kind?)`), so an org nobody opted in costs no model call.
- **The operator's switch** (Platform › Email, `GET` / `PUT /api/platform/email`; `src/platform/email.ts`,
  `platform_settings.email_digests`): `off` stops every digest, its retry, the pre-warm and the test send (409), for
  every org, and is audited (`platform.digests.off` / `.on`). Prefs and policies are kept; Settings and Org settings say
  digests are stopped (`stopped`). No row = on. One-off mail never asks it.
- **The note** (`persons.digests_notice`): people who could have been getting digests when 0099 ran are told once, in a
  dialog, that they are off by default (`digests_notice` on `GET /auth/me`; `POST /auth/me/digests-notice/dismiss`). It
  waits while the operator's switch is off. A new person never gets it.
- **Cadences are `daily` / `weekly` / `off` — there is NO immediate tier.** Resolution (`resolve.ts`): user pref
  → policy `default_cadence` → registry default; `policy.enabled = 0` short-circuits to `off` before the user
  layer. A pref must be in the kind's `allowedCadences` (validated at write time).
- **Runs** (`run.ts`): one digest per (person, org). Per eligible user (a MEMBER of the org, an address for THIS
  org's mail — `ORG_ADDRESS`, see **Address** —, `email_unsubscribed = 0`) the outbox row is claimed FIRST by `INSERT OR IGNORE` on `outboxKey`,
  `org:user:cadence:window_id` — a conflict skips the user, so a double fire is harmless. Then render, drop nulls, `skipped` on zero sections, else one message → `sent` (with `resend_id`)
  or `failed` (with the error: `resendDelivery` replaces the provider key with `[redacted]` where it builds the
  message, then the row keeps its first 500 characters — `MAIL_ERROR_CHARS`). `retry.ts` (hourly, on the daily trigger) re-attempts `failed` rows AND `pending`
  rows whose claim — or latest attempt, `attempted_at` (0088) — is older than `PENDING_LEASE_MINUTES` (30): a run
  that died mid-send left them, and the claim key would block the window forever. It takes a row by a
  compare-and-set (status + `attempted_at`), so two retries never send it twice. Every send carries the row's
  idempotency key as Resend's `Idempotency-Key` (kept 24 h by Resend): a retry after a send that DID land is
  answered from the first; a 409 `invalid_idempotent_request` (the key was accepted with another body — the retry
  re-rendered) counts as delivered. Local mode's body insert is `OR IGNORE` for the same reason. Windows (`window.ts`) are computed
  in the org timezone: daily = previous 24h (72h on Monday), weekly = previous 7 days.
- **Cron** (`cron.ts`, `wrangler.toml [triggers]`): two hourly triggers (`0 * * * *` daily candidate,
  `0 * * * SUN,MON` weekly candidate) dispatched by expression in `scheduled()`, gated in code on
  `notification_settings.send_hour` + `timezone` at fire time (static crons cannot read D1 or follow DST). The
  hourly housekeeping `scheduled()` runs beside them (the prunes, the doc-links backfill, the Ask attachment sweep)
  rides the DAILY trigger only: on Sunday and Monday both fire at the same minute, side by side.
- **"Only when something needs me"** (`notification_person_prefs`, 0067; Settings › Email notifications, `PUT
  /prefs { onlyWhenNeeded }`, own row, per org): with it on, `deliverRow` asks `needsMe` (`renderers/my-work.ts`)
  BEFORE rendering — the brief has a Next item (with no brief: an assigned ticket), or a notable or breaking item
  touched their work since their last send (Also's rule) — and marks the row `skipped` otherwise. A queue line alone
  never sends it. It holds back the scheduled DAILY only (owner ruling Q46): the weekly, the admin preview and the
  test send always go (the retry re-asks it for a daily row). While the person is unsubscribed the option stays in
  Settings, dimmed, with its reason ("Not in use while you're unsubscribed from Trov email."; `aria-disabled`, the
  toggle refused), never hidden.
- **The brief pre-warm** (`prewarmDigests`, `cron.ts`; `ai.md` › The router): the repo tick ONE TICK BEFORE the hour
  (`:50`) asks `dueCadence` for the coming hour, per org; for an org whose daily or weekly digest is due then, the
  AI router marks every recipient's `person:<handle>` scope URGENT (it skips the debounce), so the AI pass that
  follows on the same tick can write the brief the digest leads with. Rows only — no model, no mail.
  The same `:50` tick also marks the WEEKLY's "This week" `WEEK_HIGHLIGHTS_LEAD_MS` (3 h) ahead: for an org whose
  weekly is due then, with `week_recap` on and at least one recipient, ONE `digest:week:<YYYY-Www>:<send instant>`
  scope (`weekScopeKey`). Since the pre-warm runs once an hour, that is one mark per org per week; the pass's
  in-flight check and the job's "this week already has highlights" check make a second mark harmless.
- **Delivery gate** (`resend.ts`): `NOTIFICATIONS_MODE` absent/`local` → bodies go to the dev-only
  `notification_outbox_bodies` table and Resend is NEVER called; `resend` requires `RESEND_API_KEY` (a config
  error otherwise, never a silent fallback). A message with an `unsubscribeUrl` (a NOTIFICATION — see Who
  gets what) gets `List-Unsubscribe: <https://…/u/<token>>` and `List-Unsubscribe-Post:
  List-Unsubscribe=One-Click` (`unsubscribeHeaders`): RFC 8058 one-click, the https link ALONE. There is no
  `mailto:` alternative on purpose — nothing reads the sending mailbox for unsubscribe requests, and an
  advertised way out must work by itself. (Re-adding one needs inbound processing or a mailbox runbook.)
- **Unsubscribe** (`unsubscribe.ts`, page `unsubscribe-page.ts`): `/u/<handle.sig>` (HMAC over the handle with
  `COOKIE_SECRET`, namespaced `unsub:`) is the single signed-token exception for mail — handled in
  `src/index.ts` (`handleUnsubscribe`) outside `sessionGate`. The token is the whole authority: it names ONE
  person and can ONLY set their `email_unsubscribed = 1`, whoever is signed in in that browser (a session is
  never read). It is both the footer link and the `List-Unsubscribe` target of every notification.
  - **GET / HEAD changes nothing** — mail scanners and link previews fetch every link. It is a server page
    (no SPA, no sign-in): who the link is for (name, `@handle`, the digest address masked `u•••@domain`),
    what unsubscribing stops and what still arrives (`shared/email-unsubscribe.ts`, the same words as
    Settings), and a button — a form POSTing to `/u/<token>?confirm=1`. Already unsubscribed: says so, no
    button, and points at Settings to turn email back on. Every state links Settings (`/#settings`, behind
    sign-in) for finer control. The page loads NOTHING (system fonts, no script, image or stylesheet);
    headers: CSP `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors
    'none'`, `Referrer-Policy: no-referrer` (the token is in the URL), `Cache-Control: no-store`,
    `X-Robots-Tag: noindex` plus a `robots` meta.
  - **POST `?confirm=1`** (the page's button): sets the flag, then `303` back to `/u/<token>`.
  - **POST without it** is a mail client's RFC 8058 one-click: sets the flag, `200 { ok: true }` (unchanged).
  - A token that does not verify (another key, a session-style seal, a swapped handle, garbage) writes
    nothing: GET is a "This link doesn't work" page (404), either POST is `401`. A genuine token for a handle
    nobody holds any more (renamed since) is the same 404 page. Other methods `405`. A D1 failure is a 503
    (page or `{ error }`), never a 500, logged scrubbed.
  - Prefs and the address survive unsubscribe; Settings › Email notifications' switch turns it back on.
    The in-app `#unsubscribe` screen is gone (it turned the SIGNED-IN person's mail off on arrival, so a
    link to it unsubscribed whoever clicked): the old address now just opens Settings (`web/src/hash.ts`).
  - Known edge: handles are renameable and a freed handle can be taken, so an OLD mail's token names
    whoever holds that handle now. The page shows who it names; the one-click cannot. Binding tokens to
    something stabler than the handle would need a new token format (old links must keep working).
- **HTTP** (`routes.ts`, mounted at `/api/notifications`, session-cookie only, NEVER MCP): `prefs` (GET/PUT,
  own row only), admin-only `policy`, `settings`, `outbox`, `persons/:handle`.
- **Address**: seeded at first sign-in, per provider — GitHub from `GET /user/emails` (primary +
  verified; scope `user:email`), Google from the verified `email` claim on the ID token (unverified
  emails are denied before the fork) — both through `recordSignIn`'s `COALESCE(email, …)` write, which
  never overwrites a user/admin-edited value.
  - **Whose mail it receives** (`persons.email_set_by_org`, 0093_email_provenance; security audit 1203 AUD-T3-03).
    `NULL` = the person's OWN address (a provider seeded it, or they saved it in Settings — `PUT /prefs` always
    sets `NULL`); an org id = that org's admin typed it (`PUT /persons/:handle`); `''` = an admin typed it, of an
    org since deleted (`deleteOrganization` writes it) or unknown (the 0093 backfill, which treats every address
    that is not one of the person's provider-verified ones as admin-set). `ORG_ADDRESS` (`run.ts`) is the ONE
    rule every send reads — the digest run, its retry, the test send, and the `email` Settings shows: the stored
    address when it is the person's own or THIS org's admin typed it; otherwise the person's newest
    provider-verified address (`identities.verified_email`), or none — no mail. So an admin-typed address only
    ever receives that org's mail, whatever orgs the person joins or leaves later. Nothing is deleted: the
    address stays on the row.
  - **The admin write** (`PUT /persons/:handle`): a MEMBER of this org who is in no OTHER org, else 409
    `email_not_yours_to_set`. The person's own Sample workspace is not counted (it sends no digest; counting it
    refused everyone onboarded since 0087). An admin re-saving the person's own address leaves it theirs.
- **Invite email** (`src/notifications/invite.ts`, sent by `mailInvite` in `src/orgs/mail.ts`): one
  transactional message per e-mail invite/resend through `deliveryFor`, as the inviting org; not a kind — no
  cadence, prefs, or window. Outcome lands on the invite's own row: `org_invites.mail_status` / `mail_at` /
  `mail_error` (a self-hosted instance in local mode sends nothing, so it records `failed` with `MAIL_OFF`). No
  `List-Unsubscribe` headers (they are optional on `OutboundMessage` now, omitted for invites). It goes
  whatever the address's flag says, and its footer says why it came ("…invited this address to <org>: a
  one-off email, not a mailing list").
- **Welcome email** (`src/notifications/welcome.ts`): a NOTIFICATION, not transactional mail — it carries the
  person's unsubscribe link (footer + headers), and `welcomeFirstJoin` sends none to a person whose
  `email_unsubscribed = 1`. It says whether digests are on for them: off until they turn them on, or as the joined org
  has them (`welcomeDigests`: every registry kind resolved through the org's policy with no prefs — a new
  member has none — plus its send hour and timezone; `digestSentence`): "Email digests are on: Trov emails you
  one each weekday at 08:00 (America/New_York) when there is something for you, and a weekly one on
  Mondays", or, as by default since 0099, that they are off until turned on. Sent on a person's
  FIRST membership of any organization, not at sign-up (onboarding creates a person, never a membership).
  `welcomeFirstJoin` (`src/orgs/mail.ts`) is called by every path that writes a membership — creating an org
  (`POST /api/orgs`), accepting an invite (`/api/invites`), the superadmin naming an existing person owner, and
  `POST /auth/onboard` ONLY when it consumed a live legacy invite — with `firstJoin` from `neverJoined`
  (`src/orgs/repo.ts`), asked BEFORE the join is written. It links the guided setup of the org joined
  (`/<org>/#welcome`). Also not a kind. The address is the person's newest provider-VERIFIED one
  (`welcomeRecipient` → `identities.verified_email`), never the editable `persons.email`; none on file = no
  mail. No outcome column and the result is ignored at the call site: `sendWelcome` never throws, and a mailer
  problem must never cost somebody the join.
- **Support notice** (`src/notifications/support.ts`, `support.md`): a transactional message, and the
  only one addressed to the OPERATOR — one per bug report or support message, to the var `SUPPORT_NOTIFY_EMAIL`
  (unset → not sent, outcome `skipped`). It belongs to no org, so it goes through `platformDeliveryFor` like the
  grant notice (`src/notifications/grant.ts`); its outcome lands on `support_reports.mail_*`, scrubbed of the
  provider key before the cut. It is the one mail with a `Reply-To` (`OutboundMessage.replyTo` → Resend's
  `reply_to`): the reporter's provider-verified address — or, for a report sent signed out, the address typed,
  which is the ONLY use of it (nothing is ever sent to it) — so a reply answers them. Never throws.
- **Previews** (`routes.ts` `GET /preview`, admin): `?cadence=` renders the caller's real digest (prefs ignored);
  `?sample=index` lists the Phase E fixtures in `sample.ts` — `daily-ai`, `daily-off`, `daily-empty`,
  `weekly-ai`, `weekly-off`, `only-when-needed` (a "Not sent" page: what the run does instead) — built with the
  renderers' own pure halves, so they are the real markup. `sample=1` (and a sample test send) is `daily-ai`, or
  `weekly-ai` for a weekly test send. Screenshots of each, light and dark, desktop and phone:
  `docs/superpowers/specs/ai-screens-shots/email-*.png`.
- **Deferred:** the digest's ledger layout (`EMAIL_CARD.item`) has no avatar chips today, so a person's
  color does not appear in email yet. When a chip is added there, take the color from `persons.color`
  via the light hex set documented in §7 of the identity design doc.
- **Deletion** (`organizations.md` §8): an organization's deletion removes its policy, settings, every member's
  prefs (`notification_prefs`, `notification_person_prefs`) for it, its stored weekly highlights
  (`digest_highlights`) and its outbox (with the dev-only bodies); an account's deletion removes that person's prefs in
  every org and every outbox row addressed to them (and local/dev bodies sent to their addresses). Nothing is
  mailed about either. A mail already delivered stays where it was delivered (and in Resend's logs).
- Tests assert on outbox/bodies rows, never mocks (`test/notifications.*.test.ts`, `test/render.notifications.test.ts`).

## The digest's shape (Phase E: shorter, led by the brief — `docs/superpowers/specs/2026-10-15-server-ai-build.md`)

The same for everyone, AI on or off. The assembler (`assemble.ts`) puts the BLOCKS first (the brief, This week),
then every queue's one line together (`Section.layout = "line"`, built by `queueLine`); an empty section is null
and left out, so a quiet day can be one line. No per-event mail, no reply-to on digests, deep links only through the
existing return-to sign-in; an in-app link inside a section is written `appHref("#tickets/14")` and resolved by the
assembler to the org's address (`<origin>/<slug>/#…`).

**Digest links.** The cron has no request, so its origin is `PUBLIC_ORIGIN` alone (`src/notifications/cron.ts`). On a
self-hosted instance where it is empty or unusable (`configuredOrigin` is null) the run passes `noLinks`
(`src/notifications/run.ts` `DeliverOptions`): `assembleMessage` drops the "Open …" buttons, unlinks every line and
every `appHref` anchor (their words stay), leaves out the Unsubscribe link and says "turn it off in Trov, Settings"
instead, and the send carries no `List-Unsubscribe` header. One `console.warn` per isolate names `PUBLIC_ORIGIN`.
Anywhere else nothing changed: trov.dev's `PUBLIC_ORIGIN` as set, and relative links on a deployment that is not
self-hosted and sets none (the tests).

- **Daily** (aim: read in 20 seconds; `test/notifications.digest-length.test.ts` holds it under half the old
  daily's words on one busy day):
  - **Subject** (`subjectOf`, owner ruling Q41) — the brief's top Next item, "Netlify test failing, plus 1 more"
    (`briefSubject`: N is the OTHER Next items, all of them, not only the 3 shown; no suffix when there is one); with
    no brief to show, the same rule over the assigned tickets ("Login page is blank, plus 2 more"); with nothing next
    at all, "Your Trov digest". The weekly keeps `Trov weekly, <range>`.
  - **Your brief** (`my_work`) — the SAME stored brief My Work's `briefTile` shows (`storedBrief`, the
    `DashboardData.brief` shape, so the AI switch, the key, "Wrong?" and staleness rules are My Work's): its Now line
    and up to 3 Next items, each its own title linked to its first cite, with its one-line why — only a `ready`
    brief. EVERY missing brief (owner ruling Q42) — none stored, an empty one, "Wrong?" on it, the switch off or no
    key, the allowance used up (`capped`: its last version is NOT mailed), a stale one, any state but `ready` — gives
    the 3 most recently updated tickets assigned to the person (`listAssignedTickets`), "In progress, in the Hosting
    sprint, high priority" — under ASSIGNED TO YOU. A capped brief adds ONE footer line, to an admin or owner only
    (`Section.footnote`, drawn above "You're getting…" in both parts): "Your brief is paused: this organization has
    used this month's AI allowance; it resumes Nov 1 (Org settings › AI)." — or, for an ended plan, that the plan
    has ended and AI is paused until it is renewed.
  - **Also** (daily only; owner ruling Q43) — at most 3 items Sift rated notable or breaking SINCE THE PERSON'S LAST
    SEND (their last `sent` daily in this org — a test send is not one — else the window's start; at most 14 days
    back) that touch their work: a ticket they are assigned to or requested (a PR linked to it in `ticket_links`, or
    a mirrored ticket's issue named by an entry), a pull request they authored, or a repository they pushed to in
    the last 14 days (`repo_events` pushes; a PR's repository is read from its `html_url`, a Trov session digest's
    from `ai_sessions.repo`). Merged PRs as `toMyWorkPr` maps them (`importance`) and feed entries as the Feed reads
    them (`get_feed`: `importance`); merely being an entry's author is not a touch. Breaking first, then newest.
    Each is a title with its mark and a link INTO Trov, never GitHub: their own PR → My Work, a PR on their ticket →
    that ticket, a PR in their repository → its Repo dashboard (`#repo?repo=`), a feed entry → the Feed. Ratings made
    while the switch was on still count with it off (stored facts; nothing new is sent).
  - **One line per queue, only when it has something**: "Review: 3 waiting, 1 changes a decision" (the "changes a
    decision" count is Sift's open `review.risk`, only under the AI read rule (the switch on and a key — `ai.md` › The read rule); with none the clause is dropped —
    "Review: 3 waiting". Sent only to someone who can promote, `REVIEW_CONFIRMERS` — every role today,
    organizations.md §4; owner ruling Q44), "Sprint: Hosting, due Fri, 2 of 5
    done" (the person's sprint in progress, else the org's due soonest; "due Fri" within 6 days, "due Nov 2" past
    that, "3 days late" when overdue; "N of M done" is the Roadmap's own progress — `sprintProgress` over
    `ticketCountsBySprint`, done or declined over every ticket — so the mail and the card agree — it rides EVERY daily whatever `roadmap_plan`
    resolves to, owner ruling Q45, `selectKinds`: that kind's cadence governs the weekly only, and only the org's
    policy turning the kind off removes it; a daily is never sent for it alone), "Tickets: 2
    waiting for someone, 3 assigned to you".
  - **Removed**: the per-PR What / Why / Impact cards, the issue rows and labels, the full plan diff.
- **Weekly** — the brief (it rides along on the weekly even for someone who gets it daily, when the weekly has
  anything else: `selectKinds`), then **This week** (`week_recap`, `renderers/week-recap.ts`): at most 3 cited
  highlights the AI pass's `digest.week` job stored for the week (`digest_highlights`, 0067; `ai.md` › The weekly
  highlights) — shown only under the AI read rule (the switch on and a key), a row failing its schema is not shown — then ONE numbers line
  the server computes: "12 pull requests merged, 4 tickets done, 9 entries in the Feed" (zero parts left out; the
  PR count only with a repository connected — unknown is left out, never 0). Then the queue lines.

## Who gets what — notification or transactional

`persons.email_unsubscribed` ("Unsubscribe from Trov email", Settings › Email notifications; the `/u/` page)
is ONE flag per person, across every org. A NOTIFICATION respects it and carries the person's signed link
twice — the footer's Unsubscribe and the `List-Unsubscribe` / `List-Unsubscribe-Post` headers. TRANSACTIONAL
mail is a one-off that answers something a person did: it goes whatever the flag says, carries no unsubscribe,
and its footer says why it came. Nothing Trov sends is marketing; keep it that way — a new kind of mail picks
a row here, and the user-facing words of what still arrives live in ONE place, `shared/email-unsubscribe.ts`
(`STILL_SENT`), shown by Settings and by the `/u/` page. `test/notifications.email-kinds.test.ts` pins every row.

| Mail | Class | Respects the flag | Unsubscribe link / header |
| --- | --- | --- | --- |
| Daily digest (`run.ts`) | notification | yes — eligibility gate | footer + headers |
| Weekly digest | notification | yes | footer + headers |
| Digest retry (`retry.ts`) | notification | yes — re-checked per row | footer + headers |
| Welcome (`welcome.ts`, `welcomeFirstJoin`) | notification | yes — none sent | footer + headers |
| Test send (`POST …/notifications/test-send`) | transactional: the admin's own request, to their own address | no | footer + headers (it is a digest) |
| Invitation / owner invitation (`invite.ts`) | transactional: an admin invited this address | no | none; footer says why |
| Grant notice / paid confirmation (`grant.ts`) | transactional: a grant or a purchase | no | none; footer says why. The PAID one also carries the renewal and cancellation terms (`paidTermsText`: monthly on the anniversary, $10 per seat plus tax, until cancelled from Billing; Pro to the end of the paid period; no partial refunds except where the law requires) with links to `/refunds` and `/terms` |
| Support notice (`support.ts`) | internal, to the operator | n/a | none |

Stripe's own receipts and invoices are Stripe's mail, under Stripe's settings. There is no Trov mail about
an OAuth connection (an agent connecting): Settings › MCP access lists connections, nothing is mailed.

## No web font, nothing remote

No mail links a web font, a stylesheet, a script or a remote image: a mail client that fetched one (Google
Fonts, say) would hand that third party the reader's IP address and the moment they opened the mail. Every
mail is set in the reader's own system fonts (`EMAIL_FONT_STACK` in `assemble.ts`: `-apple-system`,
`BlinkMacSystemFont`, `Segoe UI`, Roboto, Helvetica, Arial; labels share it). The non-digest mails take their
`<head>` from `emailHead` and their last row from `emailFooter` (why it came, the Unsubscribe link for a
notification, `Sent by Trov · host`), so none can grow a `<link>` on its own.
`test/notifications.email-kinds.test.ts` renders every template and variant, and what went through the
delivery gate, and fails on `fonts.googleapis.com`, `fonts.gstatic.com`, `<link`, `@import`, `@font-face`,
`<script` or `<img`. The `/u/` page loads nothing either.

## The banner

`emailBanner` (`assemble.ts`) is the one banner of every mail, in the shape of the app's first-run card: brand top
left, an optional label top right (`eyebrow`), the mail's headline (`title`) and a quiet line (`lede`; a digest's
"Daily digest · date") reversed out of the accent band. Over the solid `background-color` sits a
`background-image` gradient, and at the right a large faint mark built from `rgba()` table cells — a client
without gradients keeps the solid band, one without `rgba` paints no faint mark. On-band ink stays literal
(`BAND`), never a THEME token, so the dark swap cannot sink it into the purple.

## The card is fluid

`emailCardOpen()` / `EMAIL_CARD_CLOSE` (`assemble.ts`) wrap every mail: `width="100%"` with `max-width:680px`, never a
fixed pixel width (a `width="680"` table cannot shrink, so a phone showed the mail 680px wide). Outlook ignores
`max-width` and gets a fixed-width wrapper through a conditional comment. `EMAIL_MOBILE_CSS` (in each mail's
`<style>`) tightens the gutter, hides the banner's faint mark and steps the headline down under 520px; a client
that drops `<style>` still gets a card that fits.
