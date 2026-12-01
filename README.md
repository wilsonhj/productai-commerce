# Product.ai commerce prototype

A holiday shopping client on SimplyCodes Verified Deals (via mcp.axioms.ai): check a store or a code before checkout, with tested evidence and dates instead of guesses. It implements the first vertical slice of the publisher savings card plan as a dependency-free Node server rather than the Next.js app the specs propose.

## What it does

A holiday gift guide and savings desk on SimplyCodes Verified Deals:

- **Find codes** for any store (name, domain or pasted URL): one `get_merchant_codes` call on an explicit click, provider ranking kept, success rate and last checkout test shown, reveal and store links relayed verbatim.
- **Got a code? See if it is real**: `verify_promo_code` returns SimplyCodes' dated verdict (worked, tested and failed on named channels, untested, withheld).
- **Gift guide cards** with a "Check store savings" button and an always-visible retailer link.
- **Did it work?** after a reveal: `report_code_outcome` is sent only for a `code_ref` this server served live for that lookup, once. Fixtures, unknown lookups and foreign refs write nothing upstream.
- Distinct views for no working codes, untested, withheld, stale, merchant mismatch, rate limited, access pending and outage. The page stays usable in every one.

## Local development

Use Node.js 24 (22.18+ also runs it). No dependencies; TypeScript runs through native type stripping.

```sh
npm run dev                      # offline replay: labeled sample answers, no key needed
SIMPLYCODES_API_KEY=ax_live_... npm run dev    # live SimplyCodes answers
npm test                         # adapter, MCP transport and outcome-binding tests against a fake MCP server
SIMPLYCODES_API_KEY=ax_live_... npm run discover -- rei.com   # day-of smoke test, redacted output
```

Open http://127.0.0.1:3000. Without a key the app runs in **offline replay** and says so in a banner; the sample stores `offers.example`, `no.example`, `untested.example`, `withheld.example`, `stale.example`, `ratelimited.example`, `pending.example` and `down.example` each exercise one state. See `.env.example` for settings.

## Layout

| Path | Role |
|---|---|
| `src/simplycodes/mcp-client.ts` | Streamable HTTP MCP client: handshake, session reuse and re-init, JSON or SSE replies, typed failures (HTTP 401/429, JSON-RPC errors, `isError` tool refusals) |
| `src/simplycodes/offers.ts` | Validates answers against the published output schema; rejects unknown shapes rather than rendering them; drops non-https links |
| `src/simplycodes/service.ts` | Live vs replay, 60 s per-store cache, served `code_ref` binding, outcome dedupe |
| `src/simplycodes/fixtures.ts` | Synthetic, clearly labeled replay answers on example.com |
| `src/server.ts`, `src/page.ts`, `src/guide.ts` | Routes (`/`, `/health`, `GET /api/offers`, `POST /api/check-code`, `POST /api/outcome`), page and sample guide copy |
| `scripts/discover.ts` | Lists tools and makes one named-merchant read, printing only a redacted summary and schema fingerprint |

Tool contracts follow the [developer manual](https://developers.axioms.ai/) and its `tools.json` as of December 1, 2026. No authenticated call has been made yet; run `npm run discover` with the approved key before relying on live behavior.

## Research and implementation specs

- [Product decision and comparison](docs/README.md)
- [Truth Graph research and shared architecture](docs/platform/research-and-architecture.md)
- [Publisher savings card](docs/applications/01-publisher-card.md)
- [Gift-budget checker](docs/applications/02-budget-checker.md)
- [Earbud fit adviser](docs/applications/03-fit-adviser.md)
- [Merchant promotion evidence desk](docs/applications/04-promotion-qa.md)
- [Engineering handoff and acceptance cases](docs/platform/delivery-handoff.md)
- [Interface examples](docs/interaction-examples.html). Open the file locally to interact with the examples.

## Review of the supplied materials

Read the [critical review and first integration milestone](docs/critical-review.md) before implementing the specifications. The [original hackathon research](docs/research/hackathon_research.md) and [supplied agent brief](docs/research/supplied-agent-brief.md) are preserved for provenance. The [contributor guide](AGENTS.md) applies to this checkout.
