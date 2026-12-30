# Multi-use purchase decisions in Product Research Advisor

**Implementation specification · 25 December 2026 · Implemented**

A shopper wants one pair of headphones for long coding sessions, flights, critical listening and video calls. When they say “all of the above,” keep all four uses. Find out which failures would rule a pair out, compare the remaining trade-offs and show what could change the choice.

This extends the [local Advisor design](2026-12-23-product-research-advisor-design.md) on [main at c1d8340](https://github.com/wilsonhj/productai-commerce/commit/c1d834042bc5ae25d972001e097a7c7c932d7cfb). It specifies a change to [`$research-products`](../../../.agents/skills/research-products/SKILL.md) and its [offline evaluator](../../../.agents/skills/research-products/scripts/assess-fit.mjs). The [headphone input](examples/multi-use-headphones.json) is the canonical test case for the implemented evaluator.

## 1. What the shopper should get

The first answer should narrow the decision even when the shopper supplies no weights. The answer must show which products meet the dealbreakers, where each has an advantage, what remains uncertain and the single most useful next check. A shopper can revise one assumption without repeating the research.

**Example data** · A shopper confirmed a strict 300 g limit and equal importance for four tests. They tried pair A but have yet to wear pair B for a full session.

> **Independent comparison** · A and B meet your carry limit. C, D and E are too heavy. A passed your desk comfort test and plays digital audio over USB. B lasted longer on the flight playback test and you preferred its call sample. If B stays comfortable for 90 minutes it meets three of your four preferences. Otherwise they tie at two each. Try B for one uninterrupted coding session with your usual glasses.

Show the observations and dates immediately below the answer. If comfort is mandatory, B stays pending until the shopper tries it. If the shopper changes their mind about the importance of music, show the old and new outcomes side by side.

### Scope and defaults

- One purchase, one product type, two to five exact variants and two to six uses. Ask the shopper to narrow larger sets. A laptop and a separate travel tablet are different decisions. Do not optimize bundles across categories.
- One conversation, no saved profile, telemetry, new service, database, network dependency, browser route or MCP tool. The existing single-use interface continues unchanged.
- A **requirement** can exclude a product. A **preference** can distinguish eligible products. A **use** names the situation in which those tests matter. Price, seller eligibility and warranties stay in the purchase workflow.
- Start with an unweighted comparison. Only shopper-confirmed tests and relative priorities can produce a combined result. “I use it every day,” “all four” and a reviewer's star rating supply no numerical weights.
- An unresolved comparison is a valid outcome. Never convert missing evidence to zero or turn an editorial impression into a measurement.

## 2. Headphones as the first journey

### Establish the exact set

Start with Bose QuietComfort Ultra Headphones (2nd Gen) in white, Apple AirPods Max 2, Sony WH-1000XM6, Sonos Ace and Sonos Ace Ultra. These are research subjects from the motivating conversation. They are not judgments about current prices, availability or performance.

Confirm over-ear versus in-ear. Treat “XM6” and “X1000XM6” as possible aliases for WH-1000XM6, show the proposed match and count it once after confirmation. WF-1000XM6 earbuds require a separate comparison if intended. Keep ambiguous identities unresolved. A short link identifies a candidate only after checking its destination and variant. Never use a shortened or tracked URL as evidence. Retain generation, condition, region, firmware and relevant source device when known.

### Turn each use into an observable test

| Use | Ask about | Possible evidence | Avoid inferring |
| --- | --- | --- | --- |
| Coding | Continuous wearing time, glasses, device switching | A dated 90-minute personal trial, measured headset mass without case, manual for exact device pairing | Weight alone proves comfort, or two paired devices support simultaneous audio |
| Flights | Longest stretch without charging, engine noise, aircraft jack | Comparable ANC playback test, low-frequency attenuation under one protocol, powered and passive wired behavior | A marketing maximum guarantees runtime, or passive playback includes ANC |
| Critical listening | Source device, wired playback, reference tracks, EQ | USB audio support for that device, level-matched listening trial with the same source and settings | A charging socket carries digital audio, or a codec proves fidelity |
| Video calls | Actual computer, conferencing app, microphone and room | Blind comparison of recorded speech in comparable background noise, or a dated personal yes/no | Strong listener ANC makes the outgoing microphone intelligible |

Ask one question at a time. Start with “Would a failure in any one of these situations rule a pair out?” If calls matter, establish whether the shopper uses the headset mic or a separate desk mic. Drop the headset-mic test for a desk-only external-mic workflow unless the shopper also needs mobile calls. Keep the voice test open if the setup is unknown. Do not collect audio.

Offer a short test plan for the unresolved use. For calls, use the same sentence and background noise on the same meeting app. For music, match volume, turn off enhancements unless required and replay one familiar passage. Record only the shopper's answer, date, variant and test ID. Keep subjective judgments in the conversation.

### Conversation contract

1. Mirror the uses and existing constraints. Keep region, budget, devices, durations and weights unspecified until supplied. Never repeat intake the shopper already answered.
2. Show a brief in ordinary language. Separate “must pass,” “would prefer,” “still unknown” and “buying conditions.” Offer specific thresholds as optional examples. Don't silently convert “long battery life” to 30 hours.
3. Compare now using supported facts. Show missing or conflicting evidence in the affected use. Ask for priorities only if a trade-off remains. Offer equal importance, custom relative points or no weighting. Confirm the tests within each use as well as the weights.
4. On “what if,” change one stated input on a copy. Identify the old and new value, affected checks, changed candidates and reason. Keep the original until the shopper adopts the change. A direct instruction such as “make comfort mandatory” edits the active brief.
5. After model selection, offer seller comparison. A request to change a retailer, find a coupon or estimate tax cannot change the research outcome.

## 3. Data contract

Extend the existing bounded stdin document with one optional `multiUse` object. Absent means the current [evidence contract](../../../.agents/skills/research-products/references/evidence.md), including the existing output and error format. Reject explicit nulls, unsupported versions and unknown properties. Keep Node 24, strict Zod validation, the 256 KiB input limit and no network or file I/O in the evaluator.

| Field | Rule |
| --- | --- |
| `asOf`, `candidates`, `requirements`, `observations` | Existing types and semantics. All top-level requirements are mandatory for the single product. |
| `multiUse.version` | Literal integer `1`. |
| `multiUse.uses[]` | Ordered 2–6 objects `{id, must: string[], prefer: string[]}`. IDs use the existing ID grammar. Store descriptions and rationale in the brief. |
| `must` | Unique references to top-level requirement IDs. A requirement may be shared. An unreferenced requirement applies globally. Check each once. These references explain impact and never add points. |
| `multiUse.preferences[]` | Zero to 24 predicates using the same schema as a requirement. Give every predicate a unique ID across requirements and preferences. |
| `prefer` | Zero to four preference IDs per use. Each preference appears in exactly one use. Empty is allowed in the unweighted view. Show “no agreed test” where applicable. |
| `multiUse.weights` | Optional array of `{useId, points}`. When present, include each use exactly once with integer points from 1 to 100. Every weighted use needs at least one preference. Omit the entire array until confirmed. |

A requirement tied to flights still excludes a product from this one-pair purchase when it fails. Never use a weight of zero to disable a requirement. If a use only has mandatory tests, keep the view unweighted or agree on a meaningful additional preference.

**Validation order.** Check structure and size, distinct identifiers and valid references, then validate observation attributes, types, units and source fields against the union of requirements and preferences. Use maps keyed by ID, keep array order and reject duplicate references. Preserve current field-path errors, fixed refusal reasons, empty stdout and nonzero exit for invalid input. Never echo the offending value.

**Avoid double counting.** Allow at most one preference per attribute across the decision. A requirement may also have a stricter preference on that attribute, such as mandatory runtime ≥20 h and preferred runtime ≥30 h. For a shared attribute allow this only for numeric bounds in the same direction where the preferred set is a strict subset of the mandatory set. Within a required range such as 100–300 g, a preference such as ≤250 g must tighten every mandatory bound in its own direction and leave at least one value that also meets the opposite bounds. Reject other overlaps. Use the same kind, scalar type and canonical unit per attribute. A shared need such as comfort can be one global requirement or one preference explained under several uses. The skill must flag equivalent tests under different names before invoking the helper.

**Edit rules.** Promoting a preference moves the predicate to `requirements`, removes its preference reference and adds a `must` reference. Preserve the observation attribute and evidence. Remove weights on any use or preference membership change and ask before weighting the revised set. A changed threshold on the same attribute reuses applicable evidence. If a new mandatory threshold makes a preference redundant, explain that, then drop the preference and the weights from the preview only. Removing the last predicate for an attribute omits its observations from the next stdin document. Preserve the original comparison separately during a preview.

## 4. Evidence and eligibility

Keep a small dictionary in the brief for each attribute. Define the concept, protocol or environment, canonical unit, eligible sources and the shopper's test before reading results. The evaluator cannot tell from an attribute name whether two lab protocols or device pairings are compatible.

- Separate `ratedAncPlayback`, `labAncPlayback` and `callRuntime`. For a lab comparison retain protocol, volume, codec, ANC mode, firmware where material, source date and original reading. Convert minutes to fractional hours before deciding. A 30-hour rating and 27-hour measurement answer different questions. Show the gap without treating either as a lie.
- For material protocol differences, use separate attributes or `scope: "other"`. A capability check can use an exact manufacturer source or manual. A measured-runtime test needs a documented measurement. A manufacturer rating cannot fill that slot. Enforce the distinction in transcription and fixture review. Dynamic attribute names carry no special evaluator behavior.
- Match observations to a candidate, attribute and applicable time. Preserve the current interval, unit, text normalization, floating-point tolerance and disagreement rules. In particular, the existing measurement exception can settle open published values within the allowed span and tolerance **for the same quantity**. Never invoke it to reconcile a rating with an unrelated lab test.
- Reviews, owner stories and category guidance inform the question. Only a matching `audition` with the shopper's dated boolean can settle a personal test. A conflicting pair of answers remains open until the shopper identifies which applies. A changed device, test protocol, firmware or model invalidates affected observations. Never copy an audition across variants.
- Preserve source IDs even when values differ but both pass. A relevant unexpired dispute holds the check open. Missing, future, expired, unrelated or wrong-variant observations cannot settle it. Record the reason for inapplicability in the brief. Reevaluate at the new `asOf` before presenting a changed answer.

Run the existing `check` logic exactly once per candidate and predicate. Build top-level `results` from mandatory tests alone. Failure takes precedence over missing information. Preserve `excluded`, `needs_evidence`, `fits` and `compare_only`. A resolved product with no requirements can participate in preference comparison but cannot be described as meeting any hard limit.

## 5. Compare preferences without false precision

By default, show passes, misses and unknowns per use. Do not sum them. If the shopper confirms priorities, calculate the fraction of their chosen preferences supported by evidence. This measures coverage of the brief, not sound quality, probability of satisfaction or value for money.

For each weighted use let `n` be its number of preferred tests, `p` the passes, `u` the unknowns and `w` its points. Tests within a use share its weight equally. Explain this before confirmation. A use with four tests must have exactly the same influence as a one-test use of equal weight.

```text
minimum = sum over uses of (w × p × (12 / n))
maximum = sum over uses of (w × (p + u) × (12 / n))
outOf   = 12 × sum of w
```

Twelve is divisible by every supported test count from one to four. All comparisons use integer numerators with a common denominator. Reduce fractions or round only when displaying them. Never renormalize around missing evidence. The range bounds what is known and possible. It makes no assumption that an unknown test will pass.

### Output

Without `multiUse` keep exactly `{results}`. With it, append `multiUse` as follows. Optional input weights are joined by ID. Emit candidates, uses and checks in declared order, regardless of priority. Return IDs and findings only.

```text
multiUse = {
  version: 1,
  rows: [{
    candidateId,
    uses: [{useId, mustStatus, preferences: [Check]}],
    range: {minimum, maximum, outOf} | null
  }],
  outcome, leaderId: string | null, tiedIds: string[],
  nextCheck: {candidateId, requirementId} | null,
  sensitivity: {useId, from, to, outcome, leaderId, tiedIds} | null
}
Check = {requirementId, status, reason, citations, disagreement}
```

`Check` is the current check object. Its `requirementId` names a preference for these rows. Resolve mandatory checks through `results` by ID. A use's `mustStatus` includes its own and global requirements, with `fail` before `unknown` before `pass`, or `none` if empty. A local pass cannot override another use's failure. Evaluate preferences for explanation even on excluded rows. Return a null range when unweighted, excluded or pending mandatory evidence.

Apply the first matching outcome. Eligible means `fits` or resolved `compare_only`. Pending means `needs_evidence`. Return a non-null `leaderId` only for `ahead` or `only_fit`. Emit nonempty `tiedIds` only for `tied`.

| Condition in order | Outcome and wording |
| --- | --- |
| All candidates excluded | `no_fit`. Explain the failed requirements. Offer one possible relaxation without applying it. |
| Any pending candidate remains | `needs_evidence`. Show confirmed fits and pending alternatives separately. Hold the overall lead until eligibility is resolved. |
| One eligible candidate remains and all others failed | `only_fit`. Name the sole fit among the evaluated set. |
| No weights | `unweighted`. Show the trade-offs and one useful question. |
| One minimum strictly exceeds every other maximum | `ahead`. Show the deciding tests and any remaining unknowns. |
| Two or more identical, fully resolved top totals strictly exceed all other upper bounds | `tied`. List the tied candidates in input order. A tie across all eligible models also qualifies. |
| Otherwise | `overlap`. Show the unresolved comparison. Touching ranges do not establish a lead. |

A result is a local calculation. Grounding and shopper intent govern what the assistant can recommend or do next. Never break a tie alphabetically, by retailer availability, commission, an unconfirmed discount or the order of the prompt.

### Explain what changes the decision

1. Populate `nextCheck` with the first unknown mandatory check on a pending candidate in input order. Skip products with an independent decisive failure. If any pending identity is unresolved, return null for this field and clarify the first unresolved model before asking about evidence.
2. For `overlap` examine unknown preferences on contenders whose maximum reaches the highest minimum. For each, try pass and fail in memory, holding every other result fixed. Ask about a test that changes the outcome, leader or tied set first. Break ties by greatest possible point change, then input order. Simulations add no observations. For `unweighted` use the first unknown preference among eligible rows. If none applies or the outcome is already decided, return null. When no evidence question remains, ask about the most relevant trade-off in the brief.
3. For `ahead`, compute `sensitivity`. Vary one use's points from 1 to 100 while holding the other weights fixed. Reuse check results. Report the smallest absolute edit that changes the leader or outcome, breaking ties by use order then lower proposed points. Include the original and proposed points and the hypothetical outcome, leader and tied IDs. Return null for every other starting outcome or if no single edit changes the result. Moving one use's points in one direction reaches any whole-number tie with the leader before a reversal, so nearest-first order shows the tie. This is not a separate priority: at equal distance, a reversal from an earlier use still comes before a tie from a later one. Robustness to a single edit does not guarantee robustness to simultaneous changes.
4. A shopper-specified change takes precedence over automatic sensitivity analysis. For a threshold change rerun the predicate on unrounded observations, including disputes. For a change from advertised to tested runtime rebind to the correct attribute. Never fetch fresh data, assume consent or mutate facts as a side effect of any of these calculations.

## 6. Worked acceptance example

**Example data** · [Complete proposed input](examples/multi-use-headphones.json). A–E are synthetic over-ear ANC products. The values exercise the earlier decision. They do not verify any commercial model. The assumed 300 g limit, lab target, personal responses and weights belong only to this example.

The shopper has confirmed four preferences. Coding means comfort after 90 minutes. Flights mean at least 30 hours of measured ANC playback. Music means a preference for digital USB playback on the chosen source device. Calls mean a satisfactory voice sample in the chosen setup. The only hard requirement is a mass below 300 g.

| Pair | Mass | Tested ANC | Coding | Flights | Music | Calls | Expected result |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| A | 264 g | 27 h | Pass | Fail | Pass | Fail | Fits, 24–24 of 48 |
| B | 254 g | 37 h | Unknown | Pass | Fail | Pass | Fits, 24–36 of 48 |
| C | 386 g | 21 h | Unknown | Fail | Pass | Unknown | Excluded, no range |
| D | 312 g | 32 h | Unknown | Pass | Pass | Unknown | Excluded, no range |
| E | 322 g | 35 h | Unknown | Pass | Pass | Unknown | Excluded, no range |

**Expected transitions** · Each row starts from the indicated state. No production calls.

| Start | Change | Expected decision |
| --- | --- | --- |
| File as supplied | None | `overlap`. No leader. B's comfort has `missing_evidence` and no citations. Ask for B's trial. |
| File | Remove weights | `unweighted`. Preserve the four rows of tests per pair. No combined number. |
| File | Add a dated passing `B-comfort90` audition | `ahead`, B at 36/48 versus A at 24/48. |
| File | B fails its audition instead | `tied`, A and B at 24/48. Never turn a preference miss into an exclusion. |
| Passing B | Increase music from 1 to 2 points | `tied` at 36/60. At 3 points A leads 48/72 to 36/72. |
| File | Promote comfort to mandatory, remove weights | A fits. B needs evidence. C–E remain excluded. If B fails, A becomes the only fit. |
| File | Replace the endurance preference with a hard lab minimum, remove weights | At 24 h A and B fit. At 30 h only B fits. At 30 h and below 325 g B, D and E fit. |
| File | Change mass to strictly below 254 g | `no_fit`. An inclusive 254 g boundary would admit B. Wait for the shopper to change it. |

The initial `multiUse` output must contain this subset. Each preference check also carries its reasoning, including `B-labAncPlayback` as the citation for B's flight pass. A's personal trial cannot settle B's comfort.

```json
{
  "version": 1,
  "outcome": "overlap",
  "leaderId": null,
  "tiedIds": [],
  "nextCheck": {"candidateId": "B", "requirementId": "comfort"},
  "sensitivity": null
}
```

After B's passing trial, the nearest single edit is `{"useId":"music","from":1,"to":2,"outcome":"tied","leaderId":null,"tiedIds":["A","B"]}`. The result is conditional on the shopper's priorities. No brand or model earns a permanent rating.

## 7. Reuse across categories

Use a small Markdown worksheet when adding a category. List exact identity fields, use names, common dealbreakers, optional tests, the source and unit for each, an example of incompatible evidence and a way to check personal fit. A worksheet suggests questions. It cannot preselect a requirement, point allocation or preferred brand. No category-specific logic belongs in the calculator.

| Product and uses | Identity and hard test if requested | Distinct preferences | Evidence trap |
| --- | --- | --- | --- |
| Laptop for development, video editing and travel | Exact chip, memory, storage and display. At least 24 GB memory | Minutes for the same build, export time for the same project, measured runtime for the same workload | A different GPU, power mode or benchmark version invalidates the comparison. Education pricing stays open. |
| Camera for wildlife and studio | Exact body, native mount and included lens. Body-only if required | Sustained RAW burst on a specified card, tested tether support for the shopper's OS | An adapter cannot prove a native mount. A kit price cannot establish body eligibility. |
| Stage keyboard for gigs and practice | Generation, key count and action. Strict bare mass limit if specified | Personal organ passage test, documented audio routing for practice | Carry case weight and bare mass answer different questions. A 61-key audition cannot settle the 73-key action. |
| Espresso machine for weekday drinks and hosting | Exact voltage variant and counter clearance | Timed cold start, consecutive drinks under the same procedure, dated cleanup trial | Ready lights and measured brew readiness differ. Throughput depends on drink size. |

**Required cross-category test for this release** · Extend the existing [laptop example](../../../test/fixtures/research-products/laptops.json) in a separate fixture. Use **Example data** with 16 GB, 24 GB and 32 GB models. Require at least 24 GB. For development prefer a common build in at most 120 seconds, for travel prefer at least 10 hours under the same battery protocol. The 24 GB model measures 115 seconds and 8 hours. The 32 GB model measures 135 seconds and 11 hours. The 16 GB model fails the requirement even if fastest. Equal points tie the eligible pair. Two points for travel and one for development favor 32 GB. A mismatched workload on that runtime leaves a range and prevents a lead. No additional evaluator code, live data or category branch is allowed to make this test pass.

## 8. Axioms and the purchase boundary

The local result and the provider status are separate. Preserve the [product rules](../../product-rules.md#what-category-guidance-may-be-used), [local case tools](../../../src/engine/server.ts) and [Advisor consent sequence](../../../.agents/skills/research-products/SKILL.md). No dependency on live coverage for evaluation.

| Stage | Required behavior |
| --- | --- |
| Intake, comparison, edits, audition, sensitivity | Zero provider requests. Keep weights, devices, private notes, trials, quotes and identifiers local. Never send the complete decision to a provider. Public research requires its own user-directed research step. |
| Optional category grounding | Use one local `case_open` for the exact variant needing a check. Confirm any missing temporary context first. Show the model and proposed category. Only on explicit approval call `case_ground_shelf` once with the case ID. Only the category slug leaves. A changed prospective leader requires a separate offer to ground it. |
| Optional consultation | For a real trade-off, such as passive playback versus powered ANC, use `case_consult` with short public product terms. Display the returned text, recipient, category and retention notice. Wait for approval of that exact preview. Use the answer as guidance only. |
| Optional claim | Use `case_check_claim` for one disputed, decision-changing public assertion, with a clean product URL when required. Preview separately, show the matched category or none and obtain the same explicit approval. A pending result permits one requested follow-up after the stated wait. No automatic retries. |
| Interpretation | Require an exact relevant shelf. Confirm aliases before reuse. Retain pack ID, corpus epoch, verification and rule tier. Label unverified packs. Preserve matching graded findings with their qualifiers and deadlines. An unexpired `failed_check` can dispute an objective test. A `verified` finding alone cannot pass it. Neither can decide personal experience. |
| Degraded operation | Missing key, denial, refusal, unsupported category, throttling, expiry or malformed response leaves the affected provider result unavailable. Keep independent evidence, identify the gap and respect the existing per-process allowance. No provider substitution. |

Approval for a consultation or claim is for one send, bound to the case, tool, category and exact text. Disclose that Axioms.ai Truth Graph may retain that text for up to 30 days. Re-preview any change. Never reuse approvals, grades or groundings across variants. Until the leading candidate has successful relevant grounding, label the answer **Independent comparison**, describe the conditional evidence and withhold endorsement. A successful consult alone is insufficient. Even a grounded category cannot turn a tie into a winner.

Only after explicit selection **and** a request for buying options, hand off to [`$compare-purchase-options`](../../../.agents/skills/compare-purchase-options/SKILL.md). Transfer the selected exact configuration, applicable region, manufacturer identifiers, clean public links and open purchase questions in chat. Reconfirm purchase context and open a fresh case. Leave all research approvals, grades, temporary assumptions, IDs, weights and audition history behind. No automatic seller lookup, merchant ranking, coupon request, save or checkout. A price ceiling remains an open buying condition until the matching configuration has a confirmed total.

## 9. Implementation sequence

| Step | Files and work | Observable completion |
| --- | --- | --- |
| 1. Pin existing behavior | In `test/research-products.test.ts` capture an unchanged legacy input, empty requirements, error formatting and original field-path failures. Add failing multi-use schema cases in `test/research-products-multi-use.test.ts`. | Existing fixtures pass unchanged. The new document fails at the unsupported field before implementation. |
| 2. Extend the evaluator | In `.agents/skills/research-products/scripts/assess-fit.mjs` reuse the predicate schema and `check`, validate the union of attributes, keep hard results separate, then add a pure aggregation function. | Feed the example directly on stdin. Assert every status, citation and bound. No changes to MCP, storage or production routes. |
| 3. Integrate the conversation | Update `.agents/skills/research-products/SKILL.md` and `references/evidence.md` in that skill. Add a short `references/multi-use.md` for the worksheet, example and decision language. Replace the blanket preference exclusion only for explicit multi-use input. | A user can compare unweighted, confirm priorities, preview an edit and revert without re-researching. A bare single-use prompt still works. |
| 4. Prove transfer and safety | Exercise the linked JSON as the single canonical headphone example. Add a laptop variant fixture under `test/fixtures/research-products/`. Extend `test/research-products-journeys.test.ts`, the [fixture walkthrough](../../../test/fixtures/research-products/README.md) and [usage guide](../../purchase-decisions.md#choose-a-model-first). | Two categories pass the same code path. A fresh reviewer can reproduce the outcome, explain one reversal and observe zero unintended calls. |

Keep explicit previews in the local skill. Re-run the evaluator on a copied input for each requested edit. Compute `nextCheck` and `sensitivity` inside the evaluator using the same pure outcome function on cached check results. Never recursively generate previews. Test the bounded points sweep against full reevaluations. Never write a hypothetical audition back to the active record.

### Acceptance tests

| ID | Exercise | Pass condition |
| --- | --- | --- |
| MU-01 | “All of the above,” no explicit priorities or numeric limits | Four uses, no fabricated gates or overall score. Prompt once for the most consequential constraint. |
| MU-02 | Sony alias plus uncertain earbuds, wrong-generation review, stale firmware | No duplicate votes, no evidence transfer, unresolved alternatives visible. |
| MU-03 | Shared requirement, missing references, duplicate preferences, incompatible units, oversized input, invalid weights, six uses and a seventh | Shared gate checked once. Valid upper boundary accepted. Invalid inputs fail closed without echoing values. |
| MU-04 | Rated 30 h versus measured 27 h at a 30 h limit, measured interval crossing the threshold, expired dispute | Rating passes only the rating question. Measurement fails the measured test. A crossing interval stays open. Reevaluate after dispute expiry. |
| MU-05 | One use has four tests and one has one. Equal weights. First use passes three, second unknown. | Coverage 9–21 out of 24. No renormalization. Duplicating an observation never adds votes. |
| MU-06 | Replay every transition in section 6, reorder candidates and weights, scale all weights proportionally within limits | Same outcomes by ID and same normalized coverage. Display order follows input. No rounded tie-break. |
| MU-07 | Hard failure with high preference coverage, missing mandatory audition, no gates, all excluded | Excluded cannot lead. Pending holds the lead. Resolved no-gate rows remain `compare_only`. No-fit offers a change without applying it. |
| MU-08 | Trial on the wrong model, opposite trial answers, switched call setup, undo, new conversation | No inferred audition. Only affected checks reopen. Undo restores priorities and rechecks expiry. Restart carries no personal state. |
| MU-09 | Laptop example, plus the existing camera and keyboard regressions | Same logic across categories. No seller terms in fit. Existing interval and measurement rules preserved. |
| MU-10 | Stubbed declined, edited, mismatched, unconfigured, pending, delayed, expired and throttled checks. Then change the leader. | Zero sends without consent. One per approved operation. No automatic follow-up or re-ground. No raw provider material in logs, fixtures or output. |
| MU-11 | Select a model only, then explicitly ask for sellers | No seller action on selection alone. Second step starts a fresh case with only the allowed handoff fields. |

### Verification and rollout

Use Node 24 with `npm ci`. After implementation run offline from the repository root.

```sh
node .agents/skills/research-products/scripts/assess-fit.mjs < docs/superpowers/specs/examples/multi-use-headphones.json
node --test test/research-products*.test.ts test/engine-server-truth.test.ts test/engine-server-claim-privacy.test.ts
npm run check
npm test
```

A second reviewer should start a clean conversation, disable live providers, use only **Example data**, replay the headphone and laptop prompts and inspect the source for each deciding assertion. Record attempted calls at the stub boundary. Verify that the reviewer can name the deciding test, explain why a model was held or excluded and reverse the original choice with a stated edit. Record passed, failed and untested scenarios separately. A human-supervised live check is the only way to establish actual Axioms coverage.

Release when MU-01 through MU-11 pass, the legacy suite remains green, every deciding check is traceable and there are zero unapproved outbound attempts. Roll back the skill instructions and optional parser extension together if an invariant breaks. Existing inputs and stored purchase cases require no migration.
