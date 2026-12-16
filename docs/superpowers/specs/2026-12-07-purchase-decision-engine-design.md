# A purchase decision engine on the Axioms.ai platform

**Design for approval · December 7, 2026**

Written for the Axioms.ai platform team and for the maintainers of this repository. It proposes one engine and five thin surfaces that take a shopper from "what should I buy" to a confirmed checkout total, using the Truth Graph for product reasoning and SimplyCodes for store and code evidence, and it proposes what the engine would send back to the platform.

## Problem

A shopper making a large purchase does most of the work by hand. Two real cases shaped this design.

- **A 16-inch MacBook Pro in Cyber Monday week.** The shopper compared Best Buy, B&H Photo, Apple and one Micro Center store. The decision turned on the exact configuration, live price and store stock (including open-box and refurbished units), whether Best Buy would match Micro Center on that day, and the trade-in value of an older MacBook.
- **A Nord Stage 4 bought in the United States or imported from Europe.** The decision turned on the regional variant (voltage and warranty), duty, shipping, state tax, and whether a U.S. retailer would match a foreign seller at all.

Both are the same problem: several ways to buy one item, each with its own cost lines, its own eligibility rule and its own evidence date. Today the platform answers part of it. Probes on December 7, 2026 showed where it stops.

| Question | What the platform returned, or what its manual states |
|---|---|
| Is a coupon worth looking for? | Answered well. Working codes per store check: Best Buy 3, B&H Photo 2, Guitar Center 1, and none found in the checked channels at Apple, Micro Center and Sweetwater. Thomann's verdict is withheld (`not_yet_materialized`). Five of the six records with a verdict were marked stale; Guitar Center's was not. Tested counts came back too but are left out here, as in `docs/architecture.md`, because the tool's schema leaves their unit ambiguous. |
| What does the item cost? | `axioms_resolve_checkout` returns `price: null` with `price_status: no_live_price_source`. |
| Is this the same item? | Not exercised; the manual states that a `sku` alone resolves to `unresolved`, and that `axioms_check` with `url` or `sku` answers `not_covered` because the spec index is not built. |
| Open-box, refurbished, warranty? | `axioms_consult` on `laptops` listed "open-box", "refurbished" and "warranty" as unaddressed terms and flagged a live lookup for prices, deals, warranty and return terms. |
| Price matching, trade-in? | The question matched laws by keyword only. "Price", "trading" and "selling" went unaddressed. |
| Importing a stage keyboard? | The category `keyboards` resolved to computer keyboards. "Importing", "duties" and "returns" went unaddressed. |

