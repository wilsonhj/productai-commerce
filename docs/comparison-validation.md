# Validate buying-options research

Use this guide to check **Find buying options** on a clean checkout. The first three sections use example data and need no key. The live check is optional and belongs to an operator.

## Run the offline checks

From the repository root, with Node 24 and no copied `.env` or `.local.env` files:

```sh
npm ci
npm run check
npm test
node --test test/comparison*.test.ts test/compare.test.ts
```

Every command should exit with status 0. The tests use invented data and contact no provider. [Testing and validation](testing-and-validation.md#1-quick-start) describes the output.

## Walk through it in a browser

Start the example server on its own port:

```sh
PORT=3017 npm run demo
```

1. Open `http://127.0.0.1:3017/cards/scarlett-2i2` with the browser's Network panel recording. Choose **Compare buying options**. Opening the worksheet should send no request to `/api/comparison`.
2. Enter two invented quotes in the worksheet and choose **Compare quotes**. The [worksheet exercise](testing-and-validation.md#46-buying-options-worksheet) has amounts you can use.
3. Under **Research buying options**, enter `Under $200, prefer pickup` and the ZIP `90401`. Choose **Find buying options** once. The Network panel should show one `POST /api/comparison` holding only the card ID, prompt and ZIP.
4. Confirm the research pane says **Example data**. Review **Possible same-item listings**, **Alternatives**, and **Retailer evidence** (one card per seller) when populated. Follow the displayed listing links only if needed. Fixture results use the reserved example domains and carry sample listing prices, never a real quote or stock promise for the ZIP.
5. Clear the prompt and submit, then try the ZIP `9040`. The form should refuse both, clear the earlier results and send nothing. Restore the prompt and ZIP.
6. Use **Find buying options** again and verify that the worksheet's entries and eligibility remain intact. Choose **Compare this listing**. The new option keeps the example source, amount and currency visible as you edit the item price or add shipping. Check that no amount or status transfers into a confirmed quote. The example stays outside the ranking. Editing and comparing send no network requests.
7. Choose **Clear this option** and verify that both manual quotes remain intact. Return to the recommendation and exercise **Check store savings** in fixture mode to verify that the original store-scope copy and example results still work.

The [table of research states](testing-and-validation.md#buying-options-research) lists the message for each failure. In every one, the worksheet must keep working.

## Check the HTTP route

Keep the example server running. In a second terminal, define a helper that prints only the status:

```sh
BASE=http://127.0.0.1:3017
post() {
  curl -s -o /dev/null -w '%{http_code}\n' "$BASE/api/comparison" \
    -H "Origin: ${2-$BASE}" -H "Content-Type: ${3-application/json}" \
    --data-binary "$1"
}

GOOD='{"cardId":"scarlett-2i2","prompt":"Under $200","zip":"90401"}'
post "$GOOD"
post '{"cardId":"scarlett-2i2","prompt":"Under $200","zip":"9040"}'
post '{"cardId":"scarlett-2i2","prompt":"Under $200","url":"https://example.com"}'
post "$GOOD" https://example.net
post '{"cardId":"no-such-card","prompt":"Under $200"}'
curl -s -o /dev/null -w '%{http_code}\n' "$BASE/api/comparison"
post "$(printf '%5000s' '')"
post "$GOOD" "$BASE" text/plain
```

| Request, in order | Expected status |
|---|---|
| A valid request | `200` |
| A four-digit ZIP | `400` |
| An extra field | `400` |
| Another site's `Origin` | `403` |
| An unknown card | `404` |
| `GET` instead of `POST` | `405` |
| A body over 4096 bytes | `413` |
| A body that is not declared as JSON | `415` |

The tests cover `429` and `502`, which example data does not produce. The [API reference](api.md#post-apicomparison) explains every status.

## Confirm what must never happen

Tick each item only after you have seen it hold. Any failure here blocks the change.

- [ ] **No automatic lookups.** Opening, reloading or editing the page sends no research request. Only **Find buying options** does.
- [ ] **No retries.** One submission sends one request to the server and at most three searches to the provider. A failure waits for the shopper to try again.
- [ ] **No invented facts.** A missing price, stock status or policy says it needs confirmation. A published fact links to a page on that retailer's own site and never repeats text from the page.
- [ ] **Search evidence.** Run `node --test test/comparison-perplexity.test.ts`. Verify ambiguous prices, installments and conflicting amounts never become listings. A relevant unpriced product page can still provide a link, but only for the card's own model: an unpriced page for another model never becomes a retailer's product page, even when it comes first. Reject accessory and bundle titles, rentals, leases and international, import or grey-market units named in a title or URL path (including "Intl Version" and a bracketed market such as "(Asia)"), mismatched models and unapproved hosts. A snippet that calls the unit an international or non-US model, grey market or without US warranty leaves the page unpriced; "no import fees" does not. Keep a sale that offers financing toward ownership (hire purchase, lease-to-own, rent-to-own), and a title or path whose only hint is a bare "imports" or "imported"; an import is rejected when it is labelled "(Import)", an import model or version, or a grey or parallel import. Check the selected provider receives all searches with no fallback.
- [ ] **No unsafe links.** Links open only `https` pages on public sites. Listing text appears as text, never as HTML. Run `node --test test/compare.test.ts`.
- [ ] **Privacy.** Inspect captured fixture or stub requests and logs using synthetic inputs. Comparison logs must not contain shopper prompts, ZIPs, credentials, session IDs, code references, link queries or raw provider responses. Perplexity Search or Serper receives catalog search terms and recognized filters. Only the policy query includes the optional ZIP. Verify the full prompt stays out of search queries. If Claude is enabled, it receives the shopper's research prompt and limited listing and evidence fields. Keep private details out of the prompt. No retailer may receive the shopper's quote totals, personal address, payment details, or model credentials. Keep HAR files and unredacted payloads out of review evidence.
- [ ] **Fixture fidelity.** Every illustration stays labelled **Example data**. Fixture mode makes no requests to Perplexity Search, Serper, Axioms, SimplyCodes or a model. A checkout total and eligibility come only from the shopper's own worksheet or the retailer at checkout.

## Optional live check

Only an authorized operator should run this section by hand using their own keys. Set `PERPLEXITY_API_KEY` in the [local environment](configuration.md#local-credentials) for default search. To use Serper instead, set `COMPARISON_PROVIDER=serper` and load `SERPER_API_KEY`. Store savings and claim checks use `AXIOMS_API_KEY` separately. Keep the server on loopback. Set `COMPARISON_AI=claude` only if testing AI with the operator's signed-in local CLI. [Provider access and allowance](provider-access.md)

```sh
DEALS_MODE=live COMPARISON_MODE=live npm start
```

Open the existing recommendation and issue one comparison with a generic product request. Verify source labels, merchant names, observed listing prices, and the distinction between published terms and details that still need confirmation. Check each source against the linked page. A result with no usable price can still contain a product link for review. Expect up to 27 evidence rows across three retailers. If testing AI, verify every recommendation points to a displayed option and the displayed reason does not invent detail. Record network call counts without recording payloads. Collect no payment, submit no order, and do not send store feedback without a real shopper-confirmed outcome.

## Record the result

| Record | What to write |
|---|---|
| Revision | The output of `git rev-parse HEAD` |
| Environment | Node version, operating system and browser |
| Offline checks | Tests passed and failed |
| Walkthrough | The first step that went wrong, or "all steps passed" |
| HTTP checks | Any status that differs from the table |
| Never-happen list | Each item, passed or failed |
| Live check | Not run, or the provider, time and number of calls |
| Problems | What you did, what you expected and what you saw, using invented inputs |
