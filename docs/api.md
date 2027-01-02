# API reference

This guide lists every route the server answers: the request it expects, each response it can give, the headers and cookies it sets, and an example.

The web application routes are implemented in [`../src/app.ts`](../src/app.ts). The store response types are in [`contract.ts`](../src/contract.ts). See [`claims.ts`](../src/claims.ts) for product checks and [`comparison.ts`](../src/comparison.ts) for research. For the order in which the server applies its checks, and for the access profiles, see the [architecture guide](architecture.md). For settings see [configuration](configuration.md). To start a server see [deployment](deployment.md) or the [project README](../README.md).

## Commerce REST v1

The private developer pilot uses a **separate HTTPS service** for managed and self-hosted deployments. The web application routes below keep their existing access rules. See the [OpenAPI 3.1 description](plugin/openapi.json), [REST handler](../src/plugin/rest.ts) and [TypeScript client](../src/plugin/sdk.ts).

Send a JSON object with `Content-Type: application/json` and an OAuth bearer token for the registered REST client. The audience is the configured origin plus `/v1`. Protected resource metadata lives at `/.well-known/oauth-protected-resource/v1`. Keep the organization, account and client the same through review and retrieval. MCP tokens, browser cookies and provider credentials cannot authorize REST requests. Link providers separately in protected settings.

| POST | Client method | Scope | Input and result |
|---|---|---|---|
| `/v1/previews` | `preview` | `commerce:preview` | Send one `item` with name, condition, market and optional variant and part number, requested `sources` and optional `criteria`. Receive a preview ID, review URL, expiry, exact outbound fields, availability and limits. |
| `/v1/research` | `research` | `commerce:read` | Send `previewId`. Read the state, run ID once started, dated evidence, option IDs and source limitations. Reading spends no provider allowance. |
| `/v1/comparisons` | `compare` | `commerce:compare` | Send two or three distinct `selections` of `{runId, optionId}`, baseline first. An optional `estimate` requires two seller observations. Receive the comparison ID, decision, reasons, exclusions and sources. |
| `/v1/briefs` | `brief` | `commerce:read` | Send `comparisonId` to recheck the decision, top unknown and next step against current evidence. |

Use only the documented structured fields. Omit conversations, URLs, postal or payment details, private quotes and credentials. Send no query parameters. A preview contacts no research provider. Show the review link privately and let the shopper sign in to inspect, confirm or cancel. Only deliberate confirmation can spend. Unused previews expire after two minutes. Changes, retries and claim follow-ups require fresh consent. Retrieve results on request within the 30-minute workspace. Keep tokens, review paths, identifiers and response bodies out of logs.

Success returns HTTP 200 with `version: 1` and a human-readable `summary` alongside the structured fields. Research states include `awaiting_approval`, `running`, `partial`, `complete`, `cancelled`, `expired` and `unavailable`. Keep per-source failures distinct from empty results. For an estimate, use integer hundredths, whole yen for JPY, basis points for percentages and a dated rate for currency conversion. Missing charges stay unknown. A difference is an estimate only.

Failures return `{"error":"expired"}` or another code below. The client throws `PluginError` with `code` and `status`. Responses use `Cache-Control: no-store`.

| HTTP | Code |
|---|---|
| 400 | `invalid_input` |
| 401 | `unauthorized` with a `WWW-Authenticate` bearer challenge |
| 403 | `forbidden` |
| 404 | `not_found` for an unknown route or hidden reference |
| 409 | `pending` or `conflict` |
| 410 | `expired` |
| 429 | `rate_limited` |
| 502 | `invalid_output` |
| 503 | `unavailable` |

### TypeScript walkthrough

Run `node examples/plugin.ts` in a private terminal with Node 24. This **Example data** walkthrough uses an in-memory transport and a simulated review path. Type `read` to retrieve the awaiting-approval state once. Redirected output omits the review path. Run `node --test test/plugin-sdk.test.ts` for all four methods offline.

In a supervised integration, call `createCommerceClient(new URL(origin), token)` with a trusted deployment origin such as `https://commerce.example` and an async callback returning the current short-lived Commerce access token. The client validates both directions, refuses redirects and never retries. The [example](../examples/plugin.ts) accepts an injected transport and a private prompt callback.

The [shared contract](../src/plugin/contract.ts) enforces additional cross-field and privacy rules at runtime. After contract changes, regenerate with `node scripts/plugin-openapi.ts` and verify with `node scripts/plugin-openapi.ts --check`.

## Route summary

