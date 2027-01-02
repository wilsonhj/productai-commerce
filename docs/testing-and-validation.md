# Testing and validation

This guide covers the automated tests, the manual checks for each way of running the card, and the checklist to complete before a demo or pilot.

To just run the card, see the [README](../README.md). The rules these checks protect are the [product rules](product-rules.md), and [architecture](architecture.md) says where each rule is enforced. For what the routes return field by field, see the [API reference](api.md). For the settings used below, see [configuration](configuration.md).

Conventions used in every procedure:

- Run commands from the repository root with Node 24 (`node --version` prints `v24.x`).
- The server is on port 3000 unless a step says otherwise. Set `PORT` to change it, and change `BASE` in the commands to match.
- Values such as `example-passphrase-not-secret-0001` are placeholders of valid length. They are not secrets. Never paste a real key, passphrase or operator token into a command you will share.
- Expected output is what the author observed. Times, dates, session IDs and durations differ on each run.

## What was run for this guide

The procedures were run on December 6, 2026, on Linux with Node 24.23.0, npm 11.21.3 and curl 8.5.0, against the code as imported that day. Servers were started on spare ports, not on 3000.

| Procedure | Status |
|---|---|
| `npm ci`, `npm run check`, `npm test` (section 1) | Run. `npm ci` was run as `npm ci --ignore-scripts`. |
| Running one file or one test by name (section 2) | Run. |
| Fixture mode with curl, including every negative check (section 4) | Run. |
| `scripts/validate-fixture.sh`, passing and failing (section 4) | Run. |
| Browser walkthrough (section 4) | Run in headless Chromium with Playwright 1.63.0 at 1440x900 and 390x844. Items not run are marked in the checklist. |
| Hosted profile with curl (section 5) | Run, in fixture mode. |
| Pilot profile with curl (section 5) | Run, in fixture mode. |
| Hosted and pilot profiles in a browser through a TLS proxy | Not run. |
| Live store check against the provider (section 6) | Not run by the author of this guide. The importer ran two live checks the same day on the same code; the results are recorded at the start of section 6. The steps in 6.2 to 6.5 were not replayed word for word. |
| Live-mode drill: missing key (section 6) | Run. The code path makes no outbound request; a guard that records any outbound request recorded none. |
| Live-mode drill: pilot allowance of zero (section 6) | Run, with a placeholder key. Same guard, no outbound request. |
| Docker image (section 7) | Not run on the authoring machine (no Docker daemon). The image's settings were run without a container. |
| GitHub Actions workflow (section 1) | Not run. Described from `.github/workflows/test.yml`. |

## 1. Quick start

```sh
npm ci
npm run check
npm test
```

| Command | What it proves | Expected result | Time observed |
|---|---|---|---|
| `npm ci` | The exact dependency versions in `package-lock.json` install. There is no build step. | Exit status 0 | 2 s with a warm npm cache |
| `npm run check` | `tsc --noEmit` finds no type error in `src/`, and `node --check` finds no syntax error in the browser script `src/reader/client.js`. | Only the two script header lines, exit status 0 | 2 s |
| `npm test` | All behavior tests pass, offline. | Passed count equals test count, with zero failures and skips. | About five seconds on the reference machine |

`npm run check` type-checks `src/` only (`tsconfig.json` includes `src`). Test files are not type-checked. Node removes their type annotations when it runs them, so a type mistake in a test shows up only if it changes what the test does.

Expected output of `npm run check`:

```
> productai-commerce@0.1.0 check
> tsc --noEmit && node --check src/reader/client.js
```

Shortened `npm test` output from the December 6 run follows. Current totals include additional tests.

```
> productai-commerce@0.1.0 test
> node --test test/*.test.ts

✔ a second lookup within the lifetime makes no provider call and keeps the first fetch time (2.237408ms)
✔ the merchant is matched without regard to case (0.306898ms)
{"operation":"lookup","durationMs":2,"state":"offers","status":200}
...
✔ an abandoned discovery can still terminate its negotiated remote session (100.992699ms)
ℹ tests 276
ℹ suites 0
ℹ pass 276
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4019.142418
```

Node's total includes subtests. The JSON lines mixed into the output are request logs from the local test servers.

### What CI runs

`.github/workflows/test.yml` runs on every push and pull request, on `ubuntu-latest`, with read-only repository permission:

1. Check out the code.
2. Install the Node version named in `.nvmrc` (24), with the npm cache.
3. `npm ci`
4. `npm run check`
5. `npm test`

The separate [fixture workflow](../.github/workflows/fixture-validation.yml) checks hosted and pilot access over loopback HTTPS, builds the Docker preview, runs `scripts/validate-fixture.sh` and tests browser journeys in Chromium. Both workflows use offline fixtures and need no provider key.

## 2. Test suite map

The table records counts from earlier runs. To get the current count for a file, run it separately and read the `tests` line. These two suites check that search results withhold members-only prices and keep public prices when only free shipping requires membership.

```sh
node --test test/engine-offers.test.ts
node --test test/search-boundaries.test.ts
```

The rows for these two files use the counts from `e99fe49`. At `3ddf0cc`, these commands reported 47 and 9 tests respectively.

| File | Recorded tests, including subtests | ID prefixes | Behavior it guards |
|---|---|---|---|
| `test/cache.test.ts` | 23 | none | Answer reuse (`src/deals/cache.ts`): the lifetime and its exact boundary, one stored answer per store, errors never stored, concurrent checks sharing one provider call, each caller getting its own copy, `0` turning reuse off. |
| `test/listing.test.ts` | 17 | none | Browser and case searches agree on title condition, incompatible variants and price conflicts. |
| `test/catalog.test.ts` | 10 | none | Camera bodies, keyboard variants, links, incorrect models, accessory conflicts and grey-market listings. |
| `test/retailer-snapshots.test.ts` | 12 | none | Fixed product URLs, exact SKU, currencies, ambiguous product and offer scopes, missing metadata and bounded responses. |
| `test/retailer-catalog.test.ts` | 35 | none | Seller configuration, UPC and brand aliases, nested Brand scopes, placeholder titles, explicit new condition, safe links, related offers, inert HTML and reasons for manual checks. |
| `test/retailer-delivery.test.ts` | 19 | none | Delivery and shipping terms on seller pages: description prose that disqualifies only through a clear statement about the unit, and a shipping destination equal to the storefront market. |
| `test/retailer-guards.test.ts` | 6 | none | Seller-page guards: non-200 and non-HTML responses, repeated copies, quantity limits, unclosed microdata, export storefronts and ambiguous rows kept as links. |
| `test/comparison.test.ts` | 37 | none | Offer selection, title matching, scope and evidence. |
| `test/comparison-http.test.ts` | 8 | none | Research and retail requests, limits and profile checks. |
| `test/comparison-search.test.ts` | 23 | none | Named models, markets, filters and local pricing. A country, nationality or unit used as an ordinary word, or "the new <model>", changes neither the market nor the condition. |
| `test/research-stock.test.ts` | 6 | none | Stock updates, filtered price changes, out-of-order observations and timestamp ties. |
| `test/research-retailers.test.ts` | 10 | none | Direct prices, stock, budgets, advisor scope and source failures. |
| `test/comparison-preferences.test.ts` | 40 | none | Budget and condition preferences. |
| `test/comparison-retail-evidence.test.ts` | 52 | none | Published policies and deal wording. |
| `test/engine-postal.test.ts` | 4 | none | Stored postal digits, mixed scripts and intermediate encodings across case pages and outgoing requests. |
| `test/engine-market-search.test.ts` | 8 | none | Seller markets, complete price tokens and ambiguous amounts. |
| `test/catalog-observations.test.ts` | 2 | none | Opt-in catalog checks scoped to the purchase case. |
| `test/retailer-markets.test.ts` | 1 | none | Only requested seller markets receive requests. |
| `test/competitor-price.test.ts` | 2 | none | Competitor prices must be confirmed before either ranking. |
| `test/engine-case.test.ts` | 36 | none | Offline comparisons, eligibility and the decision time. |
| `test/case-inventory.test.ts` | 13 | none | Stock across a seller's paths: sellouts, decision time, and later orderable observations that must not clear a sellout. |
| `test/engine-server.test.ts` | 77 | none | The purchase-case MCP server (`src/engine/server.ts`) with stand-in sources: core case tools, stdio entry, validation, refusals before any outside call, store checks, policy search, code checks and outcome reporting. |
| `test/engine-server-truth.test.ts` | 21 | none | Purchase-case Truth Graph tools (`case_consult`, `case_ground_shelf`, `case_check_claim` in `src/engine/server.ts`): previews and one-use approvals, personal-detail and link-query scrubbing, shelf confirmation, claim polling and allowances. |
| `test/engine-server-offers.test.ts` | 7 | none | Purchase-case offer search tool (`case_find_offers` in `src/engine/server.ts`): item-only queries, postal-code rejection, unrecorded search leads, query-stripped stored links and allowances. |
| `test/engine-offers.test.ts` | 44 | none | Seller leads from web and shopping search (`src/engine/offers.ts`): part-number naming, currencies, and the amounts that never become a lead price (qualified, plan, table, member and non-new prices). |
| `test/price-context.test.ts` | 12 | none | Split amounts, numeric policies, tables, breadcrumbs, requested lens kits and accessory prices. |
| `test/item-labels.test.ts` | 14 | none | Titles and amounts that are not the requested item's price: accessories, parts, boxes, manuals and plans, other products' amounts, former prices and amounts without VAT or GST, with ordinary wording that must keep its price, and hostile text at the length limit. |
| `test/discovery.test.ts` | 15 | none | Local access, preview and approval, exact product and market matching, provider failures, shortlist links and local reader assets. |
| `test/cross-border.test.ts` | 7 | none | Manual entry, conversion, Easter expiry, amount-first seller labels, current observations and seller withdrawal. |
| `test/reference-rates.test.ts` | 7 | none | Local access, anonymous GET, cache boundaries, Easter, invalid tables and bounded error logs. |
| `test/landed-costs.test.ts` | 9 | none | Landed-cost arithmetic: each charge once, card fees and VAT deductions rounded half up once, blanks kept unknown, pasted amounts, and explicit confirmation of EU shipment. |
| `test/landed-costs-panel.test.ts` | 3 | none | The worksheet panel: a new rate keeps charges and asks for a recheck, a changed or withdrawn offer clears them, and error messages name the field type. |
| `test/listing-reading.test.ts` | 7 | none | Listing text that must not withhold a price (currency-like words, mentions of members, deposits or optional trade-ins, counts with units after a price), shopping and comparison snippets that confirm or contradict a title's condition, and postal codes withheld without touching amounts or relaxing a note for a link elsewhere. |
| `test/search-boundaries.test.ts` | 4 | none | Rentals and imports, condition labels and unpriced product links. |
| `test/engine-policy.test.ts` | 11 | none | The seller policy search (`src/engine/policy.ts`). |
| `test/engine-truth.test.ts` | 11 | none | The Axioms.ai Truth Graph client (`src/engine/truth.ts`). |
| `test/engine-macbook.test.ts` | 30 | none | A worked MacBook case: ranking, price matches, credits and the checkout brief. |
| `test/engine-espresso.test.ts` | 8 | none | A worked espresso-machine case with estimated lines. |
| `test/claims.test.ts` | 6 | none | Local access, explicit claim checks, pending IDs, allowance, failures and the Axioms transport stub. |
| `test/comparison-perplexity.test.ts` | 10 | none | Search selection, prompt privacy, price evidence, product links, unconfirmed condition under “new only”, rentals and malformed responses. |
| `test/deals.test.ts` | 81 | B2, B3 | The live MCP client and answer mapping (`src/deals/live.ts`, `src/deals/result.ts`) through a stubbed transport: tool discovery, the lookup request, verdict-to-state mapping, rejection of malformed answers, accepted spellings of the store domain, error codes without retries, the hold after a rate limit, the single deadline with no cancellation request after it, the pilot request allowance, the wait for a feedback place, feedback receipts, offer terms and code-free store offers. |
| `test/feedback.test.ts` | 4 | none | Feedback tokens (`src/feedback.ts`): bound to one reader, expire after 30 minutes, at most one provider write, replayed and conflicting submissions. |
| `test/hosted.test.ts` | 26 | B6, C1, C2 | The hosted gate checks the host, origin, access link, grants and their 12-hour expiry, `Secure` cookies and startup refusals. Photo and font revalidation requires a current grant. The pilot profile: passphrase form, a repeated passphrase from an admitted browser, a `GET` of the entry address, grant limit, operator-only metrics, per-grant write limit, feedback ceiling. The startup refusals include every run with `VERCEL=1`. |
| `test/http.test.ts` | 8 | A1, A6, B5 | Routes and methods, rejection of bad input before any lookup, the 4096-byte body limit, cross-origin refusal, the card index and card pages. |
| `test/metrics.test.ts` | 7 | B4 | Per-card counts for checks, reuse, feedback and clicks, validation of click events, the log line format, and that no shopper identifier reaches the counts or the log. |
| `test/milestone.test.ts` | 20 | A3, A4, A5, A7, A8 | End-to-end acceptance over HTTP with a stubbed adapter: offer order and links, every evidence state, error codes staying in live mode, token scope, and exactly one write per confirmed outcome. |
| `test/pilot-settings.test.ts` | 5 | none | Pilot startup rules (`src/pilot.ts`): `PILOT_MODE` values, pilot settings set without `PILOT_MODE`, distinct passphrase, operator token and provider key, whole-number limits, and a fixture pilot that needs no key. |
| `test/product-photos.test.ts` | 16 | none | Exact-model placement, local overrides, static WebP frame headers and dimensions, size and file type, rejected overrides and fallback. |
| `test/reader.test.ts` | 87 | none | Landed charge errors and recovery, EU shipment confirmation, catalog attribution, page HTML, [claim findings and manual follow-ups](../test/reader-claims.ts), [research and retailer check states](../test/reader-research.ts), escaped text, links, offer terms, dates, reuse, feedback and click counting. |
| `test/compare.test.ts` | 40 | none | The buying-options worksheet (`src/reader/compare.js`): which quotes are ranked, the lowest confirmed total and its difference, ties, eligible imports and matches, missing and unreadable amounts, protection wording and when the result updates. |
| `test/purchase-quote-totals.test.ts` | 2 | none | The quote calculator used by the `compare-purchase-options` skill (`.agents/skills/compare-purchase-options/scripts/quote-totals.mjs`). |
| `test/case-page.test.ts` | 71 | none | The local case pages (`src/reader/case.ts`, `src/cases.ts`): the case list, the decision for confirmed, provisional and held cases, the cheaper offer that could change it, row order, cost lines and each held reason, store-check wording, the price-match sheet and its estimate wording, the **Example data** label, the postal code withheld everywhere including free text, escaping and links, unreadable files, path traversal, and the local-only startup rules. |
| `test/case-save.test.ts` | 32 | none | `case_save` through the purchase-case server (`src/engine/server.ts`, `src/cases.ts`): a saved file is a valid case with its store checks and no code references, overlapping saves, the cases directory and file-name rules, `case_load` in a later session (listing, editing, unsaved changes, moving the decision time, copies saved by two sessions or at the same instant, new evidence ids, the withheld postal code), and that saved guidance, claim grades and checkout lookups keep their verification, qualifier, reuse date and evidence date. Uses the in-memory server harness in `test/fixtures/case-server.ts`. |
| `test/reader-interaction.test.ts` | 1 | none | The browser script in a pilot, run in Node with a mocked clock: the waiting announcement, the button lock during a retry delay, and the passphrase prompt for a guest whose grant has expired. |
| `test/session.test.ts` | 12 | none | Shared discovery, ten-page cap, checkout before optional pages, lost sessions without replay, per-call deadlines and bounded cleanup. |
| `test/fixtures/http.ts` | helper | | Starts the application on a free loopback port and sends requests to it. See section 3. |
| `test/fixtures/checkout.ts` | helper | | Synthetic provider answers and the results the application should map them to. See section 3. |
| `test/fixtures/case-server.ts` | helper | | The purchase-case MCP server in memory with stand-in store, checkout and Truth Graph sources, shared by `test/engine-server.test.ts`, `test/engine-server-truth.test.ts`, `test/engine-server-offers.test.ts` and `test/case-save.test.ts`. |

