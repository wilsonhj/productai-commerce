# Run the external pilot

Use this with the [Milestone 3 release criteria](plan.md). The operator controls the host and allowance. The observer watches the reader and records observations. One person can do both jobs. The plan's Milestone 4 section is the decision rule; this runbook defines who is eligible and how answers are scored. Run this exercise on the candidate revision after C1–C3 have been implemented.

## Sunday stage checklist · December 6, 4:00 pm Pacific

One presenter, one desktop browser, one card and one store check. Guest recruitment, QR distribution and editor interviews can follow the presentation.

| Time (PT) | Presenter action | Ready when |
|---|---|---|
| By 3:15 pm | Freeze the tested revision. Start Docker on the presenting Mac. If the container already exists, run `docker start productai-commerce-fixture`. Open the [example guide](example-guide.html) directly from disk, follow its card link and choose **Check store savings**. | The card says **Example data** and shows two example offers. Keep this tab open even if the live rehearsal succeeds. |
| By 3:30 pm | For an operator-led live demo, use a second terminal on the presenting Mac with Node 24 and installed dependencies. With the approved key in the ignored project `.env` or operator environment, run `PORT=43174 DEALS_MODE=live npm start` in the local profile. Open http://127.0.0.1:43174/cards/scarlett-2i2. Check once only after reconciling the account allowance. | A fresh, uncached SimplyCodes result for Guitar Center, including a valid empty answer. Record the time and result state. Leave the live tab open. The local profile relies on the operator’s ledger. Use the capped hosted profile for invited traffic. |
| By 3:45 pm | Rehearse the three-minute script on the projector. Show the source for the product claim, the result for the named store, and the ordinary retailer link. Decide which tab to present. | The text is readable from the room. If the key, allowance or network is unavailable, use the labeled example from the first row. |
| At 4:00 pm | Show the rehearsed flow. Identify a previously fetched live result by its check time. Make a new live check only if the allowance for the new UTC day is confirmed. | The audience can tell which store was checked, who supplied the result and whether the result is live, reused or illustrative. |

Screen sharing from the presenting Mac needs no public host. For judges to try the card on their own devices, verify an HTTPS URL from a fresh browser on another network before announcing it. Localhost links refer to each guest’s own machine.

## Before opening the room

