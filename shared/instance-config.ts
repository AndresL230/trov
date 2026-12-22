// What a deployment tells the web app about itself (docs/architecture/env.md › This instance): which sign-in
// buttons work, whether it is a self-hosted copy, whether billing is on, and the public values a page names
// (its origin, its source, who runs it, where to write). Served PUBLIC at `GET /api/instance`
// (src/instance.ts `instanceConfig`); booleans and public values only, never a secret.
//
// Zod-free and pure: the SPA imports it as values (the fallback below), and so does the Worker.
import { SITE_ORIGIN } from "./site-pages";
import { LEGAL_ENTITY, TROV_SOURCE_REPO } from "./legal-core";
import { PLATFORM_FROM_ADDRESS } from "./sender";

export interface InstanceConfig {
  /** `TROV_SELF_HOSTED = "true"`: plan limits are lifted (every org reads as Enterprise). The web hides pricing,
   *  upgrade and checkout, and the hosted service's marketing pages. */
  selfHosted: boolean;
  /** Which sign-in providers work here: true only when BOTH the client id and the secret are set. */
  signIn: { github: boolean; google: boolean };
  /** `restricted` when `TROV_SIGNUP_ALLOW` is set: a new person who matches none of it, and holds no pending
   *  invitation, is refused at sign-in (`/?denied=signup`). `open` otherwise. */
  signup: "open" | "restricted";
  /** Stripe billing is configured (the same test as `GET /api/billing/config`'s `available`). */
  billing: boolean;
  /** An Anthropic key is set, so Trov's AI can run here. False: the create dialog and the guided setup say nothing
   *  about AI. Whether a key is set, never the key. */
  ai: boolean;
  /** The `SANDBOX` service binding is present. */
  sandboxes: boolean;
  /** The instance's public origin, no trailing slash: `PUBLIC_ORIGIN`, else the request's own origin. */
  publicOrigin: string;
  /** Where the source of this instance is (AGPL-3.0 §13): `TROV_SOURCE_REPO`, else the upstream repository. */
  sourceRepo: string;
  /** Who runs the instance (the footer's line): `LEGAL_ENTITY`, else the hosted service's company on a hosted
   *  deployment, else null (a self-hosted one that named none: no company line, and the hosted service's
   *  Terms and Privacy are not this instance's). */
  legalEntity: string | null;
  /** The hosted service's Terms, Privacy and Refunds apply here (`legalEntity` is the hosted company). False: hide
   *  those pages' links and the sign-up consent sentence; the source link (AGPL-3.0 §13) stays either way. */
  legalPages: boolean;
  /** The address mail is sent from: `MAIL_FROM`, else hello@trov.dev (what Org settings › Notifications shows). */
  mailFrom: string;
  /** Where a person writes to: `SUPPORT_NOTIFY_EMAIL`, else `MAIL_FROM`'s address, else the hosted service's. */
  contactEmail: string;
  /** Self-hosted with `TROV_SHARE_REPORTS = "true"`: a bug report or feature request also goes to trov.dev, and the
   *  support form says so before it is sent. Always false on the hosted service. */
  sharesReports: boolean;
}

/** The path it is served at. */
export const INSTANCE_CONFIG_PATH = "/api/instance";

/** What the hosted service (trov.dev) answers: the web's fallback when the request fails, so a failed read
 *  changes nothing there. */
export const HOSTED_INSTANCE_CONFIG: InstanceConfig = {
  selfHosted: false,
  signIn: { github: true, google: true },
  signup: "open",
  billing: true,
  ai: true,
  sandboxes: true,
  publicOrigin: SITE_ORIGIN,
  sourceRepo: TROV_SOURCE_REPO,
  legalEntity: LEGAL_ENTITY,
  legalPages: true,
  mailFrom: PLATFORM_FROM_ADDRESS,
  contactEmail: PLATFORM_FROM_ADDRESS,
  sharesReports: false,
};