### The ID prefixes

Some top-level test names start with an ID such as `A3`, `B6` or `C1`. The [design record](design-record/README.md) maps A cases to the [milestone one acceptance cases](design-record/milestone-one/delivery.md), B cases to [milestone two](design-record/milestone-two/plan.md) and C cases to [milestone three](design-record/milestone-three/plan.md). The tests describe the current behavior.

| ID | Subject in the design record | Test files that use it |
|---|---|---|
| A1 | `GET` and `HEAD` on `/` and `/health`, unknown paths, unsupported methods; a page load makes no provider call | `http` |
| A3 | Offers shown in the provider's order with source, scope, dates and exact links | `milestone` |
| A4 | Stale, empty, scoped-negative, withheld, untested and unresolved answers, each shown as itself | `milestone` |
| A5 | Access, rate-limit, timeout and malformed-answer errors, with no automatic retry | `milestone` |
| A6 | Inert provider text, and extra client input rejected before a lookup | `http` |
| A7 | No provider write in fixture mode or for a missing, expired or wrong-reader token | `milestone` |
| A8 | One provider write per confirmed outcome, with replay, concurrency and uncertainty handled | `milestone` |
| B2 | Offer terms: minimum order and end date | `deals` |
| B3 | Code-free store offers | `deals` |
| B4 | Per-card counts and `GET /api/metrics` | `metrics` |
| B5 | Several cards: the index, `/cards/<id>`, and a check that names its card | `http` |
| B6 | Hosted mode | `hosted` |
| C1 | Guest entry by passphrase and operator access | `hosted` |
| C2 | Bounded live traffic in a pilot | `hosted` |

A2, A9, A10, B1, C3 and C4 are defined in the design record but appear in no test name. Many top-level tests use descriptive names without an ID.

### Run one file or one test

One file:

```sh
node --test test/http.test.ts
```

```
✔ A1 reader and health routes preserve GET, HEAD, 404 and 405 without a lookup (49.223075ms)
...
ℹ tests 8
ℹ pass 8
ℹ fail 0
```

Tests whose name matches a pattern, in one file. The pattern is a regular expression:

```sh
node --test --test-name-pattern="^C1 " test/hosted.test.ts
```

```
ℹ tests 5
ℹ pass 5
```

One test by part of its name:

```sh
node --test --test-name-pattern="a reused result identifies reuse" test/reader.test.ts
```

```
✔ a reused result identifies reuse and preserves its original check time (3.925062ms)
ℹ tests 1
```

All tests with one ID, across the suite:

```sh
node --test --test-name-pattern="^A6 " test/*.test.ts
```

```
✔ test/cache.test.ts (182.702397ms)
...
✔ A6 both JSON routes reject invalid requests before reaching the adapter (65.246069ms)
✔ A6 a browser on another origin cannot check offers or send feedback (15.379215ms)
...
ℹ tests 11
ℹ pass 11
```

Three things to know:

- Across several files, each file with no matching test is listed as one passing line and counted. The `11` above is 2 matching tests plus 9 files.
- A pattern that matches a parent test also runs its subtests. `"^A5 "` in `test/milestone.test.ts` reports 5 tests: the parent and its four status cases.
- `npm test -- --test-name-pattern="..."` does not filter. The option lands after the file list and every test runs. Call `node --test` directly, with the option before the files.

## 3. How the tests are built

### Fixtures

`test/fixtures/http.ts`:

| Export | What it does |
|---|---|
| `startApp(t, options)` | Calls `createApp` from `src/app.ts`, listens on a free port on `127.0.0.1`, and closes the server when the test ends. Unless the test passes `cards`, the catalog is the first shipped card alone, so `/` is that card's page. |
| `visit()` | `GET /`, asserts a 200 HTML page and an `HttpOnly`, `SameSite` reader cookie, and returns the cookie and the HTML. |
| `post(path, body, cookie)` | Sends JSON with the matching `Origin` header and an optional cookie. |
| `raw(path, options)` | Sends a request through `node:http` with any `Host` header. `fetch` does not allow setting `Host`, so host checks and all hosted and pilot tests use this. |
| `readJson(response, status)` | Asserts the status, a JSON content type and `Cache-Control: no-store`, then returns the body. |
| `scarlett`, `secondCard` | The first shipped card's ID, and a second example card on `example.net`. |

`test/fixtures/checkout.ts`:

| Export | What it is |
|---|---|
| `checkoutEnvelope` | A provider answer in the `axioms/1` shape with two offers. Every value is synthetic. |
| `expectedCheckout` | What `src/deals/result.ts` should map that answer to. |
| `exampleLookup` | A fixture-mode answer as the HTTP route returns it, with `checkedAt` and null feedback tokens. |
| `liveShapeEnvelope`, `expectedLiveShape` | A fuller answer modelled on the shape observed from the provider on December 5, 2026, with offer terms and code-free deals, and its mapping. Every value is synthetic. |
| `revealUrl`, `storeUrl`, `offerRef` | The example links and the synthetic code reference used above. |

### The provider is stubbed at two levels

1. **At the adapter interface.** `createApp` takes a `deals` object with `lookup` and `report` (`Deals` in `src/contract.ts`). HTTP tests pass a small recording object (`recordCalls()`, `recordingDeals()`), then assert which stores were looked up and how many writes happened. A test that expects a request to be refused asserts that the list of lookups is still empty.
2. **At the transport.** `createLiveDeals(apiKey, { fetch, timeoutMs, budget })` in `src/deals/live.ts` takes the `fetch` function it uses for every provider request. `transportStub()` in `test/deals.test.ts` and `providerStub()` in `test/session.test.ts` supply one. The real MCP SDK client runs against it. The stub answers `initialize` with a session ID, `notifications/initialized`, `tools/list` and `tools/call`, refuses the standing `GET` with 405 and accepts `DELETE`. It asserts the endpoint URL, the `Authorization: Bearer example-only` header and `redirect: 'error'`, and records each method so a test can count requests.

Every `createLiveDeals` call in `test/` passes `fetch`. That is what keeps the suite offline.

### The clock is injected

`createApp({ now })`, `cachedDeals(adapter, { now })`, `new Feedback(now)` and `new Metrics(now)` all take a clock. Tests hold a number and move it forward to cross a boundary exactly: 12 hours for a grant, 30 minutes for a feedback token, 60 seconds for the pilot write window, the reuse lifetime to the millisecond. The rendering functions take the time and time zone as arguments: `renderLookup(lookup, now, timeZone)`.

The [claim tests](../test/reader-claims.ts) loaded by `test/reader.test.ts` use `t.mock.timers` for the retry countdown. `test/session.test.ts` uses real timeouts of about 100 ms, set through `timeoutMs`.

### Hosted and pilot servers in tests

`startHosted()` in `test/hosted.test.ts` calls `startApp` with `hosted: { host: 'cards.example.com', token }` and an injected clock, and captures `console.info` so a test can assert that no token, grant or session ID was logged. It sends requests with `raw()`, a `Host: cards.example.com` header and an `Origin: https://cards.example.com` header. No TLS is involved: the application expects a TLS-terminating proxy in front of it and trusts the `Host` header it receives. `startPilot()` adds `pilot: { operatorToken, grantLimit: 2, feedbackEnabled: true, budgetSnapshot }`, with `enter()` to post the passphrase form and `admit()` to return a grant cookie. Section 5 uses the same technique by hand.

Startup rules in `src/server.ts` are tested by running `node src/server.ts` as a child process with `PORT=1` and a minimal environment, and asserting that it exits with the expected message. A configuration that is wrongly accepted still cannot bind port 1.

The browser script is tested without a browser. `src/reader/client.js` exports its rendering functions, which return HTML strings, and its event handlers are given small hand-built stand-ins for DOM nodes.

### Rules for adding a test

1. **Stay offline.** Pass a `deals` object to `createApp`, or pass `fetch` to `createLiveDeals`. Never construct the live client without an injected `fetch`.
2. **Never use a real provider answer or key.** Build on `test/fixtures/checkout.ts`. The transport stub expects the placeholder key `example-only`.
3. **Keep secrets out of fixtures.** No real key, passphrase, coupon code, code reference or attributed link. Use values that are plainly synthetic, such as `synthetic-offer-a`.
4. **Use reserved example domains.** `example.com`, `example.net`, `example.org` (all reserved by RFC 2606) and names under `.example`. The shipped catalog in `src/cards.ts` names a real product and retailer; a test may assert those strings but must never fetch them. Only when a test exercises a country or private suffix rule, use an invented host under the required suffix with a local stub. Document the need inline and never resolve or fetch that host.
5. **Guard one behavior that can regress.** Name the test after the behavior. Where the behavior is "no call was made", assert the recorded calls.
6. **Start servers with `startApp`.** It picks a free loopback port and closes the server for you. Never listen on a fixed port.
7. **Move the clock, do not wait.** Inject `now` and step it across the boundary.
8. **Assert on the log when privacy is the point.** Capture `console.info` with `t.mock.method` and check that the value is absent.
9. **Use an ID prefix only for a case in the design record.**
10. **Run the file.** `npm run check` does not type-check tests.

For where a change needs a test, see the "Where things go" list in [`AGENTS.md`](../AGENTS.md).

## 4. Manual validation, fixture mode

Use `npm run demo` for labelled example data. It skips both local environment files and contacts no provider.

### 4.1 Start the server

1. In one terminal:

   ```sh
   npm run demo
   ```

   ```
   > productai-commerce@0.1.0 demo
   > node src/local.ts --demo

   Listening on http://127.0.0.1:3000 (fixture)
   ```

   The [local startup tests](../test/local-settings.test.ts) exercise mode selection with synthetic settings. On a clean checkout with no keys or modes set, `npm start` should exit with setup guidance and point to the demo.

2. Leave it running. Stop it with Ctrl-C when you finish.

### 4.2 HTTP checks with curl

Run these in a second terminal, in order.

1. Set the address and two temporary files.

   ```sh
   BASE=http://127.0.0.1:3000
   JAR=$(mktemp)
   PAGE=$(mktemp)
   ```

2. Health check.

   ```sh
   curl -si $BASE/health
   ```

   ```
   HTTP/1.1 200 OK
   X-Content-Type-Options: nosniff
   Referrer-Policy: no-referrer
   Content-Type: application/json; charset=utf-8
   Cache-Control: no-store

   {"status":"ok"}
   ```

3. The index carries the **Example data** label and lists the cards.

   ```sh
   curl -s $BASE/ | grep -oE '<span class="fixture-label">[^<]*</span>|href="/cards/[^"]*"'
   ```

   ```
   <span class="fixture-label">Example data</span>
   href="/cards/scarlett-2i2"
   href="/cards/scarlett-solo"
   ```

   The shipped catalog has six cards, so `/` is an index. With a catalog of one card, `/` shows that card.

4. Open a card page, keeping the `reader` cookie it sets.

   ```sh
   curl -s -c "$JAR" -D - -o "$PAGE" $BASE/cards/scarlett-2i2 | grep -iE '^(HTTP|set-cookie)'
   grep -oE '<span class="fixture-label">[^<]*</span>|data-card-id="[^"]*" data-mode="[^"]*"' "$PAGE"
   ```

   ```
   HTTP/1.1 200 OK
   Set-Cookie: reader=<session id>; Path=/; HttpOnly; SameSite=Strict
   data-card-id="scarlett-2i2" data-mode="fixture"
   <span class="fixture-label">Example data</span>
   ```

5. Make a store check. The request needs the JSON body, the JSON content type and an `Origin` header that matches the address you called.

   ```sh
   curl -s -b "$JAR" -H "Origin: $BASE" -H 'Content-Type: application/json' \
     -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check
   ```

   Status 200. The body is one line; it is shown here indented:

   ```json
   {
     "mode": "fixture",
     "merchant": "example.com",
     "state": "offers",
     "capsule": "Illustrative store-level evidence.",
     "channels": [],
     "caveats": [],
     "evidenceAt": "2026-11-30T18:00:00Z",
     "freshness": "measured",
     "checkoutLink": "https://example.com/reveal?a=2&a=1&ref=x%2Fy",
     "offers": [
       { "title": "Example offer A", "testStatus": "green", "testedAt": "2026-11-29T12:00:00Z",
         "destination": "https://example.com/reveal?a=2&a=1&ref=x%2Fy", "linkKind": "reveal_code",
         "percentOff": 15, "minimumSpendCents": 19900, "endsOn": null, "feedbackToken": null },
       { "title": "Example offer B", "testStatus": "yellow", "testedAt": null,
         "destination": "https://example.com/store", "linkKind": "store_page",
         "percentOff": null, "minimumSpendCents": null, "endsOn": "2026-12-31", "feedbackToken": null }
     ],
     "deals": [
       { "title": "Example clearance page", "percentOff": null, "amountOffCents": null,
         "minimumSpendCents": null, "startsOn": null, "endsOn": null,
         "destination": "https://example.com/clearance" }
     ],
     "checkedAt": "2026-12-06T20:15:50.794Z"
   }
   ```

   Check for: `mode` is `fixture`, `state` is `offers`, two offers, one code-free deal, every link on `example.com`, and every `feedbackToken` null. `checkedAt` is the time of this check.

   The cookie is optional for a check: without one, the response sets a new `reader` cookie. It matters in live mode, where a feedback token works only with the reader cookie it was issued to.

