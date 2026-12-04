// Ask Trov — an answer's markdown (headings, lists, tables, code; tolerant of a half-streamed line): the parser, the
// escape-first inline pass and the blocks' markup. A module of its own, with no import but `esc`, so the answer under
// Home's bar (`answerProse`, called by home.ts) draws with the SAME code as the conversation (ask-conversation.ts)
// without importing it. A model's words are escaped before any markup is made from them: never its HTML, never an image, a
// link only to http(s) and in a new tab (security audit 1203, AUD-T5-01).
import { esc } from "./ui";

export type MdNode =
  | { t: "h"; text: string }
  | { t: "p"; lines: string[] }
  | { t: "ul"; items: string[] }
  | { t: "ol"; items: string[]; start: number }
  | { t: "table"; head: string[] | null; rows: string[][] }
  | { t: "code"; text: string };

const LIST_RE = /^\s*([-*+]|\d{1,3}[.)])\s+(.*)$/;
const isTableLine = (l: string): boolean => /^\s*\|/.test(l);
const isSepRow = (l: string): boolean => /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(l);
const isBlockStart = (l: string): boolean => /^\s*```/.test(l) || /^\s{0,3}#{1,6}\s/.test(l) || isTableLine(l) || LIST_RE.test(l);

/** A table row's cells, split on `|` outside ref tokens (`[[ticket:14|status]]` keeps its bar). */
export function splitRow(line: string): string[] {
  const s = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith("[[", i)) { depth++; cur += "[["; i++; continue; }
    if (s.startsWith("]]", i) && depth > 0) { depth--; cur += "]]"; i++; continue; }
    if (s[i] === "|" && depth === 0) { cells.push(cur.trim()); cur = ""; continue; }
    cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

export function parseMd(md: string): MdNode[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: MdNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push({ t: "code", text: body.join("\n") });
      continue;
    }
    const h = line.match(/^\s{0,3}#{1,6}\s+(.*)$/);
    if (h) { out.push({ t: "h", text: h[1].replace(/\s+#+\s*$/, "") }); i++; continue; }
    if (isTableLine(line)) {
      const rows: string[] = [];
      while (i < lines.length && isTableLine(lines[i])) rows.push(lines[i++]);
      // The first row heads the table once the separator follows it (or while it is the only row streamed yet).
      const headed = rows.length === 1 || isSepRow(rows[1]);
      const head = headed ? splitRow(rows[0]) : null;
      const body = (headed ? rows.slice(1) : rows).filter((r) => !isSepRow(r)).map(splitRow);
      out.push({ t: "table", head, rows: body });
      continue;
    }
    const li = line.match(LIST_RE);
    if (li) {
      const ordered = /\d/.test(li[1]);
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(LIST_RE);
        if (m && /\d/.test(m[1]) === ordered) { items.push(m[2]); i++; continue; }
        if (items.length && /^\s{2,}\S/.test(lines[i]) && !m) { items[items.length - 1] += ` ${lines[i].trim()}`; i++; continue; }
        break;
      }
      out.push(ordered ? { t: "ol", items, start: Number(li[1].replace(/\D/g, "")) || 1 } : { t: "ul", items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) para.push(lines[i++].trim());
    out.push({ t: "p", lines: para });
  }
  return out;
}

/** While a text part STREAMS, its last line may be half a piece of markdown — a `##` with no words yet, `**bo`, a
 *  `[link](ht`, a table row still being typed. Drawn as-is it shows the raw marks for a moment before they render (the
 *  owner). This settles that tail only: a bare heading / list / fence marker or a half table row waits for its words, an
 *  unclosed `**` / `*` / backtick is closed for now (so the words show bold as they come), a half link shows its text,
 *  a half `[[ref` waits. A finished answer is never touched. */
