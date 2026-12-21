// wrangler.trov-dev.toml is trov.dev's own config. One var in it can flip the hosted service into self-hosted mode
// (TROV_SELF_HOSTED: every org reads as Enterprise, billing hidden, Terms and Privacy gone), or hand out instance
// admin (TROV_ADMINS) or gate sign-up (TROV_SIGNUP_ALLOW, TROV_INVITE_MAX_AGE_DAYS). Those belong in wrangler.self-host.toml only. This test
// fails if any of them appears in a vars table of wrangler.trov-dev.toml, so the change can never ride in by accident.
import { describe, expect, it } from "vitest";
import PROD from "../wrangler.trov-dev.toml?raw";

const SELF_HOST_ONLY = ["TROV_SELF_HOSTED", "TROV_ADMINS", "TROV_SIGNUP_ALLOW", "TROV_INVITE_MAX_AGE_DAYS"];

/** The keys of every vars table: `[vars]`, `[previews.vars]`, `[env.<name>.vars]`, and a `vars = { ... }` inline
 *  table anywhere. Comment lines are skipped. */
function varKeys(toml: string): { table: string; key: string }[] {
  const out: { table: string; key: string }[] = [];
  let table = "";
  for (const raw of toml.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const header = /^\[{1,2}\s*([^\]]+?)\s*\]{1,2}$/.exec(line);
    if (header) { table = header[1]; continue; }
    const inline = /^vars\s*=\s*\{(.*)\}\s*$/.exec(line);
    if (inline) {
      for (const m of inline[1].matchAll(/([A-Za-z0-9_]+)\s*=/g)) out.push({ table: `${table}.vars`, key: m[1] });
      continue;
    }
    const kv = /^"?([A-Za-z0-9_]+)"?\s*=/.exec(line);
    if (kv && /(^|\.)vars$/.test(table)) out.push({ table, key: kv[1] });
  }
  return out;
}

const offenders = (toml: string) => varKeys(toml).filter((v) => SELF_HOST_ONLY.includes(v.key));

describe("wrangler.trov-dev.toml (trov.dev) stays the hosted config", () => {
  it("has [vars] and [previews.vars] to check", () => {
    const tables = new Set(varKeys(PROD).map((v) => v.table));
    expect(tables).toContain("vars");
    expect(tables).toContain("previews.vars");
    expect(varKeys(PROD).find((v) => v.table === "vars" && v.key === "PUBLIC_ORIGIN")).toBeTruthy();
  });

  it("sets none of the self-host-only vars", () => {
    expect(offenders(PROD)).toEqual([]);
  });

  it("the check catches each of them in each kind of vars table", () => {
    for (const key of SELF_HOST_ONLY) {
      expect(offenders(`[vars]\nPUBLIC_ORIGIN = "x"\n${key} = "true"\n`)).toEqual([{ table: "vars", key }]);
      expect(offenders(`[previews.vars]\n${key} = "true"\n`)).toEqual([{ table: "previews.vars", key }]);
      expect(offenders(`[env.preview.vars]\n"${key}" = "x"\n`)).toEqual([{ table: "env.preview.vars", key }]);
      expect(offenders(`[env.preview]\nvars = { ${key} = "true" }\n`)).toEqual([{ table: "env.preview.vars", key }]);
    }
    // A comment, or a key outside a vars table, is not a var.
    expect(offenders(`[vars]\n# TROV_SELF_HOSTED = "true"\n[observability]\nTROV_ADMINS = "x"\n`)).toEqual([]);
  });
});
