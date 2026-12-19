# Demo runbook

For a first look, use the [40-second example](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) or [follow it step by step](tour.md). The event schedule and live-provider requirements below apply to the original hackathon.

For the Holiday Shopping MCP Hackathon on Sunday, December 6, 2026. All times are Pacific.

## The schedule and the rules of the room

From the organizers' sheets:

| Time or rule | What it means here |
|---|---|
| **4:00 pm: code freeze, and submit your demo link to the shared queue** | The demonstrated revision is committed and pushed, and an organizer-accepted link to it is in the queue by 4:00 pm. Nothing changes after that. |
| **4:15 pm: live demos** | 2.5 minutes live, then 1.5 minutes of questions. Make the payoff land fast. |
| **5:45 pm: awards** | |
| **Hard gate: one fresh, successful MCP tool call on screen** | The organizers accept `/mcp` or `/mcp/deals`. The stage click calls `axioms_resolve_checkout` at `https://mcp.axioms.ai/mcp/deals`. Show its result as it arrives. |
| House rule: no hallucinated savings | The card never shows a code, and the provider's answer never becomes a price or a savings total. The only amounts on the site are checkout totals the shopper types into the worksheet. Every answer names SimplyCodes and keeps its dates. |
| Keys are per developer | Each presenter uses their own Event key. Do not share one. |

