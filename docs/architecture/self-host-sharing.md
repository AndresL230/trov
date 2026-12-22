# Self-host sharing: what a self-hosted copy may tell trov.dev

Two choices an instance's operator makes, separately, both **off** unless the var is `"true"` on a self-hosted copy
(`TROV_SELF_HOSTED`). Contract: `shared/instance-sharing-core.ts` (the bodies, paths, DTO) + `shared/instance-sharing.ts`
(zod). Sending: `src/instances/send.ts`. trov.dev's side: `src/instances/routes.ts`. SQL: `src/instances/store.ts`.
Migration `0098_self_host_sharing.sql`. Tests: `test/instances.test.ts`.

## What is sent, and by whom

| Var | When | Body, whole | To |
|---|---|---|---|
| `TROV_SHARE_INSTANCE` | once a day, from the hourly housekeeping in `scheduled()` (`DAILY_CRON`) | `instance_id`, `version` | `POST https://trov.dev/api/instances/ping` |
| `TROV_SHARE_REPORTS` | when a **bug** or **feedback** report is filed, signed in or from the Contact form | those two, `kind`, `subject`, `message`, `contact` | `POST https://trov.dev/api/instances/report` |

- `instance_id` is a random UUID (`instance_identity`, one row), made the first time something is sent. An instance
  that shares nothing never has one. `version` is `LATEST_VERSION` (`shared/version-core.ts`).
- `contact` is the OPERATOR's address (`contactAddress`: `SUPPORT_NOTIFY_EMAIL`, else `MAIL_FROM`), or null.
- **Never sent:** the reporter (name, handle, address), the organization, the screen, the browser, the instance's own
  address, any count. `forwardReport` is not even given them. What the person typed is sent as typed.
- A `question` is for whoever runs the instance and never leaves it.
- As with any request, trov.dev's edge sees the connection. Trov stores no address from it.

Adding a field means changing the core file, the setup's question, `SELF_HOSTING.md`, the Privacy Policy and this table.

## How it is sent

`redirect: "manual"` (the body goes to trov.dev or nowhere), 5 seconds at most, only a 2xx counts, and a failure logs a
status or an error's name, never the body. Neither function throws.

- **Ping:** `last_ping_at` moves only when trov.dev accepted it, so a failed one is tried on the next hourly tick. The
  gap is 23.5 hours, not 24, so a tick that comes a little early does not skip to the next hour.
- **Report:** sent after the report is stored, in the background (`waitUntil`), so trov.dev being slow or down costs the
  person nothing. Tried once. The outcome is on the row (`forward_status` `sent` / `failed`, `forward_at`) and in the
  instance's own Platform › Support as `forward`; null means it was never to be sent. The operator's mail is unchanged.

## trov.dev's side

Both POSTs are PUBLIC (`PUBLIC_PATHS`), not a fourth auth class: a machine with no account here, like a visitor on the
Contact form. **404 on a self-hosted copy.** JSON only (400), a request with `Authorization` is 403, a body over 32 KB is
413 (counted as it is read, whatever `Content-Length` says), a bad shape is 400. The answer is `{ ok: true }`, no id.
No session is read: a report here never has a reporter, even beside a session cookie.

- A ping upserts `instance_pings` (id, version, first and last seen).
- A report is a `support_reports` row with `from_instance` set, `app_version` the instance's version, and
  `contact_email` the operator's address, or `''` when it gave none (the table's CHECK wants exactly one sender; it
  reads as null). It is **not mailed**: it is read in Platform › Support, and `mail_status` stays null.
- `GET /api/platform/instances` (superadmin; 404 on a self-hosted copy): active in 7 and 30 days, ever, and the versions
  of the last 30 days (20 at most).

**Everything here is self-reported and unverified.** Anyone can invent an id, so the counts are a hint, not a measure.

## The limits, and why not by address

| `LIMITS` key | Limit | Subject |
|---|---|---|
| `instance_ping_all` | 5,000 / UTC day | everyone together (`instance:*`) |
| `instance_ping` | 4 / UTC day | `instance:<id>` |
| `instance_report_all` | 200 / UTC day | everyone together |
| `instance_report` | 20 / UTC day | `instance:<id>` |

- **Not by client address:** requests made by other people's Workers all arrive with one shared `CF-Connecting-IP`, so
  a per-address cap would make every self-hosted instance share one allowance.
- **Everyone's cap is taken first.** An id is the sender's own claim, so a per-id counter alone would let invented ids
  write counter rows without end. Past the global cap an id gets no row. `pruneLimits` drops the counters after 2 days.
- Past either: 429 `rate_limited` with `Retry-After`.

Residual: one sender can spend the day's global allowance, and then other instances' reports read `failed` and pings wait
for the next UTC day; invented ids can add up to 5,000 `instance_pings` rows a day (nothing prunes that table).