The manual says the same in its own words: laws hold no live data, and volatile facts must be confirmed from a live source. [Axioms.ai developer manual](https://developers.axioms.ai/)

## Goals

1. A shopper finishes with a first choice, a fallback and the one fact most likely to change either, with every number dated and sourced.
2. Before spending a capped lookup, the shopper sees what SimplyCodes' last store checks found for each seller, so effort goes where codes have been working.
3. A saving is stated only from confirmed checkout totals: the difference between two confirmed totals, or the shopper's cart total before and after a code they applied. A SimplyCodes result describes an offer, its terms and when it was last tested; it is shown as recently tested, never as a saving on this cart.
4. The engine returns structured, dated observations that the platform can use to fill the gaps in the table above.

## Non-goals

- **Placing orders.** The engine confirms a total and hands off. A purchase needs the shopper's own action.
- **Server-side scraping of retailer checkouts.** Checkout pages block automated clients, and their terms differ by retailer. Evidence comes from the shopper's own browser session, structured data on product pages, search, or what the shopper pastes.
- **Re-ranking SimplyCodes offers.** The manual requires the serving order to be kept.
- **A price history or deal alert service.** One decision at a time.
- **Tax or customs advice.** Duty and tax lines are estimates with a named source and date until a checkout or a broker confirms them.

## The purchase case

One record holds the whole decision. Every surface reads and writes it.

```ts
type EvidenceId = string;
type PathId = string;

type PurchaseCase = {
  id: string;
  item: Item;
  context: {
    currency: string;                  // every ranked amount is in this currency
    purchaseOn: string;                // the date eligibility rules are evaluated for
    destination: { country: string; region?: string; postalCode?: string };  // postal code only, never a street address
    withProtection: boolean;           // whether an optional plan counts in the ranking
  };
  paths: Path[];
  evidence: Record<EvidenceId, Evidence>;
  platform: {                          // what the engine keeps from Axioms.ai calls (code_ref stays out-of-band in the local server store)
    consults: { shelf: string; question?: string; unaddressedTerms: string[]; liveKinds: string[]; evidence: EvidenceId }[];
    pack?: { shelf: string; packId: string; corpusEpoch: string; provenance: string; evidence: EvidenceId };
    checks: { checkId: string; state: string; whatWouldChange?: string; reuseUntil?: string; evidence: EvidenceId }[];
    stores: Record<string, { check: StoreCheck | null; checkedAt: string }>;   // by seller domain; check is null when failed, refused or withheld
    lookups: Record<string, { state: string; offers: number; channels: string[]; checkedAt: string; evidence: EvidenceId }>;  // by seller host: the last checkout lookup the shopper asked for; channels come only from these
  };
};
type Variant = {
  region?: string; voltage?: string; configuration?: string;
  condition: 'new' | 'open_box' | 'refurbished' | 'used' | 'unspecified';
};
type Item = {
  name: string; mpn?: string; gtin?: string;
  shelf: { slug: string; status: 'matched' | 'unresolved' };  // Truth Graph category, e.g. "laptops"; unresolved until it is known to fit the item
  variant: Variant;                    // what the shopper wants
};
type Path = {
  id: PathId; seller: string; domain: string;
  offered: { mpn?: string; gtin?: string; variant: Variant; evidence: EvidenceId };  // what this seller's listing actually is
  relation: 'match' | 'alternative' | 'unresolved';   // set by the engine from `offered` against the case item
  channel: 'direct' | 'education' | 'price_match' | 'import';   // how it is bought; condition lives on `offered.variant`
  matches?: PathId;                    // for price_match: the path being matched
  eligibility:
    | { state: 'unknown'; rule?: string; evidence?: EvidenceId; effectiveOn?: string; excludedDates?: { from: string; to: string }[] }
    | {
        state: 'eligible' | 'excluded' | 'pending'; rule: string; evidence: EvidenceId; effectiveOn: string;
        excludedDates?: { from: string; to: string }[];  // inclusive date ranges when the rule refuses, such as a holiday match blackout
      };
  fulfilment: { method: 'pickup' | 'delivery'; place?: string; window?: string }
    & ({ stock: 'unknown' } | { stock: 'ready' | 'orderable' | 'sold_out'; evidence: EvidenceId });  // a stated stock state always has a dated source
  lines: CostLine[];
};
type CostLine = {
  kind: 'item' | 'discount' | 'shipping' | 'fee' | 'duty' | 'tax' | 'plan' | 'adaptation' | 'credit';
  observed?: { cents: number; currency: string; rate: number; rateEvidence: EvidenceId };  // when seen in another currency
  evidence: EvidenceId;
  redeem?: 'same_transaction' | 'later';  // credit lines only; absent means later
  at?: string;                            // credit lines only: the seller domain that takes the credit
} & ({ status: 'unknown'; cents: null } | { status: 'confirmed' | 'estimated'; cents: number });  // nonnegative integer cents in the case currency
type Evidence = {
  id: EvidenceId; source: 'shopper' | 'page' | 'search' | 'truth_graph' | 'simplycodes' | 'policy';
  url: string | null; observedAt: string; text: string;
};
```

`StoreCheck` is the existing type in `src/contract.ts`: the verdict, the working count, the last-tested time and a stale flag. The tested count is not stored or shown, for the reason `docs/architecture.md` gives.

Condition and channel are separate, so an open-box price match or a refurbished import is one path with one of each. A listing that does not state its condition is `unspecified`; nothing is guessed as new.

Rules the engine enforces:

- **Amounts.** Every known `cents` value is a nonnegative integer in the case currency. `cents` is `null` exactly when the line's `status` is `unknown`; a record that breaks this is rejected. The cash total is the sum of `item`, `shipping`, `fee`, `duty`, `tax`, `adaptation` and (when it counts) `plan`, minus `discount`. A discount is stored as a magnitude and subtracted once by the engine; a surface never negates it. The discounts on a path may not exceed its `item` line: a record where they do is rejected, so no total is negative.
- **Item and discount.** `item` is the price before any discount recorded on the path. A `discount` line is used only for a reduction the source shows separately from that price. A quote that arrives already net, such as a cart price after an instant discount, is recorded as `item` at the net amount with no `discount` line, so a reduction is never counted twice. The existing totals helper takes the net figure: its `itemCents` equals `item` minus the path's `discount` lines.
- **Other currencies.** A line seen in another currency keeps the observed amount, the rate used and the evidence for that rate, and its `cents` is the converted amount. A line converted at an estimated rate is `estimated`, so its path is not ranked as confirmed until a checkout total in the case currency replaces it.
- **Required lines.** A missing line never counts as zero, and a path with an unknown required line has no total. An explicit zero is a known zero.

  | Line | Required on |
  |---|---|
  | `item`, `shipping`, `fee`, `tax` | Every path |
  | `duty`, `adaptation` | `import` paths |
  | `plan` | Every path, only when `context.withProtection` is true |
  | `discount`, `credit` | Never; absent means none |

- **Eligibility dates.** An `unknown` eligibility needs no rule, evidence or effective date, and none is invented for it. An `eligible`, `excluded` or `pending` state always names its rule, evidence and `effectiveOn`; a record without them is rejected. A rule is evaluated for `context.purchaseOn`. A path is excluded when that date falls in one of the rule's `excludedDates` ranges, and its eligibility is unknown, so it is not ranked, when the rule's `effectiveOn` is later than the purchase date.
- **Ranking.** Only eligible, matching paths with confirmed totals are ranked, and a path whose stock is `sold_out` is never ranked or offered as a choice; it is listed as unavailable with its observation time. Estimated, pending and unresolved paths are shown with what would confirm them.
- **Provisional pick.** Eligible, matching paths whose totals are complete but include estimated lines are also listed in a provisional order, cheapest first, each naming its estimated lines. The provisional leader is labelled as holding only until checkout confirms those lines. It is never the first choice or the fallback, and no saving is stated from it.
- **Credits.** A `credit` line (trade-in paid as a gift card, a future rebate) is shown beside the cash total and is not subtracted from it. A credit redeemed in the same transaction at the path's own seller (a trade-in taken at the counter) also gives an out-of-pocket amount, the cash total less that credit. Paths are ordered by cash total; out-of-pocket only breaks a tie on cash, so a credit never hides a dearer price. A credit paid later, or redeemable at another seller, does not reduce out-of-pocket.
- **Identity.** Each path records the identity and variant its seller actually offers. A path whose part number or GTIN differs from the case item, or whose offered variant differs (a 230 V unit, a different panel or configuration, a different condition), is an alternative, not a match. A path with no part number or GTIN, with an `unspecified` condition, or that leaves unstated a variant field the case item specifies, is unresolved and is not ranked as a match.
- **Evidence.** Every figure shown to the shopper carries its evidence source and observation time. Every `evidence` field is an id in the case's `evidence` map.
- **Stored links.** Before a product, cart or store URL is stored in `Evidence.url`, written to a log or sent to the platform, its query string and fragment are removed, except parameters on an allowlist that identify the product or the selected store. Session and cart tokens, affiliate tags and tracking parameters are never kept. This follows the rule in `AGENTS.md` that link queries stay out of records and logs.
- **Provider links.** A link SimplyCodes returns for the shopper to follow, such as a reveal link or a checkout link, is served to the shopper exactly as the provider gave it, with its query intact, after the existing host validation. It is never rewritten, and it is never stored in the case or written to a log; the local server holds the `code_ref` out-of-band behind an opaque token (as in `src/feedback.ts`), never in the portable case record, client payloads, logs, committed fixtures or exported pages.

The repository already has the start of this: the option and evidence types in `src/comparison.ts`, the research route `POST /api/comparison`, the worksheet at `/cards/<id>/compare`, and the offline totals helper in `.agents/skills/compare-purchase-options/scripts/quote-totals.mjs`.

## How the engine uses the platform

| Stage | Call | When | What the engine keeps |
|---|---|---|---|
| Discover | `axioms_consult` with the shelf slug and the shopper's question | Once per shelf and question | The laws as trade-off axes; `unaddressed_terms`; `live_kinds` as the list of facts to fetch elsewhere |
| Research | `axioms_ground` for the shelf | Once, before recommending a model | The pack id, corpus epoch and provenance |
| Research | `axioms_check` on a claim the shopper brings, with the product URL inside the claim | Per claim, polled to a final status | Each atomic claim's state, `what_would_change`, and `reuse_until` |
| Compare | `get_merchant_verification` for the sellers the shopper asks to check | Once per named seller, on the shopper's explicit request. The event handout says this call sits outside the promo cap; [provider access](../../provider-access.md) records that this has not been verified | A `StoreCheck`: verdict, working count, last-tested time and the stale flag |
| Checkout | `axioms_resolve_checkout` for one seller | Each time the shopper presses "Check codes for this store" for that seller; never on its own | Offers in serving order, with the SimplyCodes name and date, without any `code_ref`; for a `CONFIDENT_NO`, the channels it covers |
| After | `report_code_outcome` | Only after a real attempt the shopper reports | The outcome and, on failure, the issue such as `excluded_items`; the local server binds `code_ref` out-of-band via an opaque token |

**Store checks.** Store checks never run on their own. Opening, loading or re-comparing a case makes no provider call. The shopper starts them with one action that names the sellers to check, at most six per action:

- Each named seller is checked once, one merchant per request, one request at a time, with no batch request and no automatic retry.
- If one of those calls is rate-limited, that seller is shown as not checked, the action sends no further seller, and the page names every seller that was not checked. The engine then waits out the provider's delay, or 30 seconds when the provider gave none, before another store check or checkout lookup. This is new behavior. `verifyStore` in `src/deals/live.ts` turns a verification failure, including a rate limit, into `null`, and `lookupsHeldUntil` is set only when `axioms_resolve_checkout` is rate-limited. The store-check action has to observe that rate limit itself and stop. It must not call `lookupMerchant`, which would also send the capped checkout call.
- Results stay with the case. Checking a seller again is a new action.

This is the local engine only, and it is the exception named in `docs/product-rules.md`. The publisher card's check route stays one catalog merchant, so a browser on a public page cannot choose merchants or fan out calls. Hosted and pilot profiles do not expose this action. The event handout asked builders to scan stores with `get_merchant_verification` and said store checks do not count toward the promo cap; that claim is unverified. The manual's limits are one merchant per request, no bulk export, and burst throttling.

**Checkout lookups.** The capped checkout lookup runs only when the shopper presses "Check codes for this store" for one seller, and never on its own. The store check is shown beside that button so the shopper can decide whether to spend the call:

| Store check | Shown beside the button |
|---|---|
| `VERIFIED_OK` with a working count, including zero | "N code(s) listed as working", so a count of zero reads "0 codes listed as working", plus the last-tested date when the provider gave one. A stale record keeps this sentence and adds "may be out of date". This is the wording in `src/reader/client.js` and the [validation guide](../../testing-and-validation.md). |
| `VERIFIED_OK` with no working count | "Codes listed as working", with the date and the stale note when given |
| `CONFIDENT_NO` | "Codes tested and not working", with the date and the stale note when given. The sentence does not say that no codes exist. |
| `UNTESTED` | "No passing checkout test on record". A stale record keeps that sentence and adds "may be out of date". |
| Not checked, or missing, refused, failed, or a verdict `mapVerification` rejects, including `WITHHELD` (`null`) | No store-check line. A failed or withheld check is never shown as a zero or as "no working codes". |

The engine never skips the lookup on the strength of a store check, because a store check cannot say what its negative covers. The provider defines `CONFIDENT_NO` as scoped to `channels_observed`, but the store check response has no channel field: the Apple, Micro Center and Sweetwater checks returned their negative with no channels. Only a checkout lookup reports channels. When a lookup returns `CONFIDENT_NO`, the page says no offers were found in the named channels, as the existing `scoped_negative` state does, and never that no codes exist.

Constraints the engine honours, from the manual and from observed behaviour:

- One merchant per lookup, no batch requests, and the session id on every request after `initialize`.
- Shelves are addressed by slug. A free-text topic returned `not_covered`; the engine resolves the slug first and falls back to `nearest_deep_shelves`.
- A shelf can resolve and still be the wrong one: `keyboards` resolved by alias to computer keyboards for a stage piano. Laws are used only from a shelf that matches the item. A shelf reached by alias, by prefix or from `nearest_deep_shelves` is shown to the shopper by name and needs their confirmation, or a corrected slug, before any of its laws inform a recommendation. Until then the case records the shelf as unresolved and gives no category guidance.
- The manual says question and topic text may be stored for up to 30 days on event and Explorer access, and asks that personal details be left out. The engine sends a question built from product terms only: the shopper's wording is reduced to the item, its attributes and the decision being weighed, and the shopper sees the exact text before it is sent. Names, street addresses, contact details and account or order numbers are never sent or stored in the case. A postal code may be stored in the case context, because tax and pickup depend on it; it stays on the operator's machine, is never sent to an Axioms.ai tool, and is left out of exported pages and of anything sent back to the platform. Shelves are sent as `category` slugs, which the manual says are never stored as free text.
- SimplyCodes is named and dated wherever a code result is shown, in every result state, together with the existing store-level scope sentence: "Savings checks cover the store. Confirm whether this product qualifies at checkout."
- "SimplyCodes may earn a commission" is shown beside outbound offer links in live mode, as `docs/product-rules.md` requires.
- Both serving modes are handled: reveal links on the free tier, literal codes on paid tiers. Neither a code string nor a `code_ref` appears in logs, portable case files, client payloads, committed fixtures or exported pages; the local server holds `code_ref` out-of-band for `report_code_outcome`.
- A stale store check keeps its verdict sentence and adds "may be out of date". It is not rewritten as "no claim either way". `UNTESTED` is the no-claim sentence. `WITHHELD` is a checkout verdict, not a `StoreCheck` verdict: `mapVerification` returns `null` for it, and the page shows no store-check line.
- A promo-capped call is made only when the shopper asks for one, for one seller, as described above.

## What the engine gives back

These are proposals for the platform team. Each needs a decision before any data is sent.

1. **Dated offer observations.** For an item identity and a seller: observed price, currency, condition, stock state, fulfilment place, source and observation time. This is the missing input behind `price_status: no_live_price_source`.
2. **Item identity records.** Manufacturer part number, GTIN and regional variant, tied to the product URL where they were observed. This is the input the spec index needs before `axioms_check` can accept `url` or `sku`.
3. **Demand signals.** The questions whose terms went unaddressed (price matching, trade-in, open-box, import duty), and shelves that resolved to the wrong category.
4. **Code outcomes with exclusions.** `report_code_outcome` with `excluded_items` when a storewide code does not apply to the item, so a later shopper is not sent to try it.
5. **Dated commerce rules as a new kind of law.** Retailer price-match and return rules have an effective date, a region and exclusions, and they decide these purchases. They do not fit a law that "holds"; they fit a rule that holds between two dates.

## Surfaces

- **MCP server (new, in this repository).** Five offline tools over the purchase case—`case_open`, `case_record_offer`, `case_check_eligibility`, `case_compare`, `case_checkout_brief`—which make zero upstream calls. Explicit upstream actions (store checks via `get_merchant_verification` for up to six named sellers per action, capped checkout lookups via `axioms_resolve_checkout` for one seller per action, outcome reporting via `report_code_outcome`, and Truth Graph calls) are exposed as separate tools when provider access is wired in, calling the two Axioms.ai endpoints with the operator's own key and identifying the client in `clientInfo`. In the first release it runs on the operator's own machine only.
- **Skill.** The existing `compare-purchase-options` skill, extended backward to discovery and forward to checkout. It drives the MCP tools.
- **Web app.** The case page, built on the existing worksheet: one row per path, a short decision first, and a printable page for a price-match counter with the competitor's link, store, part number and dated stock observation. In the first release it is served in the local profile only, on loopback, like `POST /api/comparison`; the hosted and pilot profiles do not expose it.

A case names sellers the shopper chooses, which the server catalog does not bound. `docs/product-rules.md` says the hosted product has no arbitrary merchant search and looks up only catalog merchants. Keeping the case page and the MCP server local preserves that guarantee. Serving cases from a hosted profile would relax it and needs the owner's decision first (open question 10).
- **Browser extension.** Captures evidence from the page the shopper is viewing: structured product data, the selected store's stock, and the cart's tax and total. At checkout it compares the cart total with the case, shows the store check for that seller, and offers the "Check codes for this store" lookup.
- **CLI.** Runs the engine on a case file for tests and batch checks.

## Requirements

**Must have (first release)**

- The engine computes totals and ranks paths under the rules above.
  - [ ] Given a path with an unknown tax line, when the case is compared, then that path has no total and names the missing line.
  - [ ] Given a `price_match` path whose rule excludes the purchase date, when the case is compared, then the path is `excluded` and is not ranked.
  - [ ] Given a path whose offered variant differs from the case item, when the case is compared, then it appears under alternatives.
  - [ ] Given an `import` path in the first release, when the case is compared, then it is shown as not yet supported and has no total.
  - [ ] Given a path with no offered part number, GTIN or confirmed variant, or with an `unspecified` condition, when the case is compared, then it is unresolved and is not ranked as a match.
  - [ ] Given a path with a 5,000-cent `discount` line, when the case is compared, then its total is 5,000 cents lower than the same path without it, on every surface.
  - [ ] Given a path whose discounts exceed its `item` line, when it is recorded, then the record is rejected.
  - [ ] Given an eligible path with a confirmed total whose stock is `sold_out`, when the case is compared, then it is not the first choice or the fallback and is listed as unavailable.
  - [ ] Given a quote whose price is already net of an instant discount, when it is recorded, then the path has no `discount` line and its total equals the totals helper's result for the same quote.
  - [ ] Given a path whose stock is `ready`, `orderable` or `sold_out`, when it is recorded without evidence, then the record is rejected.
  - [ ] Given `withProtection` is false, when a path has no `plan` line, then the path still has a total; given it is true, the path has no total until the plan is known.
- A consult question carries product terms only, and the shopper sees it before it is sent.
  - [ ] Given a shopper's question that contains a name and a street address, when the consult is prepared, then neither appears in the text sent or in the case.
- Category guidance comes only from a shelf that matches the item.
  - [ ] Given a stage piano case whose shelf resolved by alias to computer keyboards, when the case is compared, then no law from that shelf appears in the recommendation until the shopper confirms or corrects the shelf.
- The MCP server exposes the five offline case tools (and separate explicit-action tools when upstream provider calls are wired in) and passes a protocol conformance check (initialize, session id, single requests, tool errors as results).
  - [ ] Given a recorded case, when any of `case_open`, `case_record_offer`, `case_check_eligibility`, `case_compare` or `case_checkout_brief` is called, then zero upstream provider calls are made.
- Every upstream response is validated before anything from it is stored or shown, and a response that fails validation is treated as no answer. This reuses the validation in `src/deals/result.ts` for the deals tools and adds the same for the three truth tools.
  - [ ] Given a successful response from any of the six upstream tools in the table above with a missing or wrongly typed required field, when it is received, then nothing from it is stored or shown and the surface reports that no answer was available.
  - [ ] Given a deals response whose merchant differs from the seller asked about, when it is received, then it is rejected.
  - [ ] Given a tool-level error or refusal, when it is received, then it is not shown as an empty result.
- Offer results carry the provider's attribution, scope sentence and links unchanged.
  - [ ] Given any SimplyCodes result state, when it is shown, then the SimplyCodes name, the scope sentence and the provider's time (when given) appear.
  - [ ] Given a reveal link with query parameters in live mode, when it is shown, then the link the shopper follows is identical to the provider's, the commission note is beside it, and the link appears in no log and no stored record.
- Store checks run only on the shopper's explicit request for named sellers, in the local engine only.
  - [ ] Given a case with four sellers, when the case is opened, loaded or re-compared, then no provider call is made.
  - [ ] Given the shopper asks to check two named sellers, when the action runs, then exactly two store checks are made, one per seller, one after the other.
  - [ ] Given an action naming seven sellers, when it is submitted, then it is refused with the limit of six stated and no check is made.
  - [ ] Given the second of three store checks is rate-limited, when the action runs, then the third is not sent and the page names it as not checked.
  - [ ] Given the hosted or pilot profile, when a multi-seller store check is requested, then it is not available.
- The capped checkout lookup runs only when the shopper asks for it, for one seller.
  - [ ] Given any store check result, including `CONFIDENT_NO`, when the shopper reaches checkout, then no capped call is made until the shopper presses "Check codes for this store", and then exactly one is made.
  - [ ] Given a lookup that returns `CONFIDENT_NO`, when it is shown, then the page names the channels it covers and does not say that no codes exist.
  - [ ] Given a failed store check, when the case page is shown, then it does not say the store has no working codes.
- A saving is stated only from confirmed checkout totals.
  - [ ] Given a dated SimplyCodes offer for 10% off and no confirmed cart total with it applied, when the case page is shown, then the offer and its last-tested date appear and no saving amount is stated.
- A postal code never leaves the operator's machine.
  - [ ] Given a case with a postal code, when a consult is sent, a page is exported or an observation is prepared for the platform, then the postal code is absent from each.
- Every figure shown carries a source and an observation time.
- No code string or `code_ref` appears in logs, portable case files, client payloads, committed fixtures or exported pages.
  - [ ] Given a live lookup that returns offers with `code_ref` values, when the case is serialized, exported or returned to a client, then no code string or `code_ref` appears in the output or logs.
- Stored and emitted URLs carry no query string or fragment beyond the allowlisted product and store parameters.
  - [ ] Given a pasted cart link with a session token and an affiliate tag, when it is recorded as evidence, then the stored URL has neither.
- The MCP server runs on the operator's own machine only.
  - [ ] Given the hosted or pilot profile, when the server starts, then no case tool or case route is exposed.

**Should have (fast follow)**

- The case page and the price-match counter page, served in the local profile only.
  - [ ] Given the hosted or pilot profile, when the case page route is requested, then it is not served.
- Import paths, duty and import lines, and a second currency, for one corridor (European Union to the United States), each with a tariff source and date. Until this ships, the first release accepts single-currency cases only and records an `import` path as unsupported, with no total.
  - [ ] Given an `import` path with no `duty` line, when the case is compared, then that path has no total and names the missing line.
  - [ ] Given a line observed in euros in a dollar case, when the case is compared, then the line shows the observed amount, the rate and the rate's source, and the path is not ranked as confirmed while the rate is an estimate.
- Trade-in quotes as credit lines, entered by the shopper.

**Later**

- The browser extension.
- The contribution feed to the platform, once the team accepts a format.
- More corridors and currencies.

## Success measures (proposed; to be calibrated in the first test)

- **Evidence typed by hand.** In a replay of the MacBook case, the shopper types ten or fewer facts to reach a ranked comparison.
- **Unsupported savings.** Zero stated savings that do not come from confirmed checkout totals, across a reviewed sample of 30 cases.
- **Unrequested promo calls.** Zero promo-capped calls without an explicit shopper action.
- **Decision changes.** The share of cases where the first choice differs from the shopper's starting choice, reported with the reason.
- **Platform value.** The share of offer observations and identity records the platform team judges usable, on a sample they pick.

## Open questions

Blocking, for the Axioms.ai platform team:

1. Which form of incorporation is wanted: a third-party app that calls the platform, a third listing beside the two existing ones, or an input to `axioms_resolve_checkout` so that `price` can carry an observed value with its time?
2. Each pack's `use` text asks clients not to mention the pack, its provenance or its draft status to the shopper. The `laptops` pack is marked as an unverified baseline. May the engine show a plain "draft guidance" label, or should it withhold laws from draft packs?
3. Which account tier and daily caps apply to an engine that serves many shoppers, and how should per-shopper usage be attributed?
4. Is there an accepted way to send observations and identity records to the platform, and what review do they pass through?
5. The verdict card bundle names `search_deals` and `compare_merchant_offers`, which neither endpoint lists. Are these planned tools that overlap with this design?

Non-blocking:

6. Should the two shelf problems seen in the probes (free-text topics, and `keyboards` resolving to computer keyboards) be handled by the client or fixed in resolution? (platform)
7. Will shoppers install an extension for a purchase they make once a year? The first release tests the flow without one. (product)
8. Which sources are acceptable for duty rates, and who confirms an estimate before it is shown as a cost line? (legal)
9. Guitar Center's rule on matching sellers outside the United States was not confirmed from the official policy page. (research)
10. Should cases ever be served from a hosted profile? That would let a browser name any seller domain and would relax the catalog-bound lookup in `docs/product-rules.md`. The first release keeps cases local. (owner)
11. What is the unit of `tested_count` in a store check? Until it is defined, the engine does not store or show it. (platform)
12. Which query parameters identify a product or a selected store at each supported retailer, for the URL allowlist? (engineering)

## Phasing and dependencies

1. **Engine, MCP server and skill**, with pasted links and cart totals. Replay the MacBook and Nord cases and count the facts typed by hand.
2. **Case page** and the counter page.
3. **Import lines** for one corridor, and trade-in credits.
4. **Extension**, capture first, checkout second.
5. **Contribution feed**, after the platform team answers questions 1 and 4.

Dependencies: an Axioms.ai key that keeps working after the event key expires on December 7, 2026 (the manual gives December 15, 2026 as the earliest date for self-serve access to the deals listing); the platform team's answers to the blocking questions; and a search key for the existing research route.

## Evidence behind this design

The probes were a black-box study of both endpoints on December 7, 2026 with an authorized key, limited to three promo-capped calls and eight truth-tool calls, plus a later set of four store checks and one consult for the keyboard case. Retailer policy statements in the two cases come from this repository's dated notes in [the MacBook reference](../../../.agents/skills/compare-purchase-options/references/macbook-us.md) and from secondary sources for Guitar Center; they are examples of rules the engine must date and source, not confirmed facts about any current offer.