export function settleTail(md: string): string {
  const cut = md.lastIndexOf("\n");
  const head = md.slice(0, cut + 1);
  let last = md.slice(cut + 1);
  // A bare block marker: "##", "- ", "1.", "`", "``" — nothing to show yet.
  if (/^\s{0,3}#{1,6}\s*$/.test(last) || /^\s*([-*+]|\d{1,3}[.)])\s*$/.test(last) || /^\s*`{1,2}$/.test(last)) return head;
  // A table row still being typed (not closed by its last bar): wait for the whole row.
  if (/^\s*\|/.test(last) && !/\|\s*$/.test(last)) return head;
  // A ref token still coming.
  if (last.lastIndexOf("[[") > last.lastIndexOf("]]")) last = last.slice(0, last.lastIndexOf("[["));
  // A link still coming: its text so far.
  last = last.replace(/\[([^\]]*)\]\([^)]*$/, "$1").replace(/(^|[^[])\[([^\]]*)$/, "$1$2");
  // Unclosed emphasis and code, outside code spans: close them for now (a lone trailing mark just waits). A leading
  // list / heading marker ("* ", "- ", "## ") is not emphasis — it is set aside first.
  const lead = last.match(/^\s*(?:[-*+]|\d{1,3}[.)]|#{1,6})\s+/)?.[0] ?? "";
  last = last.slice(lead.length);
  const ticks = (last.match(/`/g) ?? []).length;
  if (ticks % 2 === 1) last = /`$/.test(last) ? last.slice(0, -1) : `${last}\``;
  const outside = last.split(/`[^`]*`/).join("");
  const bold = (outside.match(/\*\*/g) ?? []).length;
  if (bold % 2 === 1) last = /\*\*\s*$/.test(last) ? last.replace(/\*\*\s*$/, "") : `${last}**`;
  const singles = (last.split(/`[^`]*`/).join("").replace(/\*\*/g, "").match(/\*/g) ?? []).length;
  if (singles % 2 === 1) last = /\*\s*$/.test(last) ? last.replace(/\*\s*$/, "") : `${last}*`;
  return head + lead + last;
}

/** Bold, italics, code and links on ESCAPED text (placeholders for the chips pass through untouched). */
export function emphasis(html: string): string {
  // Code spans first, as placeholders, so a mark AROUND code (`**\`a.ts\`:**`) still pairs — splitting on them left
  // the `**` on either side raw (Final pass 2026-10-16, AU-F-MD1); what is inside a code span is never emphasis.
  const codes: string[] = [];
  return html
    .replace(/`([^`]+)`/g, (_, c: string) => `\u0001${codes.push(`<code class="ask-code">${c}</code>`) - 1}\u0001`)
    .replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_(?!\s)([^_]+?)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, `<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>`)
    .replace(/\u0001(\d+)\u0001/g, (_, n: string) => codes[Number(n)] ?? "");
}

/** A run of text as markup: the conversation's `inline` (chips), or the plain pass where there are none. */
export type InlineFn = (md: string) => string;
export const tableOf = (cell: InlineFn, head: string[] | null, rows: string[][]): string =>
  `<div class="ask-tbl-scroll"><table class="ask-tbl">${head ? `<thead><tr>${head.map((h) => `<th scope="col">${cell(h)}</th>`).join("")}</tr></thead>` : ""}<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${cell(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

/** The blocks of a text part as markup: the ONE place an answer's markdown becomes HTML (the conversation's `mdView`
 *  and `answerProse`). `cursor` goes at the end of the last block. */
export function blocksView(nodes: MdNode[], inl: { text: InlineFn; cell: InlineFn }, cursor: string, tableTools: (k: number, inner: string) => string, codeTools: (k: number, text: string) => string): string {
  let tables = 0;
  let codes = 0;
  return nodes.map((n, i) => {
    const c = i === nodes.length - 1 ? cursor : "";
    switch (n.t) {
      case "h": return `<h3 class="ask-h">${inl.text(n.text)}${c}</h3>`;
      case "p": return `<p class="ask-p">${n.lines.map((l) => inl.text(l)).join("<br>")}${c}</p>`;
      case "ul": return `<ul class="ask-ul">${n.items.map((it, k) => `<li>${inl.text(it)}${k === n.items.length - 1 ? c : ""}</li>`).join("")}</ul>`;
      case "ol": return `<ol class="ask-ul"${n.start !== 1 ? ` start="${n.start}"` : ""}>${n.items.map((it, k) => `<li>${inl.text(it)}${k === n.items.length - 1 ? c : ""}</li>`).join("")}</ol>`;
      case "code": return `${codeTools(codes++, n.text)}${c}`;
      case "table": return `${tableTools(tables++, tableOf(inl.cell, n.head, n.rows))}${c}`;
    }
  }).join("");
}

/** An answer's words where there are no chips, table tools or Copy buttons: the answer under Home's bar (home.ts).
 *  The SAME parser and the same escape-first inline pass as the conversation's, so a model's words are text on both
 *  surfaces: never its HTML, never an image, a link only to http(s) and in a new tab. `streaming` settles a
 *  half-written tail, as the conversation does. The caller has already turned ref tokens into words. */
export function answerProse(md: string, streaming: boolean): string {
  const plain: InlineFn = (t) => emphasis(esc(t));
  return blocksView(parseMd(streaming ? settleTail(md) : md), { text: plain, cell: plain }, "", (_, inner) => inner,
    (_, text) => `<pre class="ask-pre"><code>${esc(text)}</code></pre>`);
}
