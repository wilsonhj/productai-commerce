# Demo runbook

For the Holiday Shopping MCP Hackathon on Sunday, December 6, 2026. All times are Pacific. The same steps work for any later demo; only the schedule changes.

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

Start the stage server with `LOOKUP_CACHE_SECONDS=0` so the on-screen click fetches a fresh answer. A rehearsal result, reused answer or example cannot satisfy the live requirement.

Scoring (100 points): Real Holiday Shopper Utility 30; Live MCP & Technical Craft 30; Trust, Honesty & Evidence 25; Polish & Demo Clarity 15.

## Why the timing works

The daily call cap and the promo cap both reset at 4:00 pm Pacific (00:00 UTC). Each store check calls `axioms_resolve_checkout`, a checkout call, so it counts toward the promo cap. Rehearsals before 4:00 pm spend the old day's caps. The stage run after 4:15 pm starts on fresh ones.

A stage run costs about nine requests: about six for the first check after the server starts (session setup plus two tool calls), two for each further check, one when the server stops. The store check (`get_merchant_verification`) does not count toward the promo cap, according to the organizers. The provider gives no reading of calls remaining. See [provider access](provider-access.md) for the counting rule.

## What was verified, and when

At 1:25 pm, after the store check line was added, with the stage configuration: one cold check answered in 7.2 seconds with "1 store offer found." and the line "Store check by SimplyCodes: 1 code listed as working · Last tested Dec 5, 2026". The provider's deadline is 10 seconds, so make the warm-up click before your slot; a warm check is much faster.

On December 6 at 12:14 pm, on the imported revision, with the stage configuration below:

| Check | Result |
|---|---|
| First click after start (opens the provider session) | Live answer in 4.7 seconds |
| Second click (session already open) | Live answer in 1.4 seconds |
| Both answers | "Savings provider: SimplyCodes", one Guitar Center store offer, no **Example data** label |
| Reuse | None: the `cache_reuse` counter stayed at zero |

An earlier run at 11:40 am with reuse on took 7.0 seconds for the first click. The provider deadline is 10 seconds, so a first click on a slow network can fail. Warming the session before going on stage avoids that.

Not recorded here: which key those checks used. The rehearsal below is the check with your own Event key.

## Set up the presenting machine (by 3:00 pm)

1. Install Node 24 and clone this repository.
2. Install and test:

   ```sh
   npm ci
   npm run check
   npm test
   ```

   Confirm both checks pass before rehearsal.
3. Create your own Event key. In a browser, sign in at console.axioms.ai/account/keys with the email you registered on Luma, and create an Event key. It starts `ax_live_event_`, is shown only once, works on both servers, and stops working on Monday, December 7 at 11:59 pm PT. Keys are per developer: do not share yours or borrow one.

   Put it in `.env` in the project folder. The file is ignored by git.

   ```
   AXIOMS_API_KEY=<your event key>
   ```

   Or `export AXIOMS_API_KEY=<your event key>` in the shell that starts the live server. Never paste the key into chat, an issue or a commit.
4. Start the example-data fallback in Docker and leave it running:

   ```sh
   docker build -t productai-publisher-card:fixture .
   docker run -d --name publisher-card-fixture -e PORT=43173 -p 127.0.0.1:43173:43173 productai-publisher-card:fixture
   ```

   Without Docker, the same fallback is `PORT=43173 DEALS_MODE=fixture npm start` in its own terminal.
5. Open [`examples/example-guide.html`](../examples/example-guide.html) from disk, follow its card link and choose **Check store savings**. The card says **Example data** and shows two example code offers and one code-free store offer. Keep this tab open.

## Rehearse live (about 3:30 pm)

1. In a second terminal:

   ```sh
   LOOKUP_CACHE_SECONDS=0 PORT=43174 DEALS_MODE=live npm start
   ```

   The terminal prints `Listening on http://127.0.0.1:43174 (live)`.
