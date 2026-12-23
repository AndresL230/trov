// The newest release's version: ONE value, read by the SPA (web/src/release-latest.ts) and by the Worker (what a
// self-hosted instance says it runs, src/instances/). Pinned to `RELEASES[0]` by test/releases.test.ts; when to change
// it is in web/src/releases.ts's header.
export const LATEST_VERSION: string = "0.24";
