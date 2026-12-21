# Product rules

These are the promises the card makes. Each has a reason, a place in the code that keeps it and a way to check it. Change a rule only on purpose, and change its test in the same commit.

The original wording of these rules is in the [reader, server and provider contract](design-record/milestone-one/contract.md).

## What the shopper is promised

| Rule | Why | Where it is kept | How to check |
|---|---|---|---|
| Loading a page contacts no provider. | A check is the shopper's choice, and each one spends a limited allowance. | `src/app.ts` serves pages without touching the adapter. | Load a card in fixture or live mode; the server logs no `lookup` line and `check` does not rise in `/api/metrics`. |
| One lookup per explicit action, for the card's own store. | The browser must not be able to choose a merchant or fan out calls. | The browser sends only `cardId`; the server maps it to one merchant in `src/cards.ts`. | `POST /api/offers/check` with an extra key returns 400. |
| The ordinary retailer link always works. | The recommendation must stand on its own when the check fails or is skipped. | `src/reader/page.ts` renders it outside the results area; it needs no JavaScript. | Turn JavaScript off; the source and retailer links still work. |
| Every answer names SimplyCodes and says it covers the store. | The reader must know who supplied the answer and that it may not apply to this product. | `renderScope` in `src/reader/client.js`, shown in every state after a check, including errors. | Each state's test in `test/reader.test.ts`. |
| The store-savings panel shows no coupon code, product price or savings total. | Store deals are reveal-only. Product listing prices and shopper-entered checkout totals appear in separate sections of the buying-options page. | The `Offer` type in `src/contract.ts` has no code field; the server keeps the code reference to itself. | Inspect a store-savings response for offer evidence and approved destinations. The research request body is checked in `test/compare.test.ts`: "research starts only on submit, sends the expected fields, and renders safe attributed listings" asserts it is exactly `cardId`, `prompt` and an optional `zip`, so no worksheet total leaves the browser. |
| Offers keep the provider's order and their original destination. | Reordering or rewriting links would misrepresent the provider's answer and its attribution. | `src/deals/result.ts` validates each destination against the reviewed hosts and keeps the accepted string unchanged. | `test/deals.test.ts` and `test/milestone.test.ts` (A3). |
| Test status and dates are shown as the provider gave them. | "Last test worked" with a date is evidence; an invented date is not. | A missing date renders as "Test date unavailable"; the check time never stands in for a row's date. | `test/reader.test.ts`. |
| A reused answer says so, with its original check time. | The reader, and a judge, must be able to tell a fresh answer from a cached one. | `reused` on a response served from the stored entries; "Previous answer reused." in the status line. A check that joined another check's in-flight provider call gets that fresh answer and is not marked. | Check twice within the reuse lifetime. |
| Example data is always labelled. | An illustration must never pass for a provider answer. | Fixture mode sets the **Example data** label and the wording "SimplyCodes demonstration with example data". | Any fixture page. |
| Illustrative examples stay offline. | Example offers on a public address can be mistaken for real ones. | Fixture runs are local, on the Docker host's loopback address, or behind the access link or pilot passphrase for a rehearsal: the Docker preview is published on loopback only. The server refuses to start on Vercel (`VERCEL=1`). | Review any deployment plan against this rule before publishing. |

## Product photos

Prefer a genuine photo of the exact model, generation and configuration. Check the part number, included accessories and regional variant. A camera body sold alone should appear without a lens. A photo of a new product cannot show the condition of an individual used or open-box unit. Keep the name and specifications visible when there is no matching photo. Avoid mockups, generated product images, SVG substitutes and near matches.

The [reader](../src/reader/photos.ts) serves approved WebP photos from the same origin. Shopper requests and search results cannot supply image URLs. An image establishes neither availability nor seller terms.

### Add a catalog photo