| Route | Method | Purpose | Local | Hosted | Pilot |
|---|---|---|---|---|---|
| [`/`](#get-) | `GET`, `HEAD` | The card, or the card index | Open | Grant | Grant |
| [`/discover` and its assets](#product-discovery) | `GET`, `HEAD` | Research products beyond the catalog | Live comparison | Not served | Not served |
| [`/api/discovery/preview`, `/search`, `/cancel` under the same prefix](#product-discovery) | `POST` | Plan, approve or discard one search | Live comparison | Disabled | Disabled |
| [`/shortlist` and its modules](#get-shortlist) | `GET`, `HEAD` | Compare configurations | Fixture or live Perplexity | Not served | Not served |
| [`/api/shortlist/quotes`](#post-apishortlistquotes) | `POST` | Assess written quotes | Fixture or live Perplexity | Disabled | Disabled |
| [`/api/shortlist/preview`, `/check`, `/cancel` under the same prefix](#shortlist-research) | `POST` | Plan, run or discard a seller check | Live Perplexity | Disabled | Disabled |
| [`/cards/<id>`](#get-cardsid) | `GET`, `HEAD` | One card page | Open | Grant | Grant |
| `/cards/<id>/compare` | `GET`, `HEAD` | Buying-options worksheet for one catalog card | Open | Grant | Grant |
| [`/cases`, `/cases/<name>`, `/cases/<name>/counter/<path>`](#get-cases) | `GET`, `HEAD` | Local purchase-case pages | When `CASES_DIR` is set | Not served | Not served |
| [`/photos/<id>.webp`](#static-assets) | `GET`, `HEAD` | Approved catalog photo | Open | Grant | Grant |
| [`/style.css`, `/client.js`, `/compare.js`, `/stock.js`](#static-assets) | `GET`, `HEAD` | Static assets | Open | Grant | Grant |
| [`/health`](#get-health) | `GET`, `HEAD` | Liveness | Open | Open | Open |
| [`/api/offers/check`](#post-apiofferscheck) | `POST` | Run one store check | Open | Grant | Grant |
| [`/api/claims/check`](#post-apiclaimscheck) | `POST` | Check the displayed product claim | Live on loopback with an Axioms key | Disabled | Disabled |
| [`/api/retailers/check`](#post-apiretailerscheck) | `POST` | Read selected product pages | Live research on loopback, supported cards only | Disabled | Disabled |
| [`/api/comparison`](#post-apicomparison) | `POST` | Research buying options | When enabled on loopback | Disabled | Disabled |
| [`/api/outcomes`](#post-apioutcomes) | `POST` | Report a checkout outcome | Open | Grant | Grant |
| [`/api/events`](#post-apievents) | `POST` | Count a link click | Open | Grant | Grant |
| [`/api/metrics`](#get-apimetrics) | `GET`, `HEAD` | Read the counts | Open | Grant | Operator bearer |
| [`/pilot/access`](#post-pilotaccess) | `POST`; `GET` and `HEAD` redirect to `/` | Exchange the passphrase for a grant | Not served | Not served | Open |
| [`?access=<token>`](#the-access-exchange) | `GET`, `HEAD` | Exchange the access link for a grant | Ignored | Served | Ignored |

"Open" means no credential is needed. "Grant" means the request must carry a valid `access` cookie. The container preview (`FIXTURE_LISTEN_ALL=1`) behaves like the local column.

Any other path answers `404` with the text `Not found`. A request that accepts `text/html`, outside `/api/` and without a file extension, gets an HTML page with a link home instead, with nothing from the address on it. In the hosted and pilot profiles it answers `401` when the request has no grant.

## Conventions

### Base address and the `Host` header

The offline examples use a local fixture server started with `npm run demo`, which listens on `http://127.0.0.1:3000`.

The server checks the `Host` header before anything else. A request with any other host gets:

```http
HTTP/1.1 403 Forbidden
Content-Type: application/json; charset=utf-8
Cache-Control: no-store

{"mode":"fixture","error":"invalid_request"}
```

| Profile | Accepted `Host` |
|---|---|
| Local, container preview | `127.0.0.1:<port>` or `localhost:<port>`. The port may be left out only when the server listens on port 80. |
| Hosted, pilot | The value of `PUBLIC_HOST`, in any letter case, with no port |

### Response headers

| Header | Value | Sent on |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | Every response except the host-check `403` |
| `Referrer-Policy` | `no-referrer` | Every response except the host-check `403`. The pilot passphrase page uses `same-origin`. |
| `Strict-Transport-Security` | `max-age=31536000` | Hosted and pilot profiles only |
| `Cache-Control` | `no-store` | Every JSON response, every HTML page, every `204` and every `303` |
| `Cache-Control` | `private, no-cache` | Photos and the font, including `304` responses |
| `ETag` | Quoted content hash | Photos and the font, including `304` responses |
| `Content-Type` | `application/json; charset=utf-8` or `text/html; charset=utf-8` | JSON responses and HTML pages |
| `Allow` | `POST`, or `GET, HEAD` | `405` responses |
| `Retry-After` | Whole seconds | `202` pending claim checks and `429` responses that carry `retryAfterSeconds` |

Headers that Node adds by default, such as `Date` and `Connection`, are not listed.

### Cookies

| Cookie | Value | Attributes | Set when |
|---|---|---|---|
| `reader` | A random UUID | `Path=/; HttpOnly; SameSite=Strict`. `SameSite=Lax` in a pilot. `Secure` is added in the hosted and pilot profiles. No `Max-Age`, so it lasts for the browser session. | A card, catalog, worksheet, live shortlist or store check request arrives without a valid `reader` cookie |
| `access` | 64 hex characters | `Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict`. `SameSite=Lax` in a pilot. | The access link or the passphrase form succeeds |

The `reader` cookie identifies one browser session to the feedback and live shortlist logic. The shortlist [keeps hashed identifiers in memory](product-rules.md#what-is-kept-private). The `access` cookie is a grant that lasts 12 hours. Neither cookie holds a secret that the operator configured.

### `HEAD`

Every `GET` route also answers `HEAD` with the same status and headers and no body. The catalog, card, worksheet and live shortlist pages set the `reader` cookie on both methods.

### POST requests

All API POST routes check the method, access grant and origin. Claim checks and research also require an enabled local profile.

| Requirement | Detail | Failure |
|---|---|---|
| Method | `POST` only | `405`, `Allow: POST` |
| Grant | Hosted and pilot: a valid `access` cookie | `401`, error `access` |
| `Origin` header | Must equal the expected origin exactly. Local: `http://` plus the request's `Host` header, for example `http://127.0.0.1:3000`. Hosted and pilot: `https://<PUBLIC_HOST>`. A missing header fails. | `403` |
| Feature availability | Disabled profiles refuse shortlist requests, `/api/comparison`, `/api/retailers/check` and `/api/claims/check` even at the pilot write limit | `404` |
| Write limit | A pilot accepts 30 writes per grant in 60 seconds across offers, outcomes and events | `429`, error `too_many_requests` |
| `Content-Type` header | `application/json`. Parameters such as `; charset=utf-8` are allowed. | `415` |
| Body size | At most 4096 bytes, except 32 KiB for shortlist quotes | `413` |
| Body | One JSON object with exactly the keys the route names. No extra keys. | `400` |

The checks run in the order of the table. `Origin` is compared with the `Host` the client used, so a request to `http://localhost:3000` needs `Origin: http://localhost:3000`.

### Error body

Request-level errors on every route use one JSON shape:

```json
{ "mode": "fixture", "error": "invalid_request" }
```

| Field | Type | Meaning |
|---|---|---|
| `mode` | `"fixture"` or `"live"` | The server's mode |
| `error` | string | One of the codes under [Error codes](#error-codes) |
| `retryAfterSeconds` | number, optional | Present only on some `429` responses |

`/api/outcomes` also has its own receipt body, `{"status": "..."}`, described under that route.

Two error responses are not JSON: the text `Not found` (or, for a browser page request, an HTML page) with `404` for an unknown path, and the text `Method not allowed` with `405` on a `GET` route. The `401` pages are HTML.

## Pages and assets

### `GET /`

**Purpose.** Shows the card when the catalog holds one card. Shows the card index when it holds several. The shipped catalog in [`../src/cards.ts`](../src/cards.ts) holds six cards, so `/` is the index.

**Profiles.** All. Hosted and pilot need a grant.

**Request.** No headers are required beyond `Host`. The query string is ignored, except for `access` in the hosted profile (see [The access exchange](#the-access-exchange)).

**Responses.**

| Status | Body | When |
|---|---|---|
| `200` | HTML page | The page was served. |
| `303` | Empty | Hosted only: a correct `?access=` token. See [The access exchange](#the-access-exchange). |
| `401` | HTML access page, or the HTML passphrase form in a pilot | Hosted or pilot, no valid grant |
| `403` | JSON `invalid_request` | Wrong `Host` |
| `405` | Text `Method not allowed`, `Allow: GET, HEAD` | Any method other than `GET` or `HEAD` |

**Headers and cookies.** `Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store`. Sets the `reader` cookie when the request has none. The `401` pages set no cookie.

**The index page** lists each card with a link to `/cards/<id>`, its claim and its store. It loads `/style.css` and no script.

**The `401` access page** (hosted) has the heading "Access required", the text "Open the access link you were sent. If you just did, choose Try again." and a "Try again" link to the same address. It carries its own inline stylesheet, loads nothing else and does not repeat the requested address.

**The `401` passphrase form** (pilot) is described under [`POST /pilot/access`](#post-pilotaccess).

**Example.**

```sh
curl -i http://127.0.0.1:3000/
```

```http
HTTP/1.1 200 OK
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Set-Cookie: reader=<uuid>; Path=/; HttpOnly; SameSite=Strict
Content-Type: text/html; charset=utf-8
Cache-Control: no-store
```

### Product discovery

With local live comparison enabled, `GET /discover` sets the reader cookie and loads `/reader/discovery.js` and `/reader/discovery.css`. The page and its assets make zero provider requests. The three JSON routes below require the same origin and a reader cookie.

1. `POST /api/discovery/preview` validates one product. Supply `name` (up to 90 characters), optional `partNumber` (up to 40 letters, digits, dots, slashes, underscores or hyphens), optional `variant` (up to 60 characters), `condition` (`any`, `new`, `open-box`, `used` or `refurbished`) and `market` (one of the country codes shown on the page). Omit empty optional fields. The server derives the currency and refuses extra fields, links and common personal details. Use product terms only. The checks cannot recognize every private detail.

   A standalone five-digit number reads like a postal code, so it is refused unless something shows that it numbers a product: a unit after a round number, one ending in 00 or 50 (`15000 BTU`, `24,000 mAh`); an Intel Core tier before it (`i7 14700`); a LEGO or Playmobil set number that follows the brand and ends the field (`LEGO Titanic 10294`) or follows a LEGO theme (`LEGO Star Wars 75192 Millennium Falcon`); or a `partNumber` holding just that number beside a name. Except with a unit, a one to three digit number directly before the five digits also refuses them, so `iRobot Roomba 694` with a five-digit part number is refused. Every one of these is refused all the same if any field holds a place or street word, a US state or capital-letter state code, a large city, a house number (one to four digits before a word, as in `14 Elm Grove`, `12bis` or `14th Broadway`, but not before a product word such as `Port`, `Volt` or `Pieces`), other digits that could be a telephone number or postal code, or a second five-digit number. So `LEGO New York 10001` stays refused. A town or street known only by its name is not recognised, so leave such details out. The evidence list is in [`src/product-numbers.ts`](../src/product-numbers.ts). Six-digit numbers stay refused. Local discovery also refuses a comma-grouped number such as `90,210` unless it is a round figure before its unit (`14,000 BTU`), an Australian state in capitals before one of its postcodes in the Australia market, and, in the Netherlands market, four digits before two capital letters other than a few product endings.
2. When present, show `sellers.pages` and `sellers.feed`. Show the returned `request` (provider, method, URL and exact JSON fields without credentials), `item`, `remaining` count and `expiresAt` to the shopper. Only after approval, `POST /api/discovery/search` with the original input plus the returned `approval`. The token covers one reader and one preview for two minutes. Replacing the preview or using the matching token consumes it, even on an edited submission.
3. To discard a preview, `POST /api/discovery/cancel` with only `approval`. It returns 204 and makes no provider call.

Example preview body

```json
{"name":"Sony A7 V","partNumber":"ILCE-7M5","market":"JP","condition":"new","checkSellers":true}
```

The browser selects **Include seller price and stock checks when available** by default. API clients opt in with the boolean `checkSellers` in both calls. Omitting it requests search only. Approval covers the selected seller plan too. It permits up to two credential-free GETs to fixed product pages with no redirects and an optional [local inventory read](merchant-inventory.md) for an exact part number. The file stays local. A preview with no targets is search only.

The result can include `sellers.listings` for the approved pages and `sellers.inventory` with `status` and `rows`. An unavailable page can carry a `reason` alone with its target. Check `stock`, `checkedAt`, any earlier `expiresAt`, `superseded` and `condition` before using a price. Missing condition requires confirmation. Amounts use hundredths, including JPY. The reader retires evidence after 24 hours at the latest. A search failure alongside seller results can return HTTP 200 with `searchError` and no search leads. No fallback provider runs.

One approved search sends one request to Perplexity Search or the explicitly configured Serper Shopping endpoint. The response has `item`, `provider`, `retrievedAt`, `remaining` and up to eight `leads` in provider order. Each lead includes `seller`, nullable `domain`, `title`, `url`, `condition`, `namesPartNumber`, optional `saleWarning`, `review` checks and nullable `priceCents`. Prices are search observations in hundredths of the item's currency. For Japan the browser keeps only .jp sources and displays 38900000 as JPY 389,000. A Japanese domain alone cannot confirm domestic warranty or stock. Review each link before relying on it. The server never opens those links or records a purchase path.

Invalid input returns 400. Missing reader, origin mismatch or provider access denial returns 403. Disabled routes return 404. Stale approval returns 409. A busy search, exhausted allowance or provider limit returns 429. An unavailable search without seller results returns 502. Ten searches per process include failures. There is no automatic retry or example fallback.

### Reference rates

The **Get reference rate** button in [product discovery](#product-discovery) sends `POST /api/discovery/rates` with an empty JSON object. The same local live, origin and reader checks apply. Any field is a 400. The server makes one credential-free GET to the [ECB daily XML feed](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml), with no redirect or retry. No shopper, product or currency selection is sent. It shares concurrent requests, caches a valid response for up to one hour and pauses 30 seconds after failure. There is no product search charge for this operation.

A 200 response contains an `asOf` UTC calendar date and a `rates` object with supported currency codes and units per euro, including `EUR: 1`. The normal cutoff is 00:00 UTC on day five after publication. The one exception covers the [TARGET closures on Good Friday and Easter Monday](https://www.ecb.europa.eu/ecb/contacts/working-hours/html/index.en.html). The preceding Thursday’s dated table remains usable until Tuesday at 15:00 UTC, around the [usual publication time](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html). For example, the March 25, 2027 table expires on March 30 at 15:00 UTC. The [server and reader use the same cutoff](../src/reader/rate-window.js), even during the cache interval.

If a selected currency is missing, the reader names it. A failed request keeps a manual rate for the same currencies. A later edit or currency change takes precedence over a pending request. Malformed, stale, future or unavailable tables return 502 with `{"error":"unavailable"}`. The browser clears a stale conversion. The [ECB publishes these rates for information](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html). Your card issuer can quote a different rate.

The [comparison](../src/reader/cross-border.js) multiplies the second price by the home rate and divides by the second rate. A manual rate is second-currency units per one home unit. Only the final home amount is rounded, to a whole yen or a hundredth of other currencies. Matching currencies need no rate. Manual amounts and product descriptions remain in the tab. An expired, superseded, sold-out or removed seller observation cannot supply a current price.

### `GET /shortlist`

The [local shortlist](shortlist.md) supports `GET` and `HEAD`. The page and its dedicated assets set `Cache-Control: no-store`. The page allows same-origin connections and blocks form submissions. Loading it makes no provider call. Reloading clears the tab's edits and returns to the usual selections, or to those in the link that opened the page.

| Local profile | Catalog and assets | Cookie |
|---|---|---|
| Fixture, including loopback Docker preview | Two examples from `/shortlist/examples.js` | No cookie issued by the shortlist |
| Live deals and live comparison with Perplexity | Six reviewed products in the page and `/reader/shortlist-live.js` and `.css` | Sets `reader` if absent |

Both serve `/shortlist/model.js`, `/shortlist/link.js` and the JS and CSS files for `/reader/shortlist` and `/reader/shortlist-quotes`. Each profile excludes the other catalog's assets. Other live configurations, hosted and pilot return `404` for the shortlist and its API after the usual access checks.

**Opening a guide's model or a shared comparison.** The page reads an optional query in the browser. The server ignores it. Each value must match the page's own list, and nothing else in the address is read. No preview or check starts.

| Field | Values | Default |
|---|---|---|
| `model` | Live only. A catalog card ID, such as `sony-a7-v`. Takes priority over `compare`. | None |
| `condition` | With `model`: `new` or `open-box` | `new` |
| `compare` | Comma-separated configuration IDs from one product group, baseline first | The group's usual selection |
| `without` | With `compare`: comma-separated requirement IDs to turn off | All on |
| `differences` | With `compare`: `only` | Off |
| `beside` | With `compare`: the configuration a narrow screen shows beside the baseline | The first other one |
| `check` | With `compare`, live: the configuration selected under **Check sellers** | The baseline |
| `market` | Live: `US`, `DE`, `GB`, `CA` | `US` |
| `fulfillment` | Live: `shipping`, `pickup` | `shipping` |

`/shortlist?model=nord-electro-7-hp&market=GB#shortlist-research` opens **Check sellers** with the Nord and the United Kingdom selected. `/shortlist?compare=canon-r6-iii,sony-a7-v&without=claim` compares two cameras against the Canon with one requirement off. **Copy link** writes the second form.

When no product is listed, the usual page opens with a note. When part of a link is unavailable, unsupported or repeated, the page uses the rest and says so.

### `POST /api/shortlist/quotes`

**Compare quotes** sends one JSON snapshot. The server accepts up to 32 KiB, with 1–20 quotes and no extra fields. Use the [usual same-origin checks](#post-requests). Fixture requests omit cookies. Live requests require the reader cookie and a [live decision and candidate](../src/shortlist/catalog.ts). An approved inventory request in progress holds matching delivery quotes for that reader, item and seller. Retry the comparison after the check ends, including after a lost response. A matching sellout holds the quote until newer ready stock and terms are confirmed. The shortlist reports request start as `checkedAt` and the conservative page timestamp as `observedAt`. The response is uncached. No provider, file, cart or payment operation runs.

| Field | Meaning |
|---|---|
| `exampleId`, `currency`, `quotes` | The selected decision, comparison currency and array of quotes. Currencies are USD, CAD, EUR and GBP. |
| Optional `neededBy` and `promisedBy` | UTC calendar dates in `YYYY-MM-DD` form. Set the deadline on the request and each promise on its quote. A missing or late promise cannot meet a deadline. |
| `id`, `candidateId`, `partNumber`, `condition` | Unique quote ID, candidate in this decision, quoted part and `new` or `open-box`. The server resolves the case, hardware and accessory list from its own catalog. |
| `storeId`, optional `unitId`, `method` | One store label per location, a specific unit if applicable, and `delivery` or `pickup`. |
| `currency`, `item`, `tax`, `shipping`, `fee`, `duty`, `discount`, `accessories` | Quote currency and integer cents from 0 to 999999999, or `null` for unknown. Enter a positive discount amount. Include one amount per accessory in candidate order. |
| `appraisal`, `bonus`, `redeem`, optional `bonusRedeem`, `stackingConfirmed` | Trade value and promotional credit in cents, timing of each (`same_transaction` or `later`) and explicit confirmation of combined eligibility. Bonus timing defaults to appraisal timing. |
| `stock`, `stockAt`, `observedAt`, `expiresAt`, `confirmedAt` | Stock is `ready`, `unknown`, `sold_out` or `online`. Dates include seconds and a zone, or `null` for missing. Reset confirmation after edits. |
| Optional `fx` | Positive decimal string `rate` in comparison currency per quote currency unit, up to eight fractional digits, `source` of `bank`, `card` or `seller`, and `observedAt`. Round half up to a cent on each converted line. |

A `200` response contains the decision ID, currency, shared `asOf` time and `cases`. Each case has a candidate ID, case ID, first and fallback quote IDs, any saving and assessed quotes. Inspect `holds` before using amounts. Unsupported rows retain their dated sources and line items but have no ranked total. A valid result expires at `validUntil`. The client must stop showing its recommendation then.

Malformed requests and unknown decision or candidate IDs return `400`. A mismatched part or seller unit receives `200` with a hold. The route returns `404` outside enabled profiles. See a [complete request and assertions](../test/shortlist-http.test.ts).

### Shortlist research

Use the local live Perplexity profile and keep the cookie from [the shortlist page](#get-shortlist). Each route requires JSON, the same origin and the reader cookie. A missing origin or reader returns `403`. The browser sends the following example to **`POST /api/shortlist/preview`** before contacting any seller or provider.

```json
{
  "cardId": "sony-a7-v",
  "version": 1,
  "market": "US",
  "condition": "new",
  "intent": "shipping",
  "providers": ["search", "retailers", "claim"]
}
```

- Supply a catalog ID, positive safe integer version, two uppercase market letters, `new` or `open-box`, and `shipping` or `pickup`. Select one or more distinct providers from the example. Only a US pickup search accepts the optional five-digit string `zip`. Only its policy query receives the ZIP.
- Preview returns `200` with `requests`, `manual`, `approval` and `expiresAt`. Each planned operation lists its provider, scope, method, URL, fields and any retailer SKU. Unsupported markets return manual guidance and null approval and expiry. A new preview replaces this reader's earlier approval.
- **`POST /api/shortlist/check`** requires the same fields plus the returned `approval`. The server verifies the exact plan and consumes the approval once within 120 seconds. It returns `200` with `cardId`, `version` and `results`. Inspect each status independently. Results carry a retrieval time and may contain approved links, a listing or a claim. The listing observation time accounts for HTTP cache age. A seller page that gave no stock observation has `status: "unavailable"` and `page`: `not_loaded` (no current copy was read), `not_stated` (the page gave no in-stock or sold-out status this check reads: none at all, or one such as `PreOrder`, `BackOrder`, `LimitedAvailability`, `OnlineOnly` or `InStock` without the schema.org prefix) or `unconfirmed` (its data did not identify a single offer for this model). The page words these differently, and none means the item is out of stock. Price stays unknown. A pending claim requires a new preview.
- **`POST /api/shortlist/cancel`** accepts only `{"approval":"<returned token>"}` and returns `204`. It discards a matching unused approval. It cannot retract a request already sent.

A preview lists up to four operations for one selection. Axioms may also connect and disconnect at its MCP host. The server allows up to 128 outstanding previews, one active check and 20 runs per process including failed attempts. Claims share the product-check allowance. When a [reusable claim answer](#post-apiclaimscheck) exists, the preview marks that request `reused` with the time of the original check, nothing is sent for it, and a run made only of saved answers spends none of the 20. Each operation has a 16-second outer timeout. The server never retries a check automatically.

Malformed fields return `400`. An expired, replaced, changed or consumed approval returns `409` with `expired`. A busy server or spent check allowance returns `429` with `busy` or `allowance_used`. See the [request planner](../src/shortlist/checks.ts) and [offline regressions](../test/shortlist-checks.test.ts).

### `GET /cards/<id>`

**Purpose.** The card shows the product name, the editorial claim, the source link, the retailer link and the "Check store savings" button. Eligible local live cards also show **Check product claim**. Where the [live shortlist](#get-shortlist) runs, **Compare sellers** links to the seller check for that model. Serving the page makes no provider call.

**Profiles.** All. Hosted and pilot need a grant.

**Request.** `<id>` is a card id from the catalog, URL-encoded. The shipped ids are `scarlett-2i2` and `scarlett-solo`. No headers are required beyond `Host`, and there is no body.

**Responses.**

| Status | Body | When |
|---|---|---|
| `200` | HTML page | The card exists. |
| `303` | Empty | Hosted only: a correct `?access=` token |
| `401` | HTML access page or passphrase form | Hosted or pilot, no valid grant. This is also the answer for an unknown card. |
| `403` | JSON `invalid_request` | Wrong `Host` |
| `404` | Text `Not found`, or the [not-found page](#route-summary) for a browser | Unknown id, a malformed percent-encoding, or extra path segments |
| `405` | Text `Method not allowed`, `Allow: GET, HEAD` | Any other method |

**Headers and cookies.** Same as `GET /`.

**Page markers.** The page's root element carries the values the browser script reads:

| Attribute | Value |
|---|---|
| `data-card-id` | The card id. The script sends it back as `cardId`. |
| `data-mode` | `fixture` or `live`. The script refuses a check response with another mode. |
| `data-pilot="true"` | Present only in a pilot. It changes the wording of access messages. |

In fixture mode the masthead shows the label "Example data". When the catalog holds several cards the page links back to `/` as "All recommendations".

**Example.** This also saves the `reader` cookie for the later examples.

```sh
curl -s -c jar.txt -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/cards/scarlett-2i2
```

```text
200
```

### Buying options for a card

`GET /cards/<id>/compare` returns the quote worksheet for a catalog card. When local research is on, the page also has a **Find buying options** form. Opening the page starts no search. Only submitting the form calls [`POST /api/comparison`](#post-apicomparison).

### `POST /api/claims/check`

On the Scarlett 2i2 card, **Check product claim** sends exactly `{"cardId":"scarlett-2i2"}`. The server reads the statement under **Why we picked it** and the manufacturer link from the catalog, and calls `axioms_check` with `{"claim":"<statement> <link>"}`. The page shows that exact text above the button. The browser cannot supply either part. This route requires loopback, `DEALS_MODE=live` and a nonblank `AXIOMS_API_KEY`. It works independently of store savings and comparison settings.

| HTTP | Response with `mode: "live"` |
|---|---|
| `200` | `status` is `graded` with a nonempty `claims` array, or `not_covered`, `refused`, `check_failed` or `budget_deferred` without grades. |
| `202` | `status` is `pending`. `retryAfterSeconds` and `Retry-After` give the wait in whole seconds, rounded up. |
| `403` | `error` is `access` if Axioms refuses access. |
| `429` | `error` is `busy`, `allowance_used` or `rate_limited`. Only `rate_limited` carries a retry delay. |
| `502` | `error` is `unavailable` for a failed request or invalid response. |

Each grade carries `text`, `state` and `reuseUntil`, plus nullable `condition`, `qualifier`, `plainTruth` and `whatWouldChange`. Axioms grades each statement as `verified`, `failed_check`, `not_checkable`, `checked_not_settled` or `not_covered`. A verified finding applies only to the statement and circumstances shown. A `not_covered` statement, or a `not_covered` response, carries `needs: "product_record"` when Axioms reports that it skipped the statement because it had not read a product record. The page then says that nothing was graded and that this says nothing against the statement. Provider reasons never reach the browser.

A graded answer is reused for the same statement and link until the earliest reuse date Axioms gave on the answer or on any statement. The reused response adds `reused: true` and `checkedAt`, the time of the original check, and the page says so. It contacts no provider and spends nothing from the allowance. An answer with a missing, past or unreadable date, or with statements Axioms left ungraded, is asked again. A graded response with ungraded statements adds their count as `unresolved`; the page shows that count in one line and never the provider's text for them. Answers are kept in memory until the server restarts, at most one for each provider call.

A follow-up needs a new click with the same body. Early clicks return the remaining wait without contacting Axioms. The server holds the provider ID per card and never returns it. One check can run at a time. The ten-call allowance per server start includes follow-ups and failed attempts. Logs use `claim`.

The [usual request checks](#post-requests) apply. Unknown cards and disabled checks return `404` after access and origin checks. Extra fields such as `claim` or `checkId` return `400` on the enabled route.

### `POST /api/retailers/check`

Send exactly `{"cardId":"nord-electro-7-hp"}` from the same origin with local live deals and research enabled. The [server’s product catalog](../src/cards.ts) supplies the URLs. The [usual request checks](#post-requests) reject extra keys, including URLs and ZIP codes.

A `200` response contains `mode: "live"` and a `retailers` array in catalog order. Each row has a merchant domain, HTTPS `url`, `currency` (USD, GBP or EUR), nullable integer `priceCents`, `stock` (`in_stock`, `out_of_stock` or `unknown`) and an ISO `checkedAt` timestamp. A dated observation uses the earliest of request start, HTTP `Date` and the time implied by `Age`. A catalog export also carries `exportFrom`, the two-letter origin country. A USD price does not remove its import requirements. The UI shows the time only for observed data. Link-only rows, failed reads and ambiguous product or offer metadata leave both price and availability unconfirmed. A page can report one without the other. Confirm delivery and final pricing separately.

A seller response must match the approved product page and SKU. The reader checks nested offers and shipping references. A sold-out or discontinued offer reports `out_of_stock`. A shipping destination covering the storefront's whole market is not a restriction; a foreign-only or partial destination is. Conflicting seller identities, unresolved references, pickup restrictions, in-store-only availability and expired terms leave the item for manual review. A seller description that states a used history, damage, "as is", a bundle or a lens kit leaves the offer for manual review ("Used in a studio for two years", "Camera with a damaged screen", "Camera and lens bundle"). Only known marketing copy is exempt: generic usage ("commonly used in studios"), a warranty or protection that covers defects ("covers defective units"), a software or content bundle ("software bundle", "bundled software"), and "as is typical". Observations at least 24 hours old are discarded.

A row with observed price or stock may include `condition: "new"` when the matching product or offer explicitly declares schema.org `NewCondition`. A missing condition leaves the item’s condition unverified. The SKU alone cannot establish it.

When both facts are unknown, the row keeps its seller link and supplies a fixed `reason`. A row with a price or stock omits this field.

| `reason` | What happened |
|---|---|
| `manual` | This target is a link only. No request was sent. |
| `unavailable` | The server could not read the page within the request and response limits. |
| `ambiguous` | Missing or conflicting product data prevented the server from verifying a single offer. |

An `ambiguous` row also carries `declaredCondition` when the one matching offer says in the seller's own data that it is not new: `used` (`UsedCondition`), `refurbished` (`RefurbishedCondition`), `damaged` (`DamagedCondition`) or `open_box` (`OpenBox`). It never has a price or stock, and the page shows "Listed as used" and so on. A page with two or more offers, or with copies of the offer that declare different conditions, declares nothing.

Disabled profiles, unknown cards and cards without configured lookups return `404`. A second simultaneous action returns `429` with `busy`. After 20 actions per server start, `429` carries `allowance_used`. This limit is separate from search. There is no automatic retry.

### `POST /api/comparison`

Looks up listings and published retailer terms for one catalog card. It works only on a loopback server with [research on](configuration.md#comparison_mode). The shared [POST rules](#post-requests) apply.

```json
{ "cardId": "scarlett-2i2", "prompt": "Under $200, prefer store pickup", "zip": "90401" }
```

`cardId` names a card in the catalog. `prompt` is required, cannot be blank and holds at most 600 characters. `zip` is optional. Leave it out or send a string of five digits. No other field is accepted, and the body holds at most 4096 bytes. The server takes the product name and retailer from the catalog, never from the request.

A successful response contains `mode`, `options`, `evidence` and `notice`. Listings contain `id`, `title`, `merchant`, `priceCents`, `currency`, `url`, `relation`, `condition` and `observedAt`. `observedAt` is the server's clock when it ran the search, not when the retailer last set the price; the page shows it as "Searched". Evidence contains `merchant`, `field`, `status`, `text` and a nullable `url`. If an enabled Claude advisor returns a usable result, `decision` contains a model label, a summary and picks referencing listed option IDs. A matching title is a lead for verifying the exact variant.

Live research can also include `retailerObservations` from the server’s catalog pages. Each observation contains the model `title` and `relation`, `merchant`, `url`, `currency`, `priceCents`, `stock`, `checkedAt` and an optional `condition`. A failed or ambiguous catalog check can return the seller link with a `reason`, a null price and unknown stock. A page that was read but showed no current price stays as a link with a null price and the stock it stated, when its condition and market still fit the request. A link with a `declaredCondition` is left out when the request requires another condition or excludes that one; a damaged unit is treated like a used one. The page says its price is unconfirmed and offers no worksheet copy, and no budget, ranking or price field uses it. These observations stay separate from search listings. They can remain available when the provider fails. They cannot confirm a checkout total.

When a requested catalog page reports known stock, live research also returns `stockUpdates`. Each entry contains only `url`, `stock` (`in_stock` or `out_of_stock`) and the ISO observation time `checkedAt`. Updates still reach the worksheet when a price is missing or a budget or condition filter hides the offer. The advisor skips sold-out listings. The worksheet uses the latest known stock per seller product page across research and direct checks. A tie favors sold out. A newer in-stock check allows the shopper to confirm the quote again.

When a budget or condition filter hides a verified catalog price, `priceUpdates` carries it to the worksheet. Each update has `url`, `checkedAt`, `currency`, positive integer `priceCents`, `stock` and optional `exportFrom`. A newer price in the same currency updates a copied listing. If the listed price changed, the shopper must confirm the quote again. These updates stay out of the research listings and the advisor’s shortlist.

One submission makes at most three requests to the selected search provider. Product queries use catalog names and recognized preferences. The shopper’s prompt stays out of search queries. Only a US retailer policy query can include the optional ZIP. When three products or markets use the full allowance, the notice asks the shopper to check policies separately.

On a camera card, naming another supported body replaces the broad category search with a focused query for that model. Sony a7 V, Canon EOS R6 Mark III and Nikon Z6 III each get a separate query when comparing all three. Listings for the other bodies carry `relation: "alternative"`. “Compare new Sony a7 V” applies the same condition requirement as “new only” across the comparison.

Nord Electro 7 HP searches default to the US. Asking for Europe covers Germany and the UK. Asking for EU sellers covers Germany. A shopper can name individual markets or combine them with the US. German and UK search results must link directly to the reviewed HP product at Thomann Germany or Andertons UK respectively. Live listings include the search `country` and original `currency` (US/USD, DE/EUR or GB/GBP). The server does no currency conversion. A dollar budget hides foreign prices from the research listings. An overseas listing establishes neither US delivery nor price-match eligibility.

Every answer carries `interpretation`: `requiredConditions`, `excludedConditions` and `conflictingConditions` (each `new`, `open_box`, `refurbished` or `used`; a conflicting one was both asked for and ruled out, so it filters nothing) and `budgetCents` in US dollar hundredths, or `null`. It states what filtered the listings and never repeats the request. The page shows it as one line above the results, such as “Read from your request: new only, up to $2,000.00.”, and says when nothing was read.

A budget such as “under $150”, “under 2k” or “$2,000 max” filters listed prices; “less than $900” counts on its own or after words about spending, as in “I want to spend less than $900”. Nothing is filtered on an amount that is a floor (“not less than”, “at least”), a past price, a resolution (“under 4k?”, “a 4k budget monitor”) or another currency (“under 2000 euros”), or when two different maximum amounts remain. A delivery deadline such as “under 3 days” describes time. An explicit condition such as “open-box only” filters listings before the per-retailer limit. “Must be new”, “I need it new” and “brand new, not used” require new as “new only” does, and “must be refurbished” requires refurbished; “it should be new” and questions require nothing. “Preowned” and “secondhand” count as used, while “renewed” counts as refurbished. A listing labelled demo, B-stock, scratch and dent, ex-display or display unit is reported as `open_box`, so “new only” leaves it out. A preference such as “prefer open-box” can also return other conditions. “New only” lists a price only when the listing title says new. A Perplexity product page whose title states no condition can still appear as a `product_page` link without a price, and its text asks the shopper to confirm that it is new; a result whose title, path or snippet states used, refurbished or open-box is left out. If results for the same page disagree on its price or condition, the comparison withholds the price. Perplexity can display an otherwise eligible page as a manual link with a conflict notice.

Item-level availability and condition evidence must match a displayed listing. Retailer-wide return terms can still appear when no listing meets the shopper’s filters. A deal requires affirmative offer language, such as “use a coupon”, “discount available” or “10% off”. Questions, failed attempts and exclusions alone leave the status at `needs_confirmation`. An expiry notice such as “This deal has expired” disqualifies the preceding offer. A sentence containing “expired” cannot establish an offer. A full end date more than one day in the past disqualifies the entire search result. The end date must follow “ends”, “ended”, “expires”, “expired”, “valid through/thru/until”, “through” or “thru” and include a four-digit year, written as MM/DD/YYYY (US order), YYYY-MM-DD or “Month D, YYYY”. Dates without a year, and other end wording such as “offer over”, are not judged.

Live search uses Perplexity Search by default or Serper when selected. Perplexity listings require a relevant direct product page on an approved host and one clear price in the search market’s currency in the snippet. A page with ambiguous pricing can appear as a published `product_page` link without a listed price, and so can a page whose snippet calls the unit an international or non-US model, grey market or without US warranty. A title or path that names a rental, lease, hire or grey-market unit (for example "International Version", "Intl Model", "(Import)" or "(Asia)") is left out entirely. Prices, stock and checkout terms still require retailer confirmation.

Each of up to three retailers contributes eight standard evidence rows. Perplexity can add one unpriced `product_page` row per retailer for the selected model. When comparing specific camera bodies or searching European markets, it can instead add one page per requested model or market. Each page identifies the `country`, `currency` and `relation`. A named rival appears as an alternative. Unrequested rivals never supply a product page. The response includes at most 27 evidence rows. The optional advisor receives only `merchant`, `field` and `status` from each row. The shopper can inspect the evidence links.

A published `product_page` includes `observedAt`, the UTC time of the search. Check the exact model and configuration on the linked page. The worksheet keeps these links as estimates only.

| HTTP | Meaning |
|---|---|
| `400` | The body is not valid JSON, a field is missing or invalid, or there is an extra field. |
| `403` | Wrong `Host`, or a missing or wrong `Origin`. |
| `404` | No card has this `cardId`, or research is off. |
| `405` | The method is not `POST`. The response carries `Allow: POST`. |
| `413` | The body is larger than 4096 bytes. |
| `415` | The `Content-Type` is not `application/json`. |
| `429` | Error `busy`: a live comparison is in progress. Error `allowance_used`: the server has used its 20 live actions, which lasts until it restarts. Neither carries `Retry-After`. |
| `502` | Error `unavailable`: the search provider failed, or the result was for the wrong mode. The response gives no provider detail. |

The server does not retry a failed search. If only some of the searches fail, the response is still `200` and `notice` says that some sources were unavailable. Each request logs one line with the operation `comparison`, its duration, state and status. The line holds no prompt, ZIP or card ID. To test this route, follow the [comparison validation guide](comparison-validation.md).

### Static assets

The app loads styles, scripts, a typeface and approved product photos from its own server. A missing or unrecognized photo path returns `404`.

| Path | `Content-Type` | Source |
|---|---|---|
| `/photos/<id>.webp` | `image/webp` | [Product photos](product-rules.md#product-photos) |
| `/jakarta.woff2` | `font/woff2` | [Local font license](../src/reader/jakarta-OFL.txt) |
| `/style.css` | `text/css; charset=utf-8` | [`../src/reader/style.css`](../src/reader/style.css) |
| `/stock.js` | `text/javascript; charset=utf-8` | [Shared stock history](../src/reader/stock.js) |
| `/compare.js` | `text/javascript; charset=utf-8` | [Comparison script](../src/reader/compare.js) |
| `/client.js` | `text/javascript; charset=utf-8` | [`../src/reader/client.js`](../src/reader/client.js) |

**Profiles.** All. Hosted and pilot need a grant, which is why the access pages carry their own styles.

**Request.** No headers are required beyond `Host`, and there is no body.

**Responses.** `200` with the file. `401` without a grant in the hosted and pilot profiles. `403` for a wrong `Host`. `405` for other methods.

**Revalidation.** Photos and the font carry `Cache-Control: private, no-cache` and a content-based `ETag`. The browser can keep a private copy and must revalidate before reuse. After the access checks, a matching `If-None-Match` on `GET` or `HEAD` returns `304` with no body. A changed file gets a new tag when the server restarts. Asset responses set no cookie.

**Example.**

```sh
curl -I http://127.0.0.1:3000/client.js
```

```http
HTTP/1.1 200 OK
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Content-Type: text/javascript; charset=utf-8
```

### `GET /cases`

**Purpose.** Local pages for purchase-case files in [`CASES_DIR`](configuration.md#cases_dir). They read the files on each request and make no outside call.

**Profiles.** Local only, when `CASES_DIR` is set. The server refuses to start with `CASES_DIR` in the hosted, pilot or container profile.

| Path | Answer |
|---|---|
| `/cases` | `200` with every case file: its item, purchase date and number of ways to buy. A file that cannot be read is listed by name without its contents. |
| `/cases/<name>` | `200` with the case: the decision first, one row per way to buy in ranking order with its cost lines, and the sources. `422` when the file is not a valid case, with the reason. `404` when there is no such file or the name is not a plain file name. |
| `/cases/<name>/counter/<path>` | `200` with a printable sheet when another seller independently offers the same item and both paths have [recent ready stock](purchase-decisions.md#when-to-refresh-stock) and qualify on the purchase date. Otherwise the case omits the link and a direct visit returns `404`. |

A stock update for the same seller, item, fulfilment method and location can change the availability shown on an earlier quote. The case tools include the overriding `stockUpdate` (its `stock` and `evidence` ID) and `stockObservedAt` in the comparison and any available checkout brief. A sellout blocks the quote. Orderable stock still allows a direct purchase but rules out a price match. Both restrictions apply even at a time tie, until the quote itself has a newer check. Reusing an inventory path ID for a restock does not recheck other quotes. Saved cases can include `priorStock`, which keeps the latest verified sellout and orderable observation for each distinct inventory from replaced paths. Each entry holds the seller domain, offered item and fulfilment details with evidence IDs. These entries cannot rank as offers. Evidence observed after the decision time cannot establish identity, price, discounts or other amounts.

The pages replace matching free-text fields with “Withheld: this may contain your postal code”. A matching source URL has no link. Only standalone matches hide a displayed part number or GTIN. See the [case page rules](product-rules.md#what-a-case-page-may-show). A case file with `"example": true` is labelled **Example data** on all three pages. Imported evidence URLs must contain only an HTTP or HTTPS origin and path. Credentials, queries and fragments invalidate the file. The page omits links carrying the postal code, and validation errors omit values from the file. A difference between two sellers is stated only between two confirmed totals.

### `GET /health`

**Purpose.** Tells a supervisor or load balancer that the process answers. It does not contact the provider.

**Profiles.** All, with no credential in any of them. The `Host` header is still checked. An `access` query on this path is ignored and sets no cookie.

**Request.** No headers are required beyond `Host`, and there is no body.

**Responses.**

| Status | Body | When |
|---|---|---|
| `200` | `{"status":"ok"}` | Always, for an allowed host |
| `403` | JSON `invalid_request` | Wrong `Host` |
| `405` | Text `Method not allowed`, `Allow: GET, HEAD` | Any other method |

**Headers and cookies.** `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`. No cookie. The request is not logged.

**Example.**

```sh
curl http://127.0.0.1:3000/health
```

```json
{"status":"ok"}
```

## Store check

### `POST /api/offers/check`

**Purpose.** Runs one store-level lookup for a card and returns the answer. In fixture mode the answer is fixed example data. In live mode the server asks SimplyCodes, or reuses a recent answer for the same store.

**Profiles.** All. Hosted and pilot need a grant. In a pilot the write limit and, in live mode, the provider budget apply.

**Request.** The shared [POST rules](#post-requests) apply.

| Body field | Type | Required | Meaning |
|---|---|---|---|
| `cardId` | string | Yes | The id of a card in the catalog |

No other field is accepted. The store is taken from the catalog, never from the request.

The `reader` cookie is optional here. If the request has none, the response sets one. Send the cookie from the page view if you intend to report an outcome later, because feedback tokens are bound to it.

**Responses.**

| Status | Body | When |
|---|---|---|
| `200` | A [`Lookup`](#the-lookup-response) object | The check produced an answer. Read `state` to see what kind. |
| `400` | `invalid_request` | The body is not a JSON object, has a key other than `cardId`, or `cardId` is not a string. |
| `401` | `access` | Hosted or pilot: no valid grant. |
| `403` | `invalid_request` | Wrong `Host`, or a missing or wrong `Origin`. |
| `403` | `access` | Live mode: the provider refused access, the server has no provider key, or the provider does not offer both required tools. |
| `404` | `invalid_request` | No card has this `cardId`. |
| `405` | `invalid_request`, `Allow: POST` | The method is not `POST`. |
| `413` | `invalid_request` | The body is larger than 4096 bytes. |
| `415` | `invalid_request` | The `Content-Type` is not `application/json`. |
| `429` | `rate_limited`, with `retryAfterSeconds` when the provider gave a delay, and always while the server holds lookups | Live mode: the provider is limiting requests, or the server is holding lookups after the provider rate-limited one. |
| `429` | `too_many_requests`, with `retryAfterSeconds` | Pilot: this grant sent more than 30 POSTs in 60 seconds. |
| `429` | `pilot_budget_exhausted` | Live pilot: the provider request budget is spent. |
| `502` | `unavailable` | Live mode: the provider failed, the session was lost, or the provider's answer did not pass validation. |
| `504` | `unavailable` | Live mode: no answer within the 10 second deadline, or the provider answered `408` or `504`. |

The server does not retry a failed check.

After the provider rate-limits a lookup, as an HTTP `429` or as a `rate_limited` refusal inside the tool result, the server holds lookups. Until the provider's delay has passed, or for 30 seconds when the provider gave none, every check that needs the provider is answered `429 rate_limited` by the server itself, with `retryAfterSeconds` set to the remaining whole seconds. Neither the checkout call nor the store check is sent, and nothing is taken from the pilot allowance. A stored answer is still served. The hold keeps the longest delay the provider asked for and ends by time alone: a lookup that was already in flight and then succeeds, or a later rate limit with a shorter delay, does not end it early. It is held in memory, per process. Other failures, such as `unavailable` or a timeout, start no hold.

**Headers and cookies.** JSON headers as above. `Retry-After` on a `429` with a delay. Sets the `reader` cookie when the request has none.

**Side effects.** Counts one `check` for the card once the body and card are accepted, before the lookup. Counts one `cache_reuse` when the answer came from a stored answer or from another check's provider call that this check joined. Logs one line with the operation `lookup`.

**Example.**

```sh
curl -s -b jar.txt \
  -H 'Origin: http://127.0.0.1:3000' \
  -H 'Content-Type: application/json' \
  -d '{"cardId":"scarlett-2i2"}' \
  http://127.0.0.1:3000/api/offers/check
```

The response, formatted here for reading:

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
    {
      "title": "Example offer A",
      "testStatus": "green",
      "testedAt": "2026-11-29T12:00:00Z",
      "destination": "https://example.com/reveal?a=2&a=1&ref=x%2Fy",
      "linkKind": "reveal_code",
      "percentOff": 15,
      "minimumSpendCents": 19900,
      "endsOn": null,
      "feedbackToken": null
    },
    {
      "title": "Example offer B",
      "testStatus": "yellow",
      "testedAt": null,
      "destination": "https://example.com/store",
      "linkKind": "store_page",
      "percentOff": null,
      "minimumSpendCents": null,
      "endsOn": "2026-12-31",
      "feedbackToken": null
    }
  ],
  "deals": [
    {
      "title": "Example clearance page",
      "percentOff": null,
      "amountOffCents": null,
      "minimumSpendCents": null,
      "startsOn": null,
      "endsOn": null,
      "destination": "https://example.com/clearance"
    }
  ],
  "checkedAt": "2026-12-06T20:17:50.781Z"
}
```

Run the same command again within 15 minutes and the response is the same answer with the same `checkedAt` and one more field, `"reused": true`. The second shipped card, `scarlett-solo`, is for the same store and gets the reused answer too.

A request without the `Origin` header is refused with `403`:

```sh
curl -s -H 'Content-Type: application/json' -d '{"cardId":"scarlett-2i2"}' \
  http://127.0.0.1:3000/api/offers/check
```

```json
{"mode":"fixture","error":"invalid_request"}
```

### The `Lookup` response

`Lookup` is defined in [`../src/contract.ts`](../src/contract.ts). The response never contains a price, a coupon code or the provider's code reference.

| Field | Type | Meaning |
|---|---|---|
| `mode` | `"fixture"` \| `"live"` | Where the answer came from. Always equal to the server's mode. |
| `merchant` | string | The store the answer is about. Live: the card's merchant domain. Fixture: `example.com`. |
| `state` | `"offers"` \| `"empty"` \| `"scoped_negative"` \| `"untested"` \| `"withheld"` \| `"unresolved"` | What kind of answer this is. See [Lookup states](#lookup-states). |
| `capsule` | string \| `null` | The provider's one-line summary of the evidence. `null` when the store was not matched. Plain text. It is written for software, so the reader does not show it and words each `state` itself. |
| `channels` | string[] | The channels the provider checked through, as provider identifiers such as `shopper_extension`. Never empty when `state` is `scoped_negative`. |
| `caveats` | string[] | Provider caveat identifiers. The reader shows a fixed sentence for `unverified_codes` and for `regional_storefront`, which this server adds when the store record names a regional page, and a general sentence for any other. This server adds `codes_withheld` when the provider's answer held the codes themselves, as on a paid plan. Then every title is generic, `capsule`, `checkoutLink` and each `destination` are `null`, no offer takes feedback, and the reader shows "Codes are not shown here. Look up the store on SimplyCodes." |
| `evidenceAt` | string \| `null` | When the provider last verified its evidence for the store. A date (`YYYY-MM-DD`) or a timestamp with a zone. |
| `freshness` | `"measured"` \| `"stale"` \| `"unmeasured"` | The provider's own statement about how current the evidence is. |
| `checkoutLink` | string \| `null` | A link to the store's offers. Set only when `state` is `offers` and the link passes the link rules below. |
| `offers` | `Offer[]` | Code offers, in the provider's order. In live mode it is non-empty only when `state` is `offers`. |
| `deals` | `Deal[]` | Store offers that need no code, such as a sale page. At most five. In live mode they appear only when `state` is `offers`, `empty` or `untested`. |
| `checkedAt` | string | When the provider gave this answer, as an ISO 8601 UTC timestamp. For a reused answer this is earlier than the request. |
| `reused` | `true`, optional | Present only when the answer was served from a stored answer. Absent on a fresh answer, including an answer from another check's provider call that this check joined while it was in flight. |
| `store` | `StoreCheck` or `null` | SimplyCodes' store verification record from `get_merchant_verification`: `{ verdict: "VERIFIED_OK" \| "CONFIDENT_NO" \| "UNTESTED", workingCount: integer or null, lastTestedAt: ISO timestamp or null, stale: boolean }`. Live answers always carry the key. It is `null` when the tool is not listed or its answer is refused, throttled, over the pilot budget, timed out, malformed, `WITHHELD` or about another merchant; that never changes the status or the rest of the answer. Fixture answers carry an illustrative example. A reused answer carries the original record. The reader shows it as one line after the scope sentence. |

**`Offer`**

| Field | Type | Meaning |
|---|---|---|
| `title` | string | The provider's title. `Store offer` when the provider gave none. |
| `testStatus` | `"green"` \| `"yellow"` \| `"red"` \| `"untested"` | The result of the provider's checkout tests. The reader shows "Last test worked", "Mixed or uncertain test results", "Last test failed" or "No checkout test on record". |
| `testedAt` | string \| `null` | When the offer was last tested. A date or a timestamp. |
| `destination` | string \| `null` | Where the offer link goes: the provider's reveal page when it gave one, otherwise the store page. `null` when the link did not pass the link rules. The offer is still listed. |
| `feedbackToken` | string \| `null` | An opaque token for [`POST /api/outcomes`](#post-apioutcomes). `null` when this offer cannot take feedback. |
| `linkKind` | `"reveal_code"` \| `"store_page"` \| `null`, optional | What `destination` is. `reveal_code`: a page that reveals a code. `store_page`: the store's offers page. `null`: unknown, or the destination was removed. The type allows the field to be absent. Both shipped adapters set it. |
| `percentOff` | number \| `null` | The percentage the provider states, above 0 and at most 100. `null` when it states none. |
| `minimumSpendCents` | number \| `null` | The minimum order the provider states, in whole cents. |
| `endsOn` | string \| `null` | When the offer ends. A date or a timestamp. |

**`Deal`**

| Field | Type | Meaning |
|---|---|---|
| `title` | string | The provider's title. `Store deal` when the provider gave none. |
| `percentOff` | number \| `null` | As for an offer |
| `amountOffCents` | number \| `null` | A fixed amount off, in whole cents. The shipped reader does not display it. |
| `minimumSpendCents` | number \| `null` | As for an offer |
| `startsOn` | string \| `null` | When the deal starts |
| `endsOn` | string \| `null` | When the deal ends |
| `destination` | string \| `null` | The deal's own page when the provider gave one, otherwise the store page. `null` when the link did not pass the link rules. |

A deal has no test status and never has a feedback token.

**Link rules.** `checkoutLink` and every `destination` are `null` unless the link is an `https://` URL with no user part and no port, on exactly one of these hosts: the card's merchant, the host of the card's retailer URL, `simplycodes.com` or `www.simplycodes.com`. Fixture answers may also link to `example.com`. The full rule is under [security properties](architecture.md#security-properties).

**When `feedbackToken` is set.** Only in live mode, only when `state` is `offers`, only for an offer that the provider gave a code reference, and not when a pilot has feedback turned off. It is always `null` in fixture mode. A token is valid for 30 minutes and only with the `reader` cookie of the session that ran the check. Each check issues new tokens, including a check that reused an answer.

### Lookup states

| `state` | Meaning | `offers` | `deals` | What the shopper reads |
|---|---|---|---|---|
| `offers` | The provider has verified code offers for the store. | One or more | Possible | "2 store offers found", or "1 code offer and 2 code-free store offers found". A summary line says how many current offers passed their last checkout test. |
| `empty` | The provider's answer is verified and lists no code offers. | None | Possible | "No offers returned", or "1 code-free store offer found"; "No current claim about codes for this store" when `freshness` is `stale` and there is no code-free offer |
| `scoped_negative` | The provider is confident there are no offers in the channels it checked. `channels` names them. | None | None | "No offers found in checked channels", or "No current claim about codes for this store" when `freshness` is `stale` |
| `untested` | The provider has not tested the store's codes. | None | Possible | "Store offers are untested", or "Store codes are untested; 1 code-free store offer found" |
| `withheld` | The provider holds back the offer details. | None | None | "Offer details withheld" |
| `unresolved` | The provider could not match the store. `capsule` and `evidenceAt` are `null` and `freshness` is `unmeasured`. | None | None | "Store could not be matched" |

All six states are `200` responses. In every state the reader also shows: "Savings checks cover the store. Confirm whether this product qualifies at checkout." For a reused answer it adds "Previous answer reused." and the original check time.

## Feedback

### `POST /api/outcomes`

**Purpose.** Reports what happened when the shopper tried an offer at checkout. The server forwards the outcome to the provider at most once per token.

**Profiles.** All. Hosted and pilot need a grant. A usable token exists only in live mode, so in fixture mode every well-formed request answers `404`.

**Request.** The shared [POST rules](#post-requests) apply. The request must also carry the `reader` cookie of the session that ran the check.

| Body field | Type | Required | Meaning |
|---|---|---|---|
| `feedbackToken` | string | Yes | A `feedbackToken` from a `Lookup` offer |
| `outcome` | string | Yes | One of the [outcome values](#outcome-values) |

No other field is accepted.

**Responses.** A request that reaches the feedback logic gets a receipt body, `{"status": "<status>"}`. A request refused earlier gets the usual error body.

| Status | Body | When |
|---|---|---|
| `200` | `{"status":"recorded"}` | The provider acknowledged the outcome. Sending the same outcome again returns the same receipt without a second provider write. |
| `400` | `invalid_request` | The body is not a JSON object, has the wrong keys, `feedbackToken` is not a string, or `outcome` is not one of the four values. |
| `401` | `access` | Hosted or pilot: no valid grant. |
| `403` | `invalid_request` | Wrong `Host`, or a missing or wrong `Origin`. |
| `403` | `{"status":"access"}` | The provider refused access. Replays return the same receipt. |
| `404` | `{"status":"unavailable"}` | The token was never issued, has expired after 30 minutes, or belongs to another reader session. A request with no `reader` cookie also lands here. |
| `405` | `invalid_request`, `Allow: POST` | The method is not `POST`. |
| `409` | `{"status":"conflict"}` | A submission for this token is still in progress, or a different outcome was already submitted for it. |
| `413` | `invalid_request` | The body is larger than 4096 bytes. |
| `415` | `invalid_request` | The `Content-Type` is not `application/json`. |
| `429` | `{"status":"not_sent"}` | Live pilot: the budget stopped the report before it was sent. No `Retry-After`. Replays return the same receipt. When the feedback ceiling is held only by another report that has not yet been sent, this report first waits, within its own 10-second deadline, for that one to be sent or released. It gets `not_sent` if that one is sent, and goes ahead if it is released. |
| `429` | `too_many_requests`, with `retryAfterSeconds` | Pilot: the per-grant write limit. |
| `502` | `{"status":"unknown"}` | The provider did not confirm receipt: a timeout, a failure or an invalid receipt. A live pilot report whose deadline passes while it waits for a feedback place also ends here, unsent. The outcome may or may not have been recorded. The server never sends it again. Replays return the same receipt. |

A timeout on a report answers `502`, not `504`.

**Headers and cookies.** JSON headers as above. This route never sets a cookie.

**Side effects.** Counts one `feedback` for the card on the call that recorded the outcome, and not on replays. Logs one line with the operation `feedback` and the receipt status as `state`.

**Example.** A fixture server issues no tokens, so the example shows the `404` receipt. Replace `<feedbackToken>` with any string.

```sh
curl -s -b jar.txt \
  -H 'Origin: http://127.0.0.1:3000' \
  -H 'Content-Type: application/json' \
  -d '{"feedbackToken":"<feedbackToken>","outcome":"worked"}' \
  http://127.0.0.1:3000/api/outcomes
```

```json
{"status":"unavailable"}
```

Against a live server, use a `feedbackToken` from the last check made with the same cookie jar. The first accepted call answers `{"status":"recorded"}`.

### Outcome values

| `outcome` | Label in the reader |
|---|---|
| `worked` | Worked |
| `failed` | Rejected |
| `expired` | Expired |
| `not_applicable` | Not tried |

The value is passed to the provider unchanged.

### Receipt statuses

| `status` | HTTP | Meaning | What the shopper reads |
|---|---|---|---|
| `recorded` | 200 | The provider acknowledged the outcome. | "Feedback recorded for ..." |
| `access` | 403 | The provider refused access. | "Sending feedback requires SimplyCodes access." |
| `unavailable` | 404 | No usable token. | "Feedback is no longer available for this offer." |
| `conflict` | 409 | In progress, or a different outcome was sent before. | "Feedback is no longer available for this offer." |
| `not_sent` | 429 | The pilot budget stopped the report. | "Your report was not sent. This pilot has used its allowance." |
| `unknown` | 502 | Receipt not confirmed. | "Could not confirm receipt." |

## Click events

### `POST /api/events`

**Purpose.** Counts one click on an outbound link. The browser sends it with `navigator.sendBeacon` and does not wait for the answer.

**Profiles.** All. Hosted and pilot need a grant. In a pilot each event uses one slot of the write limit.

**Request.** The shared [POST rules](#post-requests) apply. No cookie is needed outside the hosted and pilot profiles.

| Body field | Type | Required | Meaning |
|---|---|---|---|
| `cardId` | string | Yes | The id of a card in the catalog |
| `event` | string | Yes | `retailer_click`, `offer_click`, `deal_click` or `checkout_click` |

No other field is accepted. The server-side event names `check`, `cache_reuse` and `feedback` are refused.

**Responses.**

| Status | Body | When |
|---|---|---|
| `204` | Empty | The click was counted. |
| `400` | `invalid_request` | The body is not a JSON object, has the wrong keys, a value is not a string, or `event` is not one of the four names. |
| `401` | `access` | Hosted or pilot: no valid grant. |
| `403` | `invalid_request` | Wrong `Host`, or a missing or wrong `Origin`. |
| `404` | `invalid_request` | No card has this `cardId`. |
| `405` | `invalid_request`, `Allow: POST` | The method is not `POST`. |
| `413` | `invalid_request` | The body is larger than 4096 bytes. |
| `415` | `invalid_request` | The `Content-Type` is not `application/json`. |
| `429` | `too_many_requests`, with `retryAfterSeconds` | Pilot: the per-grant write limit. |

**Headers and cookies.** The `204` carries `Cache-Control: no-store` and no body. This route never sets a cookie.

**Side effects.** Adds one to the count for the card and event. Logs one line with the operation `event` and the state `counted`.

**Example.**

```sh
curl -i \
  -H 'Origin: http://127.0.0.1:3000' \
  -H 'Content-Type: application/json' \
  -d '{"cardId":"scarlett-2i2","event":"retailer_click"}' \
  http://127.0.0.1:3000/api/events
```

```http
HTTP/1.1 204 No Content
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cache-Control: no-store
```

## Metrics

### `GET /api/metrics`

**Purpose.** Returns the counts the server has kept since it started. The counts live in memory and reset on restart.

**Profiles and credentials.**

| Profile | Who may read |
|---|---|
| Local, container preview | Anyone who can reach the server. No credential. |
| Hosted | Any request with a valid `access` cookie |
| Pilot | Only a request with `Authorization: Bearer <operator token>`, where the token is `PILOT_OPERATOR_TOKEN`. The word `Bearer` may be in any letter case. A grant cookie is not accepted and not needed. |

**Request.** No body. No `Origin` header is needed.

**Responses.**

| Status | Body | When |
|---|---|---|
| `200` | The metrics object below | The caller may read the counts. |
| `401` | `access` | Hosted: no valid grant. Pilot: the bearer is missing or wrong. |
| `403` | `invalid_request` | Wrong `Host` |
| `405` | Text `Method not allowed`, `Allow: GET, HEAD` | Any other method |

**The metrics object.**

| Field | Type | Meaning |
|---|---|---|
| `since` | string | When counting started, as an ISO 8601 UTC timestamp. This is the server's start time. |
| `cards` | object | One key per card id that has at least one count. Each value maps an event name to a whole number. An event with no count is absent. |
| `pilotBudget` | object, optional | Present only in a live pilot. See below. |

**`pilotBudget`**

| Field | Type | Meaning |
|---|---|---|
| `limit` | number | `PILOT_REQUEST_LIMIT`: the most HTTP requests the server may send to the provider |
| `dispatched` | number | Requests sent so far, including session setup and shutdown |
| `remaining` | number | `limit` minus `dispatched` |
| `feedbackLimit` | number | `PILOT_FEEDBACK_LIMIT`: the most outcome reports the server may send |
| `feedbackDispatched` | number | Outcome reports sent so far |

**Headers and cookies.** JSON headers as above. No cookie is set.

**Side effects.** Logs one line with the operation `metrics` and the state `ok`. A `405` is not logged.

**Example.**

```sh
curl -s http://127.0.0.1:3000/api/metrics
```

After the examples above, with the store check run twice:

```json
{
  "since": "2026-12-06T20:17:49.457Z",
  "cards": {
    "scarlett-2i2": { "check": 2, "cache_reuse": 1, "retailer_click": 1 }
  }
}
```

In a pilot the operator sends the bearer. With `PUBLIC_HOST=<public-host>`:

```sh
curl -s -H 'Authorization: Bearer <operator-token>' https://<public-host>/api/metrics
```

### Metric event names

| Event | Counted by | Counted when |
|---|---|---|
| `check` | Server | A store check was accepted: the body was valid and the card exists. Counted before the lookup, so failed lookups count too. |
| `cache_reuse` | Server | A check was answered from a stored answer, or joined another check's provider call that then succeeded. Always counted together with a `check`. |
| `feedback` | Server | The provider acknowledged an outcome. Once per token, not per attempt or replay. |
| `retailer_click` | Browser | The shopper followed "Visit retailer". |
| `offer_click` | Browser | The shopper followed an offer link. |
| `deal_click` | Browser | The shopper followed a code-free store offer link. |
| `checkout_click` | Browser | The shopper followed the "View store offers" link built from `checkoutLink`. |

The browser can send only the four click events through [`POST /api/events`](#post-apievents).

## Access

### The access exchange

**Purpose.** In the hosted profile, a visitor opens a link that carries the shared access token once. The server swaps it for a grant cookie and redirects to the same page without the token.

**Profiles.** Hosted only. In a pilot the `access` query is ignored, and visitors use the passphrase form. In the local and preview profiles the query is ignored and the page is served as usual.

**Request.** `GET` or `HEAD` to any path other than `/health` and the six `/api/` routes, with the query parameter `access=<token>`, where the token is the value of `ACCESS_TOKEN`. No other header is needed. The token is not accepted in a POST query or body.

**Responses.**

| Status | Body | When |
|---|---|---|
| `303` | Empty | The token matches. A new grant is issued on every such request, whether or not the browser already holds one. |
| `401` | HTML access page | The token is wrong, empty or absent, and the request has no valid grant. All three cases return the same page. |
| `200` or `404` | The page, the asset or `Not found` | The token is wrong but the request carries a valid grant. The query is ignored. |
| `403` | JSON `invalid_request` | Wrong `Host` |

**Headers and cookies on `303`.**

| Header | Value |
|---|---|
| `Location` | The request path without the query, when the path is made only of `/` and segments of letters, digits and `. _ ~ -`. Otherwise `/`. |
| `Set-Cookie` | `access=<grant>; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict` |
| `Cache-Control` | `no-store` |
| `Strict-Transport-Security` | `max-age=31536000` |

The grant is 64 random hex characters. It is not the token. It is valid for 12 hours. After that every page answers `401` again and the visitor opens the access link again.

The exchange is not logged.

**Example, local fixture server.** The query is ignored:

```sh
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3000/?access=<token>'
```

```text
200
```

**Example, hosted profile.** To rehearse on one machine, start the server with `PUBLIC_HOST=<public-host> ACCESS_TOKEN=<token> npm start` and send the public host name in the `Host` header:

```sh
curl -i -H 'Host: <public-host>' 'http://127.0.0.1:3000/cards/scarlett-2i2?access=<token>'
```

```http
HTTP/1.1 303 See Other
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Strict-Transport-Security: max-age=31536000
Set-Cookie: access=<grant>; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict
Location: /cards/scarlett-2i2
Cache-Control: no-store
```

Later requests send the grant, and POSTs use the HTTPS origin:

```sh
curl -i -H 'Host: <public-host>' -H 'Cookie: access=<grant>' \
  -H 'Origin: https://<public-host>' -H 'Content-Type: application/json' \
  -d '{"cardId":"scarlett-2i2","event":"offer_click"}' \
  http://127.0.0.1:3000/api/events
```

The cookie is marked `Secure`, so a curl cookie jar will not send it over plain HTTP. Pass it in a `Cookie` header as shown. In production the visitor reaches the server through a TLS proxy at `https://<public-host>`. See [deployment](deployment.md).

### `POST /pilot/access`

**Purpose.** In a pilot, exchanges the passphrase for a grant cookie. The server shows the form itself: any page request without a valid grant answers `401` with it.

**Profiles.** Pilot only. In a pilot, a `GET` or `HEAD` to `/pilot/access`, for example a reopened or reloaded entry address, answers `303` with `Location: /` and `Cache-Control: no-store`, after the `Host` check. The page at `/` then shows the form, or the card for a browser that holds a grant. In other profiles the path is not a route: a `POST` answers `405` with `Allow: GET, HEAD`, and a `GET` answers `404`, or `401` in the hosted profile without a grant.

**The form.** The `401` page has the heading "Access required" and a form that posts to `/pilot/access`. It has no script and its own inline styles. It is sent with `Referrer-Policy: same-origin` and `Cache-Control: no-store`, and sets no cookie.

| Form field | Type | Meaning |
|---|---|---|
| `passphrase` | password input | What the visitor types. The server trims surrounding whitespace, then compares it with `ACCESS_TOKEN`. |
| `returnTo` | hidden input | Where to go after success. The server fills it with the path of the requested card, or `/`. |

**Request.**

| Requirement | Detail | Failure |
|---|---|---|
| Method | `POST`. A `GET` or `HEAD` is redirected to `/`, as described above. | `405`, `Allow: GET, HEAD, POST`, for any other method |
| `Origin` header | `https://<PUBLIC_HOST>` exactly | `403` |
| `Content-Type` header | `application/x-www-form-urlencoded` | `415` |
| Body size | At most 4096 bytes | `413` |
| Body | Exactly two fields, `passphrase` and `returnTo`. `returnTo` must be `/` or the exact path of a catalog card, such as `/cards/scarlett-2i2`. | `400` |

No grant is needed, and the request does not count against the write limit.

**Responses.**

| Status | Body | When |
|---|---|---|
| `303` | Empty | The passphrase matches, and either the browser already holds a valid grant or the pilot has grants left. `Location` is `returnTo`. |
| `303` | Empty | A `GET` or `HEAD`. `Location` is `/`. |
| `400` | JSON `invalid_request` | A field is missing, an extra field is present, or `returnTo` is not an allowed path. |
| `401` | The HTML form again, with "That passphrase did not match. Try again." | The passphrase is wrong. The typed value is not repeated in the page. |
| `403` | JSON `invalid_request` | Wrong `Host`, or a missing or wrong `Origin`. |
| `405` | JSON `invalid_request`, `Allow: GET, HEAD, POST` | The method is not `POST`, `GET` or `HEAD`. |
| `413` | JSON `invalid_request` | The body is larger than 4096 bytes. |
| `415` | JSON `invalid_request` | The `Content-Type` is not `application/x-www-form-urlencoded`. |
| `503` | HTML page "Pilot session is full" | The passphrase is right and the browser holds no valid grant, but the server has already issued `PILOT_GRANT_LIMIT` grants (default 25) since it started. |

A wrong passphrase is checked first, so it answers `401` even when the pilot is full, whatever cookie the browser sends. A rejected request does not use a grant.

**Repeated submission.** A correct passphrase from a browser that already holds a valid grant is answered with the same `303` to `returnTo`. The existing grant stays as it is, no new cookie is set, and the submission does not count against `PILOT_GRANT_LIMIT`, so an admitted guest who submits again after the pilot is full is redirected, not shown the `503` page. A browser whose grant has expired, or whose `access` cookie is unknown or malformed, gets a new grant that counts.

**Headers and cookies on `303`.** `Location: <returnTo>` and `Cache-Control: no-store`. A new grant also sets `Set-Cookie: access=<grant>; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax`. The grant lasts 12 hours.

The exchange is not logged.

**Example, local fixture server.** The route is not served:

```sh
curl -i -X POST http://127.0.0.1:3000/pilot/access
```

```http
HTTP/1.1 405 Method Not Allowed
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Allow: GET, HEAD
```

**Example, pilot profile.** To rehearse on one machine, start the server with the pilot settings from [configuration](configuration.md) and send the public host name in the `Host` header:

```sh
curl -i -H 'Host: <public-host>' -H 'Origin: https://<public-host>' \
  --data-urlencode 'passphrase=<token>' \
  --data-urlencode 'returnTo=/cards/scarlett-2i2' \
  http://127.0.0.1:3000/pilot/access
```

```http
HTTP/1.1 303 See Other
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Strict-Transport-Security: max-age=31536000
Set-Cookie: access=<grant>; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax
Location: /cards/scarlett-2i2
Cache-Control: no-store
```

The [demo runbook](demo-runbook.md) walks through the same steps in a browser.

## Error codes

The table covers common errors and store savings. See [claim checks](#post-apiclaimscheck), [retailer checks](#post-apiretailerscheck) and [buying research](#post-apicomparison) for their additional errors and retry behavior.

| `error` | Status | Meaning | `retryAfterSeconds` | What the shopper reads after a check |
|---|---|---|---|---|
| `invalid_request` | `400` | Malformed body, wrong keys or wrong value types | Never | "This savings check could not start. Reload the page to try again." |
| | `403` | Wrong `Host`, or a missing or wrong `Origin` | Never | Same |
| | `404` | Unknown `cardId` or disabled local feature | Never | Same |
| | `405` | Wrong method on a POST route | Never | Same |
| | `413` | Body larger than 4096 bytes | Never | Same |
| | `415` | Wrong `Content-Type` | Never | Same |
| `access` | `401` | The gate refused the request: no valid grant on an API route, or a missing or wrong operator bearer on pilot metrics | Never | "Your access to this page has ended. Open your access link again." In a pilot: "... Reload this page and enter the passphrase again." |
| | `403` | The provider refused access, or the server has no usable provider key (store check only) | Never | "Store checks require SimplyCodes access." |
| `rate_limited` | `429` | The provider is limiting requests, or the server is holding lookups after the provider rate-limited one (store check only) | Present when the provider gave a delay, as whole seconds of zero or more. Always present while the server holds lookups, as the remaining whole seconds. Absent otherwise. | "SimplyCodes is limiting store checks." With a delay: "Try again in N seconds." |
| `too_many_requests` | `429` | Pilot: the grant sent more than 30 POSTs in 60 seconds | Always present. From 1 to 60: the seconds until the oldest counted request leaves the window. | "Too many requests from this page. Try again shortly." |
| `pilot_budget_exhausted` | `429` | Live pilot: the provider request budget is spent (store check only) | Never | "This pilot has used its store checks for now. You can still visit the retailer." |
| `unavailable` | `502` | The provider failed or its answer did not pass validation. Also any unexpected server error. | Never | "The store check is unavailable. You can still visit the retailer." |
| | `504` | The provider did not answer within the deadline (store check only) | Never | Same |

When `retryAfterSeconds` is present the response also carries a `Retry-After` header with the same number. After `rate_limited` or `too_many_requests` with a delay, the reader keeps the check button disabled for that many seconds.

The outcome route reports provider-side results as [receipt statuses](#receipt-statuses), not as these codes. On that route a `429` is either `{"status":"not_sent"}` or the `too_many_requests` error. They are told apart by the body.

How to exercise each response is covered in [testing and validation](testing-and-validation.md). What the provider allows and how to handle its refusals is covered in [provider access](provider-access.md). The promises behind these rules are in [product rules](product-rules.md).
