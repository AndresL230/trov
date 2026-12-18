# Security policy

## Reporting a vulnerability

Please report security problems privately. Do not open a public issue or pull request.

- **Preferred:** GitHub private vulnerability reporting. Open the repository's **Security** tab and choose
  **Report a vulnerability**.
- **Or email** hello@trov.dev with "Security" in the subject.

Include what is affected, how to reproduce it, and the impact you expect. We will acknowledge the report,
keep you informed while we fix it, and credit you when the fix ships unless you ask us not to.

## Supported versions

Only `main` is supported. It is what runs at trov.dev; there are no separate release branches. If you
self-host, update to the latest `main` to get fixes.

## Scope

In scope: the code in this repository, and the hosted service at trov.dev.

Testing rules:

- Do not test against trov.dev or its preview deployments. They hold real organizations' data. Run the
  local security range instead: `pnpm run sec:up` starts a disposable stack with test accounts
  ([`docs/architecture/security-range.md`](docs/architecture/security-range.md)).
- Do not access, change or delete data that is not yours, and do not run denial-of-service or spam tests.
- Social engineering and physical attacks are out of scope.
