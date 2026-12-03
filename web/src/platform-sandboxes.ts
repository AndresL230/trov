// Platform › Sandboxes (superadmin) — what sandboxes cost (docs/architecture/sandboxes.md › Costs; 0091_sandbox_costs).
// Over GET /api/platform/sandbox-costs: the Daytona bill for the window, Trov's share of it and the rest of the account,
// what runs now and its cost per hour, the bill per day, per organization and the most expensive sandboxes.
// Every dollar figure but "per hour" is what Daytona billed, read hourly; the page says when it was last read.
//
// Purely presentational: props in, markup out; interactions dispatch `plat…` acts.

import {
  SANDBOX_COST_WINDOWS, formatRunTime, formatUsd, formatUsdHour,
  type PlatformSandboxCosts, type SandboxCostDay, type SandboxCostOrg, type SandboxCostRunning, type SandboxCostTop, type SandboxCostWindow,
} from "@shared/sandbox-costs-core";
import { esc, attr, relTime, surface } from "./ui";
import { kindMark } from "./marks";
import { segmented } from "./segmented";
import { tabLead } from "./org-ui";
import { skeleton, skBar, skBox, skCard, skLine, skList, skRows } from "./skeleton";
import { orgTile } from "./org-logo";
import { sparkline, tiles } from "./platform-usage";

const LABEL = "font-family:var(--label);font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--fg-40);white-space:nowrap";
const NUM = "font-family:var(--label);font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap";
const QUIET = "font-size:11.5px;color:var(--fg-40)";
const TROV_COLOR = "var(--accent)";
const OTHER_COLOR = "var(--border-strong)";

export interface SandboxCostsProps {
  status: "idle" | "loading" | "ok" | "error";
  costs: PlatformSandboxCosts | null;
  days: SandboxCostWindow;
}

export function sandboxCostWindowSwitch(days: SandboxCostWindow): string {
  return segmented({
    id: "plat-sbx-days", ariaLabel: "Cost window", act: "platSbxDays", value: String(days), size: "sm", inertOn: true,
    options: SANDBOX_COST_WINDOWS.map((d) => ({ value: String(d), label: `${d} days` })),
  });
}

const sizeWords = (s: SandboxCostRunning["size"]): string =>
  s ? `${s.cpu} CPU · ${s.memory_gib} GiB` : "size unknown";

/** The bill per day: Trov's share in the accent, the rest of the account muted above it. A day never read is a
 *  gap, not a zero. */
export function costBars(series: SandboxCostDay[]): string {
  const peak = Math.max(0, ...series.map((d) => Math.max(d.account_usd ?? 0, d.trov_usd)));
  const w = 100 / Math.max(series.length, 1);
  const H = 56;
  const bars = series.map((d, i) => {
    const total = Math.max(d.account_usd ?? d.trov_usd, d.trov_usd);
    const x = (i * w + w * 0.15).toFixed(2), bw = (w * 0.7).toFixed(2);
    const tip = `${d.day}: ${d.account_usd === null ? "not read" : `${formatUsd(d.account_usd)} billed`}, ${formatUsd(d.trov_usd)} Trov's`;
    if (peak === 0 || total === 0) return `<rect x="${x}" y="${H - 1}" width="${bw}" height="1" fill="var(--border)"><title>${esc(tip)}</title></rect>`;
    const th = (d.trov_usd / peak) * (H - 2), oh = ((total - d.trov_usd) / peak) * (H - 2);
    return `<g><title>${esc(tip)}</title>${oh > 0 ? `<rect x="${x}" y="${(H - th - oh).toFixed(2)}" width="${bw}" height="${oh.toFixed(2)}" fill="${OTHER_COLOR}"></rect>` : ""}<rect x="${x}" y="${(H - th).toFixed(2)}" width="${bw}" height="${Math.max(th, 0).toFixed(2)}" fill="${TROV_COLOR}"></rect></g>`;
  }).join("");
  const label = peak === 0 ? "Sandbox costs per day: nothing billed in this window" : `Sandbox costs per day: up to ${formatUsd(peak)} on the busiest day`;
  return `<svg role="img" aria-label="${attr(label)}" viewBox="0 0 100 ${H}" preserveAspectRatio="none" style="display:block;width:100%;height:${H}px">${bars}</svg>
    <div style="display:flex;justify-content:space-between;${QUIET};margin-top:6px"><span>${esc(series[0]?.day ?? "")}</span><span style="display:flex;gap:14px"><span style="display:inline-flex;align-items:center;gap:6px"><span aria-hidden="true" style="width:8px;height:8px;border-radius:2px;background:${TROV_COLOR}"></span>Trov's sandboxes</span><span style="display:inline-flex;align-items:center;gap:6px"><span aria-hidden="true" style="width:8px;height:8px;border-radius:2px;background:${OTHER_COLOR}"></span>Other use</span></span><span>${esc(series[series.length - 1]?.day ?? "")}</span></div>`;
}