2. Open [`examples/example-guide-live.html`](../examples/example-guide-live.html) from disk and follow its card link, or open http://127.0.0.1:43174/cards/scarlett-2i2 directly.
3. Choose **Check store savings** once. Expect a SimplyCodes answer for Guitar Center within about seven seconds, with a “Store check by SimplyCodes” line when store evidence is available. A valid empty answer also counts.
4. Check the four signs that the call was live:
   - the page has no **Example data** label;
   - the result says **Savings provider: SimplyCodes**;
   - under **About this check**, the "Checked" time is now;
   - the terminal shows a line like `{"operation":"lookup","durationMs":4657,"state":"offers","status":200}`.
5. Rehearse the 2.5-minute script below on the projector, with a timer. Check the text is readable from the back of the room.
6. Stop the server with Ctrl-C.

## Freeze and submit (before 4:00 pm)

1. Commit and push. Write down the commit hash.
2. Confirm that no `.env` file or key is in the repository.
3. Open the exact URL you plan to submit in a signed-out private window, preferably on another device. Confirm a reviewer can reach the frozen commit and its README. If the repository landing page opens another revision, use a commit permalink if the organizers accept it. If the repository requires sign-in, verify judges have access or use another organizer-accepted link to the demonstrated revision.
4. Submit the verified link to the shared queue by 4:00 pm and confirm the entry points to the frozen revision.
5. Make no further change to code, settings or the image.

## Go on stage (after 4:00 pm)

1. After 4:00 pm, start the live server again with the same command as the rehearsal:

   ```sh
   LOOKUP_CACHE_SECONDS=0 PORT=43174 DEALS_MODE=live npm start
   ```

   It starts with an empty session, on the new day's caps.
2. About five minutes before your slot, click **Check store savings** once. This opens the provider session, so the stage click answers in one or two seconds instead of five to seven. Skip this step if you would rather show the first call cold.
3. Reload the card so the page is clean. Arrange the screen: the live card (port 43174) in front, the server terminal one switch away.
4. On stage, follow the script. Click by 0:20 to start the live lookup.

Never present example data or a reused answer as live. The card labels both ("Example data", "Previous answer reused."), and the judges can read the label.

### Track 2 · Deal BS Detector · 2.5-minute pitch

Start with the Scarlett 2i2 card on screen, on port 43174 with answer reuse off. Rehearse the **Say** column aloud. Leave time for the audience to read the result. Use the finding and dates from the stage click, even if they differ from rehearsal.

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
| How do you know that call was live? | Answer reuse is off (`LOOKUP_CACHE_SECONDS=0`), so every click calls `axioms_resolve_checkout` on `https://mcp.axioms.ai/mcp/deals`. The card has no **Example data** label, the "Checked" time is now, and the server logged the `lookup` line as it happened. |
| Why no price, and no code? | SimplyCodes deals are reveal-only on our key, so the shopper reveals the code at SimplyCodes. The card makes no claim about what the product costs, so the SimplyCodes answer never becomes a price or a savings total. The only amounts shown anywhere are checkout totals the shopper typed into the buying-options worksheet. |
| Does the code work on this product? | We do not know, and the card says so: the check covers the store, and the shopper confirms at checkout whether the product qualifies. |
| What happens when the provider refuses, or the store isn't found? | The card shows the provider's state as itself: "Store could not be matched.", "SimplyCodes is limiting store checks." or "Store checks require SimplyCodes access." Any other failure shows "The store check is unavailable. You can still visit the retailer." It does not retry a rate-limited call automatically. |
| Why is this a real December problem? | Gift buyers reading a guide meet coupon codes that fail at checkout. We have not run user research; testing with real shoppers is the next step. |
| What did you build today, and what existed before? | The card was imported today from our earlier `productai-commerce` prototype; the organizers allowed pre-event code. Today we imported it, wrote the guides, and added and exercised the live SimplyCodes store check. |
| Is the store check live too? | Yes. On a fresh lookup, the server calls `get_merchant_verification` alongside `axioms_resolve_checkout` for the same merchant. The first supplies the store-level code finding and test date when available. The second supplies the checkout result. If the store record is unavailable, the card can still show the checkout result. |
| What would you do with three weeks? | Put the card in a publisher's gift guide and observe shoppers using it. Can they tell when a code was last tested? Does that evidence help them decide whether to try the offer or continue straight to the retailer? Use what we learn to revise the card. |
| How is the key kept safe? | It lives only in `AXIOMS_API_KEY` on the server, from a git-ignored `.env` or the shell. The browser sends only the card ID, and the server never logs or returns the key. |

