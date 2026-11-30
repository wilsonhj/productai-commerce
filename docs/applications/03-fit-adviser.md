# 3. Earbud fit adviser

**User:** A shopper buying earbuds for a phone and a work laptop. **Buyer:** A commerce editor or retailer whose shoppers struggle to establish compatibility. **Promise:** Answer whether the buyer's must-have features work together on their specific setup. Give the source and an alternative setting when a requirement fails.

## One-day MVP · one interaction a spec sheet misses

**Demonstration.** A buyer needs an Android phone and a laptop connected simultaneously and wants LDAC playback while both remain connected. Soundcore lists LDAC and multipoint on its Liberty 4 NC, but documents that enabling LDAC ends multipoint. Show “Skip for these requirements,” the scope and the source. Let the shopper relax the LDAC requirement and reevaluate. Where only separate feature listings exist, show “Needs verification.” Ear-tip comfort remains “Try first.” On a suitable or conditional choice, let the shopper choose a retailer and check store-level offers via SimplyCodes. An offer cannot change the fit verdict. [Manufacturer’s LDAC procedure](https://service.soundcore.com/au/article-description/How-to-Enable-Liberty-4-NC-LDAC-Mode) · [Product.ai earbuds guide](https://product.ai/guides/wireless-earbuds/)

**Build.** Hand-author a small, reviewable JSON file for two or three exact models. Record independent primary references, market, host OS, presence or absence of concurrent features, firmware dependency, check date and recheck trigger. Cite the public guide as further reading. Build three screens: two-device intake with required vs preferred controls, comparable result cards, and a source drawer. Card actions are “Change requirement,” “Read the evidence” and, for an eligible selection, “Check this store.” Freeze the decision before any offer call. A manually curated original dataset works if the separate truth endpoint is unavailable.

**Decision function.** Any evidenced hard conflict → skip. Any unresolved mandatory feature → needs verification. Subjective fit unresolved with all mandatory technical requirements satisfied → try first. All relevant hard requirements supported → fits the stated technical setup. Soft preferences order suitable models only. A review with the wrong SKU, region or firmware cannot satisfy a must-have. Distinguish casual Bluetooth pairing from simultaneous audio/device support.

**Four hours.** Use 50 min for sources and approved deals lookup, 65 min for fixture/rule validation, 70 min for intake and results, 55 min for source drawer, live offer and demo rehearsal. The golden cases include the incompatible feature pair, the relaxed requirement, a missing conjunction and the removal of a previously cited claim. Passing requires that the evidence is one action away, every skip names the blocking constraint and changing the commission input cannot change fit.

## One-week post-MVP · establish editorial repeatability

Build a review workflow around 5–10 exact SKUs, growing to 10–15 only if reviewed coverage holds. Persist ProductVariant, ClaimRevision, EvidenceSource, Requirement and DecisionVersion in Postgres. Require an editor to approve changed rules before publication. Date each fact independently; recheck on firmware revisions and source corrections. Permit genuinely missing evidence. Exercise 20–30 labeled scenarios with an independent reviewer and show five buyers a static comparison and the adviser. Add optional follow-up at 14 days and record the denominator for response bias. If an authorized truth account exists, test one known claim and one uncovered claim offline against documented outcomes.

**Exit gate.** Zero false “fits” on the reviewed mandatory constraints; all deciding factual claims link to a dated applicable source. Four of five observed buyers can explain the deciding trade-off. Log research minutes per SKU and measure whether the adviser outperforms a simple reference table. Follow-up data arrive after week one.

## Six- to twelve-month production roadmap

| Window | Delivery | Continuation gate |
|---|---|---|
| Months 1–2 | Build a versioned OS/firmware compatibility matrix, editorial review queue, corrections, source expiration and signed decision versions. Establish ownership for every promoted model. | Complete one firmware change, invalidate affected decisions, and republish after review. |
| Months 3–6 | Add documented bench checks where manuals are silent. If invited and licensed, ingest authorized `axioms_ground` responses as category context and `axioms_check` textual claim grades behind a feature flag. Enforce category match, qualifiers and reuse date. | Verify a category actually served by the endpoint. Pending, uncovered, stale or conflicting evidence remains visible in UI. |
| Months 7–12 | Pilot a publisher/retailer widget, introduce region-specific offers from licensed partners, integrate return reasons where partners provide them, and expand one adjacent category only after demonstrating editorial economics. | Contribution margin remains positive net of curation and any reversals. Decision quality holds on unseen device scenarios. |

**Commercial experiment.** Test adviser vs static guide per eligible session. Primary satisfaction outcome is whether the shopper still stands by the decision after 14 days, including skip/try/wait; report response rate. Track documented incompatibilities caught, time to decision, and fit-related return rates only for partner-observed orders. Offer placement follows the independent verdict and exposes commission disclosure. Reconcile net referral income with returns before evaluating license or embed pricing. Missing conversion access leaves usability and editorial costs measurable while revenue remains unknown.
