/** `GET /api/o/<slug>/proposals/requests` (src/tools/review-requests.ts): what waits in Review beside doc changes and
 *  drafted decisions — a prompt version staged for publishing, and an artifact that is published and not ratified.
 *  Each is a ROW of Review's queue that opens the page where its verdict is given (a prompt's Publish, an artifact's
 *  Ratify): both stay session-cookie routes on their own pages, never MCP. Type-only, so the SPA may import it. */

/** A prompt whose NEWEST version is staged: someone (or their agent, through `save_prompt`) asks for it to be published. */
export interface ReviewPromptRequest {
  slug: string;
  title: string;
  /** The staged version: its number (1 = a new prompt), who saved it, their one-line summary, and when. */
  version: number;
  author: string;
  summary: string;
  created_at: string;
  /** The first lines of the staged body (capped), for the reading pane. */
  excerpt: string;
}

/** An artifact the viewer can read whose latest version is published and not ratified. */
export interface ReviewArtifactRequest {
  slug: string;
  title: string;
  kind: string;
  area: string;
  /** The latest version: its number, who uploaded it, their one-line summary. */
  version: number;
  author: string;
  summary: string;
  /** When the current content went live (`published_at`), else the latest version's date. */
  at: string;
}

export interface ReviewRequests {
  prompts: ReviewPromptRequest[];
  artifacts: ReviewArtifactRequest[];
}