Use the [hosted stage checklist](milestone-three/pilot-runbook.md#sunday-stage-checklist--december-6-pacific-time) for the live presentation. Rehearse the pitch locally with the labeled fixture.

Scoring (100 points): Real Holiday Shopper Utility 30; Live MCP & Technical Craft 30; Trust, Honesty & Evidence 25; Polish & Demo Clarity 15.

## Why the timing works

The event reset at 4:00 pm Pacific opens a new UTC ledger. Deduct all account traffic since the reset, including any late guest shutdown. Allocate only the confirmed remaining requests. For one page of discovery, a cold lookup with both tools costs six outbound requests and shutdown costs one more. Keep the first stage lookup for the audience. [Provider access](provider-access.md)

## What was verified, and when

At 1:25 pm, after the store check line was added, the rehearsal recorded the following result: one cold check answered in 7.2 seconds with "1 store offer found." and the line "Store check by SimplyCodes: 1 code listed as working · Last tested Dec 5, 2026". Allow for the 10-second deadline in the script.

On December 6 at 12:14 pm, on the imported revision, in a local live rehearsal:

| Check | Result |
|---|---|
| First click after start (opens the provider session) | Live answer in 4.7 seconds |
| Second click (session already open) | Live answer in 1.4 seconds |
| Both answers | "Savings provider: SimplyCodes", one Guitar Center store offer, no **Example data** label |
| Reuse | None: the `cache_reuse` counter stayed at zero |

An earlier run at 11:40 am with reuse on took 7.0 seconds for the first click. The provider deadline is 10 seconds, so a first click on a slow network can fail.

Not recorded here: which key those checks used. These timings are historical rehearsal results.

## Set up the presenting machine (by 3:00 pm)

1. Install Node 24 and clone this repository.
2. Install and test:

   ```sh
   npm ci
   npm run check
   npm test
   ```

   Confirm both checks pass before rehearsal.
3. Start the example-data fallback in Docker and leave it running:

   ```sh
   docker build -t productai-publisher-card:fixture .
   docker run -d --name publisher-card-fixture -e PORT=43173 -p 127.0.0.1:43173:43173 productai-publisher-card:fixture
   ```

   Without Docker, the same fallback is `PORT=43173 DEALS_MODE=fixture npm start` in its own terminal.
4. Open [`examples/example-guide.html`](../examples/example-guide.html) from disk, follow its card link and choose **Check store savings**. The card says **Example data** and shows two example code offers and one code-free store offer. Keep this tab open.

## Rehearse locally (about 3:30 pm)

Use the fixture tab on port 43173 to rehearse the 2.5-minute script with a timer. Check that the example label and evidence are readable from the back of the room. For an authorized live preflight, follow the hosted pilot's [independent browser check](milestone-three/pilot-runbook.md#before-opening-the-room) and record the requests against its allocation.

## Freeze and submit (before 4:00 pm)

1. Commit and push. Write down the commit hash.
2. Confirm that no `.env` file or key is in the repository.
3. Open the clean HTTPS pilot card URL in a signed-out private window on another network. Confirm it reaches the access gate and the admitted presenter can reach the intended card.
4. Submit that URL to the shared queue by 4:00 pm. Freeze the tested revision and stage configuration.

## Go on stage (after 4:00 pm)

1. Follow the [hosted stage checklist](milestone-three/pilot-runbook.md#sunday-stage-checklist--december-6-pacific-time). On the same controlled HTTPS origin, use `PILOT_MODE=1`, `DEALS_MODE=live`, a ledger-backed `PILOT_REQUEST_LIMIT`, `PILOT_FEEDBACK_LIMIT=0`, `LOOKUP_CACHE_SECONDS=0` and a fresh stage passphrase. Unknown or insufficient headroom means using the labeled fixture and recording the live requirement as unmet.
2. Open `https://<PUBLIC_HOST>/cards/scarlett-2i2` and admit the presenter privately. Capture a private operator snapshot before projecting. Save the first lookup for the audience.
3. Click **Check store savings** by 0:20. Show the result and checked time. Verify a successful live response, an increase in `pilotBudget.dispatched` and no change to the card's `cache_reuse` counter on the same process.

### Track 2 · Deal BS Detector · 2.5-minute pitch

Start with the Scarlett 2i2 card on screen, on the admitted HTTPS pilot origin with answer reuse off. Rehearse the **Say** column aloud. Leave time for the audience to read the result. Use the finding and dates from the stage click, even if they differ from rehearsal.

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Point to the Focusrite source link. Click **Check store savings** by 0:20. | “I'm buying a Christmas gift for someone who records vocals and acoustic guitar. This guide recommends the Scarlett 2i2 and links to Focusrite's specs. I've picked the gift. Before I pay at Guitar Center, is a coupon worth my time? Let's check.” |
| 0:20–0:40 | As the request runs, keep the card visible. When the answer appears, read its headline aloud. | “That click asks SimplyCodes two questions about Guitar Center. What does its store record say about working codes? And which offers can I actually follow to checkout? Here's what came back.” |
| 0:40–1:05 | Point to **Store check by SimplyCodes**, if present. Read the finding and test date exactly as displayed. Then point to the first offer's badge, if present. | “The store line gives me the broad picture. This badge tells me what happened when SimplyCodes last tested this particular offer. I'm buying one specific interface. I'll still need to check whether it qualifies.” |
| 1:05–1:35 | Open **About this check**. Point to **Store**, **Source**, **Last verified**, and **Checked**. Read one short piece of the provider's evidence if available. | “These dates answer different questions. ‘Checked’ is when I asked for this answer. ‘Last verified’ is the date on the evidence SimplyCodes supplied. Fetching it today doesn't turn an older test into a new one. I can see how much weight to give it.” |
| 1:35–2:05 | Point to **Get code at SimplyCodes** if offered, the commission disclosure, and **Visit retailer**. Keep the card on screen. | “Now I can decide. If an offer looks worth trying, I can reveal the code at SimplyCodes, and Guitar Center will tell me at checkout whether it applies. SimplyCodes may earn a commission. If the evidence is weak, I can go straight to the retailer and skip the coupon hunt.” |
| 2:05–2:30 | Leave the evidence and retailer link visible. Keep the terminal's latest lookup line for Q&A. | “That's our Deal BS Detector. From the same gift guide, I can see who tested an offer, when they tested it, and where to try it. Next we'd put this in a publisher's guide and watch gift buyers decide whether to try an offer or move on.” |

**If the answer changes, change the words.** If the store line is missing, skip it and read the checkout result. If no code offer appears, replace the badge and reveal-link narration with the actual finding: “Here's what SimplyCodes found for Guitar Center.” Show any code-free deal with its checkout-testing caveat, or move directly to **Visit retailer**. A missing test date is worth reading aloud. If the request fails, read the error as shown and point to the retailer link. The **Example data** tab can illustrate the flow, but only a working live call satisfies the judging gate. See the recovery table below.

## Q&A prep (1.5 minutes)

| Likely question | Answer |
|---|---|
| How do you know that call was live? | Answer reuse is off (`LOOKUP_CACHE_SECONDS=0`), so every click calls `axioms_resolve_checkout` on `https://mcp.axioms.ai/mcp/deals`. The card has no **Example data** label, the "Checked" time is now, and the operator metrics show new outbound traffic with no increase in cache reuse. |
| Why no price, and no code? | SimplyCodes deals are reveal-only on our key, so the shopper reveals the code at SimplyCodes. The card makes no claim about what the product costs, so the SimplyCodes answer never becomes a price or a savings total. The only amounts shown anywhere are checkout totals the shopper typed into the buying-options worksheet. |
| Does the code work on this product? | We do not know, and the card says so: the check covers the store, and the shopper confirms at checkout whether the product qualifies. |
| What happens when the provider refuses, or the store isn't found? | The card shows the provider's state as itself: "Store could not be matched.", "SimplyCodes is limiting store checks." or "Store checks require SimplyCodes access." Any other failure shows "The store check is unavailable. You can still visit the retailer." It does not retry a rate-limited call automatically. |
| Why is this a real December problem? | Gift buyers reading a guide meet coupon codes that fail at checkout. We have not run user research; testing with real shoppers is the next step. |
| What did you build today, and what existed before? | The card was imported today from our earlier `productai-commerce` prototype; the organizers allowed pre-event code. Today we imported it, wrote the guides, and added and exercised the live SimplyCodes store check. |
| Is the store check live too? | Yes. On a fresh lookup, the server calls `get_merchant_verification` alongside `axioms_resolve_checkout` for the same merchant. The first supplies the store-level code finding and test date when available. The second supplies the checkout result. If the store record is unavailable, the card can still show the checkout result. |
| What would you do with three weeks? | Put the card in a publisher's gift guide and observe shoppers using it. Can they tell when a code was last tested? Does that evidence help them decide whether to try the offer or continue straight to the retailer? Use what we learn to revise the card. |
| How is the key kept safe? | It lives only in `AXIOMS_API_KEY` on the server, from the pilot host’s secret store. The browser sends only the card ID, and the server never logs or returns the key. |

## If something goes wrong

| What you see | Do this | Does the hard gate still pass? |
|---|---|---|
| "The store check is unavailable. You can still visit the retailer." | If the reconciled allocation covers another cold lookup and shutdown, click once more. An expired provider session is reopened on the next check. | Yes, when the second click answers. |
| The first click is slow | Wait. The deadline is 10 seconds. | Only after a successful answer. |
| "SimplyCodes is limiting store checks." with "Try again in N seconds." | A burst limit (`rate_limited`). Wait the stated seconds and verify budget for another check and shutdown before retrying. | Yes, when the next click answers. |
| "SimplyCodes is limiting store checks." with no wait shown | The daily or promo cap may be exhausted (`rate_capped`). Both reset at 4:00 pm PT. Tell the judges the provider declined the call. | No. |
| "Store could not be matched." | The provider answered `merchant_not_found` for `guitarcenter.com`. Say so: it is an honest state, not a crash. Do not change code after the freeze. | No. The call reached SimplyCodes, but the merchant was unresolved. |
| "Store checks require SimplyCodes access." | `developer_access_required` or another access error: the key is missing or rejected. Check that `AXIOMS_API_KEY` is your Event key (it starts `ax_live_event_`), set in the host secret store. Reconcile usage and allocate a new ceiling before any restart. Behind a proxy, see [provider access](provider-access.md). | Only after a successful check. |
| No network | Move to the example-data tab and say that it is example data. | No. Do not present example data as a live call. |
| The page says **Example data** | You are on the fallback tab or port 43173. Switch to the live tab on the admitted HTTPS origin. | Not until you do. |

Never describe a reused or example answer as live.

## Optional worksheet walkthrough

Use this segment in a separate review or after the judged pitch and Q&A. The worksheet ranks retailer checkout quotes in the browser using the amounts and availability the shopper enters.

1. Prepare two checkout quotes for a new Focusrite Scarlett 2i2 (4th Generation), using the same destination and delivery deadline. Record the seller, check time and total including tax, shipping and required fees. For an offline walkthrough, use the labelled example amounts in the [browser walkthrough](testing-and-validation.md#46-buying-options-worksheet).
2. From the recommendation, choose **Compare buying options**. Enter both quotes. Use **Exact item, available at this price** after confirming the configuration, condition, availability and total. Leave unchecked rows at **Needs confirmation**.
3. Choose **Compare quotes**. Show the lowest confirmed total and, if both quotes qualify, the price difference. If a quote is unconfirmed, point out what evidence is missing.
4. Mark the cheaper seller **Unavailable by my deadline** and point out how the result updates. Restore the original status. If SimplyCodes surfaced a store offer, check the exact cart at checkout and update the quote only after checkout confirms a new total.

## After the demo

1. Follow the [pilot shutdown procedure](milestone-three/pilot-runbook.md#close-and-decide). Close ingress, stop the server and reconcile final usage including shutdown.
2. Stop the fallback: `docker stop publisher-card-fixture`.
3. If the presenting machine is shared, delete `.env`.

## Showing it on other people's devices

Screen sharing from the presenting machine needs no public host. Links to `127.0.0.1` open each guest's own machine, so do not hand them out.

To let guests open the card themselves, run the pilot profile behind a TLS proxy, with a passphrase and a request allowance. From a fresh browser on another network, check that a reviewer can reach the recommendation and **Compare buying options** and return to the card. Check the worksheet with labelled test inputs and reserve live calls for the agreed allowance. See [deployment](deployment.md) and the [pilot field runbook](milestone-three/pilot-runbook.md). Do not publish example data on a public address.
