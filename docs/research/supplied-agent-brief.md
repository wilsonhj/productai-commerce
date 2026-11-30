# AGENTS.md — `simplycodes-holiday-sprint`

> **Repository path:** `AGENTS.md`  
> **Audience:** Human developers and AI coding agents (Claude Code, Cursor, Codex, Gemini)  
> **Scope:** Shared verified context, MCP compliance invariants, and execution rules for the December 6, 2026 Santa Monica build sprint.

## 1. Documentation Map

Read these companion files before planning, designing, or writing code in this repository:

| Repository Path | Purpose |
| :--- | :--- |
| `.specify/memory/constitution.md` | Non-negotiable Spec Kit project constitution (engineering, security, MCP compliance, 4-hour sprint rules) |
| `docs/product-ai-research.md` | Verified company profile, three-surface architecture, ADP v4.5, Cryptographic Diode, and 2026 research dossier |
| `docs/simplycodes-mcp-reference.md` | Developer reference for both MCP endpoints, all 7 tools, auth, payload behaviors, rate-limit guidance, and Rules of the Road |
| `docs/luma-sprint-brief.md` | December 6, 2026 event logistics, judging panel focus areas, IP/prize terms, and 4-hour execution playbook |

## 2. Verified Context Snapshot

- **Company:** Demand.io, Inc. dba [Axioms.ai](https://axioms.ai) (founded 2009 in San Francisco; HQ at 12100 Wilshire Blvd #950, Los Angeles, CA 90025 since 2012). 100% founder-owned, bootstrapped, profitable, $0 VC, ~$20M–$22M annual revenue, $100M+ valuation.
- **Leadership:** CEO [Michael Quoc](https://product.ai/about/michael-quoc/); Chief Architect Bri Stanback.
- **Three Surfaces:**
  - **[Axioms.ai](https://axioms.ai)** ([About](https://axioms.ai/about/)) — Universal Truth Graph (61,604 statements across 220 categories as of Oct 2026), [ADP v4.5](https://axioms.ai/methods/), [Truth Packs](https://axioms.ai/packs/), and the [MCP/REST gateway](https://axioms.ai/developers/).
  - **[Product.ai](https://product.ai)** ([About](https://product.ai/about/)) — 23 published [Buying Guides](https://product.ai/guides/) (1,438 findings), The Checker (beta), [Confident No disqualifiers](https://product.ai/axiomatic-intelligence/), and the [Cryptographic Diode](https://product.ai/merchants/).
  - **SimplyCodes** — 500,000+ merchants, 75M+ promos/day, $1B+ annual verified checkout volume, >95% of revenue.
- **Disambiguation (Do Not Confuse):** [ProductAI](https://www.productai.photo/) by Shape is an unrelated lookalike photo service. Never cite it, link to it, or import assumptions from it.
- **Sprint Target:** December 6, 2026 (10:30 AM – 6:00 PM PT) at 12100 Wilshire Blvd., Ste. 950 (Santa Monica / West LA); 25 vetted builders (30 approved), solo or teams up to 4; Explorer ($0) tier + optional affiliate rev-share; IP stays with builders; Grand Prize is a paid 3-week January Mission.

## 3. Coding-Agent Operating Rules

All agents (Claude Code, Cursor, Codex, Gemini) and contributors working in `simplycodes-holiday-sprint` must follow these operating rules:

### Source-of-Truth & Anti-Hallucination Discipline
- **Never invent URLs, stats, error codes, or schemas.** Use only facts verified in this repository's docs or retrieved directly from [Axioms Developer Docs](https://developers.axioms.ai/) and [`developers.axioms.ai/llms.txt`](https://developers.axioms.ai/llms.txt).
- **Check `llms.txt` before coding tool payloads.** Exact JSON input/output schemas, HTTP/JSON-RPC error codes, and numeric rate-limit ceilings are maintained in [`developers.axioms.ai/llms.txt`](https://developers.axioms.ai/llms.txt) and [Axioms Developer Docs](https://developers.axioms.ai/). Do not guess field names.
- **Never fabricate promo codes or product prices.** All promo data must come live from the SimplyCodes MCP server.

### Non-Negotiable MCP Integration Invariants
1. **Transport:** Use Streamable HTTP with protocol version `2025-06-18` and persist the `mcp-session-id` header across session requests.
2. **Endpoints & Scope:**
   - `https://mcp.axioms.ai/mcp` (`fact_checking`, invite-only preview): `axioms_ground`, `axioms_check`.
   - `https://mcp.axioms.ai/mcp/deals` (`promo_codes`, manual approval; public self-serve >= Dec 15, 2026): `axioms_resolve_checkout`, `verify_promo_code`, `get_merchant_codes`, `get_merchant_verification`, `report_code_outcome`.
3. **Auth:** Authenticate via Bearer API key (`ax_live_...`, `ax_test_...`, or legacy `pai_live_...`) or OAuth (`auth.axioms.ai`).
4. **Known Payload Realities:**
   - On the **Explorer ($0)** tier, responses return `reveal_url` instead of a literal promo code string. Design UI/agent flows around `reveal_url` and `checkout_link` rather than assuming a raw coupon string.
   - `price` is always `null`. Never assume a numeric price field or crash on `null`.
   - Passing `sku` alone returns `unresolved`. Always provide full merchant/checkout context required by the tool schema.
5. **Rules of the Road (Mandatory in Every PR & Demo):**
   - Keep API keys strictly per developer (never share keys).
   - Attribute the platform in user-facing output.
   - Cite **SimplyCodes** alongside `verified_at` timestamps.
   - Preserve the exact offer ranking order returned by the API (never re-sort or suppress top offers).
   - Relay `checkout_link` verbatim (no URL rewriting, stripping, or hijacking).
   - Limit lookups to one merchant per lookup (no bulk export, scraping, or caching dumps).
   - Wire `report_code_outcome` so checkout outcomes feed back to SimplyCodes.

### Security & Secret Hygiene
- Store API keys (`ax_live_...`, `ax_test_...`, `pai_live_...`) and OAuth credentials strictly in local environment variables (`.env`, gitignored).
- Never commit secrets, session tokens, or live `mcp-session-id` dumps to Git history, logs, or client-side browser bundles.
- Use `ax_test_...` keys during local development and automated testing whenever supported.

### 4-Hour Sprint Execution Discipline
- Build a working end-to-end vertical slice against `https://mcp.axioms.ai/mcp/deals` before adding UI polish or secondary features.
- Design features to satisfy all three judges' perspectives: MCP engineering hygiene (Isaac Sornborger), SimplyCodes search/merchant resolution and ranking integrity (Dakota Nunley), and commerce/Buying Guides trust UX (Jessica Ho).

## 4. Pre-Commit & Pre-Demo Checklist

- [ ] No API keys (`ax_live_`, `ax_test_`, `pai_live_`) or OAuth tokens in tracked files or client bundles.
- [ ] Streamable HTTP (`2025-06-18`) and `mcp-session-id` handling verified against live/test endpoint.
- [ ] UI/agent handles Explorer tier `reveal_url`, `price: null`, and `unresolved` responses gracefully.
- [ ] SimplyCodes attribution and `verified_at` timestamp rendered alongside every deal.
- [ ] Offer ranking order preserved verbatim; `checkout_link` relayed verbatim.
- [ ] One merchant per lookup enforced; no bulk-export loops.
- [ ] `report_code_outcome` wired and tested in the demo path.
