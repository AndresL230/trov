#!/usr/bin/env node
// `pnpm run sec:down` — stop the security range `pnpm run sec:up -- --detach` left running, and delete what it held
// (docs/architecture/security-range.md). Nothing in a range is worth keeping: its D1, its R2 objects, every sandbox
// folder and stack.json (the personas' credentials) go. `--keep` stops the processes and keeps .sec-range/ to look at.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";

const DIR = resolve(".sec-range");
const PIDS = join(DIR, "pids.json");
if (existsSync(PIDS)) {
  for (const [name, pid] of Object.entries(JSON.parse(readFileSync(PIDS, "utf8")))) {
    try {
      process.kill(-pid, "SIGTERM"); // the process GROUP: wrangler's workerd, and anything a sandbox command started
      console.log(`sec-range: stopped ${name} (${pid})`);
    } catch {
      console.log(`sec-range: ${name} (${pid}) was not running`);
    }
  }
  rmSync(PIDS, { force: true });
} else {
  console.log("sec-range: no range is recorded as running.");
}
if (process.argv.includes("--keep")) {
  console.log("sec-range: kept .sec-range/ (logs, state, stack.json).");
} else {
  rmSync(DIR, { recursive: true, force: true });
  console.log("sec-range: removed .sec-range/.");
}
