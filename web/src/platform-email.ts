// Platform › Email (superadmin): the one switch for the digest e-mails, over /api/platform/email. Purely presentational.
import { surface } from "./ui";
import { switchBtn } from "./notifications";
import { skRows } from "./skeleton";

export interface EmailTabProps { status: "idle" | "loading" | "ok" | "error"; data: { digests: boolean } | null; busy: boolean }

export function emailTab(p: EmailTabProps): string {
  if (!p.data) {
    return p.status === "error"
      ? `<div role="alert" style="font-size:13px;color:var(--fg-70);padding:10px 0">Couldn't load the email settings. <button type="button" data-act="platReload" class="cnpy-mutelink" style="padding:0;font-size:13px;font-weight:500;color:var(--accent)">Try again</button></div>`
      : skRows("plat-email", "Loading the email settings…", 1, { trail: 36, pad: "14px 0" });
  }
  const on = p.data.digests;
  return `<div data-plat-digests${surface("padding:16px 20px;display:flex;align-items:flex-start;justify-content:space-between;gap:16px")}>
    <div style="min-width:0">
      <div style="font-size:14px;font-weight:600">Email digests</div>
      <div style="font-size:13px;line-height:1.55;color:var(--fg-55);margin-top:3px">${on
        ? "The daily and weekly emails. Off for everyone until they turn them on in Settings. Turn this off to stop them all, for every organization."
        : "Stopped for everyone, in every organization. What people chose is kept, and applies again if you turn this back on."}</div>
      <div style="font-size:12px;line-height:1.5;color:var(--fg-40);margin-top:6px">Invitations and other one-off emails are not affected.</div>
    </div>
    ${switchBtn("platDigests", null, on, "Email digests", p.busy)}
  </div>`;
}