## If something goes wrong

| What you see | Do this | Does the hard gate still pass? |
|---|---|---|
| "The store check is unavailable. You can still visit the retailer." | Click once more. An expired provider session is reopened on the next check. | Yes, when the second click answers. |
| The first click is slow | Wait. The deadline is 10 seconds. | Only after a successful answer. |
| "SimplyCodes is limiting store checks." with "Try again in N seconds." | A burst limit (`rate_limited`). Wait the stated seconds, then click again. | Yes, when the next click answers. |
| "SimplyCodes is limiting store checks." with no wait shown | The daily or promo cap may be exhausted (`rate_capped`). Both reset at 4:00 pm PT. Tell the judges the provider declined the call. | No. |
| "Store could not be matched." | The provider answered `merchant_not_found` for `guitarcenter.com`. Say so: it is an honest state, not a crash. Do not change code after the freeze. | The call reached SimplyCodes, but with no offers to show. Tell the judges plainly. |
| "Store checks require SimplyCodes access." | `developer_access_required` or another access error: the key is missing or rejected. Check that `AXIOMS_API_KEY` is your Event key (it starts `ax_live_event_`), set in `.env` or exported in the server's shell, then restart the server. Behind a proxy, see [provider access](provider-access.md). | Only after a successful check. |
| No network | Move to the example-data tab and say that it is example data. | No. Do not present example data as a live call. |
| The page says **Example data** | You are on the fallback tab or port 43173. Switch to the live tab on port 43174. | Not until you do. |

Never describe a reused or example answer as live.

## Optional worksheet walkthrough

Use this segment in a separate review or after the judged pitch and Q&A. The worksheet ranks retailer checkout quotes in the browser using the amounts and availability the shopper enters.

1. Prepare two checkout quotes for a new Focusrite Scarlett 2i2 (4th Generation), using the same destination and delivery deadline. Record the seller, check time and total including tax, shipping and required fees. For an offline walkthrough, use the labelled example amounts in the [browser walkthrough](testing-and-validation.md#46-buying-options-worksheet).
2. From the recommendation, choose **Compare buying options**. Enter both quotes. Use **Exact item, available at this price** after confirming the configuration, condition, availability and total. Leave unchecked rows at **Needs confirmation**.
3. Choose **Compare quotes**. Show the lowest confirmed total and, if both quotes qualify, the price difference. If a quote is unconfirmed, point out what evidence is missing.
4. Mark the cheaper seller **Unavailable by my deadline** and point out how the result updates. Restore the original status. If SimplyCodes surfaced a store offer, check the exact cart at checkout and update the quote only after checkout confirms a new total.

## After the demo

1. Stop the live server with Ctrl-C. This ends the provider session.
2. Stop the fallback: `docker stop publisher-card-fixture`.
3. If the presenting machine is shared, delete `.env`.

## Showing it on other people's devices

Screen sharing from the presenting machine needs no public host. Links to `127.0.0.1` open each guest's own machine, so do not hand them out.

To let guests open the card themselves, run the pilot profile behind a TLS proxy, with a passphrase and a request allowance. From a fresh browser on another network, check that a reviewer can reach the recommendation and **Compare buying options** and return to the card. Check the worksheet with labelled test inputs and reserve live calls for the agreed allowance. See [deployment](deployment.md) and the [pilot field runbook](design-record/milestone-three/pilot-runbook.md). Do not publish example data on a public address.
