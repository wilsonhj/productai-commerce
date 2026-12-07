# Run the external pilot

Use this with the [Milestone 3 release criteria](plan.md). The operator controls the host and allowance. The observer watches the reader and records observations. One person can do both jobs. The plan's Milestone 4 section is the decision rule; this runbook defines who is eligible and how answers are scored. Run this exercise on the candidate revision after C1–C3 have been implemented.

## Sunday stage checklist · December 6, Pacific time

Use one presenter, one browser and the Scarlett 2i2 card. Keep the live server on the controlled HTTPS pilot host described below. The local Docker fixture is available on the presenting Mac for rehearsal.

| Time | Presenter action |
|---|---|
| By 3:30 pm | Follow the [example guide](example-guide.html) to the local fixture, verify the **Example data** label and rehearse the 150-second script. Before stopping the guest process, open the clean demo URL as an invited judge would and confirm it reaches the intended card or admission form. Finish the guest session and account for its shutdown requests in that day's ledger. |
| By 4:00 pm | Freeze the tested revision and submit the verified demo link to the shared queue. |
| After 4:00 pm | Reconcile the new UTC day's account usage. If the remaining allowance is known and sufficient for a cold lookup and shutdown, set `PILOT_REQUEST_LIMIT` to the stage allocation in the server environment. Start the frozen revision with the command below. Reopen the submitted URL on the stage process and admit the presenter privately before projecting. |
| From 4:15 pm | During the 2½-minute slot, choose **Check store savings** on the live card. Show the fresh SimplyCodes result and checked time. An empty successful result counts. Allow 1½ minutes for Q&A. |

Use the pilot host's existing TLS proxy and `PUBLIC_HOST`. Load a new stage passphrase in `ACCESS_TOKEN`, the separate `PILOT_OPERATOR_TOKEN`, and the operator's approved `AXIOMS_API_KEY` from the host secret store. Export the reconciled request limit in the launch environment. On the pilot host run:

```sh
PILOT_MODE=1 DEALS_MODE=live LOOKUP_CACHE_SECONDS=0 PILOT_FEEDBACK_LIMIT=0 \
  PILOT_REQUEST_LIMIT="${PILOT_REQUEST_LIMIT:?set the reconciled stage allocation}" npm start
```

Compare the operator's `pilotBudget.dispatched` and the card's `cache_reuse` before and after the stage click. A successful live response, increased dispatch count and unchanged reuse count verify the call. If the account balance is unknown, skip the live launch. The presenter can show the labeled local example and record the live judging requirement as unmet. A loopback URL opens on the presenter's machine only.

## Before opening the room

1. Pin the revision. Set up a single HTTPS origin, forwarding the original host to a private app port. In hosted mode the app listens on all interfaces, so firewall its port or expose only the proxy. Make the proxy serve nothing over plain HTTP except a redirect to HTTPS. Disable automatic restarts and replicas for the event. Put server credentials in the host's secret store. Check the deployed proxy's logging and rate-limit settings. Open the clean card URL in a new browser, confirm the access gate and confirm that a guest cannot read metrics. From a device off the venue network, confirm that the app port and plain HTTP do not serve the card. Test closing the route and reopening it before inviting anyone.
2. Keep an allowance ledger by UTC day. Record the operator, UTC times, all uses of the account, each run's allocation and the organizer's or provider's answer on guest use. The daily cap is 50. The provider supplies no remaining balance, and how discovery and transport count is unconfirmed. Count every outbound request as one, including setup and shutdown, and freeze other account use during each run. Set `PILOT_REQUEST_LIMIT` no higher than the verified headroom. If usage for that day is unknown, run the labeled fixture.
   - **Guest session · December 6 UTC.** Deduct all account traffic since 4:00 pm PT on December 5. For example, 20 requests already used leave at most 30 for the preflight and guests together. Finish guest shutdown before the December 6 reset at 4:00 pm PT. Reconcile final usage including shutdown, or charge the entire allocation. A pre-shutdown snapshot alone can undercount.
   - **Stage · December 7 UTC.** Open a separate ledger at 4:00 pm PT on December 6 (00:00 UTC on December 7). Start with 50 less all account traffic since the reset, including any late guest shutdown traffic. If that traffic is unknown, stage headroom is unknown. For example, two known post-reset requests leave at most 48. Choose a stage allowance within that balance with room for discovery, the cold lookup and shutdown. With one discovery page and store verification advertised, these use seven requests in total. Each additional discovery page costs one more. Unused guest allowance expires with its UTC day.
