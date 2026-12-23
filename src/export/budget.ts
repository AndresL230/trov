// What ONE export may cost (docs/architecture/organizations.md › 9. › Limits). A request that runs into the platform's
// own ceilings is killed mid-file; these stop well short of them, so what did not fit is SAID instead (README.txt and
// manifest.json, the last two files). Order matters: ./build.ts writes what people wrote first and big files last, so
// what a limit cuts is old versions and files, not tickets.
import { cronSubrequestBudget } from "../repo/dispatch";

/** D1 statements. Workers Paid allows 1,000 an invocation; the session, the role, the limit and the audit row take a
 *  handful. At up to 1.5 MB a page this is far more text than the next number lets through. */
export const EXPORT_QUERIES_MAX = 800;
/** Characters of text written (docs, tickets, versions…), before compression. What bounds the CPU, of which a Worker has
 *  30 s by default: 100 MB of comments took about 10 s of it under `wrangler dev`, the local D1's own share included. */
export const EXPORT_TEXT_MAX = 200_000_000;
/** Bytes of stored files (images, PDFs, uploads): twice a Free organization's whole artifact storage. Their checksum is
 *  CPU too (about 4 s a GB), and with the text this keeps the archive far under the 4 GB a plain zip can hold. */
export const EXPORT_FILE_BYTES_MAX = 500_000_000;
/** How many stored files: one R2 read each. */
export const EXPORT_FILES_MAX = 2_000;
/** One stored file is held whole while it is written, so a read that fails halfway writes nothing. 10 MB is the upload
 *  limit; a bigger object is not one Trov stored and is left out. */
export const EXPORT_FILE_MAX = 11_000_000;

export interface ExportCaps { queries: number; text: number; fileBytes: number; files: number }

/** This deployment's caps. A self-hosted Trov on Workers Free says so with `TROV_CRON_SUBREQUEST_BUDGET` (45, where the
 *  platform allows 50 D1 statements and 50 subrequests): there the export keeps to the same allowance. */
export function exportCaps(env: { TROV_CRON_SUBREQUEST_BUDGET?: string }): ExportCaps {
  const allowed = cronSubrequestBudget(env);
  const small = allowed < EXPORT_QUERIES_MAX;
  return {
    queries: small ? Math.max(1, allowed - 8) : EXPORT_QUERIES_MAX,
    text: EXPORT_TEXT_MAX, fileBytes: EXPORT_FILE_BYTES_MAX,
    files: small ? allowed : EXPORT_FILES_MAX,
  };
}

/** A file that is not in the archive: where it would have been, why, and where to open it in Trov. */
export interface MissingFile { path: string; what: string; why: string; open: string }

/** One export's running totals, and everything it had to leave out. */
export class Budget {
  private queries = 0;
  private text = 0;
  private files = 0;
  private fileBytes = 0;
  /** The lists that stopped before their end, by the name README.txt gives them. */
  readonly cut = new Set<string>();
  readonly missing: MissingFile[] = [];
  /** Rows written, per list. */
  readonly counts: Record<string, number> = {};
  constructor(private readonly caps: ExportCaps) {}

  /** Take one D1 statement; false when there is none left (or no text left to spend one on). */
  query(): boolean {
    if (this.queries >= this.caps.queries || this.text >= this.caps.text) return false;
    this.queries++;
    return true;
  }
  wrote(chars: number): void { this.text += chars; }
  /** Room for one more stored file of `bytes`? Taken when it is. */
  file(bytes: number): boolean {
    if (this.files >= this.caps.files || this.fileBytes + bytes > this.caps.fileBytes) return false;
    this.files++;
    this.fileBytes += bytes;
    return true;
  }
  count(what: string): void { this.counts[what] = (this.counts[what] ?? 0) + 1; }
  get complete(): boolean { return this.cut.size === 0 && this.missing.length === 0; }
}
