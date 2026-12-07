# Milestone one · Publisher savings card

**Start Wednesday, December 2. Target Friday, December 4, with Saturday, December 5 as contingency.** One reader opens one product recommendation, checks offers at its named store, sees who tested them and when, and chooses whether to visit. A reporter can submit a genuine outcome for an eligible served offer. The default retailer link stays available throughout.

This is the implementation scope for milestone one. The broader [publisher proposal](../applications/01-publisher-card.md) describes later editorial and syndication work. Read the [commercial decision](product-decision.md), use the [interface contract](contract.md) for implementation, and dispatch the [agent assignments and release checks](delivery.md).

## Reader experience

Use the existing loopback Node 24 application, one server-owned card record and a small browser script. Serve the card at the current root route. Start with the fourth-generation Scarlett 2i2 and an original sentence explaining that its two microphone preamps suit a two-mic recording setup. Link to the manufacturer. Configure a retailer page for that exact model and its corresponding merchant domain. The manufacturer's US product page can serve both roles for the first preflight. If another store is needed, verify its exact product page before changing the pair. **Changed December 4:** SimplyCodes had no tested offer at focusrite.com, so the card now uses the verified Guitar Center product page for the same model (merchant `guitarcenter.com`). The manufacturer page remains the source link. See [verification](verification.md). [Manufacturer specification](https://us.focusrite.com/products/scarlett-2i2)

1. At page load show product name, editorial sentence, source, “Visit retailer” and “Check store savings.” The reader can follow the ordinary links with JavaScript disabled. Make zero provider calls on load.
2. On a lookup, keep the card visible, announce loading, disable duplicate submissions, then display the store, SimplyCodes attribution, evidence, limitations and ordered offers. Indicate when product eligibility still needs to be checked at the store. Preserve the full permitted destination. Show a commercial disclosure beside outbound actions when applicable.
3. For missing or stale evidence, label its age or absence. For a lookup failure, leave the ordinary retailer path usable. A synthetic demo shows a persistent “Example data” label. Live failure keeps its own state.
4. After returning from checkout, the shopper can choose an outcome for the individual offer and press “Send feedback.” Show a receipt only after acknowledgment. Opening or closing a link never sends feedback.

**Week-one boundary.** Deliver a local, single-operator reader flow. The card lives in source control. Editor login, publication UI, CMS embeds, payment processing, analytics infrastructure, arbitrary merchant search and Truth Graph access belong to later milestones. The commercial interview can use the local demonstration or a screen share. External deployment and a signed pilot are separate decisions.

## Delivery estimate and gates

| Date (Pacific) | Engineering budget | Exit evidence |
|---|---:|---|
| Wed Dec 2 | 6 hours | Lead freezes the internal types and sample cases. Operator activates the invitation and tests one named merchant using the [preflight](delivery.md). Reader renders the card and synthetic cases. |
| Thu Dec 3 | 6 hours | Reader action reaches the adapter. Offer order, exact URLs, feedback binding and provider-failure behavior pass offline tests. |
| Fri Dec 4 | 6 hours | Lead runs the normal entry point with one approved merchant, verifies the evidence in the browser and exercises a controlled failure. QA records the release checks. |
| Sat Dec 5 | Up to 6 hours | Buffer for live schema drift, accessibility or integration defects. Seek an editor's placement decision. |

Assumes one engineer with agent assistance, an approved developer-specific deals credential, and access to a store with a real offer during the window. The project can begin offline on Wednesday. If access is pending at Friday's check, deliver the labeled offline preview and record the live gate as blocked. Preserve the four-hour event window for permitted event work. The host describes a live client and an Explorer tier for approved builders. The public page leaves advance-code eligibility open. The product owner should confirm eligibility before using prebuilt code for judging. [Host brief](https://luma.com/j341kku3)

External contributors without their own SimplyCodes access should read [external access](external-access.md) before asking for a key.