6. Repeat the check. The answer is reused.

   ```sh
   curl -s -b "$JAR" -H "Origin: $BASE" -H 'Content-Type: application/json' \
     -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check | grep -o '"checkedAt":"[^"]*".*'
   ```

   ```
   "checkedAt":"2026-12-06T20:15:50.794Z","reused":true}
   ```

   The body is the same as in step 5, with the same `checkedAt`, plus `"reused":true`. Reuse lasts `LOOKUP_CACHE_SECONDS` (900 by default) and is per store. Both shipped cards sell at the same store, so the first check of `scarlett-solo` after this one is also reused.

7. Send a click event.

   ```sh
   curl -si -H "Origin: $BASE" -H 'Content-Type: application/json' \
     -d '{"cardId":"scarlett-2i2","event":"retailer_click"}' $BASE/api/events
   ```

   ```
   HTTP/1.1 204 No Content
   ```

   The body is empty. The accepted events are `retailer_click`, `offer_click`, `deal_click` and `checkout_click`.

8. Read the counts.

   ```sh
   curl -s $BASE/api/metrics
   ```

   ```
   {"since":"2026-12-06T20:15:36.283Z","cards":{"scarlett-2i2":{"check":2,"cache_reuse":1,"retailer_click":1}}}
   ```

   `since` is when the server started. Counts are held in memory and reset on restart.

9. Read the server's terminal. Each API request wrote one line, and nothing in a line identifies the shopper.

   ```
   {"operation":"lookup","durationMs":4,"state":"offers","status":200}
   {"operation":"lookup","durationMs":0,"state":"offers","status":200}
   {"operation":"event","durationMs":0,"state":"counted","status":204}
   {"operation":"metrics","durationMs":0,"state":"ok","status":200}
   ```

   The server logs API operations only. Page views, assets and `/health` produce no log line.

### 4.3 Negative checks

Each of these must be refused. None reaches the offer lookup, so none adds to the `check` count.

```sh
show() { curl -s -o - -w '  -> %{http_code}\n' "$@"; }
J='Content-Type: application/json'
CHECK=$BASE/api/offers/check

show -H 'Origin: https://example.com' -H "$J" -d '{"cardId":"scarlett-2i2"}' $CHECK        # wrong Origin
show -H "$J" -d '{"cardId":"scarlett-2i2"}' $CHECK                                        # no Origin
show -H "Origin: $BASE" -H "$J" -d '{"cardId":"missing"}' $CHECK                          # unknown card
show -H "Origin: $BASE" -H "$J" -d '{"cardId":"scarlett-2i2","merchant":"example.net"}' $CHECK   # extra key
show -H "Origin: $BASE" -H "$J" -d '{' $CHECK                                             # bad JSON
show -H "Origin: $BASE" -H 'Content-Type: text/plain' -d '{"cardId":"scarlett-2i2"}' $CHECK      # wrong content type
printf '%5000s' '' | show -H "Origin: $BASE" -H "$J" --data-binary @- $CHECK              # oversized body
show -H 'Host: example.com' $BASE/health                                                  # wrong Host
show $CHECK                                                                               # GET on a POST route
show -H "Origin: $BASE" -H "$J" -d '{"cardId":"scarlett-2i2","event":"made_up"}' $BASE/api/events   # unknown event
show -X PUT $BASE/health                                                                  # PUT on a GET route
show $BASE/missing                                                                        # unknown path
```

Observed results:

| Check | Status | Body |
|---|---|---|
| Wrong `Origin` | 403 | `{"mode":"fixture","error":"invalid_request"}` |
| No `Origin` | 403 | `{"mode":"fixture","error":"invalid_request"}` |
| Unknown card | 404 | `{"mode":"fixture","error":"invalid_request"}` |
| Extra key | 400 | `{"mode":"fixture","error":"invalid_request"}` |
| Bad JSON | 400 | `{"mode":"fixture","error":"invalid_request"}` |
| Wrong content type | 415 | `{"mode":"fixture","error":"invalid_request"}` |
| Body over 4096 bytes | 413 | `{"mode":"fixture","error":"invalid_request"}` |
| Wrong `Host` | 403 | `{"mode":"fixture","error":"invalid_request"}` |
| `GET` on a `POST` route | 405, with `Allow: POST` | `{"mode":"fixture","error":"invalid_request"}` |
| Unknown event name | 400 | `{"mode":"fixture","error":"invalid_request"}` |
| `PUT` on a `GET` route | 405, with `Allow: GET, HEAD` | `Method not allowed` (plain text) |
| Unknown path | 404 | `Not found` (plain text) |

Also observed: `curl -d` with no `Content-Type` header sends form encoding and gets 415. A `Host` with the wrong port, such as `127.0.0.1:8080` sent to a server on 3000, gets 403. `http://localhost:3000` is accepted as well as `http://127.0.0.1:3000`, but `Origin` must use the same name as the address called.

Clean up when done:

```sh
rm -f "$JAR" "$PAGE"
```

### 4.4 The validation script

`scripts/validate-fixture.sh` runs the checks of 4.2 and 4.3 with curl against a fixture server that is already running. It prints `PASS` or `FAIL` for each check and exits with a non-zero status if any check fails. It needs bash, curl, sed and grep.

```sh
scripts/validate-fixture.sh                         # http://127.0.0.1:3000
scripts/validate-fixture.sh http://127.0.0.1:8080   # another address
```

```
Fixture validation of http://127.0.0.1:3000
PASS  GET /health -> 200 {"status":"ok"}
PASS  GET / -> 200 with the "Example data" label
PASS  GET /cards/scarlett-2i2 -> 200, card scarlett-2i2, data-mode="fixture"
PASS  the card page sets an HttpOnly, SameSite reader cookie
PASS  GET /style.css -> 200 text/css
PASS  GET /client.js -> 200 text/javascript
PASS  check from another Origin -> 403
PASS  check with no Origin -> 403
PASS  check for an unknown card -> 404
PASS  check with an extra key -> 400
PASS  check with malformed JSON -> 400
PASS  check sent as text/plain -> 415
PASS  check with a 5000-byte body -> 413
PASS  GET /health with another Host -> 403
PASS  GET /api/offers/check -> 405
PASS  GET /api/offers/check names Allow: POST
PASS  click with an unknown event name -> 400
PASS  PUT /health -> 405, Allow: GET, HEAD
PASS  GET /no-such-page -> 404
PASS  GET /api/metrics -> 200 with since and cards
PASS  store check -> 200, fixture, state offers, 2 offers on example.com, no feedback tokens
PASS  store check carries checkedAt
PASS  repeat check -> 200, reused, same checkedAt
PASS  click event -> 204 with an empty body
PASS  metrics for scarlett-2i2: check 0 -> 2, cache_reuse 0 -> 1, retailer_click 0 -> 1
25 passed, 0 failed
```

| Exit status | Meaning |
|---|---|
| 0 | Every check passed. |
| 1 | A check failed, or the server could not be reached. |
| 2 | The script refused to run. |

**It refuses to run against anything but a fixture server.** It sends only `GET` requests until `/` has shown the **Example data** label and the card page has shown `data-mode="fixture"`. A `GET` never calls the provider. If either marker is missing it stops before sending any `POST`, so it cannot spend a provider call. As a second lock, it stops if any reply says `"mode":"live"`.

Options, as environment variables:

| Variable | Default | Use |
|---|---|---|
| `EXPECT_REUSE` | `1` | Set to `0` for a server started with `LOOKUP_CACHE_SECONDS=0`. The repeat check must then not be reused. |
| `TIMEOUT` | `10` | Seconds allowed for each request. |

The script picks the first card on the index, or the card at `/` when the catalog has one card. It can be run repeatedly against the same server; it compares counts before and after.

What it does on failure, as observed:

- No server on the port:

  ```
  Fixture validation of http://127.0.0.1:3000
  FAIL  cannot reach http://127.0.0.1:3000
        curl: (7) Failed to connect to 127.0.0.1 port 3000 after 0 ms: Couldn't connect to server
  Start a fixture server first: DEALS_MODE=fixture npm start
  ```

  Exit status 1.

- A wrong expectation (`EXPECT_REUSE=0` against a server with reuse on):

  ```
  FAIL  repeat check
        EXPECT_REUSE=0 expects a fresh answer, but the server reused one; got 200: ...
  24 passed, 1 failed
  ```

  Exit status 1.

- A live-mode server (started with no key, see section 6):

  ```
  PASS  GET /health -> 200 {"status":"ok"}
  REFUSED  GET / returned 200 without the "Example data" label. The server is not a local fixture server (live mode, a hosted or pilot gate, a wrong Host, or another application). No POST request was sent.
  ```

  Exit status 2. The server log showed no lookup.

- A hosted server called on its loopback address: `/health` fails with 403, then the same refusal, exit status 2.

The script covers the local profile and the Docker preview. It does not cover the hosted or pilot profiles (section 5) or anything in a browser (4.5).

### 4.5 Browser walkthrough

