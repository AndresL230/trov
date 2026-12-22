// A zip, written as a STREAM (docs/architecture/organizations.md › 9. Exporting an organization): one entry at a time,
// nothing kept but the central directory's few bytes per entry, so a Worker never holds the archive.
//
//   • text arrives in pieces of unknown total length: deflated through the platform's CompressionStream, with its
//     sizes and CRC in the data descriptor after it (flag bit 3);
//   • bytes already in hand (an image, a PDF) are STORED — they are compressed formats — with their size and CRC in
//     the entry's own header, which every unzipper reads.
//
// Names are UTF-8 (flag bit 11). No zip64: an archive past its limits (65,535 entries, 4 GB) THROWS, which errors the
// response. The export's budget (./budget.ts) keeps it far under both.
//
// The central directory is the last thing written, so a stream that stops early is not a zip at all: no unzipper opens
// it as if it were whole.

/** One file of the archive. `name` is already safe (./names.ts). */
export interface ZipEntry { name: string; body: Uint8Array | AsyncIterable<string> }

const TABLES: Uint32Array[] = (() => {
  const t = Array.from({ length: 8 }, () => new Uint32Array(256));
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[0][n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) for (let k = 1; k < 8; k++) t[k][n] = (t[k - 1][n] >>> 8) ^ t[0][t[k - 1][n] & 0xff];
  return t;
})();

/** CRC-32 (IEEE), eight bytes a step; `crc` continues an earlier call's result. */
export function crc32(b: Uint8Array, crc = 0): number {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = TABLES;
  let c = ~crc;
  let i = 0;
  for (const end = b.length - 7; i < end; i += 8) {
    c ^= b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
    c = t7[c & 0xff] ^ t6[(c >>> 8) & 0xff] ^ t5[(c >>> 16) & 0xff] ^ t4[c >>> 24]
      ^ t3[b[i + 4]] ^ t2[b[i + 5]] ^ t1[b[i + 6]] ^ t0[b[i + 7]];
  }
  for (; i < b.length; i++) c = t0[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

const CHUNK = 64 * 1024;
const MAX_U32 = 0xffffffff;
const utf8 = new TextEncoder();

/** Little-endian fields, by width. */
function pack(fields: readonly (readonly [value: number, bytes: 2 | 4])[]): Uint8Array {
  const out = new Uint8Array(fields.reduce((n, [, w]) => n + w, 0));
  const v = new DataView(out.buffer);
  let at = 0;
  for (const [x, w] of fields) {
    if (w === 2) v.setUint16(at, x, true); else v.setUint32(at, x >>> 0, true);
    at += w;
  }
  return out;
}

/** Text in pieces → UTF-8 chunks of about CHUNK, so the compressor is not called once per row. */
async function* encoded(src: AsyncIterable<string>): AsyncGenerator<Uint8Array> {
  let held = "";
  for await (const s of src) {
    held += s;
    if (held.length >= CHUNK) { yield utf8.encode(held); held = ""; }
  }
  if (held) yield utf8.encode(held);
}

/** `src` deflated; `seen` is told each chunk before it is compressed. A failure of `src` is thrown as itself. */
async function* deflated(src: AsyncIterable<Uint8Array>, seen: (b: Uint8Array) => void): AsyncGenerator<Uint8Array> {
  const cs = new CompressionStream("deflate-raw");
  const w = cs.writable.getWriter();
  const r = (cs.readable as ReadableStream<Uint8Array>).getReader();
  let failed: { error: unknown } | null = null;
  // Fed on its own: a write waits for the read below it. When `src` fails the compressor is CLOSED, not aborted (an
  // abort rejects promises nobody holds); what it still gives is passed on and the failure is thrown after it.
  const pump = (async () => {
    try {
      for await (const b of src) { seen(b); await w.write(b); }
    } catch (error) {
      failed = { error };
    }
    await w.close().catch(() => undefined);
  })();
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      yield value;
    }
    await pump;
  } finally {
    void r.cancel().catch(() => undefined); // a cancelled download: the write that waits fails, and `src` stops
  }
  if (failed) throw (failed as { error: unknown }).error;
}

/** The archive's bytes. `at` stamps every entry (UTC). */
export async function* zip(entries: AsyncIterable<ZipEntry>, at: Date): AsyncGenerator<Uint8Array> {
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const date = (Math.max(0, at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const central: Uint8Array[] = [];
  let offset = 0;
  const out = (b: Uint8Array): Uint8Array => { offset += b.length; if (offset > MAX_U32) throw new Error("the archive is over 4 GB"); return b; };

  for await (const e of entries) {
    if (central.length >= 0xfffe * 2) throw new Error("the archive has too many files"); // two pieces an entry (below)
    const name = utf8.encode(e.name);
    const start = offset;
    const stored = e.body instanceof Uint8Array;
    const method = stored ? 0 : 8;
    const flags = stored ? 0x0800 : 0x0808;
    let crc = stored ? crc32(e.body as Uint8Array) : 0;
    let raw = stored ? (e.body as Uint8Array).length : 0;
    let size = raw;
    yield out(pack([[0x04034b50, 4], [20, 2], [flags, 2], [method, 2], [time, 2], [date, 2], [crc, 4], [size, 4], [raw, 4], [name.length, 2], [0, 2]]));
    yield out(name);
    if (stored) {
      yield out(e.body as Uint8Array);
    } else {
      for await (const b of deflated(encoded(e.body as AsyncIterable<string>), (b) => { crc = crc32(b, crc); raw += b.length; })) { size += b.length; yield out(b); }
      if (raw > MAX_U32) throw new Error("a file in the archive is over 4 GB");
      yield out(pack([[0x08074b50, 4], [crc, 4], [size, 4], [raw, 4]]));
    }
    // Made by Unix (3), an ordinary file, 0644.
    central.push(pack([[0x02014b50, 4], [(3 << 8) | 20, 2], [20, 2], [flags, 2], [method, 2], [time, 2], [date, 2], [crc, 4], [size, 4], [raw, 4],
      [name.length, 2], [0, 2], [0, 2], [0, 2], [0, 2], [(0o100644 << 16) >>> 0, 4], [start, 4]]), name);
  }

  const start = offset;
  for (const c of central) yield out(c);
  const n = central.length / 2;
  yield out(pack([[0x06054b50, 4], [0, 2], [0, 2], [n, 2], [n, 2], [offset - start, 4], [start, 4], [0, 2]]));
}

/** An async generator as a response body: pulled as the browser reads, small pieces joined, a failure ERRORS the stream
 *  (the browser reports a failed download), and a cancelled download stops the work behind it. */
export function streamOf(src: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const held: Uint8Array[] = [];
      let n = 0;
      let done = false;
      try {
        while (n < CHUNK) {
          const next = await src.next();
          if (next.done) { done = true; break; }
          held.push(next.value);
          n += next.value.length;
        }
      } catch (e) {
        controller.error(e);
        return;
      }
      if (held.length === 1) controller.enqueue(held[0]);
      else if (held.length) {
        const all = new Uint8Array(n);
        let at = 0;
        for (const b of held) { all.set(b, at); at += b.length; }
        controller.enqueue(all);
      }
      if (done) controller.close();
    },
    async cancel() { await src.return(undefined); },
  }, { highWaterMark: 0 });
}
