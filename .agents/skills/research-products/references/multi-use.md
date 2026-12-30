# One product for several uses

## Build the brief

Mirror each situation the shopper named. For coding, flights, critical listening and calls, “all of the above” keeps all four. Start with “Would a failure in any one of these situations rule a pair out?” Ask one question at a time. Skip answered questions. Suggest tests as options. “Long battery life” supplies no threshold.

Confirm over-ear or in-ear, generation, condition, region and relevant firmware. Show “XM6” or “X1000XM6” as a possible Sony WH-1000XM6 match. After confirmation count it once. Keep uncertain identities unresolved. Compare WF-1000XM6 earbuds separately if intended. Confirm a short link's destination and variant before using the product, and cite only the clean public source.

Use one row per situation. Agree on the setup, test and evidence before comparing. Leave “no agreed test” visible. If one preference matters in several uses, count it once. Ask which use should carry its points or whether it should be mandatory, because that choice can change the leader. Mention it under the other uses. For another category start with the same questions.

| Use | Possible test and source | What to check with the shopper |
| --- | --- | --- |
| Coding | Dated comfort trial after an agreed number of minutes | Wear the exact pair with usual glasses. Bare mass in grams cannot settle comfort. |
| Flights | Measured hours with active noise cancellation under one protocol | Check the longest stretch between charges. Confirm wired operation in the manual. Passive audio alone cannot establish noise cancellation. |
| Critical listening | Manual support for digital USB playback on the chosen source device | A charging port proves little. For sound preference, replay a familiar passage at matched volume and settings. |
| Calls | Personal yes/no on intelligibility | Confirm the microphone, computer, app and room. Repeat the same sentence in similar noise. Drop the headset test for a desk mic unless needed elsewhere. Keep unknown setups open. Never collect audio. |

### Other categories

| Product and uses | Identify and ask about | Possible tests and evidence traps |
| --- | --- | --- |
| Laptop for development and travel | Chip, memory, storage, display. Minimum GB from specifications? | Measure seconds to build the same project and hours on the same battery workload. A power mode change can invalidate both. Try typing on the exact keyboard. |
| Camera for wildlife and studio | Body, included lens, native mount. Body alone required? | Measure RAW frames per burst on the same card. Test tethering on the shopper's OS. An adapter cannot prove a native mount. Try the grip with the intended lens. |
| Stage keyboard for gigs and practice | Generation, key count, action. Bare mass limit in kg? | Check routing in the manual. Play the same organ passage on the exact keybed. Keep the case out of bare mass. |
| Espresso machine for weekdays and hosting | Voltage variant, dimensions. Counter clearance in cm? | Time cold starts in minutes to brew readiness. Count consecutive drinks of the same size. A ready light alone cannot establish readiness. Try the cleanup routine. |

Use the [evaluator](evidence.md#optional-multi-use-input). Record a personal answer only as the shopper's dated yes/no for that variant and test. Keep conflicting answers open until the shopper identifies which applies. Never transfer a trial across models.

## Explain the result

Show each use's passes, misses and unknowns. A shared requirement can explain several uses without earning points. Show coverage only for weighted, eligible rows. Each point has 12 units split equally across that use's preferred tests. In `range`, passes set `minimum`, passes plus unknowns set `maximum` and all tests set `outOf`. Keep the denominator fixed for missing evidence. Coverage describes support for these preferences. Avoid claims about quality, satisfaction or value for money.

| `outcome` | What to tell the shopper |
| --- | --- |
| `no_fit` | Explain the failures. Offer one possible change and wait. |
| `needs_evidence` | Separate confirmed fits and pending alternatives. Clarify the first unresolved identity before asking about evidence. Hold the lead. |
| `only_fit` | Name the sole fit in this set and why the others failed. |
| `unweighted` | Describe trade-offs without totals. A use with only requirements keeps this view unless a meaningful preference is agreed. |
| `ahead` | Explain which tests put the leader's minimum above every other maximum and what remains open. |
| `tied` | Name all resolved leaders in order. Never break ties using sellers, discounts, commission or list order. |
| `overlap` | Even touching ranges leave the decision open. Show what would resolve it. |

Ask about `nextCheck` when present. For `overlap` it is chosen for its effect on the result. Otherwise it is the first open test in input order. It may not settle the choice, so preview both answers before saying it will. If that check's `reason` is `disputed`, a new test cannot settle it until the dispute expires, so ask about another unknown. If trials conflict, another try cannot settle them. Ask which answer applies, then keep only that one. Otherwise ask about a material trade-off if needed. For `ahead`, show the nearest single change in `sensitivity`, including old and new points and the hypothetical result. It reports one nearest change, so don't call it the only one. An equally small change to another use could tie the products or change the leader. If `sensitivity` is null for an `ahead` result, no single point allocation from 1 to 100 changes the lead. Simultaneous edits could still matter.

## Revise locally

Give the shopper's requested change priority over automatic suggestions. Set `asOf` to the actual time of the edit. Flag future observations for clarification and leave them out of the decision. Never advance the clock to include them. Keep a supplied example's recorded `asOf` when only replaying it. Then reevaluate a copy. Show old and new values, affected checks, changed candidates and why. Keep a preview separate until adopted. Never save a hypothetical trial as evidence.

- Recheck thresholds against unrounded observations and applicable disputes. Switching from rated to tested runtime requires the matching attribute and evidence.
- A new limit can make a preference redundant, such as requiring 32 h after preferring 30 h. The evaluator refuses that input. Say the new limit covers the preference, then remove from the copy the preference, its ID in `prefer` and `weights`. Keep the original tests and points until the shopper adopts the change. If no value could meet both, ask which one to change.
- The evaluator also refuses a preference with a limit only on the opposite side, such as requiring at least 13 in and preferring at most 15 in. The limit does not cover that preference. Keep it in the brief, say it is not counted and ask whether the shopper also has a hard maximum. Never invent one.
- To make comfort mandatory, move its test to `requirements` and its ID from `prefer` to `must`. Keep the attribute and observations. Remove `weights` after any change to uses or preference membership. Ask for confirmation before restoring weights on a revised set. If the change leaves a use without a preferred test, points stay off until the shopper agrees on another. Omit observations for unused attributes.
- On a setup change reopen only affected checks. Undo restores the previous brief and priorities. Recheck applicability and expiry at the new decision time.

**Example data** · In the [headphone comparison](../../../../docs/superpowers/specs/examples/multi-use-headphones.json), only A and B weigh under 300 g. A meets two preferences. B meets two and might meet a third. Ask about B's 90-minute comfort trial. A pass puts B ahead. A miss ties them. With a pass, raising music from one point to two ties them and three puts A ahead.
