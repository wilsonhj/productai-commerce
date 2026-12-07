# 1. Publisher savings card

For the December 6 hackathon, start with the [Milestone 3 pilot spec](../milestone-three/plan.md) and [field runbook](../milestone-three/pilot-runbook.md). The [milestone-one scope, agent assignments and release criteria](../milestone-one/README.md) cover the December 2 build.

**Buyer:** An independent commerce editor or creator maintaining evergreen buying guides. **User:** A reader already considering a specific product. **Promise:** Keep the product recommendation and its evidence available at the point of purchase, and let the reader ask whether SimplyCodes has tested a public offer for the store.

## Why this has leverage

A single maintained source card can serve several placements. It can earn a publisher installation and repeat impressions without recruiting a shopper for every session. SimplyCodes already works with creators; Sovrn already offers product-specific promo-code lookup. Editorial maintenance, attribution compatibility and the reader's confidence are the features worth charging for. A publisher whose current tool does those jobs cheaply is a poor early customer. [SimplyCodes communities](https://simplycodes.com/communities) · [Sovrn developer reference](https://developer.sovrn.com/reference/get_product)

## One-day MVP · publish one card and check one store

**Demo story.** An editor publishes a recording-interface recommendation. A reader checks the product evidence and asks for savings. The Focusrite Scarlett 2i2 fourth-generation example can cite the manufacturer for its two microphone preamps. A SimplyCodes offer at the retailer attaches to the store. The screen makes the eligibility of this specific interface a separate question. Use an original editorial sentence and owned artwork or a text-only demo. [Manufacturer specification](https://us.focusrite.com/products/scarlett-2i2) · [Deal tool behavior](https://developers.axioms.ai/tools.json)

**Screens.** On a private local composer, enter title, merchant, original retailer URL, one factual claim and source URL. Preview the mobile card and publish to a stable local route. The reader sees the title, the recommendation, “Why we picked it,” the source, and “Check store savings.” Keep “Visit retailer” visible. The results drawer shows verifier, check time, scope and the original reveal link. A measured negative explains the checked channels. An outage leaves the recommendation usable. Put the commercial disclosure at the link when applicable.

**Implementation.** Use Next.js with a server-owned single-editor draft store for the day. Publish immutable card revisions and point one slug to the current revision. Route the explicit shopper action through `axioms_resolve_checkout` with a merchant domain. Preserve both destination URLs independently. A single editor may operate the demo locally; disable public editor writes before exposing the reader view. No checkout call runs on an impression.

| Sprint interval | Deliverable |
|---|---|
| 0:00–0:45 | Validate event credential, listing and schema. Preflight one named merchant. Construct distinctly labeled no-data and error fixtures. |
| 0:45–1:50 | Composer, source URL validation, revision save, stable reader route, real adapter returning evidence and destination. |
| 1:50–3:00 | Mobile component, keyboard/screen-reader states, editing and republishing, accessible results drawer. |
| 3:00–4:00 | Rehearse live lookup, controlled error, preserving the retailer path and showing the correct date. Test a second placement. |

**Acceptance.** Publish a change once and observe it at both placements. A shopper can identify who made the product claim, who tested the offer, and whether the offer is proven for this item. A live Explorer response has no required raw-code dependency. A stale or missing timestamp cannot render “verified today.” Network failure and no observed working code produce distinct views. Compare rendered destinations to the returned strings including query parameters. If credentials are pending, label the preview and leave the live acceptance gate open.

## One-week post-MVP · test a publisher installation

Day 1 recruit three editors with established guide traffic and record incumbent link revenue, update cadence and a timed edit. Days 2–3 add tenant-scoped drafts, revision rollback, origin-scoped embed on a willing editor's staging site and hosted-link fallback. Day 4 instrument exposure, explicit checks, measured results, reveal, regular retailer clicks, and a helpfulness question. Day 5 observe five readers and five publisher editing tasks, review privacy and attribution with the partner, and compare edit time. The editor owns the ordinary retailer link. Add third-party distribution only under applicable permission.

**Exit gate.** Aim for two of three editors to keep a placement live after the trial and at least four of five readers to correctly explain the offer's scope. Record whether the publisher will pay or requires shared revenue. Any loss of an existing attribution tag blocks scale. If traffic is insufficient, extend the experiment and report times and qualitative outcomes before making any revenue claim.

## Six- to twelve-month production roadmap

| Window | Architecture and delivery | Release evidence |
|---|---|---|
| Months 1–2 | Tenant auth, managed Postgres, immutable revisions, source-expiry review queue, usage controls, basic aggregate reporting. Negotiate display and attribution terms. | Signed pilot rights, staged rollback, independent publisher installation and editorial hours measured. |
| Months 3–6 | Integrate the CMS most used by paying pilots. Support server-rendered cards or sandboxed embeds, CSP/frame allowlist, hosted email/social links. Introduce placement-level holdouts and reconcile affiliate settlements. | Compare incrementality with original retailer links intact. Test CMS updates, iOS, keyboard, and no-third-party-cookie mode. |
| Months 7–12 | Multi-editor approvals, source correction notifications, larger publisher accounts, service-level reporting, metered billing and support. Add authorized secondary source/offer adapters only if needed. | Positive net contribution and editor retention through two billing cycles, acceptable shopper helpfulness, restore and rollback drills. |

**Monetization experiment.** Test a $149/month editorial workflow or negotiated distribution share. At an assumed 40 edits/month, five minutes saved per edit and $60/hour of editorial time, monthly value = 40 × 5/60 × $60 = $200. Measure those inputs with editors. Test Product.ai's retained commission separately from the publisher’s willingness to pay. Kill the paid editing proposition if partners only want free deal links; explore a first-party Product.ai guide installation if external attribution is the binding constraint.
