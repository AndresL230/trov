// The demo's clock (docs/architecture/demo.md › Dates): the recording is moved to now when it is loaded, so the example
// reads as current whenever it is opened. Pure, on the recorded TEXT (before it is parsed).
//
//   • An instant (`2026-12-22T23:16:05.210Z`) moves by the time since the recording, to the millisecond: "4 minutes ago"
//     stays that, a health reading stays fresh, and a hold keeps the hours it had left. (By whole days alone, a page
//     opened in the morning would find everything a day old and every lease run out.)
//   • A date (`2026-12-25`, "Dec 25", "Nov 19 – Dec 18") moves by whole calendar days: the recording's day — the one its
//     day counts were made in — to the visitor's own today.

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const ISO = /(?<![\d-])(20\d\d-\d\d-\d\d)(?:T(\d\d:\d\d(?::\d\d(\.\d+)?)?)(Z|[+-]\d\d:\d\d)?)?(?![\d-])/g;
/** "Dec 22", "Dec 22, 2026", "Dec 4 – 25". In recorded text a line break is `\n`, so a letter before the month is no word. */
const WORDS = new RegExp(`(?<=\\\\[nrt]|[^A-Za-z\\\\]|^)(${MONTHS.join("|")}) (\\d{1,2})(?:( ?[–-] ?)(\\d{1,2})(?![\\d:%]))?(?!\\d)(, (20\\d\\d))?`, "g");

/** How far the recording moves: `ms` for an instant, `days` for a date. */
export interface Shift { ms: number; days: number; recordedAt: number }

/** `day` is the date the recording counted as today (scripts/demo/build.mjs); without one, its date in UTC. */
export function shiftFor(recordedAt: string, now: Date = new Date(), day: string = recordedAt.slice(0, 10)): Shift {
  const at = Date.parse(recordedAt);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return { ms: now.getTime() - at, days: Math.round((today - Date.parse(`${day}T00:00:00Z`)) / DAY), recordedAt: at };
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** The recorded text with every date in it moved. */
export function shiftDates(text: string, s: Shift): string {
  /** Midnight UTC of a month and a day, in the year that puts it nearest the recording. */
  const near = (month: number, day: number): number => {
    const y = new Date(s.recordedAt).getUTCFullYear();
    return [y - 1, y, y + 1].map((yy) => Date.UTC(yy, month, day)).reduce((a, b) => (Math.abs(b - s.recordedAt) < Math.abs(a - s.recordedAt) ? b : a));
  };
  return text
    .replace(ISO, (all, date: string, time: string | undefined, frac: string | undefined, zone: string | undefined) => {
      const at = Date.parse(time ? `${date}T${time}${zone ?? "Z"}` : `${date}T00:00:00Z`);
      if (Number.isNaN(at)) return all;
      if (!time) return iso(at + s.days * DAY).slice(0, 10);
      const out = iso(at + s.ms); // always UTC, whatever zone it was written in
      return frac ? out : `${out.slice(0, 19)}Z`;
    })
    .replace(WORDS, (all, mon: string, day: string, dash: string | undefined, end: string | undefined, tail: string | undefined, year: string | undefined) => {
      const month = MONTHS.indexOf(mon), d = Number(day);
      if (d < 1 || d > 31) return all;
      const from = new Date((year ? Date.UTC(Number(year), month, d) : near(month, d)) + s.days * DAY);
      const name = (x: Date): string => `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}`;
      let range = "";
      if (dash && end) {
        const to = new Date(from.getTime() + (Number(end) - d) * DAY);
        range = Number(end) > d ? `${dash}${to.getUTCMonth() === from.getUTCMonth() ? to.getUTCDate() : name(to)}` : `${dash}${end}`;
      }
      return `${name(from)}${range}${tail ? `, ${from.getUTCFullYear()}` : ""}`;
    });
}