Check each [product photo](product-rules.md#product-photos) at desktop and phone widths. Compare the catalog with the product page and worksheet. Confirm the part number and included items match. An item without an approved image should remain readable. The live shortlist shows model photos for new items only. Check the camera colors against the original files. With browser caching enabled, revisit a camera from the catalog and check that the font and photo revalidate with `304` when requested again. Check the Network panel for same-origin image requests and run `node --test test/product-photos.test.ts`.

Open `http://127.0.0.1:3000/` with the fixture server running. The "Result" column records what the author ran in headless Chromium. Repeat it by hand in the browsers you support.

Dates in the example data are fixed. From January 1, 2027 (UTC), "Example offer B" reads **Ended Dec 31, 2026**, its row is marked **Ended**, and the summary line becomes "The one current offer passed its last checkout test. 1 offer has ended." The expected text below is as observed on December 6, 2026.

At 1440x900, JavaScript on:

| # | Do | Expect | Result |
|---|---|---|---|
| 1 | Open `/`. | Title "Recommendations \| Product.ai". The **Example data** label in the masthead. **Browse products** jumps to six recommendations. The desktop category links jump to the first matching product. The two Focusrite interfaces come first. | Pass |
| 2 | Choose the Scarlett 2i2 card. | Its page at `/cards/scarlett-2i2`: the product name as the heading, "Why we picked it" with the claim, a **Manufacturer specifications** link, **Visit retailer**, and an enabled **Check store savings** button. Under "Store savings": "Preview a store-level offer check." The status line is empty. The **Example data** label is still shown. | Pass |
| 3 | Choose **Check store savings**. | While waiting: the button reads "Checking…" and cannot be used, the status reads "Checking store savings…", and three placeholder rows show. | Pass (response delayed by 600 ms to observe it) |
| 4 | Read the result. | Status: "2 code offers and 1 code-free store offer found." Then "SimplyCodes demonstration with example data" and "Savings checks cover the store. Confirm whether this product qualifies at checkout." Then "1 of 2 offers passed their last checkout test." and "Offer links open in a new tab." | Pass |
| 5 | Read the offers. | In order: (1) "Last test worked", "Tested Nov 29, 2026, 12:00 PM UTC" (times use the browser's time zone; the test browser was on UTC), **Example offer A**, "15% off", "Minimum order $199.00", link **View offer**. (2) "Mixed or uncertain test results", "Test date unavailable", **Example offer B**, "Ends Dec 31, 2026", link **View store offers**. | Pass |
| 6 | Read "Other store offers". | "These example offers have not been tested at checkout." One row: "Not tested", **Example clearance page**, link **View offer**. | Pass |
| 7 | Look for a code, a price or a feedback form. | None. Fixture mode never shows "Share checkout outcome". | Pass (no feedback form in the page) |
| 8 | Open **About this check**. | It starts closed. Inside: Store "example.com", Source "Local example data for a SimplyCodes check", Last verified "Nov 30, 2026, 6:00 PM UTC", and a "Checked" time of now | Pass |
| 9 | Choose **Check store savings** again. | Status: "Previous answer reused. 2 code offers and 1 code-free store offer found." A "Checked" line with the time of the first check appears above the summary. | Pass |
| 10 | Choose **View offer** on Example offer A. | A new tab opens to `https://example.com/reveal?a=2&a=1&ref=x%2Fy`. The link has `target="_blank"` and `rel="noopener"`. `/api/metrics` then shows `offer_click` 1 for the card. | Pass (the outbound request was blocked in the test browser; the count was read) |
| 11 | Scroll to the end of the page. | The masthead stays at the top of the window, so the **Example data** label stays visible. | Pass |
| 12 | Open the browser console. | No errors. | Pass |

With JavaScript off:

| # | Do | Expect | Result |
|---|---|---|---|
| 13 | Open `/cards/scarlett-2i2`. | The product name, the claim, **Manufacturer specifications** and **Visit retailer** are present and their links work. | Pass (links read, not followed) |
| 14 | Look at **Check store savings**. | The button is disabled, and the page says "Turn on JavaScript to check store offers." | Pass |

At 390x844:

| # | Do | Expect | Result |
|---|---|---|---|
| 15 | Open `/`, then the card page. | No horizontal scrolling on either. | Pass (page width equals window width) |
| 16 | Choose **Check store savings**. | Results as above, still with no horizontal scrolling. **Visit retailer** and **Check store savings** are full-width, one above the other, and each control is 48 px tall. | Pass |

Keyboard only, at 1440x900:

| # | Do | Expect | Result |
|---|---|---|---|
| 17 | On `/`, press Tab three times. | Focus moves to the Product.ai wordmark, then the first card, then the second. Each has a visible 3 px focus ring; on a card the ring is drawn around the whole entry. | Pass |
| 18 | With focus on the first card, press Enter. | The card page opens. | Pass |
| 19 | Press Tab five times. | Focus order: wordmark, **All recommendations**, **Manufacturer specifications**, **Visit retailer**, **Check store savings**. Each has a visible focus ring. | Pass |
| 20 | Press Enter on **Check store savings**. | The check runs. Focus stays on the button. | Pass |
| 21 | Press Tab. | Focus moves through the results in order: the Example offer A link, the Example offer B link, the clearance page link, **About this check**. Each link's accessible name includes the offer title, for example "View offer: Example offer A". | Pass |
| 22 | Move focus back to the button and press Space. | The check runs again. | Pass |

Not run by the author of this guide:

| # | Do | Expect |
|---|---|---|
| 23 | Use a screen reader and choose **Check store savings**. | The status text is announced when it changes (the status line has `role="status"`). The placeholder rows are not announced. |
| 24 | Repeat rows 1 to 9 in Firefox and Safari, and on a real phone. | Same results. |
| 25 | Set the system to a dark color scheme. | The page uses its dark palette and all text stays readable. (Only the dark background color was confirmed in headless Chromium.) |
| 26 | Turn on "reduce motion" in the system settings. | Results appear without smooth scrolling. |
| 27 | Zoom the page to 200%. | No content is cut off and nothing needs horizontal scrolling. |
| 28 | Middle-click an offer link. | It opens in a new tab and is counted once. |
| 29 | Open `examples/example-guide.html` from disk and follow its card link. | The card opens. The example guide links to port 43173, so start the fixture server with `PORT=43173` first. |

#### Compare configurations

Open the [shortlist](http://127.0.0.1:3000/shortlist) from the local catalog. Repeat with **Cinema camera rig** and **MacBook for AI** at 1440 and 390 pixels. The page must show **Example data**. After the page and local modules load, no action below should make a request.

| Action | Expected result |
|---|---|
| Choose **Add configurations** and select an extra option | A body and a kit stay distinct. Two open-box computers of the same configuration can be identified by unit. |
| Pin an option and change the comparison on a narrow screen | The baseline stays visible beside the selected alternative. |
| Add every option and scroll the table sideways at 900 pixels | The feature label and baseline stay visible as other candidates move. |
| Open Nikon ZR audio evidence and switch between desktop and phone widths | The evidence closes. Focus returns to the same fact, with the ZR visible on the phone. |
| Select **Only differences** and adjust requirements | Shared facts disappear. An unknown fact never becomes a verified match. |
| Open a fact with Enter, then close the evidence | On desktop a dialog shows the source or the missing check. On mobile the evidence expands in the table. Focus returns to the fact. |
| Remove the baseline and clear the list | Another option becomes the baseline. An empty list offers a way to add an option again. |
| Save a seller quote, remove its configuration or clear the list, then add it again | The announcement says the quote is kept in this tab, and a line under Seller quotes counts it. It joins no comparison while removed, and returns with the configuration. **Delete kept quotes** beside that line removes them without adding it back. |
| Choose **Copy link**, then open the link | The same products, baseline, requirements and **Only differences** setting return. Without clipboard access, a dialog shows the link selected. The button is disabled for an empty list. |
| Change a product ID in the link and open it | A note says part of the link isn't available, or that the product isn't listed. |
| Reload the page | The original examples return, or the comparison in the link that opened the page. No shortlist is saved. |

#### Seller quote regression

Follow the [written quote example](shortlist.md#compare-written-quotes) on desktop and phone. Check the network panel. Editing and saving make zero requests. When a live quote is held, check that **On hold** starts below the seller link. Comparing sends one same-origin POST to `/api/shortlist/quotes`. While **Compare quotes** is disabled, the line below it says why: no quote yet, or more than 20 after removed ones returned. Confirm that editing invalidates approval, a credit paid later leaves cash due unchanged, and an open brief prints without other sellers. Run `node --test test/shortlist*.test.ts` for the model, engine, HTTP and reader tests.

#### Local research regression

Run `node --test test/shortlist*.test.ts` offline. The [HTTP and provider tests](../test/shortlist-checks.test.ts) inject transports. The [browser suite](../scripts/validation/fixture.mjs) also exercises a local live profile using controlled responses. It follows **Compare sellers** from a guide by keyboard, checks the selected model, condition, market, quote form and return link, and confirms that opening the link sends nothing. It also copies a live comparison with a ZIP entered and checks that only public choices travel. No provider credentials are required.

| Exercise | Expected result |
|---|---|
| Preview, cancel, change the market or replay an approval | Preview and cancel send nothing upstream. An obsolete approval cannot start a check. |
| Choose US pickup with a ZIP | Only the pickup policy query receives the ZIP. No seller inventory request runs. |
| Lose a seller response after approving an inventory check | The printable ranking clears in the initiating tab and in another tab sharing its reader cookie. Prior observations remain dated and stale. Comparing again observes any server-side hold. |
| Return different stock states at the same instant | Sold out wins in either arrival order, including after an unavailable refresh. |
| Let one provider time out while another answers | Successful evidence survives. A failed read cannot refresh old stock. A delayed connection cannot start a claim after timeout. |
| Switch products during a seller check | A delayed sellout withdraws the affected delivery brief. The new product never inherits the old result. |
| Return a cached or contradictory offer | A stale page or mismatched listing cannot overrule newer confirmed terms. |

### 4.6 Buying-options worksheet

An independent reviewer can run this on a clean checkout of the candidate commit with Node 24. Record `git rev-parse HEAD`, run the [automated checks](#1-quick-start), then start the app with `npm run demo`. In a second terminal run `scripts/validate-fixture.sh`. Open the Scarlett 2i2 recommendation in a fresh browser tab, confirm **Example data** is visible and choose **Compare buying options**.

Use these invented USD amounts for the exercise. Both quotes represent the same item and condition. Mark both **Exact item, available at this price**.

| Seller | Checkout total including tax and fees | Extra protection including tax |
|---|---:|---:|
| Pickup | $219.00 | $35.00 |
| Delivery | $229.00 | $10.00 |

1. Enter the seller names, totals and offer statuses. Before the first **Compare quotes**, the result should be empty. Press it once. Pickup should win at **$219.00**, with Delivery **$10.00 more**.
2. Turn on **Include extra protection**. Both sellers should ask for a protection quote. Enter the plan amounts above and leave the last field. The winner should switch to Delivery at **$239.00**, and the result sentence should say it is with extra protection. Pickup costs **$254.00**, or **$15.00 more**. In the remaining steps the result updates when you finish a field (leave it or press Enter) or change a selection or the protection checkbox, not on each keystroke.
3. Mark Delivery **Unavailable by my deadline**. Pickup should be the only confirmed seller at **$254.00**. Type `N/A` for Delivery's total and leave the field. The result should continue to give the deadline as the reason for exclusion.
4. Turn off protection. Pickup should return to **$219.00**. Add a third retailer, turn on protection, give the otherwise empty row a plan price and leave the field, then turn protection off. The empty row should disappear from the result.
5. In the browser's Network panel, editing and comparing should send zero requests. Following **Check price at …** sends one `POST /api/events` for a retailer click. Record the revision, browser, observed totals and any failed step.

For the [research walkthrough](comparison-validation.md), enable fixture research. The Chromium tests in [fixture validation](../scripts/validation/fixture.mjs) use local doubles for the other states.

| Action | Expected worksheet state |
|---|---|
| Choose **Compare this listing** on a retailer result or research listing | Focus moves to the item price in an unused option. The model, source link, seller, original currency and amount, stock and any observed date stay visible. A link alone supplies no price. The checkout total stays blank. |
| Choose **Compare this listing** again for the same page | Focus moves to the option that already holds it, and no second copy appears. A newer date or price on the result updates that option as a retailer check would. An estimate-only copy does not stand in for a listing of that page that can be ranked. |
| Add a third option, then choose **Remove option 3** | The option goes, later options are renumbered and focus returns to **Add a retailer**. The first two options stay, with **Clear this option** on copied listings. |
| Repeat research or a direct check after a price change | The worksheet shows the old and new prices and keeps the shopper’s amounts. The quote leaves the ranking until the shopper confirms it again. A filtered price change or sellout still puts its own quote on hold without displaying the excluded offer as a suggestion. |
| Recheck the same listing after confirming a quote | If the retailer now lists it out of stock, all linked quotes leave the ranking and keep the original amounts. An inconclusive check keeps the last known stock status. A listing copied from an earlier search after that check starts on hold too. If stock returns, confirm again. A listing first copied while sold out also becomes available for confirmation in the same row. Other URLs and manual quotes stay independent. A refresh uses the last committed total while the shopper is typing. |
| Type `219,50` as a US dollar total and choose **Compare quotes** | The field is marked and says how to type it, for example `219.00`. The result says one entry could not be read before it names any other seller. `US$219`, `$219 USD` and `219 USD` are read as `219`. Another currency is refused, and nothing is guessed, including a thousands group that starts with 0 such as `0,950`. Estimate lines and protection quotes behave the same way. Leaving a field adds no message, so no control moves under the pointer. |
| Print the page after **Compare quotes** | Forms' controls, buttons, instructions and empty options are left out. The entries, the research listings and retailer checks with their source addresses and the advice under **What to check**, the result and **Compared** with a date, time and time zone remain. An option the result names prints even when nothing was typed in it. Example data stays labelled. |
| Edit the estimate | **Known subtotal** adds only the entered amounts in the original currency. **Still needed** names missing costs. Enter zero for an included charge. The original listing stays unchanged by edits; only a newer retailer check of the same page updates its evidence line and listed price, and a changed listed price withdraws the confirmation. |
| Compare a sample, unpriced search page, alternative or out-of-stock listing | The option says **Estimate only** and stays outside the ranking. **Clear this option** removes it without changing other options. |
| Compare a USD listing | Choose where it ships from when the origin is unknown. A known export shows its origin and locks the worksheet to import, even in USD. A domestic offer needs a separate final USD amount and confirmation of the exact available item. |
| Compare a EUR, GBP or USD import | A cheaper sticker price alone never wins. Check US delivery, destination tax, duty, fees, the exchange rate and timestamp where applicable, warranty and regional compatibility. Complete all cost fields, enter the final USD charge and separately confirm the import terms and offer status. Changing a cost clears approval. |
| Mark a Nord quote as a **Proposed price match** | Keep the US seller’s match separate from the foreign offer. Require explicit seller approval and a confirmed quote before ranking. Changing the price clears approval. |

For the judged demo, the presenter must separately [show a fresh live tool response](milestone-three/pilot-runbook.md#judge-demonstration) using their own key.

### 4.7 Case pages

The case pages are rendered on the server by `src/reader/case.ts`, not by the browser script, so their states are tested in `test/case-page.test.ts`. Start the app with `CASES_DIR=test/fixtures/cases npm run demo` and open `http://127.0.0.1:3000/cases`. Both example files carry `"example": true`.

| Page | What a valid page shows |
|---|---|
| `/cases` | "Purchase cases", then one row per file: the item, the purchase date, "6 ways to buy" and **Example data**. A file that cannot be read is listed as `<name>.json cannot be read`, and its name links to a page that gives the reason without the file’s contents. |
| `/cases/espresso-example` (confirmed totals) | **Example data** above the item. Decision: "Buy from Kitchen A for $1,616.95." and "Fallback: Maker direct at $1,890.27, $273.32 more." |
| Competitor item or discount unconfirmed | The case and brief report `competitor_price` and ask for the competitor price. The sheet stays available, and the match stays out of both rankings. |
| A cheaper offer is on hold, with or without a fallback | The decision names the offer, its amount and the outstanding check, and says when the total is not confirmed: "Cheap Shop could cost less: $1,117.95, but that is not confirmed yet." The offer stays out of the ranking and no difference is stated. |
| **Cost lines** under a seller | Each recorded amount with "Confirmed", "Estimate", "Not known yet" or "Needs confirmation", and a link to its entry in **Sources**. An unsupported credit and a missing line show "—". The lines are closed on screen and open in print. |
| Case with several holds | The status shows the first hold and all checks. A pending offer still lists missing fees and estimated tax. A pending match also calls out stale competitor stock and withholds the price-match sheet. |
| Case with unknown, stale or future stock | “Stock unconfirmed” with a prompt to confirm or recheck availability. The quote stays off both rankings. The prompt remains visible even when seller approval is pending. |
| Case without evidence of eligibility | “Eligibility not confirmed” with no recommendation or price-match sheet for that offer. |
| Case with unsupported amounts | “(unconfirmed)” beside a total that depends on an unsupported charge or discount. “Credit unconfirmed” replaces unsupported credit amounts, even when stock is also unknown. |
| `/cases/macbook-2026-12-12` (estimates only) | Decision: "No total is confirmed yet." and "Best Buy leads at $3,291.36 until checkout confirms the fee.", then the credit taken at checkout. No difference is stated. |
| `/cases/macbook-2026-12-12/counter/bb-match` | **Example data**, "Price match request", "Match Micro Center at $3,049.99", the part number, the dated stock line and Best Buy's rule with its excluded dates. With an estimated competitor price the request reads "…, an estimate: confirm the competitor's price before asking". |
| Postal code in a name, note, seller rule, pickup place or source URL | The matching field reads “Withheld: this may contain your postal code”. A withheld address has no link. An unrelated source link still opens. |
| `/cases/macbook-2026-12-12/counter/mc-tustin` | `404`: that path is not a price match. |

Once the purchase date is over, the case page says so at the top of **Decision** and asks for a recheck of totals and stock. The ranking and amounts do not change. A file with a decision time (`context.asOf`) uses that time zone’s midnight; without one the page waits until the date has ended everywhere (UTC-12).

The case and sheet show the stock assessment time. In the espresso example, change Kitchen A’s stock to `unknown`. The quote stays visible with “Confirm stock with the seller.” Maker direct becomes the only confirmed option. Change the observation date in the MacBook example to January 1, 2024. The page asks for a new stock check and omits the sheet. Restore the dated evidence and the sheet becomes available again.

In a copy of the MacBook example, set the purchase date to November 30, 2026. The blackout removes the price-match link and the bookmarked sheet returns `404`. With a different competitor configuration, a variant given by only one seller or sold-out stock, the row says “Price match unavailable”. The match drops out of both rankings, the checkout brief returns `not_available` and the sheet still returns `404`. Restore the original date and matching listings. The sheet opens again even if the tax is still estimated.

For current whole-field privacy coverage, run `node --test test/engine-postal.test.ts test/case-page.test.ts test/listing-reading.test.ts`. Check both rendered text and outbound search refusal.

The case and sheet return `422` for imported evidence URLs containing credentials, a query or a fragment. Validation errors omit the supplied identifier. Check compact and spaced postal forms in notes, the seller’s rule and the case name, a long code after a state code (`CA92780`, withheld) and inside a model name (`Model A10001`, whole name withheld), and a short code inside a part number (`MX2026LL/A`, which stays whole). Links carrying the postal code are withheld. The index lists every file in purchase-date order, including directories with more than 200 files.

Row status wording, in row order: "First choice", "Fallback", "Ranked N", then provisional rows "Until checkout confirms the …", then held rows: "Excluded on <date> by its rule", "Sold out", "A different item or condition", "Not yet shown to be the same item", "Waiting for the seller to approve it", "Eligibility not confirmed", "Missing: <lines>", "Imports and other currencies are not compared yet". The espresso case shows "First choice", "Fallback", "Excluded on Dec 15, 2026 by its rule", "A different item or condition", "Sold out" and "Missing: plan".

Store codes, when a case carries store checks: for `VERIFIED_OK`, "SimplyCodes: N working code(s)", including "0 working codes", or "SimplyCodes: codes listed as working" when the count is missing; "SimplyCodes: no working codes in its last checks" for a current `CONFIDENT_NO`; "SimplyCodes has no claim either way for this store" for `UNTESTED` and for an out-of-date `CONFIDENT_NO` (with its test date and out-of-date note when given), and "SimplyCodes: no store record" for a failed check, never zero codes. Each adds ", last tested <date>" when dated, and the scope sentence follows the table. The scope sentence also appears when the case keeps a SimplyCodes checkout lookup without a store check. A credit paid later reads "$N credit, paid later", with ", an estimate" when its amount is estimated. A credit taken at checkout that is larger than the total reads "the credit is $N more than this total", never as a credit paid later. A credit whose amount is unknown reads "Credit amount not yet known", or "$N credit, and another credit whose amount is not yet known" beside a confirmed one. An unknown rebate leaves the confirmed checkout amount visible. A credit redeemable elsewhere says “redeemable at another seller”. A saved checkout lookup ends with "SimplyCodes evidence dated <date>." or "SimplyCodes gave no evidence date."

Check the saved offer order, test statuses and dates in Sources. The decision amount stays unchanged. A dated negative keeps the channel list below it. Incomplete and stale negatives state no claim either way.

With the browser's Network panel open, loading any case page sends no request beyond the page and `/style.css`. Print the counter sheet: the header and the back link are hidden, and **Example data** still prints.

### 4.8 Signed-in Commerce review

Run `node --test test/plugin-review.test.ts test/reader.test.ts`. These tests use **Example data** with local session and research doubles. The plugin serves this page separately from the local reader. Use the offline doubles for the keyboard walkthrough. Start each action with a fresh preview.

| State | What to check |
| --- | --- |
| Pending | Open the review link and sign in as the requester. Opening or reloading makes zero research calls. Check the product, market, merchant, client, permissions, expiry, unavailable checks, outgoing fields and destinations. Verify the call limits, separate setup counts, unknown balances and chat history notice. A line above **Approve these checks** says checks can take up to three minutes and to keep the page open. Tab to **Approve these checks**, then **Cancel**. Both have visible focus with JavaScript off. |
| Started | Press Enter on **Approve these checks**. “Checks started” directs you back to chat for the results. Replaying the form starts no further calls. |
| Daily limit reached | Use up one source's daily limit, then open a preview. That source says “Daily limit reached”. When no planned source has room, there is no **Approve these checks** button, and approval submitted from an older page starts nothing. |
| Checks saved | Let the access token lapse while a run is in flight. “Checks saved” says the sign-in lapsed and shows no product, client or evidence. |
| Cancelled | Press Enter on **Cancel**. “Checks cancelled” replaces the form. No research calls occur, even on replay. |
| Expired | Advance the fixture clock to the two-minute deadline. Opening or submitting shows “Preview expired” and directs you to request a new preview. A sign-in that returns after the deadline shows the same title. |
| Workspace closing | With an active workspace the pending page also shows when all results expire. With under four minutes left, opening shows “Workspace closing” with no form, and submitting starts no calls. |
| Unavailable | Open a copied link from another account, or an expired one after the sweep removed it. “Preview unavailable” says it expired or belongs to another account, and reveals no plan. **Sign in with another account** ends on a page without that link. |
| Denied | Submit with a different session. “Access denied” reveals no plan. A bearer token alone cannot approve. |

The pending form sends only the origin as its referrer so the browser can supply a verifiable POST origin. The settings link sends no referrer. Check that no preview path leaves the page in a referrer, no third-party resources load and no frame can embed the review.

## 5. Manual validation, hosted and pilot profiles (fixture data)

The hosted profile turns on when `PUBLIC_HOST` and `ACCESS_TOKEN` are both set. The pilot profile adds `PILOT_MODE=1` and `PILOT_OPERATOR_TOKEN`. Both are meant to run behind a TLS-terminating proxy; see [deployment](deployment.md).

You can exercise them on one machine without TLS, because the server does not look at the connection. It checks two headers (`src/app.ts`):

- `Host` must equal `PUBLIC_HOST`, with no port. Case is ignored.
- On a `POST`, `Origin` must equal `https://` followed by `PUBLIC_HOST`.

So send those headers with curl to the loopback port. Three consequences:

- A browser pointed at `http://127.0.0.1:3000` sends `Host: 127.0.0.1:3000` and gets 403. A browser check of these profiles needs a TLS proxy and a name that resolves to it. That was not run for this guide.
- The cookies are marked `Secure`. curl does not store a `Secure` cookie received over plain HTTP in a cookie jar (observed with curl 8.5.0), so the steps below read the cookie from the `Set-Cookie` header and send it back with a `Cookie` header.
- A hosted or pilot server listens on `0.0.0.0`, not on loopback only. Other machines on your network can reach the port while it runs.

### 5.1 Hosted profile

1. Start the server in one terminal.

   ```sh
   DEALS_MODE=fixture PUBLIC_HOST=cards.example.com \
   ACCESS_TOKEN=example-passphrase-not-secret-0001 npm start
   ```

   ```
   Listening on http://0.0.0.0:3000 (fixture, hosted as https://cards.example.com)
   ```

2. In a second terminal, set the values the commands use.

   ```sh
   BASE=http://127.0.0.1:3000
   SITE=cards.example.com
   ACCESS_TOKEN=example-passphrase-not-secret-0001
   show() { curl -s -o - -w '  -> %{http_code}\n' "$@"; }
   ```

3. `/health` is open, and only under the public host.

   ```sh
   show -H "Host: $SITE" $BASE/health
   show $BASE/health
   ```

   ```
   {"status":"ok"}  -> 200
   {"mode":"fixture","error":"invalid_request"}  -> 403
   ```

   Responses under the public host carry `Strict-Transport-Security: max-age=31536000`.

4. Without a grant, pages answer 401 with an access page and API routes answer 401 with JSON.

   ```sh
   curl -s -H "Host: $SITE" $BASE/cards/scarlett-2i2 | grep -o '<h1[^>]*>[^<]*</h1><p>[^<]*</p>'
   show -H "Host: $SITE" $BASE/cards/scarlett-2i2 | tail -c 9
   show -H "Host: $SITE" $BASE/style.css | tail -c 9
   show -H "Host: $SITE" $BASE/api/metrics
   show -H "Host: $SITE" -H "Origin: https://$SITE" -H 'Content-Type: application/json' \
     -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check
   ```

   ```
   <h1 id="access-heading">Access required</h1><p>Open the access link you were sent. If you just did, choose Try again.</p>
     -> 401
     -> 401
   {"mode":"fixture","error":"access"}  -> 401
   {"mode":"fixture","error":"access"}  -> 401
   ```

   The access page does not name the card, the token or the query parameter. The stylesheet and the script are behind the gate too.

5. A wrong token looks the same as no token.

   ```sh
   curl -s -o /dev/null -D - -H "Host: $SITE" "$BASE/?access=example-passphrase-not-secret-000X" \
     | grep -iE '^(HTTP|set-cookie|location)'
   ```

   ```
   HTTP/1.1 401 Unauthorized
   ```

6. The access link exchanges the token for a grant cookie and redirects to the same path without the query.

   ```sh
   curl -s -o /dev/null -D - -H "Host: $SITE" "$BASE/cards/scarlett-2i2?access=$ACCESS_TOKEN" \
     | grep -iE '^(HTTP|set-cookie|location)' | sed 's/access=[0-9a-f]*/access=<grant>/'
   ```

   ```
   HTTP/1.1 303 See Other
   Set-Cookie: access=<grant>; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict
   Location: /cards/scarlett-2i2
   ```

   The grant is 64 hexadecimal characters. It is not the token, and it lasts 12 hours.

7. Keep a grant for the next steps. Each visit to the access link issues a new one.

   ```sh
   GRANT=$(curl -s -o /dev/null -D - -H "Host: $SITE" "$BASE/?access=$ACCESS_TOKEN" \
     | sed -n 's/^[Ss]et-[Cc]ookie: \(access=[0-9a-f]*\).*/\1/p')
   echo ${#GRANT}
   ```

   ```
   71
   ```

8. With the grant, the page, its assets and the API open. The reader cookie is now `Secure`.

   ```sh
   curl -s -o /dev/null -D - -H "Host: $SITE" -H "Cookie: $GRANT" $BASE/cards/scarlett-2i2 \
     | grep -iE '^(HTTP|set-cookie)' | sed 's/reader=[0-9a-f-]*/reader=<session id>/'
   show -H "Host: $SITE" -H "Cookie: $GRANT" $BASE/client.js | tail -c 9
   show -H "Host: $SITE" -H "Origin: https://$SITE" -H "Cookie: $GRANT" \
     -H 'Content-Type: application/json' -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check | tail -c 9
   show -H "Host: $SITE" -H "Cookie: $GRANT" $BASE/api/metrics
   ```

   ```
   HTTP/1.1 200 OK
   Set-Cookie: reader=<session id>; Path=/; HttpOnly; SameSite=Strict; Secure
     -> 200
     -> 200
   {"since":"2026-12-06T20:17:45.150Z","cards":{"scarlett-2i2":{"check":1}}}  -> 200
   ```

9. A grant does not relax the origin or host rules.

   ```sh
   show -H "Host: $SITE" -H "Origin: http://$SITE" -H "Cookie: $GRANT" \
     -H 'Content-Type: application/json' -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check
   show -H "Host: $SITE" -H "Origin: $BASE" -H "Cookie: $GRANT" \
     -H 'Content-Type: application/json' -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check
   show -H "Host: $SITE:3000" $BASE/health
   ```

   ```
   {"mode":"fixture","error":"invalid_request"}  -> 403
   {"mode":"fixture","error":"invalid_request"}  -> 403
   {"mode":"fixture","error":"invalid_request"}  -> 403
   ```

10. The token in the query of a `POST` grants nothing.

    ```sh
    show -H "Host: $SITE" -H "Origin: https://$SITE" -H 'Content-Type: application/json' \
      -d '{"cardId":"scarlett-2i2","event":"retailer_click"}' "$BASE/api/events?access=$ACCESS_TOKEN"
    ```

    ```
    {"mode":"fixture","error":"access"}  -> 401
    ```

11. Read the server's terminal. The token, the grant and the reader session ID appear in no line.

    ```
    {"operation":"metrics","durationMs":0,"state":"access","status":401}
    {"operation":"lookup","durationMs":0,"state":"access","status":401}
    {"operation":"lookup","durationMs":2,"state":"offers","status":200}
    {"operation":"metrics","durationMs":0,"state":"ok","status":200}
    {"operation":"lookup","durationMs":0,"state":"invalid_request","status":403}
    {"operation":"lookup","durationMs":0,"state":"invalid_request","status":403}
    {"operation":"event","durationMs":0,"state":"access","status":401}
    ```

12. Stop the server with Ctrl-C.

Grant expiry after 12 hours is not practical to check by hand. `test/hosted.test.ts` checks it with an injected clock.

### 5.2 Pilot profile

In a pilot, a guest enters a passphrase in a form instead of following an access link, a limited number of grants is issued, each grant has a write limit, and only the operator can read the counts. The passphrase is the `ACCESS_TOKEN` setting.

1. Start the server with a grant limit of 2 so the limit is easy to reach.

   ```sh
   DEALS_MODE=fixture PILOT_MODE=1 PILOT_GRANT_LIMIT=2 PUBLIC_HOST=cards.example.com \
   ACCESS_TOKEN=example-passphrase-not-secret-0001 \
   PILOT_OPERATOR_TOKEN=example-operator-not-secret-0002 npm start
   ```

   ```
   Listening on http://0.0.0.0:3000 (fixture, hosted as https://cards.example.com)
   ```

   The line does not say "pilot". Step 2 shows that pilot mode is on.

2. In a second terminal, set the values. Then ask for a card page without a grant.

   ```sh
   BASE=http://127.0.0.1:3000
   SITE=cards.example.com
   ACCESS_TOKEN=example-passphrase-not-secret-0001
   OPERATOR_TOKEN=example-operator-not-secret-0002
   FORM='Content-Type: application/x-www-form-urlencoded'
   show() { curl -s -o - -w '  -> %{http_code}\n' "$@"; }

   curl -s -D - -H "Host: $SITE" $BASE/cards/scarlett-2i2 \
     | tr -d '\r' | grep -oE '^HTTP.*|^Referrer-Policy.*|<p>[^<]*</p>|<form[^>]*>|<input[^>]*>'
   ```

   ```
   HTTP/1.1 401 Unauthorized
   Referrer-Policy: same-origin
   <p>Enter the passphrase the organizer shared with you.</p>
   <form method="post" action="/pilot/access">
   <input id="passphrase" name="passphrase" type="password" required autocapitalize="off" autocorrect="off" spellcheck="false">
   <input type="hidden" name="returnTo" value="/cards/scarlett-2i2">
   ```

   The form works without JavaScript. `returnTo` is the card that was asked for; for `/` or an unknown card it is `/`.

3. The access link does not work in pilot mode.

   ```sh
   curl -s -o /dev/null -D - -H "Host: $SITE" "$BASE/cards/scarlett-2i2?access=$ACCESS_TOKEN" \
     | grep -iE '^(HTTP|set-cookie|location)'
   ```

   ```
   HTTP/1.1 401 Unauthorized
   ```

4. A wrong passphrase returns the form again and sets no cookie.

   ```sh
   curl -s -D - -H "Host: $SITE" -H "Origin: https://$SITE" -H "$FORM" \
     --data-urlencode 'passphrase=wrong-example-passphrase' \
     --data-urlencode 'returnTo=/cards/scarlett-2i2' $BASE/pilot/access \
     | tr -d '\r' | grep -oE '^HTTP.*|^Set-Cookie.*|<p>[^<]*</p>'
   ```

   ```
   HTTP/1.1 401 Unauthorized
   <p>That passphrase did not match. Try again.</p>
   ```

5. Malformed entries are refused before the passphrase is compared.

   ```sh
   show -H "Host: $SITE" -H "$FORM" --data-urlencode "passphrase=$ACCESS_TOKEN" \
     --data-urlencode 'returnTo=/' $BASE/pilot/access                                   # no Origin
   show -H "Host: $SITE" -H "Origin: https://$SITE" -H "$FORM" --data-urlencode "passphrase=$ACCESS_TOKEN" \
     --data-urlencode 'returnTo=https://other.example/' $BASE/pilot/access              # returnTo off the site
   show -H "Host: $SITE" -H "Origin: https://$SITE" -H 'Content-Type: application/json' \
     -d '{"passphrase":"x","returnTo":"/"}' $BASE/pilot/access                          # JSON body
   ```

   ```
   {"mode":"fixture","error":"invalid_request"}  -> 403
   {"mode":"fixture","error":"invalid_request"}  -> 400
   {"mode":"fixture","error":"invalid_request"}  -> 415
   ```

   A `GET` of the entry address, as when a guest reopens or reloads it, is not refused. It leads back to `/`, which shows the form again. Any method other than `POST`, `GET` or `HEAD` gets 405 with `Allow: GET, HEAD, POST`.

   ```sh
   curl -s -o /dev/null -D - -H "Host: $SITE" $BASE/pilot/access | grep -iE '^(HTTP|location|cache-control)'
   ```

   ```
   HTTP/1.1 303 See Other
   Location: /
   Cache-Control: no-store
   ```

6. The right passphrase, sent as a form from the site's own origin, returns 303 with a grant cookie. This is the first of the two grants.

   ```sh
   curl -s -o /dev/null -D - -H "Host: $SITE" -H "Origin: https://$SITE" -H "$FORM" \
     --data-urlencode "passphrase=$ACCESS_TOKEN" \
     --data-urlencode 'returnTo=/cards/scarlett-2i2' $BASE/pilot/access \
     | grep -iE '^(HTTP|set-cookie|location)' | sed 's/access=[0-9a-f]*/access=<grant>/'
   ```

   ```
   HTTP/1.1 303 See Other
   Set-Cookie: access=<grant>; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax
   Location: /cards/scarlett-2i2
   ```

   The cookie is `SameSite=Lax` in a pilot (it is `Strict` in the plain hosted profile), so a guest who follows a link from the publisher's guide stays admitted.

7. Enter again and keep this second grant.

   ```sh
   GRANT=$(curl -s -o /dev/null -D - -H "Host: $SITE" -H "Origin: https://$SITE" -H "$FORM" \
     --data-urlencode "passphrase=$ACCESS_TOKEN" --data-urlencode 'returnTo=/' $BASE/pilot/access \
     | sed -n 's/^[Ss]et-[Cc]ookie: \(access=[0-9a-f]*\).*/\1/p')
   echo ${#GRANT}
   ```

   ```
   71
   ```

8. The grant limit is reached. A third correct entry gets 503 and no cookie. A wrong passphrase still gets 401.

   ```sh
   curl -s -D - -H "Host: $SITE" -H "Origin: https://$SITE" -H "$FORM" \
     --data-urlencode "passphrase=$ACCESS_TOKEN" --data-urlencode 'returnTo=/' $BASE/pilot/access \
     | tr -d '\r' | grep -oE '^HTTP.*|^Set-Cookie.*|<h1[^>]*>[^<]*</h1><p>[^<]*</p>'
   ```

   ```
   HTTP/1.1 503 Service Unavailable
   <h1 id="access-heading">Pilot session is full</h1><p>Ask the organizer when you can try again.</p>
   ```

   Grants are counted for the life of the process. Wrong passphrases and malformed entries do not use one.

   A browser that already holds a valid grant is still let in. Send the second grant from step 7 with the right passphrase: the answer is 303 to `returnTo`, with no new cookie, and the count does not change.

   ```sh
   curl -s -o /dev/null -D - -H "Host: $SITE" -H "Origin: https://$SITE" -H "$FORM" -H "Cookie: $GRANT" \
     --data-urlencode "passphrase=$ACCESS_TOKEN" --data-urlencode 'returnTo=/' $BASE/pilot/access \
     | grep -iE '^(HTTP|set-cookie|location)'
   ```

   ```
   HTTP/1.1 303 See Other
   Location: /
   ```

   An expired, unknown or malformed `access` cookie does not count as a grant: with one, the right passphrase gets a new grant if any are left, or 503.

9. With the grant, the card page opens and tells the script it is a pilot.

   ```sh
   curl -s -D - -H "Host: $SITE" -H "Cookie: $GRANT" $BASE/cards/scarlett-2i2 \
     | tr -d '\r' | grep -oE '^HTTP.*|^Set-Cookie.*|data-reader[^>]*' | sed 's/reader=[0-9a-f-]*/reader=<session id>/'
   ```

   ```
   HTTP/1.1 200 OK
   Set-Cookie: reader=<session id>; Path=/; HttpOnly; SameSite=Lax; Secure
   data-reader data-card-id="scarlett-2i2" data-mode="fixture" data-pilot="true"
   ```

10. Counts are for the operator only.

    ```sh
    show -H "Host: $SITE" $BASE/api/metrics                                          # nothing
    show -H "Host: $SITE" -H "Cookie: $GRANT" $BASE/api/metrics                      # a guest grant
    show -H "Host: $SITE" -H "Authorization: Bearer $ACCESS_TOKEN" $BASE/api/metrics # the guest passphrase
    show -H "Host: $SITE" -H "Authorization: Bearer $OPERATOR_TOKEN" $BASE/api/metrics
    show -H "Host: $SITE" $BASE/health
    ```

    ```
    {"mode":"fixture","error":"access"}  -> 401
    {"mode":"fixture","error":"access"}  -> 401
    {"mode":"fixture","error":"access"}  -> 401
    {"since":"2026-12-06T20:18:18.594Z","cards":{}}  -> 200
    {"status":"ok"}  -> 200
    ```

    In a live pilot the 200 answer also carries `pilotBudget` (section 6). A fixture pilot has no allowance, so the field is absent.

11. Each grant may make 30 writes in any 60 seconds. A write is any `POST` to `/api/offers/check`, `/api/outcomes` or `/api/events` that passes the origin check.

    ```sh
    for i in $(seq 1 30); do
      curl -s -o /dev/null -w '%{http_code}\n' -H "Host: $SITE" -H "Origin: https://$SITE" \
        -H "Cookie: $GRANT" -H 'Content-Type: application/json' \
        -d '{"cardId":"scarlett-2i2","event":"retailer_click"}' $BASE/api/events
    done | sort | uniq -c
    curl -s -i -H "Host: $SITE" -H "Origin: https://$SITE" -H "Cookie: $GRANT" \
      -H 'Content-Type: application/json' -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check \
      | grep -iE '^(HTTP|retry-after|\{)'
    show -H "Host: $SITE" -H "Cookie: $GRANT" $BASE/cards/scarlett-2i2 | tail -c 9
    ```

    ```
         30 204
    HTTP/1.1 429 Too Many Requests
    Retry-After: 60
    {"mode":"fixture","error":"too_many_requests","retryAfterSeconds":60}
      -> 200
    ```

    `Retry-After` is the number of seconds until the oldest of the 30 writes is a minute old, so it is 60 or less. The limit is per grant; reading pages is not limited.

12. Read the server's terminal. The passphrase, the operator token and the grants appear in no line. Requests to `/pilot/access` are not logged.

13. Stop the server with Ctrl-C.

## 6. Manual validation, live mode

**The author of this guide did not run a live check.** This section is a procedure for an operator with their own provider key. Of its steps, only the two drills in 6.6 were run for the guide, and they contact nothing.

Two live checks were run separately on December 6, 2026, on the same code, through a browser, for the card `scarlett-2i2` (store `guitarcenter.com`):

| Time (Pacific) | Settings | First check after start | Second check | Result |
|---|---|---|---|---|
| 11:40 am | defaults (reuse on) | 7.0 s | 1 ms, reused | State `offers`, one store offer, "Savings provider: SimplyCodes" |
| 12:14 pm | `LOOKUP_CACHE_SECONDS=0` | 4.7 s | 1.4 s, a second provider call | State `offers`, one store offer; `cache_reuse` stayed at zero |

Timings include an outbound proxy on the test machine. For a demo that must show a fresh provider call on every click, use the second configuration; the [demo runbook](demo-runbook.md) has the full procedure.

Live mode spends the account's daily allowance. Never run it from a test, a script or an unattended agent. Read [provider access](provider-access.md) first.

### 6.1 Before you start

1. You have your own key. Do not use someone else's.
2. The key is in `.env` in the repository root, as a line `AXIOMS_API_KEY=<your key>`. `.env.example` is a commented template you can copy. Confirm that git ignores the file:

   ```sh
   git check-ignore -v .env
   ```

   ```
   .gitignore:2:.env	.env
   ```

   If the command prints nothing, stop and fix `.gitignore` before you create the file.
3. You have counted the allowance. Follow the ledger rule in [provider access](provider-access.md). The procedure below costs about 6 provider requests: 5 for the first check after start and 1 when the server stops. Each further check that is not reused costs 1.
4. No other terminal is running the card on the same port.
5. If the machine reaches the internet only through a proxy, see the troubleshooting table.

### 6.2 Start the server and make one check

1. Start it.

   ```sh
   DEALS_MODE=live npm start
   ```

   ```
   Listening on http://127.0.0.1:3000 (live)
   ```

   If the launcher says that store savings require `AXIOMS_API_KEY`, stop and check [local credential precedence](configuration.md#local-credentials).

2. Open `http://127.0.0.1:3000/` and choose a card. Expect no **Example data** label, and under "Store savings" the text "Check offers at **guitarcenter.com**." Loading pages makes no provider call: the server's terminal shows no new line.

3. Choose **Check store savings** once. Wait for the result. The provider deadline is 10 seconds.

4. Read the server's terminal. Expect exactly one new line of this form:

   ```
   {"operation":"lookup","durationMs":<milliseconds>,"state":"<state>","status":200}
   ```

   `state` is one of the six lookup states in 6.3. For a refused check it is the error code from 6.4 and `status` is the error status. A first check also opens the provider session; the [demo runbook](demo-runbook.md) records 4.7 seconds for one.

5. Compare the page with 6.3.

6. Stop the server with Ctrl-C when finished. Allow one closing request per open provider session with a session ID.

Do not send feedback as a test. "Send feedback" writes a report about a real offer to the provider. The [product rules](product-rules.md) allow it only for an outcome the shopper actually saw at a checkout.

### 6.3 Reader state table: what a valid result looks like

Every result, in every state, shows these lines first:

> **Savings provider: SimplyCodes**
> Savings checks cover the store. Confirm whether this product qualifies at checkout.

When the provider returns a store verification record, the next line is the store check, for example:

> **Store check by SimplyCodes:** 1 code listed as working · Last tested Dec 5, 2026

The verdict sets its wording: `VERIFIED_OK` gives "N code(s) listed as working", including "0 codes listed as working" when the working count is zero. A missing count stays "Codes listed as working". `CONFIDENT_NO` gives "Codes tested and not working", `UNTESTED` gives "No passing checkout test on record". A stale record adds "· May be out of date"; a stale `CONFIDENT_NO` also reads "No claim either way about codes for this store", because an out-of-date negative is no claim. No line appears when the record is missing, refused or `WITHHELD`, or after an error. In fixture mode the line starts "Example store check:". Observed live at 1:25 pm on December 6, 2026, with the wording above.

Every result also has an **About this check** section with Store (the card's store domain), Source "SimplyCodes" and Last verified (a time, or "Evidence date unavailable"). Every result shows a "Checked" time: inside that section for a fresh answer, above the offers for a reused one. No state shows a coupon code or a price. The section never shows the provider's summary; a result without offers explains its state in the reader's own words, and an out-of-date `empty` or `scoped_negative` record says it makes no claim either way.

The state comes from the provider's verdict, mapped in `src/deals/result.ts`. The wording comes from `src/reader/client.js`. The wording below was confirmed by rendering each state offline with synthetic data, not against the provider.

| State | When | Status line | What else to expect |
|---|---|---|---|
| `offers` | Verdict `VERIFIED_OK` with at least one offer | "1 store offer found." or "N store offers found." With code-free offers as well: "N code offers and M code-free store offers found." | A summary line about checkout tests, for example "2 of 3 offers passed their last checkout test." When any offer has a link: "Offer links open in a new tab. SimplyCodes may earn a commission." A separate **View store offers** link when the provider's checkout link differs from the first offer's link. The offers as a numbered list in the provider's order. **About this check** starts closed. |
| `empty` | Verdict `VERIFIED_OK` with no offers | "No offers returned." With code-free offers: "M code-free store offers found." When the record is out of date: "No current claim about codes for this store." | No offer list. A "Code-free store offers" list if the provider sent any. **About this check** starts open. |
| `scoped_negative` | Verdict `CONFIDENT_NO` with at least one checked channel | "No offers found in checked channels." When the record is out of date: "No current claim about codes for this store." | **About this check** starts open and says "Checked through" with the channels, for example "Browser extension, Expert review". |
| `untested` | Verdict `UNTESTED` | "Store offers are untested." With code-free offers: "Store codes are untested; M code-free store offers found." | No offer list. **About this check** starts open. |
| `withheld` | Verdict `WITHHELD` | "Offer details withheld." | No offer list and no code-free list. **About this check** starts open. |
| `unresolved` | The provider could not match the store | "Store could not be matched." | **About this check** starts open, with "Evidence date unavailable" and "Freshness not reported". |

In an offer row, expect:

| Part | Wording |
|---|---|
| Test result | "Last test worked", "Mixed or uncertain test results", "Last test failed" or "No checkout test on record" |
| Test date | "Tested" and a time, "Tested today at …", "Tested yesterday at …", "Tested N days ago", or "Test date unavailable" |
| Terms, when the provider states them | "N% off", "Minimum order $N", "Ends" or "Ended" and a date |
| Link | "Get code at SimplyCodes" for a code reveal on simplycodes.com; otherwise "View offer" or "View store offers", with "at SimplyCodes" when it goes there. "Offer link unavailable" when the provider's link was not to the card's store or SimplyCodes. |
| Feedback | "Share checkout outcome" on offers that can take a report. Fixture mode never shows it. |

A code-free store offer row says "Not tested" and never takes feedback.

Freshness: when the provider marks evidence stale, "Offer evidence may be out of date." appears above the offers and "May be out of date" beside Last verified. When it reports no freshness, "Freshness not reported" appears beside Last verified.

### Product claim checks

Run `node --test test/claims.test.ts test/reader.test.ts` for offline coverage. The reader suite imports [claim checks](../test/reader-claims.ts) and [research and retailer checks](../test/reader-research.ts). Check that the button is absent in fixture, hosted and pilot profiles and on a local live server without an Axioms key.

For a manual live check with your own key, open a local live recommendation. Read the notice naming Axioms and the exact statement and manufacturer link beneath it. Choose **Check product claim** once. Expect one same-origin `POST /api/claims/check` containing only `cardId`. Leave pending results alone to confirm the page never polls. Use stubs for failure cases.

| State | What to expect |
|---|---|
| Claim checks disabled | The catalog omits the Axioms credit and the reader omits the claim button. |
| Claim checks enabled | The catalog credits Axioms and the reader offers **Check product claim**. Page views send no checks. |
| Waiting | “Checking with Axioms…” appears. The button is unavailable (`aria-disabled`) and keeps keyboard focus. |
| `pending` | A wait in seconds appears. After the delay, **Check pending result** becomes usable. Only a new click sends another request. |
| `graded` | Check each statement separately. Look for a verified, failed, inconclusive, uncheckable or uncovered finding, its conditions, qualifications, explanation and reuse deadline when supplied. An expired deadline carries a warning. |
| `refused`, `not_covered`, `check_failed` or `budget_deferred` | The message describes the outcome. Earlier findings are cleared. |
| `busy` or `rate_limited` | Wait for the current check to finish or the displayed delay to pass. No automatic retry occurs. |
| `allowance_used` | The button stays unavailable after the server has used its ten attempts. |
| `access` or `unavailable` | Access or availability is reported without provider diagnostics. Store savings and the retailer link remain usable. |

### Retailer checks

The [browser checks](../scripts/validation/fixture.mjs) run on two screen sizes using local doubles. The [HTTP tests](../test/comparison-http.test.ts) cover the allowance and same-origin requirement. The wording comes from `src/reader/compare.js`, and `test/reader.test.ts` checks each state below offline with a fake button. Every state ends with the button usable again, and a second click while a check runs sends no second request.

| Action or state | When | Status line | Expected result |
|---|---|---|---|
| Load a live research page | Page load. | None. | No seller read. All six cards offer a separate retailer check. The research form identifies the provider and optional ZIP sharing. |
| Loading | After **Check retailer pages**, before the response. | "Checking retailer pages…" | Clear the old results and mark the button unavailable (`aria-disabled`, keeping keyboard focus) while the server checks. |
| Newer sold-out observation | Research and a direct check finish in reverse order. | Keep confirmation disabled and exclude the listing from both rankings until a later in-stock observation. | Also test a missing or over-budget price. |
| One or more observations | Status 200 with `mode: "live"` and a retailer row with a price or stock. | "Store listings can change. Verify the final price and delivery with each retailer." | Show the source link, original currency, reported stock and check time. An unavailable item can still show its price. Leave worksheet totals empty. |
| Unconfirmed seller | A row with neither a price nor stock. | The overall status depends on the other sellers. | Keep the seller link. Show “Check this listing manually” for `manual`, “Could not reach the listing” for `unavailable` and “Could not verify a single offer for this model” for `ambiguous`. Never display unknown reason text. |
| No usable metadata | Status 200 with `mode: "live"` and no row with a price or stock, including an empty list. | "No price or stock could be read from these pages. Check the seller pages directly." | Keep the links. |
| Busy | Status 429 with any error other than `allowance_used`, or a 429 whose body is not JSON. | "Another retailer check is running or the page is sending too many. Try again in a moment." | No results. Manual comparison stays available. |
| Allowance used | Status 429 with `{"error":"allowance_used"}`. | "The retailer check allowance has been used." | No results. Manual comparison stays available. |
| Failure | Any other non-2xx status, a body that is not JSON, a `mode` other than `live`, no `retailers` array, or a request that throws. | "Retailer checks are unavailable. You can still compare quotes below." | No results. Manual comparison stays available. |

### Research any product

Run `node --test test/discovery*.test.ts test/merchant-*.test.ts test/japan-camera.test.ts test/reader.test.ts` offline. The browser journey in `scripts/validation/fixture.mjs` uses a local provider double at both desktop and mobile widths. The live comparison page is deliberately absent from the example server.

| Shopper action | Expected state |
|---|---|
| Open **Research any product or model** from the local live index or shortlist | Empty form and no provider request |
| Enter one model, optional part number and configuration, market and condition. Select **Preview search** | Exact request, any seller destinations, optional local inventory host and expiry, with no outbound call |
| Edit any field or choose **Cancel** | The approval disappears. Another preview is needed. |
| Choose **Approve and search** | One search and only the previewed seller checks. Results show source links, observation time and original currency in provider order. Unresolved terms require review. |
| Use a result as a starting point and approve another configuration | Both candidates remain visible. A fourth requires removing a candidate. A repeat check marks the earlier observations stale, even if it fails. A partial response identifies search failures separately. |
| Choose **Remove** or reload | The selected comparison or the whole tab comparison clears without contacting the provider. |
| Remove a result, or let a preview or search fail, using the keyboard | Focus moves to the next result, the results title or the name field. After a failure it is on the status message, not the top of the page. A search that ends while you are in a price field further down leaves focus there. |

### Comparing markets

Run `node --test test/cross-border.test.ts test/reference-rates.test.ts`. The two Chromium journeys also exercise manual conversion, reference-rate success, expiry and failure offline.

| Action | Expected behavior |
|---|---|
| Choose two current seller prices, or enter two manual prices | Search leads remain separate. At phone width, each seller choice in both selectors starts with its currency and amount. Matching currencies skip the rate field. A price chosen on one side is unavailable on the other. With only one current seller price, the text below the selectors asks for another seller check or a manual price. Observed and expiry times on the discovery page name your time zone. |
| Compare USD 2,500 at home with JPY 300,000 at 150 yen per dollar | “Second item price is USD 500.00 lower” and “Item prices alone cannot establish checkout cost or savings.” A successful reference request shows 150 and the ECB date. |
| Change the currency pair, expire a price or remove a selected result | The old difference disappears. No outgoing calls occur. |
| Request a rate when the feed is unavailable | Keep a manual rate and the comparison. With no manual rate, invite entry. Name any missing currency in a valid table. |
| Edit the rate or change currencies while waiting | A late response cannot overwrite the edit or restore a cleared rate. |
| Reach [the UTC cutoff](api.md#reference-rates) | Clear the ECB rate and both comparisons. A failed retry cannot restore it. |

### Landed costs

Run `node --test test/landed-costs.test.ts test/landed-costs-panel.test.ts test/reader.test.ts`. The panel test drives the worksheet with a small fake document, so the keep and clear rules run in `npm test`. Both Chromium journeys also check the following scenarios.

| Action | Expected behavior |
|---|---|
| Leave import duty blank | The import estimate stays incomplete. |
| Leave every charge blank | Both totals read **Incomplete** and the status counts the unknown charges (9 for two currencies in different markets). |
| Enter `12.345` as a charge, or `2.5.0` as a percentage | The field is marked invalid, its total reads **Incomplete**, and the status names only the wrong field type: amounts with up to two decimal places, or percentages from 0 to 100. Correcting the entry clears the mark. |
| Blank one charge after a completed estimate | That side returns to **Incomplete** and the status reads **1 charge still unknown.** |
| Set blank charges to zero on the example above and add USD 20 shipping plus 3% FX on USD 2,000 | The estimated difference falls from USD 500 to USD 420. |
| Replace a valid charge with `1,000`, clear it, then enter `20,00` | Show format guidance and mark only the invalid field with `aria-invalid="true"`. A blank resets the flag and counts as unknown. Withhold the difference and break-even until a valid amount restores both. |
| Clear or refresh the rate | Hide the estimate without a valid rate. Keep a manual comparison on failure. Restore entered charges only for the same price pair. |
| Change a price or select another offer | Start with blank charges. For two domestic offers, omit duty, FX and VAT in the foreign price. For different EU markets, keep duty editable until the shopper confirms intra-EU shipment and free circulation. Clearing the worksheet also clears confirmation. |
| Enter 20% under VAT in foreign price for a USD 120.00 converted item with a 2.75% card fee | The item before VAT is USD 100.00 and the card fee is USD 2.75. |
| Change the rate for the same pair after entering charges | The charges stay, the item and card fee are recalculated, and a note asks to recheck tax, duty and fees. |

### Buying-options research

Use the [research walkthrough](comparison-validation.md) to verify the default Perplexity Search path and explicit Serper selection. With Perplexity, a relevant product page can remain available without a price. Check that an ambiguous amount never becomes a listing or enters the worksheet.

The research form on the worksheet page (`/cards/<id>/compare`) has its own states. The wording comes from `src/reader/compare.js`, and `test/reader.test.ts` checks each state offline with a fake form. Every failure state ends with the button usable again and the results area not busy. When a repeat search with the same prompt and ZIP fails, the previous results stay visible and the status identifies them as coming from the previous search. A changed prompt or ZIP clears the earlier results.

| State | When | Status line | What else to expect |
|---|---|---|---|
| Invalid input | The prompt holds only spaces. The browser's own validation stops an empty prompt or a ZIP that is not five digits before this, with its own message, and the field accepts no more than 600 characters. | "Enter a research request and, if helpful, a five-digit US ZIP." | Both native and scripted validation clear earlier research results. Neither sends a request. |
| Loading | After submit, before the response. | "Looking up listings and retailer information…" | The button is unavailable (`aria-disabled`, keeping keyboard focus) and the results area has `aria-busy="true"`. A second submit sends no second request. |
| Results, example data | Status 200 with `mode: "fixture"`. | "Example research results ready." | Retailer evidence has one card per seller. Published text is headed "Example policy text" and keeps its source link. The other fields are named on one "Needs confirmation" line, with their advice under **What to check**. Each listing says "Example listing" and carries no date. |
| Results, live | Status 200 with `mode: "live"`. | "Research results ready." | Retailer evidence has one card per seller. Published text is headed "Published by retailer" and keeps its source link. The other fields are named on one "Needs confirmation" line, with their advice under **What to check**. Each listing says "Searched" with the date the server ran the search. Each AI pick shows its seller, listed price and available source link, including when sellers use the same title. A second run replaces the first results. |
| Busy | Status 429 with any error other than `allowance_used`, or a 429 whose body is not JSON. | "Another research request is running or the page is sending too many. Try again in a moment. You can still compare your checkout quotes below." | No new results. The worksheet still works. |
| Allowance used | Status 429 with `{"error":"allowance_used"}`. | "This server has used its research runs until it restarts. You can still compare your checkout quotes below." | No new results. The worksheet still works. |
| Unavailable | Any other non-2xx status, for example 502 or 404. | "Research is unavailable. You can still compare your checkout quotes below." | No new results. The worksheet still works. |
| Unreadable response | Status 200 with a body that is not JSON, the wrong `mode`, no `options` or `evidence` array, or an entry in either that is not an object. | "The research response could not be read. You can still compare your checkout quotes below." | No new results. The worksheet still works. |
| Not reached | The request throws, for example offline or a timeout. | "Research could not be reached. You can still compare your checkout quotes below." | No new results. The worksheet still works. |

### 6.4 Check errors

| Code in the response | HTTP status | Status line on the page | Button |
|---|---|---|---|
| `access` | 403 | "Store checks require SimplyCodes access." | Usable again at once |
| `rate_limited` | 429 | "SimplyCodes is limiting store checks." With a delay: "… Try again in N seconds." After the provider rate-limits a lookup, the server holds lookups until the provider's delay has passed, or for 30 seconds without one, and answers each check itself with the remaining seconds. | With a delay, disabled for N seconds, then "You can check store savings again." |
| `too_many_requests` | 429 | "Too many requests from this page. Try again shortly." | Disabled for `retryAfterSeconds` |
| `pilot_budget_exhausted` | 429 | "This pilot has used its store checks for now. You can still visit the retailer." | Usable again at once |
| `unavailable` | 502 or 504 | "The store check is unavailable. You can still visit the retailer." | Usable again at once |
| `invalid_request` | 400, 403, 404, 405, 413 or 415 | "This savings check could not start. Reload the page to try again." | Usable again at once |
| `access` from the hosted gate | 401 | Hosted: "Your access to this page has ended. Open your access link again." Pilot: "Your access to this page has ended. Reload this page and enter the passphrase again." | Usable again at once |

After any error the provider name and the store-scope sentence still show, and **Visit retailer** still works. The server never retries a failed check on its own.

Feedback wording, for reference:

| Outcome | Message |
|---|---|
| Recorded (200) | "Feedback recorded for <offer title> (<outcome>)." |
| Provider refused access (403) | "Sending feedback requires SimplyCodes access." |
| Token unknown, expired, for another reader, or already used differently (404, 409) | "Feedback is no longer available for this offer." |
| Pilot allowance used up (429, `not_sent`) | "Your report was not sent. This pilot has used its allowance." |
| Grant write limit (429, `too_many_requests`) | "Too many requests from this page. Try again shortly." |
| Anything else | "Could not confirm receipt." |

### 6.5 Fresh answer or reused answer

A second check of the same store within the reuse lifetime makes no provider call. The lifetime is the smaller of `LOOKUP_CACHE_SECONDS` (default 900) and the provider's own time-to-live for the answer. Two cards for the same store share one answer.

| Signal | Fresh | Reused |
|---|---|---|
| Status line | Starts with the result, for example "3 store offers found." | Starts with "Previous answer reused." |
| "Checked" time | Inside **About this check**; it is the time of this check | Shown above the offers; it is the time of the earlier check |
| Response body | No `reused` field | `"reused":true`, and `checkedAt` unchanged |
| Server log `durationMs` | The provider's response time. The [demo runbook](demo-runbook.md) records 1.4 and 4.7 seconds. | About 0 |
| `cache_reuse` in `/api/metrics` | Unchanged | One higher for the card that asked |
| `pilotBudget.dispatched` (live pilot only) | Higher | Unchanged |

A check that arrives while another check of the same store is still waiting for the provider shares that call. It gets the same fresh answer, with no `reused` field and the Fresh wording, but `cache_reuse` rises by one and `pilotBudget.dispatched` does not.

To validate reuse in live mode, choose **Check store savings** a second time within the lifetime and confirm the "Reused" column. That costs no provider request.

To force a fresh answer, restart the server (answers are held in memory) or start it with `LOOKUP_CACHE_SECONDS=0`.

How many provider requests a check sends, from `src/deals/live.ts` and the request counts asserted in `test/deals.test.ts`:

| Action | Provider requests |
|---|---|
| First store check after start | With one discovery page, 6 requests cover setup, checkout and optional verification. Checkout alone costs 5. Add one per extra discovery page, up to ten pages total. |
| A later fresh check while the session is open | 2 when store verification is advertised, otherwise 1 |
| A reused check | 0 |
| A check during the hold after a provider rate limit | 0 |
| A check that times out | Only the requests already sent, with no cancellation request. If the session was still being opened and the provider had issued a session id, one more: the `DELETE` that ends that session. |
| Stopping the server | 1 per open session with a session ID |

So one cold lookup is several requests, not one. Count them all against the allowance.

### 6.6 Failure drills that contact nothing

These two drills run the server in live mode but cannot reach the provider. Both were run for this guide under a guard that records and blocks any outbound request; it recorded none.

They start the server with `node src/server.ts`, which does not read `.env`, so your real key is not loaded.

**Drill 1: no key.** With an empty key, the live client returns the `access` error before it opens a provider session (`call()` in `src/deals/live.ts`).

1. Start the server.

   ```sh
   DEALS_MODE=live AXIOMS_API_KEY= node src/server.ts
   ```

   ```
   Listening on http://127.0.0.1:3000 (live)
   ```

2. In a second terminal:

   ```sh
   BASE=http://127.0.0.1:3000
   curl -s $BASE/cards/scarlett-2i2 | grep -c 'Example data'
   curl -s -i -H "Origin: $BASE" -H 'Content-Type: application/json' \
     -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check | grep -iE '^(HTTP|\{)'
   ```

   ```
   0
   HTTP/1.1 403 Forbidden
   {"mode":"live","error":"access"}
   ```

3. In a browser, the card shows "Check offers at **guitarcenter.com**." and no **Example data** label. After **Check store savings** the status reads "Store checks require SimplyCodes access.", the provider name and scope sentence remain, and the button can be used again. (Run in headless Chromium.)

4. The server log has one line per attempt. Errors are not stored, so each attempt is counted as a check:

   ```
   {"operation":"lookup","durationMs":2,"state":"access","status":403}
   ```

5. Run `scripts/validate-fixture.sh` against this server. It must refuse, with exit status 2 (see 4.4).

6. Stop the server with Ctrl-C.

**Drill 2: a pilot allowance of zero.** With `PILOT_REQUEST_LIMIT=0`, the allowance refuses the first provider request before it is sent (`budget.dispatch()` in the client's `fetch` wrapper). The key below is a placeholder; it is required for a live pilot to start, and it is never sent.

1. Start the server.

   ```sh
   DEALS_MODE=live PILOT_MODE=1 PILOT_REQUEST_LIMIT=0 PUBLIC_HOST=cards.example.com \
   ACCESS_TOKEN=example-passphrase-not-secret-0001 \
   PILOT_OPERATOR_TOKEN=example-operator-not-secret-0002 \
   AXIOMS_API_KEY=example-key-not-real-0003 node src/server.ts
   ```

   ```
   Listening on http://0.0.0.0:3000 (live, hosted as https://cards.example.com)
   ```

2. In a second terminal, enter as a guest, make a check, then read the operator's counts.

   ```sh
   BASE=http://127.0.0.1:3000
   SITE=cards.example.com
   ACCESS_TOKEN=example-passphrase-not-secret-0001
   OPERATOR_TOKEN=example-operator-not-secret-0002
   GRANT=$(curl -s -o /dev/null -D - -H "Host: $SITE" -H "Origin: https://$SITE" \
     -H 'Content-Type: application/x-www-form-urlencoded' \
     --data-urlencode "passphrase=$ACCESS_TOKEN" --data-urlencode 'returnTo=/' $BASE/pilot/access \
     | sed -n 's/^[Ss]et-[Cc]ookie: \(access=[0-9a-f]*\).*/\1/p')
   curl -s -i -H "Host: $SITE" -H "Origin: https://$SITE" -H "Cookie: $GRANT" \
     -H 'Content-Type: application/json' -d '{"cardId":"scarlett-2i2"}' $BASE/api/offers/check \
     | grep -iE '^(HTTP|retry-after|\{)'
   curl -s -H "Host: $SITE" -H "Authorization: Bearer $OPERATOR_TOKEN" $BASE/api/metrics
   ```

   ```
   HTTP/1.1 429 Too Many Requests
   {"mode":"live","error":"pilot_budget_exhausted"}
   {"since":"2026-12-06T20:23:12.072Z","cards":{"scarlett-2i2":{"check":1}},"pilotBudget":{"limit":0,"dispatched":0,"remaining":0,"feedbackLimit":0,"feedbackDispatched":0}}
   ```

   There is no `Retry-After` header: waiting does not restore a pilot allowance. `dispatched` stays 0.

3. The server log:

   ```
   {"operation":"lookup","durationMs":10,"state":"pilot_budget_exhausted","status":429}
   {"operation":"metrics","durationMs":0,"state":"ok","status":200}
   ```

4. On the page, the status for this code is "This pilot has used its store checks for now. You can still visit the retailer." (From `src/reader/client.js`; not run in a browser.)

5. Stop the server with Ctrl-C.

## 7. Docker image validation

**Not run on the authoring machine (no Docker daemon).** The commands follow the `Dockerfile` and the names used in the [demo runbook](demo-runbook.md). What was run instead: the image's settings (`NODE_ENV=production DEALS_MODE=fixture FIXTURE_LISTEN_ALL=1`) with `node src/server.ts` outside a container. That server logged `Listening on http://0.0.0.0:<port> (fixture)` and passed all 25 checks of `scripts/validate-fixture.sh`.

The image is fixture-only by default. It installs production dependencies, copies `src/`, runs as the `node` user and holds no key.

1. Build.

   ```sh
   docker build -t productai-publisher-card:fixture .
   ```

2. Run, publishing the port on the host's loopback address only.

   ```sh
   docker run -d --name publisher-card-fixture -p 127.0.0.1:3000:3000 productai-publisher-card:fixture
   ```

   The host port and the container port must be the same number. The server compares the `Host` header with the port it listens on, so a mapping such as `8080:3000` makes every request fail with 403. For another port, change both and tell the server:

   ```sh
   docker run -d --name publisher-card-fixture -e PORT=8080 -p 127.0.0.1:8080:8080 productai-publisher-card:fixture
   ```

3. Check the log and health.

   ```sh
   docker logs publisher-card-fixture
   curl -i http://127.0.0.1:3000/health
   ```

   Expected: `Listening on http://0.0.0.0:3000 (fixture)` in the log, and `200` with `{"status":"ok"}`.

4. Run the fixture checks against it.

   ```sh
   scripts/validate-fixture.sh http://127.0.0.1:3000
   ```

   Expected: `25 passed, 0 failed`.

5. Open `http://127.0.0.1:3000/` and run rows 1 to 9 of the browser walkthrough (4.5).

6. Stop and remove the container.

   ```sh
   docker stop publisher-card-fixture
   docker rm publisher-card-fixture
   ```

## 8. Release checklist

Complete this before a demo or a pilot. Record the commit, the Node version and who ran each part.

Every release:

- [ ] `node --version` prints `v24.x`.
- [ ] `git status` shows no uncommitted change. Run `git check-ignore --no-index .env .local.env .local.env.bak .local.env~ .env.example` and verify that Git lists all four private filenames and omits the template.
- [ ] `npm ci` succeeds.
- [ ] `npm run check` prints no error.
- [ ] `npm test` exits successfully. All tests pass with zero skips.
- [ ] Fixture server started; `scripts/validate-fixture.sh` reports `25 passed, 0 failed`.
- [ ] Browser walkthrough (4.5) rows 1 to 22 pass in the browser that will be used. Rows 23 to 29 done or consciously skipped.
- [ ] The **Example data** label is on every fixture page, and on no live page.
- [ ] No code, price, key, passphrase or session ID appears in the page or the server log.

If the Docker preview is used:

- [ ] Section 7 steps 1 to 6 pass on the machine that will run it.

If the card is hosted:

- [ ] Section 5.1 passes with the real `PUBLIC_HOST` and a rehearsal token.
- [ ] Through the real TLS proxy, in a browser: the access link redirects to the card, and a check works.
- [ ] The access token is at least 24 characters and was sent to readers by a private channel.

If it is a pilot:

- [ ] Section 5.2 passes, with the grant limit set to the number of guests plus spares.
- [ ] The operator token works for `/api/metrics` and the guest passphrase does not.
- [ ] Drill 2 in section 6.6 passes.
- [ ] `PILOT_REQUEST_LIMIT` was set from the allowance ledger in [provider access](provider-access.md).

If live mode is used, by the operator with their own key:

- [ ] Drill 1 in section 6.6 passes.
- [ ] Section 6.2 gives a result that matches one row of the state table (6.3).
- [ ] A second check within the lifetime shows "Previous answer reused." and `cache_reuse` rises by one.
- [ ] Every offer link goes to the card's store or to SimplyCodes.
- [ ] No feedback was sent as a test.
- [ ] The provider requests used were written in the ledger.
- [ ] The fixture fallback in the [demo runbook](demo-runbook.md) is running.

## 9. Troubleshooting

"Run" means the author reproduced the symptom and the fix. "Code" means it follows from the source and was not reproduced.

| Symptom | Cause | Fix | Confirmed by |
|---|---|---|---|
| Every route, `/health` included, answers 403 `{"mode":"…","error":"invalid_request"}`. | The `Host` header is not what the server expects. Locally it must be `127.0.0.1:<port>` or `localhost:<port>`, where the port is the one the server listens on. A Docker mapping with different host and container ports, or a proxy that rewrites `Host`, breaks this. In the hosted profile it must be `PUBLIC_HOST` with no port. | Use the same port on both sides of a Docker mapping and set `PORT` in the container. Have a proxy pass the public host name through. With curl against a hosted server, send `-H "Host: <PUBLIC_HOST>"`. | Run |
| Pages load but every `POST` answers 403. | The `Origin` header is missing, or is not `http://<Host>` locally or `https://<PUBLIC_HOST>` when hosted. curl sends no `Origin` unless told to. | Add `-H "Origin: $BASE"`, using the same name (`127.0.0.1` or `localhost`) as the URL. | Run |
| A `POST` from curl answers 415. | `curl -d` sends `application/x-www-form-urlencoded` by default. | Add `-H 'Content-Type: application/json'`. | Run |
| A `POST` answers 400. | The body is not valid JSON, or does not have exactly the expected keys. A check takes `cardId` alone. | Send `{"cardId":"<id>"}` and nothing else. | Run |
| A `POST` answers 413. | The body is larger than 4096 bytes. | Send a smaller body. | Run |
| A request answers 405 with `Allow: POST`. | A `GET` was sent to a `POST` route. | Use `POST`. | Run |
| curl to `127.0.0.1` returns an answer that is not from the card, such as a proxy's error page. | `http_proxy` is set and loopback is not excluded, so curl sent the request to the proxy. | `export NO_PROXY=127.0.0.1,localhost`, or add `--noproxy '*'` to the curl command. The curl inside `scripts/validate-fixture.sh` honors `NO_PROXY` too. | Run |
| `npm ci` prints `npm warn EBADENGINE … required: { node: '>=24' }`. | The Node in use is older than 24. | Switch to Node 24 (`.nvmrc`). On Node 22.23.5 the suite and the server still ran here, but 24 is what CI and the Docker image use. | Run |
| `node src/server.ts` fails with `ERR_UNKNOWN_FILE_EXTENSION … ".ts"`. | The Node in use cannot run TypeScript files directly. | Switch to Node 24. | Run, by turning the feature off with `--no-experimental-strip-types`; no older Node was available |
| The server exits at start with `PUBLIC_HOST and ACCESS_TOKEN must be set together, or both left unset`. | Only one of the two is set. | Set both or neither. | Run |
| The server exits at start with `ACCESS_TOKEN must be at least 24 characters` or `PUBLIC_HOST must be a host name alone, with no scheme, port or path`. | The value has the wrong shape. | Use a longer token; give the host as `cards.example.com`, not a URL. | Run |
| The server exits at start with `PILOT_OPERATOR_TOKEN must be distinct from ACCESS_TOKEN and at least 24 characters`, `PILOT_REQUEST_LIMIT must be a whole number of at least 0` or `Live pilot requires a separate AXIOMS_API_KEY`. | A pilot setting is missing or repeats another secret. A live pilot needs an explicit `PILOT_REQUEST_LIMIT`. | Set the named variable. See [configuration](configuration.md). | Run |
| The server exits at start with `<NAME> is set but PILOT_MODE is not. Set PILOT_MODE=1 for a pilot run, or PILOT_MODE=0 to run without it`. | `PILOT_MODE` is unset while `PILOT_REQUEST_LIMIT`, `PILOT_FEEDBACK_LIMIT`, `PILOT_GRANT_LIMIT` or `PILOT_OPERATOR_TOKEN` is set. | Set `PILOT_MODE=1` for a pilot, or `PILOT_MODE=0` to run without the pilot profile. | Code |
| The server exits at start with `listen EADDRINUSE`. | Another process holds the port. | Stop it, or set `PORT`. | Run |
| A live check answers 403 `access` and the page says "Store checks require SimplyCodes access." | The server process has no key. `node src/server.ts` never reads either environment file. Check [local settings](configuration.md#local-credentials). Other causes in the code: the provider rejected the key, or the account lacks the two tools the card uses. | Put the key in `.env` and start with `npm start`. Then check the account with the provider. | No key: run. Rejected key and missing tools: code |
| A live check answers 502 or 504 `unavailable` on a network that needs an outbound proxy. | Node's `fetch` ignores `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1` is set, and the application adds no proxy handling of its own. | Start the server with `NODE_USE_ENV_PROXY=1`. | Node's behavior: run, against `example.com`. The live symptom: code |
| A live check keeps answering 429 `rate_limited` with a falling `retryAfterSeconds`, and the provider sees no request. | The provider rate-limited an earlier lookup, and the server holds lookups until its delay has passed, or for 30 seconds when it gave none. | Wait for the stated seconds. A restart also clears the hold. | Code |
| The status says "Previous answer reused." when a fresh answer was expected. | The store's answer is reused for `LOOKUP_CACHE_SECONDS`, 900 by default, and both shipped cards share a store. | Restart the server, or start it with `LOOKUP_CACHE_SECONDS=0`. | Run, in fixture mode |
| `scripts/validate-fixture.sh` fails only "repeat check" and "metrics". | The server was started with `LOOKUP_CACHE_SECONDS=0`. | Run the script with `EXPECT_REUSE=0`. | Run |
| `scripts/validate-fixture.sh` prints `REFUSED`. | The address is not a local fixture server: it is in live mode, behind the hosted or pilot gate, or something else. | Start a fixture server and point the script at it. Use sections 5 and 6 for the other profiles. | Run |
| Hosted: after the access link, curl still gets 401. | curl did not store the `Secure` grant cookie received over plain HTTP. | Read the cookie from `Set-Cookie` and send it with `-H "Cookie: …"`, as in 5.1 step 7. | Run |
| Pilot: the access link (`?access=`) shows the passphrase form. | Pilot mode ignores the access link. | Enter the passphrase in the form. | Run |
| Pilot: a correct passphrase answers 503 "Pilot session is full". | `PILOT_GRANT_LIMIT` grants have been issued since the server started. Grants are not returned. | Restart the server, or start it with a higher limit. | Run |
| Pilot: a guest gets 429 `too_many_requests`. | The grant made 30 writes within 60 seconds. | Wait for the `Retry-After` seconds. | Run |
| Pilot: `/api/metrics` answers 401 with a valid guest cookie. | In a pilot, counts need `Authorization: Bearer <PILOT_OPERATOR_TOKEN>`. | Send the operator token. | Run |
| The **Check store savings** button stays disabled. | JavaScript is off, or `/client.js` did not load. | Turn JavaScript on. In a hosted profile, confirm the grant cookie is sent for `/client.js`. | JavaScript off: run |
| `npm test -- --test-name-pattern=…` runs the whole suite. | The option lands after the file list. | Use `node --test --test-name-pattern=… test/*.test.ts`. | Run |
| Counts in `/api/metrics` are back to zero. | Counts are in memory and reset when the server restarts. `since` shows when it started. | None needed. Take a snapshot before stopping. | Run |
| In fixture mode, "Example offer B" is marked **Ended**. | The example data has fixed dates and the offer ends December 31, 2026. | None needed. The rest of the walkthrough is unchanged. | Run, by rendering with a later clock |