1. Pin the revision. Set up a single HTTPS origin, forwarding the original host to a private app port. In hosted mode the app listens on all interfaces, so firewall its port or expose only the proxy. Make the proxy serve nothing over plain HTTP except a redirect to HTTPS. Disable automatic restarts and replicas for the event. Put server credentials in the host's secret store. Check the deployed proxy's logging and rate-limit settings. Open the clean card URL in a new browser, confirm the access gate and confirm that a guest cannot read metrics. From a device off the venue network, confirm that the app port and plain HTTP do not serve the card. Test closing the route and reopening it before inviting anyone.
2. Keep a short allowance ledger. Record the operator, UTC time, confirmed remaining account allowance, amount reserved for the stage, other uses of this account, and the organizer's or provider's answer on guest use of the credential. The provider gives no reading of remaining calls, and it is not known whether handshakes and discovery count. So "confirmed" means calculated conservatively: 50 minus every outbound request this account has made since 00:00 UTC, each counted as one call. If that number of requests is not known, headroom is unknown. The day rolls over at 00:00 UTC, exactly at the scheduled 4:00 pm Pacific presentation. Keep separate ledger entries for rehearsal and any requests made after the rollover. Usage since 4:00 pm PT on December 5 counts against the event's day, and a stage run after 4:00 pm PT starts a new day's ledger. For example, with 30 calls confirmed remaining, keep 10 for the stage run and at most 20 for the guest session. These are ceilings on outbound requests, set as `PILOT_REQUEST_LIMIT` for each run. One cold lookup can consume several during discovery. Freeze other uses of the account during the session. Set no guest live allowance when headroom is unknown. The guest session and the stage demo are two runs of the one process, in that order ([Close and decide](#close-and-decide)). Before the relaunch, charge the guest session’s entire allocation against the ledger unless the operator can reconcile final usage, including shutdown traffic. A pre-shutdown snapshot alone can undercount.
3. Prepare the existing 2i2 card link in the article preview. For rehearsal, copy the [example buying guide](example-guide.html) to the preview origin and replace the loopback card URL with the configured HTTPS pilot URL. Generate the QR from the clean HTTPS card URL with the browser’s share menu. Scan it once and compare the address with the printed URL. Give guests a QR and, for typing, the same card URL on the same origin (C1 defines no shorter route); share the passphrase separately. Check that the article doesn't imply a discount for this exact item. Show any applicable commercial relationship near the affected action.
4. This is the live lookup in step 3 of the plan's order of work. Use a fresh browser on an independent network. A laptop or desktop works for the external check. Use a phone on cellular when rehearsing a QR scan, a mobile keyboard or the venue’s cellular coverage. Open the article, follow its card link, enter the passphrase, read the product source and request one store check. Begin with a cold merchant cache and keep other guests out during this check. Compare operator snapshots immediately before and after the action. Require a valid live merchant result, a positive outbound request delta and zero cache reuse delta for the card. Record the returned state and timestamps. A cache hit verifies the guest path only. Wait for expiry and repeat within the remaining allowance if fresh evidence is missing. Two existing cards use Guitar Center, so repeat visits may legitimately show the first retrieval time. Cover empty offers, failures and exhausted allowance using offline stubs during rehearsal.
5. Record the preflight as **external live**, **hosted fixture**, or **operator-only**. For external live, retain the revision, redacted host, device/network, UTC time, merchant, response state and access decision. A genuine empty live answer counts as a successful provider interaction. An outage displayed correctly passes the recovery check but not the external live check: record the preflight as **external live** only when step 4's three conditions hold (a valid live merchant result, a positive outbound request delta and zero cache reuse delta). Put fixture rehearsal on a distinct origin or local process with a visible example label, no provider key and zero provider writes.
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

## Three-minute judge demonstration

The stage demo runs on the relaunched stage process ([Close and decide](#close-and-decide)), with its own allowance and a new passphrase. Admit the presenting device before it is projected or shared, and never show or say the passphrase on stage. Its first check is a cold lookup, which uses several requests of the stage allowance. Stage clicks stay out of the reader counts.

| Time | Action | What the judge can see |
|---|---|---|
| 0:00–0:45 | Open the guide in a guest browser and follow the 2i2 card. | Where the recommendation came from and where the ordinary retailer link leads. |
| 0:45–1:45 | Choose **Check store savings** once. Show the returned answer, including an empty result if that is what the provider returned. | The merchant, verifier, evidence date when supplied and whether this answer was reused. A provider check for the store cannot promise this product qualifies. |
| 1:45–2:30 | Follow the available destination or deliberately skip it. Return to the card. | The reader has control. Explain optional reporting using a fixture illustration if needed. Leave genuine provider feedback to someone reporting their own checkout observation. |
| 2:30–3:00 | Show one redacted reader observation and the placement decision, or say which evidence is outstanding. | The judge can distinguish technical operation, shopper understanding and publisher interest. |

If connectivity, entitlement or quota fails, keep the ordinary store link available, identify the failed dependency and move the presentation to the labeled example. If the pilot allowance is the dependency that ran out, say so and say what a reader sees: the card states that the pilot has used its store checks, the ordinary store link stays, and a feedback report that could not be sent says it was not sent. If the organizer has not confirmed that prebuilt code may be judged, say which parts predate the event. If only the operator is authorized for live use, the operator can separately demonstrate an approved live check. Record exactly which audience and mode each observation covered.

## Five readers and three editors

**Who counts.** Before each session, ask one screening question: “Do you use buying guides or reviews when you shop online for electronics or audio gear?” A person who says yes is an **eligible reader**. Anyone who says no is a **proxy**, and so is any teammate, organizer or person who has already seen the card. Record the classification before the session starts. This is the starting rule. Change it before the first session if needed, never after.

**The task.** Ask permission to take anonymous notes. Let the guest use their own device. Read the same task to each reader: “You're reading this guide and considering this audio interface. Use the page to decide whether you would continue to the store. Tell me when you've decided.” Avoid hints until the decision. Then ask “Who supplied the savings information?” and “What can you tell about whether a store offer would apply to this interface?” The reader may look at the page while answering. Score the first answer to each question before coaching. Deciding not to run the check, or not to visit the store, is a valid outcome; ask both questions anyway. No purchase is needed.

| Question | Earns credit | Earns no credit |
|---|---|---|
| Who supplied the savings information? | Names SimplyCodes, in any wording. | Names only the store, the guide, the brand or “the site”. “I don't know.” Any answer given after a hint. |
| Would a store offer apply to this interface? | Says the offers or the check cover the store as a whole, or that this product may not qualify, or that they would confirm at checkout. | Says the discount applies to this interface. Names the store without saying the offer is store-wide. “There weren't any offers” on its own. “I don't know.” Any answer given after a hint. |

An answer that fits neither column earns no credit. Write it down word for word.

| Reader slot | Eligible or proxy | Mode and device | Entered unaided? | Result state seen | Action and reason | Named SimplyCodes unaided? | Explained store scope unaided? | First obstacle or prompt |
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
2. **Stop the guest-session process.** Guest grants end with it. Charge its allocation to the ledger as step 2 of the preflight describes.
3. **Relaunch for the stage.** Start the same revision on the same origin with the stage allowance as `PILOT_REQUEST_LIMIT` and a new passphrase, so earlier guests cannot spend it. Run the judge demonstration. If the stage allowance cannot be reconciled, run the stage on the hosted fixture.
4. **Close the host after the demo.** Close ingress, stop the process, invalidate guest access and remove pilot credentials from the host. Confirm from a fresh external request that the card and APIs are closed. The product owner deletes the proxy's access logs for the event, which hold guest addresses, or keeps them only as long as the host requires, and destroys the raw observation notes once the redacted record is written. Keep only the redacted record and aggregate counts in the project. Record any outstanding issue, responsible person and next check.
5. **Decide.** Fill in the following decision record and copy it into a Results section in the [plan](plan.md). Use **advance**, **iterate** and **stop** as the plan's Milestone 4 section defines them.

| Decision field | Observed result |
|---|---|
| Revision, event window, operator and tested external path | |
| Organizer's answers on prebuilt code and on guest use of the credential | |
| Live preflight outcome, last evidence time, budget spent or unknown | |
| Distinct eligible readers, both answers correct, access interventions | |
| Editors interviewed, qualifying commitments, reasons to decline | |
| Per-card event deltas, missing intervals, observed defects | |
| Host closed and credentials removed at | |
| Advance / iterate / stop, reason, next owner and date | |
