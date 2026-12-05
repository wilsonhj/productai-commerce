# Milestone two plan: six card features

**Status: in progress, December 5, 2026.** This plan extends [milestone one](../milestone-one/README.md). Its [contract](../milestone-one/contract.md) still applies: one lookup on explicit shopper intent, no automatic retries, no prices or savings totals, and no secrets, session IDs, codes or link queries in logs.

## Evidence from the live answer (December 5)

Three diagnostic reads (guitarcenter.com, target.com, bestbuy.com) showed fields the public catalog does not document:

- Each offer can carry `percent_off`, `minimum_spend_cents` and `ends_on`.
- `simplycodes.deals` is a list of code-free store offers with `title`, `percent_off`, `amount_off_cents`, `minimum_spend_cents`, `starts_on`, `ends_on`, `verified`, `deal_url` and `store_url`. It was empty at two of three stores.
- `meta.ttl_seconds` was `"unmeasured"` at all three stores, so the provider gives no cache lifetime.

## Acceptance criteria

| ID | Behavior | Check |
|---|---|---|
| B1 | A second check of the same store within the cache lifetime makes no provider call and shows when the answer was fetched. Errors are never cached. Concurrent checks share one call. `LOOKUP_CACHE_SECONDS` sets the lifetime (default 900, 0 turns it off). | `test/cache.test.ts`, live run with two checks and one provider request |
| B2 | An offer shows its minimum order and end date when the provider gives them. A malformed optional value is dropped; the offer still shows. | `test/deals.test.ts`, `test/reader.test.ts` |
| B3 | Code-free store offers appear in their own list, labeled as not checkout-tested, with links held to the same host rules as offers. They never carry feedback. | `test/deals.test.ts`, `test/reader.test.ts` |
| B4 | The server counts checks, cache reuse and link clicks per card, with no shopper identifier. `GET /api/metrics` returns the counts. | `test/metrics.test.ts`, browser run |
| B5 | Several cards can be served: `/` lists them (or shows the only one), `/cards/<id>` shows one, and a check names its card. | `test/http.test.ts`, browser run |
| B6 | Hosted mode is off by default. With `PUBLIC_HOST` and `ACCESS_TOKEN` both set, the server accepts that host over HTTPS, requires the access token once per browser, and marks cookies `Secure`. With neither set, behavior is unchanged. With only one set, the server refuses to start. | `test/hosted.test.ts` |

## Decisions

- **Cache lifetime** defaults to 15 minutes because the provider states none. The reader shows the fetch time, and the evidence dates are unchanged.
- **Hosted mode is opt-in code only.** Nothing is deployed, and the operator key stays where it is.
- **Counts are in memory** and reset on restart. That is enough for a pilot; durable storage waits for a placement.
- **Optional fields fail soft.** A bad `minimum_spend_cents` or a bad deal is dropped. Required evidence still fails closed.

## Slices and file ownership

| Slice | Owns | Criteria |
|---|---|---|
| Provider answer | `src/deals/result.ts`, `src/deals/fixture.ts`, `test/deals.test.ts`, `test/fixtures/checkout.ts` | B2, B3 |
| Answer cache | `src/deals/cache.ts`, `test/cache.test.ts` | B1 |
| Reader | `src/reader/*`, `test/reader.test.ts` | B1–B5 display |
| HTTP | `src/app.ts`, `src/server.ts`, `src/cards.ts`, `src/metrics.ts`, `src/feedback.ts`, `test/http.test.ts`, `test/milestone.test.ts`, `test/metrics.test.ts`, `test/hosted.test.ts`, `test/fixtures/http.ts` | B1 wiring, B4, B5, B6 |

Shared types in `src/contract.ts` were settled first, so the slices can be built in parallel.

## Out of scope

Deployment, durable metrics storage, a second provider, and prices or savings totals.
