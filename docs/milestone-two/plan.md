# Milestone two plan: six card features

**Status: built and verified on December 5, 2026; see [Results](#results).** This plan extends [milestone one](../milestone-one/README.md). Its [contract](../milestone-one/contract.md) still applies: one lookup on explicit shopper intent, no automatic retries, no prices or savings totals, and no secrets, session IDs, codes or link queries in logs.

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

## Results

**B1–B6 are met.** `npm run check` is clean and `npm test` reported 110 passed, zero failed, when the six features were finished. An independent review of the merged change found no blocking defect.

| ID | Evidence |
|---|---|
| B1 | `test/cache.test.ts`. Live: two cards checked against guitarcenter.com made one provider request; the second check took 1 ms and showed the first check's time. |
| B2 | `test/deals.test.ts`, `test/reader.test.ts`. Live: "Minimum order $199.00" on the two tested offers and "Ended Dec 2, 2026" on the third. |
| B3 | `test/deals.test.ts`, `test/reader.test.ts`, fixture browser run. guitarcenter.com returned no deals on December 5, so the deals list has only been seen with example data. |
| B4 | `test/metrics.test.ts`, `test/http.test.ts`, browser run: clicks and checks landed on the right card. |
| B5 | `test/http.test.ts`, browser run at 390px and 1280px. |
| B6 | `test/hosted.test.ts`, browser run through a local TLS proxy. Nothing is deployed. |

**Changes after review.** An end date that has passed reads "Ended", and a midnight timestamp is shown as a date. A deal that has not started says when it starts. A deal whose own link is missing or not text uses the store link. A check answered by a call another check started counts as reuse. An empty `LOOKUP_CACHE_SECONDS` counts as unset. An expired hosted-mode grant tells the reader to open the access link again.

**Known limits.**

- Hosted mode relies on the proxy for HTTPS, puts the access token in the first URL (proxy logs may record it) and does not limit token guesses beyond the 24-character minimum.
- The grant cookie is `SameSite=Strict`, so an access link followed from another site needs one "Try again".
- Anyone who can open the reader can read `/api/metrics` and add click counts through `/api/events`.
- A deal's `amountOffCents` is sent to the reader but not shown; the deal's title carries it.
- Deals beyond the first five are dropped.
- Tests and `src/reader/client.js` are not type-checked.

**Reader redesign, December 5.** After a design critique the result now leads with the offers and keeps provenance in "About this check". Each offer row leads with its test result and date, links are named for where they go, wording is plain, times are local, the check shows a waiting state, and the shell gained a dark theme, an index grid, a styled access page and an illustration. The suite reported 125 passed then and reports 146 after the review fixes that followed. A live run against guitarcenter.com rendered three offers in both themes at 390px and 1280px with no page errors, no horizontal scroll and no third-party requests.

**Summary line and return prompt, December 5.** A line above the offers says how many current offers passed their last checkout test, and a shopper who follows an offer link and returns is asked what happened. The suite reports 148 passed.

**Deals with live data: still not seen.** A temporary target.com card was checked live. The provider's answer for that store carries deals, but its state is `untested`, and deals are shown only for the `offers` and `empty` states, so the reader correctly showed none. Whether code-free deals should also show for an `untested` store is an open product decision.

**Quota.** Twelve lookups were spent on December 5 (UTC): two re-checks of the earlier fixes, three diagnostic reads of the answer shape, six end-to-end runs and the target.com check.