1. Match the product in [the catalog](../src/cards.ts) to its manufacturer or a documented photographer. Confirm that the image may be used in the intended distribution. Remove location and personal metadata.
2. Save a static WebP up to 2 MB using the exact card ID as its filename. For example, `product-photos/sony-a7-v.webp` overrides the packaged photo on this installation. Git and the default Docker build exclude this directory. Only place photos here that you want the server to show to its visitors. Use regular files. The loader checks the [WebP container](https://developers.google.com/speed/webp/docs/riff_container) and frame headers at startup. A lossy photo must have a visible keyframe with nonzero width and height. For extended WebP, the canvas must match the still frame. If you see `Ignored invalid product photo override.`, check for animations, symbolic links, bad headers and oversized or unreadable files. The server tries the bundled photo if available. Check that the image decodes and shows the intended model in the browser.
3. For a photo cleared for public redistribution, place it in [the bundled folder](../src/reader/photos/) and record its source, creator, license and any changes below. Restart the server and [check each placement](testing-and-validation.md#45-browser-walkthrough).

The bundled [Canon EOS R6 Mark III](https://commons.wikimedia.org/wiki/File:Canon_EOS_R6_Mark_III_26_nov_2025d.jpg) and [Nikon Z6 III](https://commons.wikimedia.org/wiki/File:Nikon_Z6III_13_jul_2024d.jpg) photographs are by 昼落ち on Wikimedia Commons, published under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). They were resized, stripped of metadata and encoded as WebP. The reader keeps their original colors. These are display units. Any signs in the background are incidental and provide no evidence of a current offer.

## What a product claim check means

- Only a local live server with an Axioms key offers **Check product claim**. The shopper sees the catalog statement and who receives it before choosing to send it. The browser supplies only the card ID.
- Axioms can grade individual statements. Keep each finding with its condition, qualifier, explanation and reuse deadline. A grade on one statement cannot establish the whole recommendation, the current price or stock.
- A pending result requires another click after the wait. The server holds the check ID and enforces a separate ten-call allowance. [Claim tests](../test/claims.test.ts) and [reader tests](../test/reader.test.ts) cover this flow.

## What local research may show

- [Research any product](api.md#product-discovery) runs on loopback with live comparison enabled. It uses the purchase case's offer search rules for a shopper-entered model. The shopper previews product terms, optional exact part number, configuration, condition, market and all outbound fields. One approval allows one search. Only links and unranked observations appear, with unresolved details marked for review. This flow never requests a postal code, quote or free-form shopping prompt. Only previewed [seller checks](merchant-inventory.md) can add direct stock or prices. The server never follows a search result. [Discovery tests](../test/discovery.test.ts) cover the boundary.
- [Compare prices across markets](api.md#reference-rates) keeps manual entries local. Only current, in-stock direct observations qualify for the price selectors. A reference-rate request sends no shopper information. A converted sticker-price difference does not establish a checkout saving.
- [Landed costs](merchant-inventory.md#estimate-landed-costs) are tab-local estimates. Blank charges are unknown until the shopper supplies them or explicitly sets the remaining amounts to zero. A VAT deduction from a foreign price applies only at a rate the shopper enters; the worksheet never assumes one. For different EU markets, duty stays unknown until the shopper enters an amount or confirms intra-EU shipment and free circulation. An estimate does not confirm an import quotation, delivery or legal eligibility.
- One live card submission searches for the catalog product, a related category and retailer policies. It uses Perplexity Search by default or Serper when selected. Each run uses just one provider.
- Browser and case searches share [listing rules](../src/listing.ts). A rental, imported variant, incompatible model or accessory for a catalog camera or keyboard cannot price the requested product. “Can be used with” describes compatibility. Only a listing label can establish used condition. [Cross-adapter tests](../test/listing.test.ts) exercise these decisions.
- On catalog comparison pages, Perplexity prices require a direct product page at an approved retailer and a single clear amount in the selected market’s currency. An ambiguous price can leave a product link for manual review. Never rank an unpriced source or infer a checkout total.
- Treat a [retailer observation](api.md#post-apiretailerscheck) as time-sensitive evidence for the listed SKU. Show the original currency. Apply stock updates in observation-time order, even when price or condition filters hide the listing. Keep a sold-out hold on a timestamp tie until a newer in-stock check. Keep unavailable stock, missing charges and proposed price matches out of confirmed totals. Only a human can decide to buy.
- Search prices describe listings alongside their source and observation time. Exact variant, condition, pickup, live inventory, tax, and delivery need matching retailer evidence. The manual checkout worksheet only ranks totals the shopper enters and confirms.
- Live research and the optional model are local opt-ins. Only a US pickup policy query may receive the optional ZIP. An explicit storefront restriction governs product searches, policy searches and page reads. A shipping destination does not add sellers from that country. Recognized unsupported markets stay manual. The search provider receives catalog terms and recognized preferences. The shopper’s full prompt stays out of search queries. The optional Claude advisor receives the entered priorities and a bounded shortlist. Fixture research uses labelled examples and zero external calls.
- Tests: "research starts only on submit, sends the expected fields, and renders safe attributed listings" in `test/compare.test.ts` asserts the request body is exactly `cardId`, `prompt` and an optional `zip`, so no worksheet total leaves the browser. The research states and their wording are tested in `test/reader.test.ts` (the `research ...` tests) and listed in [the validation guide](testing-and-validation.md).

## What a purchase case may claim

- A search lead can supply an estimate. A search lead or Truth Graph answer cannot establish confirmed identity, stock or cost. Use a new evidence ID when a source or observation changes. Imported cases must use public links and dated observations with time zones.

- Only a shopper observation or a seller page can confirm identity, stock or costs, including discounts and credits. A seller policy may also establish eligibility. If a page or policy cites a URL, its host must belong to that seller. SimplyCodes can describe store offers only.
- Stock must be ready or orderable and observed during the 24 hours through the [decision time](purchase-decisions.md#when-to-refresh-stock). Keep quotes with unknown, old or later stock visible for review. They cannot set a winner, provisional leader or saving.
- A price match needs a separate offer from another seller for the same item. Confirm the competitor’s item price and discounts before either ranking. An unconfirmed competitor price may still be discussed on the sheet. Both offers need dated ready stock and eligibility on the purchase date. This applies to confirmed and provisional rankings, checkout briefs and printable sheets.
- A first choice, a fallback and a saving come only from confirmed totals. Paths whose totals still include estimated lines get a provisional order that names those lines, and no saving is stated from it. `compareCase` in `src/engine/case.ts`; `test/engine-macbook.test.ts`.
- Paths are ordered by cash total. A credit taken in the same transaction only breaks a tie on cash and is shown as the out-of-pocket amount; it never changes the cash total. Same files.

## What an offer search on a purchase case may do

- With explicit `checkRetailers` consent the server may also read up to two domestic catalog pages. It skips export and manual targets. One web search runs only when asked, for the case's own item, and is limited to ten per run, counting searches that fail. It sends the item name, its part number and the country; the postal code never leaves the machine, and an item name that looks like it carries a personal detail is refused. `case_find_offers` in `src/engine/server.ts`; `test/engine-offers.test.ts` and the `offer search` tests in `test/engine-server-offers.test.ts`.
- A search result is a lead. It records no purchase path and makes no claim about stock, tax or fees. A result must name the requested part number if there is one. Only the title can establish the exact item or a new condition.
- Keep a plain price only when the market currency matches the case currency. General search requires one amount outside tables. A separate `Price:` field belongs to the condition in the listing title. A used listing can therefore show its own price. If the snippet mentions multiple conditions, only an explicitly labelled new amount can price a compatible new item. A grade or non-new condition immediately after the amount disqualifies it.
- A price stays a price unless the listing qualifies it. A membership, trade-in, financing or deposit requirement withholds it, but copy that only mentions one does not ("Great for band members", "Free 2-day shipping for members", "Prevents mineral deposits"), nor does a requirement its own clause negates or makes optional ("No Prime membership required", "Doesn't require a membership", "Optional trade-in credit"). A currency code withholds a price only when it is written as one, in capitals beside a number or as a field of its own (`EUR 139`, `$2,000 · HKD`), never as a word ("cup", "TOP seller"). A number that opens the next field withholds the price only when it could be the rest of the amount (`$2. 499`, `$149.99\n599.99`), never when it is a count with a unit ("4th Generation", "24.2MP", "73-key") or a return or warranty period.
- Case searches check regional editions against the destination country. A UK version is domestic in a British case. Browser cards use the US market. A rental or import warning in a snippet removes the price. The case lead carries `saleWarning` and the comparison page explains the warning. A title or path that identifies a rental or grey-market listing excludes the listing entirely.
- Conflicting results for the same page leave one manual lead without a price or condition. A leading www, a trailing slash and recognized tracking parameters do not distinguish product pages. Other URL parameters can select a different offer.
- A lead's stored link loses its query string; the shopper gets the link as the search returned it.

## What a code check on a purchase case may do

- The capped checkout lookup runs only when asked, for one seller, and is never skipped or replaced on the strength of a store check. It is limited to five per run, counting lookups that fail. `case_check_codes` in `src/engine/server.ts`; the `code check` tests in `test/engine-server.test.ts`.
- Offers keep the provider's order. A link is served only for the seller's own site or SimplyCodes, exactly as given, and is never stored in the case. The provider's code reference never leaves the server: a client holds an offer id.
- An offer is shown as recently tested, never as a saving on the cart. A negative names the channels it covers, and an out-of-date negative is no claim either way.
- An outcome is reported once, only for an offer that case was served, and a report that fails is never sent again.

## What a case page may show

- Case pages are local only and read case files from `CASES_DIR`; they make no outside call. `src/reader/case.ts`; `test/case-page.test.ts`.
- The decision leads. A first choice, a fallback and a difference come only from confirmed totals; with only estimates, the page names the provisional leader and the lines checkout must confirm, and states no saving.
- Credits are shown beside a total, never taken off it, and an estimated credit is labelled as an estimate. A failed store check is never shown as zero codes, and any saved SimplyCodes answer, a store check or a checkout lookup, brings the store-level scope sentence. A saved checkout lookup keeps the provider's evidence date beside the time the lookup ran. Individual offers preserve test dates, statuses and available terms in provider order. Titles, codes, links and references stay out of the saved offers. An incomplete channel list cannot support a saved negative.
- Check free text on the case list, decision page and printable sheet with the same postal matcher used before outgoing requests. If a field contains the destination code, replace the entire field with **Withheld: this may contain your postal code**. A matching source address is withheld along with a note that repeats it, including equivalent addresses with different host capitalization or dot segments. An unrelated HTTP or HTTPS source address remains usable even if the note is withheld, including well-formed nested path encodings. Malformed encodings, control characters and backslashes leave the source unlinked.
- The matcher normalizes compatibility characters and decimal digits across scripts. It ignores separators and checks each decoding layer of both the saved destination and the text being checked. For example, a saved `SW1A%201AA` also protects `SW1A 1AA` on a page or in a search. Part numbers and GTINs on the page are withheld only when the code stands alone. For example, a shopper with postcode `2026` can still read the part number `MX2026LL/A`. When the saved destination is still encoded after three decoding passes, withhold all checked fields and refuse outbound requests until the destination is corrected. Codes shorter than three letters or digits remain outside this check.
- The comparison uses the original case. The saved file, structured dates, amounts and internal page links stay unchanged. A note quoting a date or amount can be hidden in full when the digits overlap.
- Outbound checks ignore separators and word boundaries, including within identifiers. They inspect the original text and each supported decoding layer. A match prevents sending the request even if the page would display a longer part number intact.
- A case file marked `"example": true` is labelled **Example data** on the case list, the case and the price-match sheet, in the page body so the label prints. A shopper's own case is never marked.
- The price-match sheet asks for a definite price only when the competitor's item and discount lines are confirmed; with an estimate it says to confirm the competitor's price first.
- A positive store check with no count is shown as codes listed as working, never as none.

## What category guidance may be used

- Preview the exact text before sending it to the Truth Graph. Each approval covers one request for that case, tool and category. The client must show the preview and obtain the shopper’s consent. A consult question is built from the item and short product terms; a claim keeps a product link without its query string. Text that matches a common pattern for an email address, phone number, long number, street address, named person or the case's postal code is refused. The patterns cannot recognise a bare name, which is why the text is shown first. `personalDetail` in `src/engine/privacy.ts`; the `consult` and `claim` tests in `test/engine-server-truth.test.ts`.
- Laws are kept only from a shelf the provider reached by its exact slug. Any other answer leaves the case's shelf unresolved until the shopper confirms or corrects it. Laws are category background and never stand in for a price, stock or product fact, and an unverified pack is labelled as such, including in the law's saved evidence text, so the case page shows it too.
- A claim's grade is a finding only when it is `verified` or `failed_check`. New claim checks are limited to ten per run.

## What the shopper may report

| Rule | Why | Where it is kept |
|---|---|---|
| Feedback is sent only for an outcome the shopper states. Opening or closing a link sends nothing. | Feedback changes the provider's evidence for other shoppers. | The outcome form in `src/reader/client.js`; `POST /api/outcomes`. |
| A report is bound to the reader's session, the original store and the served code reference. | The browser must not be able to report on an offer it was not shown. | Opaque tokens in `src/feedback.ts`, valid for 30 minutes and lost on restart. |
| A report is sent once. A timeout is reported as unknown and is not retried. | A duplicate or guessed report corrupts the evidence. | Token states and receipts in `src/feedback.ts`. |
| Fixture mode cannot send feedback. | Example offers have no real code reference. | `src/deals/fixture.ts` throws; no token is issued in fixture mode. |

## What is kept private

- The server logs one line per API operation: the operation name, its duration, the resulting state and the HTTP status. Nothing else.
- It never logs or returns a key, a session ID, a code, a code reference, a link query or a raw provider response. The one exception is the approved outbound link in the reader's own response.
- Counts are per card and per event, held in memory, and reset on restart.
- A live shortlist preview keeps an opaque approval, a request fingerprint and an expiry under a hash of the reader cookie. A matching sellout leaves only a timestamp keyed by a hash of the reader, product and store. These records stay in memory. The server keeps no raw cookie, ZIP or written quote in these records. [Review the approval flow](shortlist.md#preview-a-live-check).

## What the provider is promised

- Calls are attributed to the developer's own key. Keys are personal and are never shared. See [provider access](provider-access.md).
- Deals discovery reads at most ten pages per session. Checkout starts before any extra search for optional verification. Losing a session never replays a lookup or report.
- One merchant lookup per shopper action, with no automatic retry of a quota-limited call. After the provider rate-limits a lookup, the server sends no lookup until the provider's delay has passed, or for 30 seconds when it gave none (`lookupMerchant` in `src/deals/live.ts`). The publisher card keeps this on every profile: `POST /api/offers/check` names one catalog merchant.
- The [purchase decision engine](superpowers/specs/2026-12-07-purchase-decision-engine-design.md) provides a local exception through `case_check_stores`. One explicit action may call `get_merchant_verification` for at most six named sellers, one merchant per request, and stops at the first rate limit. Hosted and pilot profiles do not expose that action. `verifyStore` turns a verification failure into `null`, while a rate limit from a standalone check or checkout pauses both lookups.
- A provider-suggested endpoint is never followed automatically.
- SimplyCodes attribution is displayed with every answer, and "SimplyCodes may earn a commission" beside outbound offer links in live mode.

## What the card does not do

It has no editor login, publishing interface, CMS embed, payment handling, arbitrary merchant search or analytics pipeline. It does not estimate savings, conversion or revenue, and a click count is not evidence of any of them.
