# Run the external pilot

Use this with the [Milestone 3 release criteria](plan.md). The operator controls the host and allowance. The moderator watches the reader and records observations. One person can do both jobs. Run this exercise on the candidate revision after C1–C3 have been implemented.

## Before opening the room

1. Pin the revision. Set up a single HTTPS origin, forwarding the original host to a private app port. Disable automatic restarts and replicas for the event. Put server credentials in the host's secret store. Check the deployed proxy's logging and rate-limit settings. Open the clean card URL in a new browser, confirm the access gate and confirm that a guest cannot read metrics. Test closing the route and reopening it before inviting anyone.
2. Keep a short allowance ledger. Record the operator, UTC time, confirmed remaining account allowance, amount reserved for the stage, and other uses of this account. For example, with 30 calls confirmed remaining, keep 10 for the stage and at most 20 for a guest session. These are ceilings on outbound requests. One cold lookup can consume several during discovery. Freeze other uses of the account during the session. Set no guest live allowance when headroom is unknown. Before any relaunch, charge the completed session’s entire allocation against the ledger unless the operator can reconcile final usage, including shutdown traffic. A pre-shutdown snapshot alone can undercount. Use a separately reconciled stage allocation for the stage process.
3. Prepare the existing 2i2 product link in the article preview. Give guests a QR and a typed short path on the same origin; share the passphrase separately. Check that the article doesn't imply a discount for this exact item. Show any applicable commercial relationship near the affected action.
4. Use an independently connected phone in a clean browser. Open the article, follow its card link, enter the passphrase, read the product source and request one store check. Begin with a cold merchant cache and keep other guests out during this check. Compare operator snapshots immediately before and after the action. Require a valid live merchant result, a positive outbound request delta and zero cache reuse delta for the card. Record the returned state and timestamps. A cache hit verifies the guest path only. Wait for expiry and repeat within the remaining allowance if fresh evidence is missing. Two existing cards use Guitar Center, so repeat visits may legitimately show the first retrieval time. Cover empty offers, failures and exhausted allowance using offline stubs during rehearsal.
5. Record the preflight as **external live**, **hosted fixture**, or **operator-only**. For external live, retain the revision, redacted host, device/network, UTC time, merchant, response state and access decision. A genuine empty live answer counts as a successful provider interaction. An outage displayed correctly counts as a successful recovery check. Put fixture rehearsal on a distinct origin or local process with a visible example label, no provider key and zero provider writes.
6. Save the operator metrics snapshot after rehearsal and before the first observed reader. Note its `since` value. If the process restarts, mark a break in the record and start a new baseline. Never subtract counters across different start times.

## Three-minute judge demonstration

| Time | Action | What the judge can see |
|---|---|---|
| 0:00–0:45 | Open the guide on a guest phone and follow the 2i2 card. | Where the recommendation came from and where the ordinary retailer link leads. |
| 0:45–1:45 | Choose **Check store savings** once. Show the returned answer, including an empty result if that is what the provider returned. | The merchant, verifier, evidence date when supplied and whether this answer was reused. A provider check for the store cannot promise this product qualifies. |
| 1:45–2:30 | Follow the available destination or deliberately skip it. Return to the card. | The reader has control. Explain optional reporting using a fixture illustration if needed. Leave genuine provider feedback to someone reporting their own checkout observation. |
| 2:30–3:00 | Show one redacted reader observation and the placement decision, or say which evidence is outstanding. | The judge can distinguish technical operation, shopper understanding and publisher interest. |

If connectivity, entitlement or quota fails, keep the ordinary store link available, identify the failed dependency and move the presentation to the labeled example. If only the operator is authorized for live use, the operator can separately demonstrate an approved live check. Record exactly which audience and mode each observation covered.

## Five readers and three editors

Ask permission to take anonymous notes. Let the guest handle the phone. Read the same task to each likely shopper: “You're reading this guide and considering this audio interface. Use the page to decide whether you would continue to the store. Tell me when you've decided.” Avoid hints until the decision. Then ask “Who supplied the savings information?” and “What can you tell about whether the offer applies to this interface?” Score the first answer to each question before coaching. A reasoned decision to skip is a valid outcome. No purchase is needed.

| Reader slot | Mode and device | Entered unaided? | Action and reason | Named SimplyCodes unaided? | Explained store scope unaided? | First obstacle or prompt |
|---|---|---|---|---|---|---|
| R1–R5, one row each | | | | | | |

Report how many of the five answered **both** correctly and how many needed help entering. Log proxy participants, assisted repeats and fixture runs separately. Enroll the first five distinct likely shoppers who consent and start at the guide during the external live session. Count anyone blocked at entry, anyone who skips the check and anyone who needs coaching in that original denominator. Score the two answers separately. A missing or coached answer earns no credit for that question. Record voluntary withdrawal as a missing observation without retaining personal notes or substituting a successful reader. If fewer participate, give the actual denominator and leave the gate open. Report the most frequent obstacle and one change to test.

Show each editor the guide placement, outgoing destinations and actual or proposed attribution terms. Ask “Which article could carry this? What would it replace, who receives credit today, and what terms would let you run a dated trial?” Record one row per independent editor. Keep contact and article details in the owner's private partner record and use a reference in the summary.

| Editor slot | Article and decision-maker recorded? | Existing attribution and proposed terms | Trial date or reason declined | Owner for follow-up |
|---|---|---|---|---|
| E1–E3, one row each | | | | |

## Close and decide

- Take an ending aggregate snapshot before the stage demo or any restart. Compare per-card checks, reuses, clicks and confirmed feedback with the baseline from the same process. Report these as event counts. Derive reader comprehension and editor decisions from the observation sheets. No conversion, savings or revenue estimate follows from a click.
- Close ingress, stop the process, invalidate guest access and remove pilot credentials from the host. Confirm from a fresh external request that the card and APIs are closed. Keep only the redacted record and aggregate counts in the project. Record any outstanding issue, responsible person and next check.
- Fill in the following decision record. Use **advance** only when the [M4 entry criteria](plan.md) are met. Use **iterate** for a specific fix or missing evidence, and **stop** when there is no viable placement under the proposed terms.

| Decision field | Observed result |
|---|---|
| Revision, event window, operator and tested external path | |
| Live preflight outcome, last evidence time, budget spent or unknown | |
| Distinct eligible readers, both answers correct, access interventions | |
| Editors interviewed, qualifying commitments, reasons to decline | |
| Per-card event deltas, missing intervals, observed defects | |
| Host closed and credentials removed at | |
| Advance / iterate / stop, reason, next owner and date | |
