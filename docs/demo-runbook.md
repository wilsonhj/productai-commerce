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
| House rule: no hallucinated savings | The card never shows a code, a price or a savings total. Every answer names SimplyCodes and keeps its dates. |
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
6. Prepare checkout quotes for a gift buyer who wants a new Focusrite Scarlett 2i2 (4th Generation) by a specific date. Use the same destination and deadline for both sellers. Record the seller, when you checked and the total including tax, shipping and required fees. Use **Exact item, available at this price** only after confirming the configuration, condition, availability and total. Leave unchecked rows at **Needs confirmation**. Label rehearsal amounts as examples and keep them out of the live ranking.

## Rehearse live (about 3:30 pm)

1. In a second terminal:

   ```sh
   LOOKUP_CACHE_SECONDS=0 PORT=43174 DEALS_MODE=live npm start
   ```

   The terminal prints `Listening on http://127.0.0.1:43174 (live)`.
2. Open [`examples/example-guide-live.html`](../examples/example-guide-live.html) from disk and follow its card link, or open http://127.0.0.1:43174/cards/scarlett-2i2 directly.
3. Choose **Check store savings** once. Look for a fresh SimplyCodes answer for Guitar Center. A successful response with zero offers also counts. When merchant verification is available, the result includes a line beginning “Store check by SimplyCodes”. That line is optional.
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
3. Reload the live card (port 43174) to clear the warm-up result. Keep it in front, with the server terminal and a separate **Compare buying options** tab one switch away. Enter the quotes in that worksheet tab before presenting.
4. On stage, follow the script. The click at 0:20 is the live MCP call.

Never present example data or a reused answer as live. The card labels both ("Example data", "Previous answer reused."), and the judges can read the label.

### 2.5-minute script

| Time | Do and say | Rubric |
|---|---|---|
| 0:00–0:20 | Start on the recommendation. “I’m buying a Focusrite Scarlett 2i2 (4th Generation) as a gift for a musician who records vocals and acoustic guitar with separate microphones. I need a new unit before Christmas.” Point to the two preamps, the manufacturer source and **Visit retailer**. | Real Holiday Shopper Utility |
| 0:20–0:45 | Choose **Check store savings** on screen. When the answer appears, read **Savings provider: SimplyCodes** and “Savings checks cover the store. Confirm whether this product qualifies at checkout.” A successful empty answer still shows what was checked. | Live MCP & Technical Craft |
| 0:45–1:10 | Open **About this check**. Show `guitarcenter.com`, the current **Checked** time and the separate evidence date or freshness warning. If there is an offer, point to its test status and SimplyCodes reveal link. If the **Store check by SimplyCodes** line appears, mention the second tool, `get_merchant_verification`. | Trust, Honesty & Evidence |
| 1:10–1:25 | Point to the newest terminal `lookup` line with `"status":200`. The click just called `axioms_resolve_checkout` on `/mcp/deals` with answer reuse off. | Live MCP & Technical Craft |
| 1:25–2:10 | Return to the card, point at **Compare buying options**, then switch to the prepared worksheet tab. Choose **Compare quotes** and show the lowest confirmed total. With two confirmed quotes, show the price difference. Ask “What if the cheaper seller misses my deadline?” Mark that row **Unavailable by my deadline**, show the updated ranking and restore its original status. If a quote is still unconfirmed, show what evidence is missing. | Real Holiday Shopper Utility, Trust, Honesty & Evidence |
| 2:10–2:30 | Give the buyer’s next action. Use the best confirmed quote, or verify the missing one. If there is a store offer, check whether this exact cart qualifies at Guitar Center. Update the quote only when checkout confirms a new total. | Polish & Demo Clarity |

If the stage click itself is refused, read the card's message aloud at 0:20, use it as the honest-fallback beat, and see the table below.

## Q&A prep (1.5 minutes)

| Likely question | Answer |
|---|---|
| How do you know that call was live? | Answer reuse is off (`LOOKUP_CACHE_SECONDS=0`), so every click calls `axioms_resolve_checkout` on `https://mcp.axioms.ai/mcp/deals`. The card has no **Example data** label, the "Checked" time is now, and the server logged the `lookup` line as it happened. |
| Why no price, and no code? | SimplyCodes deals are reveal-only on our key, so the shopper reveals the code at SimplyCodes. The card makes no claim about what the product costs, so it shows no price and no savings total. |
| Does the code work on this product? | We do not know, and the card says so: the check covers the store, and the shopper confirms at checkout whether the product qualifies. |
| Where do the worksheet totals come from? | The shopper enters each seller’s checkout total for the exact model and condition. The worksheet ranks the available, confirmed quotes in the browser. SimplyCodes supplies a store-level lead to check against the actual cart. |
| What happens when the provider refuses, or the store isn't found? | The card shows the provider's state as itself: "Store could not be matched.", "SimplyCodes is limiting store checks." or "Store checks require SimplyCodes access." Any other failure shows "The store check is unavailable. You can still visit the retailer." It does not retry a rate-limited call automatically. |
| Why is this a real December problem? | Gift buyers reading a guide meet coupon codes that fail at checkout. We have not run user research; testing with real shoppers is the next step. |
| What did you build today, and what existed before? | The card was imported today from our earlier `productai-commerce` prototype; the organizers allowed pre-event code. Today we imported it, wrote its guides, and checked it live against the deals server. |
| What would you build with three weeks? | Test the card with real gift shoppers and publishers. Watch whether shoppers can use the worksheet to choose a seller and verify store savings against their checkout total. |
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

## After the demo

1. Stop the live server with Ctrl-C. This ends the provider session.
2. Stop the fallback: `docker stop publisher-card-fixture`.
3. If the presenting machine is shared, delete `.env`.

## Showing it on other people's devices

Screen sharing from the presenting machine needs no public host. Links to `127.0.0.1` open each guest's own machine, so do not hand them out.

To let guests open the card themselves, run the pilot profile behind a TLS proxy, with a passphrase and a request allowance. From a fresh browser on another network, check that a reviewer can reach the recommendation and **Compare buying options** and return to the card. Check the worksheet with labelled test inputs and reserve live calls for the agreed allowance. See [deployment](deployment.md) and the [pilot field runbook](design-record/milestone-three/pilot-runbook.md). Do not publish example data on a public address.