const head = (cols: string, labels: string[]): string =>
  `<div class="plat-thead ${cols}" aria-hidden="true" style="padding:12px 20px 9px;border-bottom:1px solid var(--border)">${labels.map((l) => `<span>${esc(l)}</span>`).join("")}</div>`;
const cell = (label: string, inner: string, cls = ""): string =>
  `<div class="plat-c${cls ? ` ${cls}` : ""}" style="min-width:0"><span class="plat-cl">${esc(label)}</span>${inner}</div>`;
const num = (s: string, dim = false): string => `<span style="${NUM};font-size:13px;color:${dim ? "var(--fg-40)" : "var(--fg)"}">${esc(s)}</span>`;
const quiet = (s: string): string => `<span style="font-size:12px;color:var(--fg-55);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block">${esc(s)}</span>`;
const boxName = (name: string, id: string, extra = ""): string =>
  `<span style="min-width:0;display:block"><span style="display:flex;align-items:center;gap:8px;min-width:0"><span style="font-size:13.5px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(name)}</span>${extra}</span><span style="display:block;font-family:var(--code);font-size:11px;color:var(--fg-40);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${attr(id)}">${esc(id)}</span></span>`;

function runningRow(r: SandboxCostRunning): string {
  return `<div class="plat-row plat-sbx-run-grid" data-sbx-running="${attr(r.id)}" style="padding:12px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px">
    <div class="plat-c plat-c-name" style="min-width:0">${boxName(r.name, r.id)}</div>
    ${cell("Organization", quiet(r.org_name))}
    ${cell("Size", quiet(sizeWords(r.size)))}
    ${cell("Per hour", `<span title="${attr("Its size at Daytona's list rates")}">${num(formatUsdHour(r.usd_h), r.usd_h === null)}</span>`)}
    ${cell("So far", num(formatUsd(r.cost_usd)))}
    ${cell("Ran", num(formatRunTime(r.run_s), r.run_s === null))}
    ${cell("Created by", quiet(`@${r.created_by}${r.profile ? ` · ${r.profile}` : ""}`))}
  </div>`;
}

function orgRow(o: SandboxCostOrg): string {
  return `<div class="plat-row plat-sbx-org-grid" data-sbx-org="${attr(o.slug)}" style="padding:12px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px">
    <div class="plat-c plat-c-name" style="min-width:0;display:flex;align-items:center;gap:9px">${orgTile(o.name, 24, o.logo_url)}<span style="min-width:0"><span style="display:block;font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.name)}</span><span style="display:block;font-family:var(--code);font-size:11.5px;color:var(--fg-40)">${esc(o.slug)}</span></span></div>
    ${cell("Cost", num(formatUsd(o.cost_usd)))}
    ${cell("Sandboxes", num(String(o.sandboxes), !o.sandboxes))}
    ${cell("Ran", num(formatRunTime(o.run_s), o.run_s === null))}
    ${cell("Running now", o.running ? `<span style="white-space:nowrap">${num(String(o.running))} <span style="${QUIET}">· ${esc(formatUsdHour(o.running_usd_h))}</span></span>` : num("0", true))}
  </div>`;
}

function topRow(t: SandboxCostTop): string {
  return `<div class="plat-row plat-sbx-top-grid" data-sbx-top="${attr(t.id)}" style="padding:12px 20px;border-bottom:1px solid var(--border);margin-bottom:-1px">
    <div class="plat-c plat-c-name" style="min-width:0">${boxName(t.name, t.id, t.deleted ? kindMark("Deleted", "off", 12, "Deleted since; what it cost stays.") : "")}</div>
    ${cell("Organization", quiet(t.org_name))}
    ${cell("Created by", quiet(`@${t.created_by}${t.profile ? ` · ${t.profile}` : ""}`))}
    ${cell("Ran", num(formatRunTime(t.run_s), t.run_s === null))}
    ${cell("Cost", num(formatUsd(t.cost_usd)))}
  </div>`;
}

const section = (title: string, aside: string): string =>
  `<div class="cnpy-sechead"><h2 style="${LABEL};margin:0">${esc(title)}</h2>${aside ? `<span class="cnpy-sechead-a">${aside}</span>` : ""}</div>`;

const dashed = (title: string, sub: string): string =>
  `<div style="border:1px dashed var(--border-strong);border-radius:11px;padding:22px 24px;text-align:center"><div style="font-size:13.5px;font-weight:600;color:var(--fg-70)">${esc(title)}</div><div style="font-size:12.5px;color:var(--fg-40);margin-top:4px;line-height:1.5">${esc(sub)}</div></div>`;

export const NEVER_SYNCED = "Trov reads Daytona's bill every hour. Nothing has been read yet: the sandbox runner needs its usage ops (redeploy trov-sandbox), and the first figures arrive at the next hour.";

export function sandboxCostsView(p: SandboxCostsProps): string {
  const c = p.costs;
  const lead = tabLead(
    c && c.synced_at
      ? `<strong>${esc(formatUsd(c.trov_usd))}</strong> on Trov's sandboxes in ${c.days} days${c.running.length ? ` &middot; <strong>${c.running.length}</strong> running now at about ${esc(formatUsdHour(c.running_usd_h))}` : " &middot; none running"}. What Daytona billed, read hourly.`
      : "What Daytona billed for sandboxes, read hourly.",
    sandboxCostWindowSwitch(p.days));
  if (!c) {
    return lead + (p.status === "error"
      ? `<div role="alert" style="font-size:13px;color:var(--fg-70)">Couldn't load sandbox costs. <button type="button" data-act="platReload" class="cnpy-mutelink" style="padding:0;font-size:13px;font-weight:500;color:var(--accent)">Try again</button></div>`
      : `${skeleton("plat-sbx", "Loading sandbox costs…", skCard(`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:18px;padding:18px 20px">${skList(4, () => `<span style="display:block">${skBar(64, 8)}<span style="display:block;margin-top:10px">${skBox(56, 24)}</span><span style="display:block;margin-top:8px">${skLine("70%", 12, 1.5)}</span></span>`)}</div>`, "overflow:hidden"))}${skRows("plat-sbx-rows", "Loading sandbox costs…", 3, { trail: 120, pad: "14px 0" })}`);
  }
  if (!c.synced_at) return lead + dashed("No sandbox costs yet", NEVER_SYNCED);

  const trovSeries = c.series.map((d) => d.trov_usd);
  const accountSeries = c.series.map((d) => d.account_usd ?? 0);
  const top = tiles([
    { label: "Daytona bill", value: formatUsd(c.account_usd), sub: `whole account, ${c.days} days`, spark: sparkline(accountSeries, "var(--fg-55)", "Daytona bill per day", 30) },
    { label: "Trov's sandboxes", value: formatUsd(c.trov_usd), sub: `${c.trov_sandboxes} ${c.trov_sandboxes === 1 ? "sandbox" : "sandboxes"}`, spark: sparkline(trovSeries, TROV_COLOR, "Trov's sandboxes' cost per day", 30) },
    { label: "Other use", value: formatUsd(c.other_usd), sub: "same account, not created through Trov" },
    { label: "Running now", value: String(c.running.length), sub: c.running.length ? `about ${formatUsdHour(c.running_usd_h)} at list rates` : "nothing running" },
  ]);
  const chart = `<div style="padding:16px 20px;border-top:1px solid var(--border)"><div style="${LABEL};margin-bottom:10px">Per day (UTC)</div>${costBars(c.series)}</div>`;
  const card = `<div${surface("overflow:hidden", { cls: `plat-cq${p.status === "loading" ? " plat-busy" : ""}` })}>${top}${chart}</div>`;

  const running = c.running.length
    ? `${section("Running now", `as of ${esc(relTime(c.running.reduce((a, r) => (r.seen_at && r.seen_at > a ? r.seen_at : a), c.synced_at)))}`)}<div${surface("overflow:hidden", { cls: "plat-table" })}>${head("plat-sbx-run-grid", ["Sandbox", "Organization", "Size", "Per hour", "So far", "Ran", "Created by"])}${c.running.map(runningRow).join("")}</div>`
    : "";
  const orgs = c.orgs.length
    ? `${section("By organization", `last ${c.days} days`)}<div${surface("overflow:hidden", { cls: "plat-table" })}>${head("plat-sbx-org-grid", ["Organization", "Cost", "Sandboxes", "Ran", "Running now"])}${c.orgs.map(orgRow).join("")}</div>`
    : `<div style="margin-top:14px">${dashed(`No sandbox ran in the last ${c.days} days`, "An organization's sandboxes appear here once Daytona bills them.")}</div>`;
  const topRows = c.top.length
    ? `${section("Most expensive sandboxes", `last ${c.days} days`)}<div${surface("overflow:hidden", { cls: "plat-table" })}>${head("plat-sbx-top-grid", ["Sandbox", "Organization", "Created by", "Ran", "Cost"])}${c.top.map(topRow).join("")}</div>`
    : "";
  const foot = `<div style="${QUIET};margin-top:12px;line-height:1.5">${esc(c.since)} to ${esc(c.until)} (UTC). Daytona's bill was last read ${esc(relTime(c.synced_at))}; today's figures grow until the day is over. "Per hour" is a running sandbox's size at Daytona's list rates, and "Ran" is its billed CPU time over its CPUs ("—" where Trov never saw its size).</div>`;
  return `${lead}${card}${running}${orgs}${topRows}${foot}`;
}