3. Prepare the existing 2i2 card link in the article preview. For rehearsal, copy the [example buying guide](example-guide.html) to the preview origin and replace the loopback card URL with the configured HTTPS pilot URL. Generate the QR from the clean HTTPS card URL with the browser’s share menu. Scan it once and compare the address with the printed URL. Give guests a QR and, for typing, the same card URL on the same origin (C1 defines no shorter route); share the passphrase separately. Check that the article doesn't imply a discount for this exact item. Show any applicable commercial relationship near the affected action.
4. This is the live lookup in step 3 of the plan's order of work. Use a fresh browser on an independent network. A laptop or desktop works for the external check. Use a phone on cellular when rehearsing a QR scan, a mobile keyboard or the venue’s cellular coverage. Open the article, follow its card link, enter the passphrase, read the product source and request one store check. Begin with a cold merchant cache and keep other guests out during this check. Compare operator snapshots immediately before and after the action. Require a valid live merchant result, a positive outbound request delta and zero cache reuse delta for the card. Record the returned state and timestamps. A cache hit verifies the guest path only. Wait for expiry and repeat within the remaining allowance if fresh evidence is missing. Two existing cards use Guitar Center, so repeat visits may legitimately show the first retrieval time. Cover empty offers, failures and exhausted allowance using offline stubs during rehearsal.
5. Record the mode attempted, the outcome and any missing evidence. Use **external live** as a successful preflight classification only under the conditions below. Record **hosted fixture** or **operator-only** when that is what ran. For external live, retain the revision, redacted host, device/network, UTC time, merchant, response state and access decision. A genuine empty live answer counts as a successful provider interaction. An outage displayed correctly passes the recovery check. A successful external live preflight needs all three conditions from step 4 (a valid live merchant result, a positive outbound request delta and zero cache reuse delta). A tool refusal reported as an unresolved merchant leaves that gate open. Put fixture rehearsal on a distinct origin or local process with a visible example label, no provider key and zero provider writes.
6. Save the operator metrics snapshot after rehearsal and before the first observed reader. Note its `since` value. If the process restarts, mark a break in the record and start a new baseline. Never subtract counters across different start times. Every snapshot needs the operator token as an `Authorization: Bearer` header. Keep that header in a file only the operator can read, taken from the host's secret store, and pass the file to the client, for example `curl -sS -H @/path/to/operator-header https://<host>/api/metrics`. Never type the token on a command line, where it stays in the shell history and the process list, and never paste it into the ledger, a chat or a screenshot.
7. Know when to stop early. Stop at once if the passphrase or any credential appears anywhere public, if the operator snapshot shows outbound requests rising with no reader action, or if the provider refuses access. Close ingress, stop the process, which ends every guest grant, and record the time. If the provider key or the operator token may have been exposed, revoke or replace it at its source before any relaunch; removing it from the host is not enough. Relaunch with a new passphrase.

### Configure the entry limit

