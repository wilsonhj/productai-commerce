# Implementation handoff

For the December 6 hackathon, start with the [Milestone 3 pilot spec](../milestone-three/plan.md) and [field runbook](../milestone-three/pilot-runbook.md). The [milestone-one scope, agent assignments and release criteria](../milestone-one/README.md) cover the December 2 build.

## First integration milestone

At the hackathon, the build sprint runs from 11:15 a.m. to 3:15 p.m. Pacific, with live demos at 3:45 p.m. Build from an empty or reconciled checkout using the public documents and the account issued to the team. The critical path is one real named-merchant call rendered inside an editorial card. A labeled offline replay can demonstrate UI behavior while a credential is pending. An offline-only run leaves the event's live-integration objective outstanding. [Host schedule and access](https://luma.com/j341kku3)

| Work item | Responsible team | Depends on | Deliverable and proof |
|---|---|---|---|
| D0 · Reconcile existing work | Integration lead + external lead | Private repo shared | Inspect default branch, pending PRs, active branches, repo instructions and existing models; map these work items to existing owners and avoid duplicate changes. |
| D1 · Freeze the boundary | Integration team | D0 | A small versioned response contract for merchant evidence, explicit error states, freshness and reveal links. Validate sample cases jointly. |
| D2 · Approve live adapter | Integration team | D1 and approved principal | Enumerate real tools and compare required fields to catalog. Make one read, record redacted tool/version and schema fingerprint, preserve dates/URLs, document observed quota behavior. |
| D3 · Reader and editor experience | Product UI team | D1; fixtures unblock UI | Compose, preview, publish, read and check from the actual routes. Test keyboard, touch and failure recovery. |
| D4 · Join the vertical slice | Integration lead | D2 + D3 | Complete one fresh lookup and one controlled failure, verify merchant scope and destination integrity, record environment and whether data are live. |
| D5 · Prepare pilot | Product owner + partnerships | D4, willing publisher | Establish display/affiliate terms, site install method, eligible sessions and baseline. Configure disclosure and confirm who owns the outbound link. |
| D6 · Evaluate / release | Analytics and QA | D5 + consented data | Deliver outcome metrics with denominators, attributable receipts where available, costs, satisfaction and rollback criteria. |

**Concurrent team rule.** Agree on one owner for the MCP adapter, one for UX and one for measurement, regardless of repository layout. Prioritize the application's normal entry points. Make contract changes additive or explicitly versioned. Integrate UI against the same redacted cases the adapter must pass, then run the approved live read. Use separate feature flags for deal lookups, outcome writes, Truth MCP, publisher syndication and QA reviewer integration. Leave private repository naming and existing CI choices to the repo owners.

## Proposed service acceptance fixtures

| Case | Input | Expected output or effect |
|---|---|---|
| Explorer positive | Measured offer, fresh provider timestamp, reveal URL including query | Source/date visible; verbatim destination; no literal code assumed; independent original retailer link survives. |
| Scoped negative | CONFIDENT_NO, observed channels available | UI states where the failure was observed, with time if available. |
| Unknown or withheld | UNTESTED, WITHHELD, empty results or no measured date | Accurate scoped label and safe next action for each; no “tested today” from request time. |
| Provider exhausted | Single call replies HTTP 200 + isError, or HTTP 429 with Retry-After | Distinct unavailable state, bounded recovery, page still usable. |
| Case isolation | Fixture, unrelated merchant, null code reference, expired offer token | No upstream outcome write. A real, bound, explicit outcome is deduplicated. |
| Wrong scope / route | Access pending, insufficient scope or moved listing | Log redacted error; stop retries or reconfigure the approved endpoint. |
| Evidence drift | Newly unknown verdict, changed field type or stale claim | No optimistic badge. Emit observable schema failure, quarantine affected interpretation. |
| Claim workflow | New check returns pending then graded, or budget_deferred | Respect retry_after_ms and budget; expire at reuse boundary. User sees progress or a bounded fallback. |
| Commercial isolation | Change payout; replay same product and offer evidence | Verdict and provider order identical. |
| Source and tenant isolation | Editor of A requests B’s draft; public card owner retracts revision | Draft stays private; public route reflects retraction or safe prior revision. |

## Events and evaluation

| Event | Trigger and fields | Decisions it can support |
|---|---|---|
| eligible_exposure | Assigned eligible session, surface, revision, control/treatment, consent status | Experiment denominator. Define repeat session and bot filtering in advance. |
| decision_completed | User sees or explicitly confirms a product decision; record reason, elapsed time, mode | Time to a useful answer. For the budget tool require explicit resolution. |
| offer_checked | Explicit check; merchant, typed result, freshness, latency | Friction and provider availability. Deduplicate click retries by request ID. |
| offer_opened | Shopper chooses provider link; placement and anonymous decision ID | Handoff rate, with publisher retailer-link clicks reported separately. |
| outcome_confirmed | Actual shopper feedback, approved source mode, code_ref binding | Reported success denominator is observed attempts. Show response rate and do not count unreported attempts as failures. |
| satisfaction_answered | Sampled prompt after positive, negative and skip decisions | Helpful share with exposure and response counts by arm. |
| commission_settled | Authorized partner statement, attribution ID where available, net paid, currency, reversals | Realized economics. Network-approved revenue joins only; disclose unmatched traffic. |

## Decisions that require operator input

1. **Before an external publisher pilot:** Which domains and commercial display modes are authorized, whose attribution wins when a publisher already has a partner link, how long evidence may be retained, and how are reversals and revenue shares reconciled?
2. **Before modeling scale:** What daily/burst cap and commercial price apply to this tenant? Who can provide settlement and support-cost baselines? What is the smallest uplift that covers those costs?
3. **Before Truth Graph production use:** Which category and tier does the scoped identity serve? Which rights cover stored claim text, display and redistribution? What is the correction or revocation channel?
4. **Before merchant rollout:** Who may review, alter or publish an official correction? What evidence can an external reviewer receive? Who maintains authorization when a store disconnects?

**First release decision.** Ship a small design-partner pilot after one real publisher placement, one approved credential, a functioning fallback, and an agreed way to measure current publisher earnings and shopper satisfaction. If those commercial inputs are unavailable, proceed with a usability pilot and label the financial outcome unevaluated. A verified public response, a commission agreement, a corrected listing and a deployed private-repo implementation are separate milestones.
