// Type surface for personas.mjs (see scripts/seed/build.d.mts): the security range's personas, importable from a
// Worker test (test/sec-range.test.ts) without allowJs.
export interface RangeOrg { id: string; slug: string; name?: string }
export const VICTIM_ORG: RangeOrg;
export const RIVAL_ORG: RangeOrg;
export const TEAM_ORG: RangeOrg;
export const FREE_ORG: RangeOrg;
export const CANARY: string;
export const RIVAL_CANARY: string;
export interface Persona { key: string; handle: string; what: string; orgs: RangeOrg[]; leftover?: boolean }
export const PERSONAS: Persona[];
export interface PersonaCredential { handle: string; what: string; session_id: string; tokens: { org: string; org_id: string; token: string; leftover?: boolean }[] }
export function mintCredentials(random: (bytes: number) => string): Record<string, PersonaCredential>;
export function secRangeStatements(opts: { now?: Date; tables: string[]; credentials: Record<string, PersonaCredential> }): string[];