Apply the source-address limit on the TLS proxy that sees the guest connection. For an existing NGINX deployment, define the zone in the `http` block, then add the exact entry location to the pilot’s HTTPS server. Set the upstream address to the private app listener. Keep the same host forwarding on the other application routes. If another service terminates TLS, configure the equivalent limit there. [NGINX request limiting](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html) · [NGINX proxy headers](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

```nginx
# In http
limit_req_zone $binary_remote_addr zone=pilot_entry:1m rate=60r/m;

# In the existing TLS server
location = /pilot/access {
    limit_req zone=pilot_entry burst=30 nodelay;
    limit_req_status 429;
    proxy_set_header Host $host;
    proxy_pass http://127.0.0.1:3000;
}
```

Validate the configuration on the selected host before reload. Test two simultaneous admissions behind one shared address on the fixture deployment, then confirm a sustained excess receives 429. None of these checks needs a provider credential.

## Judge demonstration

Freeze the code and put the clean demo link in the queue by 4:00 pm PT on December 6. Demos begin at 4:15 pm PT. The slot has 2½ minutes for the demo and 1½ minutes for Q&A. After the account reset, relaunch the stage process with its own allowance and a new passphrase. Admit the presenting device privately and keep the passphrase off screen and out of the presentation. Keep its first store check for the stage so the merchant cache is cold. Take a private operator snapshot before the presentation. [Close and decide](#close-and-decide)

For judging eligibility, show the app making a fresh, successful tool call on screen to Axioms Truth (`/mcp`) or Deals (`/mcp/deals`). This card calls `axioms_resolve_checkout` on Deals. If only the operator is authorized, have the operator perform the check on screen. Keep stage activity out of the reader counts.

| Time | Action | What the judge can see |
|---|---|---|
| 0:00–0:25 | Open the guide and follow its link to the 2i2 card on the admitted device. | The product source and the ordinary retailer link. |
| 0:25–1:35 | Choose **Check store savings** once on screen. Name the tool and show the merchant and returned live answer on screen. Keep credentials and raw payloads private. Open **About this check**. | The Guitar Center result, SimplyCodes attribution, retrieval time and evidence date when available. A successful empty response is valid. The store check leaves this item's eligibility unknown. |
| 1:35–2:00 | Follow the available destination or explain why you would skip it. | The shopper can continue to the store or stop. Leave feedback to someone reporting their own checkout observation. |
| 2:00–2:30 | Show one redacted reader observation and the placement decision, or say which evidence is outstanding. | The observer's and editor's actual findings. |
| 2:30–4:00 | Q&A. | Answer the judges' questions. |

Record the stage call only if the audience saw it succeed. Compare the before/after snapshots from the stage process for a positive outbound delta and zero cache reuse for the card. An unresolved merchant or tool error supplies no successful merchant result. If the audience saw only a cached response, earlier recording, fixture or failed call, record the live-call requirement as **unmet**. For a dependency failure, name it, show the ordinary retailer link and continue on the labeled example. For an exhausted allowance, show the pilot limit message and explain that an unsent report receives a “not sent” receipt. If the organizer has not confirmed that prebuilt code may be judged, identify the parts that predate the event. Record which audience and mode each observation covered.

## Five readers and three editors

**Who counts.** Before each session, ask one screening question: “Do you use buying guides or reviews when you shop online for electronics or audio gear?” A person who says yes is an **eligible reader**. Anyone who says no is a **proxy**, and so is any teammate, organizer or person who has already seen the card. Record the classification before the session starts. This is the starting rule. Change it before the first session if needed, never after.

**The task.** Ask permission to take anonymous notes. Let the guest use their own device. Read the same task to each reader: “You're reading this guide and considering this audio interface. Use the page to decide whether you would continue to the store. Tell me when you've decided.” Avoid hints until the decision. Then ask “Who supplied the savings information?” and “What can you tell about whether a store offer would apply to this interface?” The reader may look at the page while answering. Score the first answer to each question before coaching. Deciding not to run the check, or not to visit the store, is a valid outcome; ask both questions anyway. No purchase is needed.

| Question | Earns credit | Earns no credit |
|---|---|---|
| Who supplied the savings information? | Names SimplyCodes, in any wording. | Names only the store, the guide, the brand or “the site”. “I don't know.” Any answer given after a hint. |
| Would a store offer apply to this interface? | Explains that the result covers the store as a whole, or that the check leaves this item's eligibility unknown. For example, “This only tells me about the store” or “This doesn't tell me whether the interface qualifies.” | Says only “I'd check at checkout” or “there weren't any offers,” or promises a discount on this interface. “I don't know.” Any answer given after a hint. |

An answer that fits neither column earns no credit. Write it down word for word.

| Reader slot | Eligible or proxy | Mode and device | Entered unaided? | Result state seen | Action and reason | Named SimplyCodes unaided? | Explained the scope of the check unaided? | First obstacle or prompt |
|---|---|---|---|---|---|---|---|---|
| R1–R5, one row each | | | | | | | | |

How to fill the columns:

- **Entered unaided.** Yes if the reader got from the guide link or QR to the card without the observer operating the device or saying more than the passphrase. Help entering is an access intervention, not coaching. Record it here and still score both questions.
- **Blocked at entry.** The reader could not reach the card even with help. They keep their slot and earn no credit on either question.
- **Result state seen.** What the card showed: offers, code-free offers, untested, empty, unavailable, exhausted, or no check. For any other no-offer answer or error, write the card's own wording. Add “reused” when the card said the answer was reused. C3 requires the SimplyCodes name and the store-scope sentence in every state after a check, so a low score in one state points at that state's wording.
- **Coaching.** Any hint about either scored answer. A coached answer earns no credit for that question.
- **Assisted repeat.** A second attempt by the same person after help. Log it separately and never score it.
- **Withdrawal.** The reader keeps their slot as a missing observation and earns no credit. Keep no personal notes, and do not substitute a successful reader.

Report how many of the five earned credit on **both** questions and how many needed help entering. Log proxy participants, assisted repeats and fixture runs separately. Enroll the first five distinct eligible readers who consent and start at the guide during the external live session. Count anyone blocked at entry, anyone who skips the check and anyone who needs coaching in those five. Score the two answers separately. If fewer than five start, report the actual number, leave the gate open and follow the plan's rule for later sessions. Report the most frequent obstacle and one change to test.

Before the first interview, the product owner writes one proposal and shows the same one to every editor: who earns on each outgoing link, what the editor's existing retailer link keeps, how long the trial runs and how the card is removed. Say plainly that builder payout, referral ownership and settlement with the provider are still open ([product decision](../milestone-one/product-decision.md)), and that a trial date depends on provider entitlement and production quota.

Show each editor the guide placement, outgoing destinations and that proposal. Ask “Which article could carry this? What would it replace, who receives credit today, and what terms would let you run a dated trial?” Record one row per independent editor, meaning independent of the team and of each other's publication. A **qualifying commitment** is a named article, a named decision-maker, a date, and the proposal accepted as shown or with changes the product owner accepts and writes down. Record a decline with its reason and mark whether the reason is attribution. Keep contact and article details in the product owner's private partner record and use a reference in the summary.

| Editor slot | Article and decision-maker recorded? | Existing attribution; proposal accepted, changed or declined | Trial date or reason declined | Owner for follow-up |
|---|---|---|---|---|
| E1–E3, one row each | | | | |

## Close and decide

Do these in order.

1. **End the guest session.** After the last observed reader, take the ending aggregate snapshot from the guest-session process. Compare per-card checks, reuses, clicks and confirmed feedback with the baseline from the same process. Report these as event counts. Derive reader comprehension and editor decisions from the observation sheets. No conversion, savings or revenue estimate follows from a click.
2. **Stop the guest-session process before 4:00 pm PT.** Guest grants end with it. Reconcile the December 6 UTC ledger as step 2 of the preflight describes.
3. **Relaunch for the stage after the reset.** Use the December 7 UTC ledger to set `PILOT_REQUEST_LIMIT`. Start the same revision on the same origin with a new passphrase, so earlier guests cannot spend the stage allowance. Follow the [judge demonstration](#judge-demonstration). If stage headroom is unknown, use the labeled fixture and record the judging live-call requirement as unmet.
4. **Close the host after the demo.** Close ingress, stop the process, invalidate guest access and remove pilot credentials from the host. Reconcile stage usage including shutdown against the December 7 UTC ledger, or charge its entire allocation. Confirm from a fresh external request that the card and APIs are closed. The product owner deletes the proxy's access logs for the event, which hold guest addresses, or keeps them only as long as the host requires, and destroys the raw observation notes once the redacted record is written. Keep only the redacted record and aggregate counts in the project. Record any outstanding issue, responsible person and next check.
5. **Decide.** Fill in the following decision record and copy it into a Results section in the [plan](plan.md). Use **advance**, **iterate** and **stop** as the plan's Milestone 4 section defines them.

| Decision field | Observed result |
|---|---|
| Revision, event window, operator and tested external path | |
| Organizer's answers on prebuilt code and on guest use of the credential | |
| External browser preflight mode, outcome and last evidence time | |
| Guest and stage UTC ledger dates, allocations, spent or unknown per day | |
| Stage live-call requirement (met / unmet / unobserved), endpoint, tool, UTC time, result seen on screen and stage counter deltas | |
| Distinct eligible readers, both answers correct, access interventions | |
| Editors interviewed, qualifying commitments, reasons to decline | |
| Per-card event deltas, missing intervals, observed defects | |
| Host closed and credentials removed at | |
| Advance / iterate / stop, reason, next owner and date | |
