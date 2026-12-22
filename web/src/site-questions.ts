// The landing's Questions: what people ask about the product, before the pricing questions (pricing.ts
// `pricingQuestions`, which /pricing shows on its own). The landing shows `landingQuestions` in one accordion
// (`questionsSection`), and the SAME list is its FAQPage structured data (site-prerender.ts →
// shared/site-pages.ts `faqPageLd`) — the one page that marks
// them up (test/site-pages.test.ts holds the two together).
//
// Each answer is TRUE to the code: the MCP endpoint is SITE_ORIGIN's, the sign-in is the OAuth server
// in src/auth/oauth.ts (RFC 9728 metadata, RFC 7591 registration, https or loopback redirects only),
// and a client named here is one whose sign-in that server accepts (docs-content.ts, Connect).
// Each thing is said once (landing.ts): sign-up, prices and the source are said elsewhere and linked.

import { SITE_ORIGIN, pagePath } from "@shared/site-pages";
import { OFFERED_PLAN_IDS, PLANS } from "@shared/plans";
import { PRICING } from "@shared/pricing";
import { pricingQuestions, type PricingQuestion } from "./pricing";

export function productQuestions(): PricingQuestion[] {
  return [
    {
      q: "What is Trov?",
      a: "Trov is one place for a small team and its coding agents: docs, decisions, tickets, roadmap, handoffs, deploys and a feed of what shipped. It is shared memory: people use it in the browser, and agents read and write it over MCP. Agents propose changes to docs and decisions, and a person approves what becomes official.",
    },
    {
      q: "How is it different from a README or a wiki?",
      a: `A README or a wiki is text someone has to remember to update, and an agent reading it cannot tell a settled page from a stale one. In Trov, agents load what the team already decided before they work and write back what actually shipped when you ask. Every doc and decision they find says whether it is settled or only proposed, every version of a doc is kept, and a change to a doc or a decision becomes official only when a person approves it. <a href="${pagePath("docs-concepts")}">How that works</a>.`,
    },
    {
      q: "Does it work with Claude Code, Cursor and other MCP clients?",
      a: `Yes. Trov is a remote MCP server at ${SITE_ORIGIN}/mcp, over Streamable HTTP. A client that supports MCP's OAuth sign-in finds everything it needs on its own and opens Trov in your browser: Claude Code, Claude Desktop and claude.ai, ChatGPT (as an app in developer mode), VS Code, Codex, and recent versions of Cursor. A client that cannot sign in can send a Trov token you already have as a header. Claude Code also has a plugin with the skills that run the loop. <a href="${pagePath("docs-connect")}">Setup for each client</a>.`,
    },
  ];
}

/** Every question the landing shows, in its order: the product's, then the pricing ones marked for it. */
export function landingQuestions(): PricingQuestion[] {
  return [...productQuestions(), ...pricingQuestions(OFFERED_PLAN_IDS.map((id) => PLANS[id]), PRICING).filter((x) => x.landing)];
}
