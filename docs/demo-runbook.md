# Demo runbook

For the Holiday Shopping MCP Hackathon on Sunday, December 6, 2026. All times are Pacific. The same steps work for any later demo; only the schedule changes.

## The schedule and the rules of the room

From the organizers' sheets:

| Time or rule | What it means here |
|---|---|
| **4:00 pm: code freeze, and submit your demo link to the shared queue** | The demonstrated revision is committed and pushed, and the repository link is in the queue, before 4:00 pm. Nothing changes after that. |
| **4:15 pm: live demos** | 2.5 minutes live, then 1.5 minutes of questions. Make the payoff land fast. |
| **5:45 pm: awards** | |
| **Hard gate: one live, working call on screen** | The stage click must reach `https://mcp.axioms.ai/mcp/deals` and get an answer. Example data does not pass. A reused answer does not pass either. |
| House rule: no hallucinated savings | The card never shows a code, a price or a savings total. Every answer names SimplyCodes and keeps its dates. |
| Keys are per developer | Each presenter uses their own Event key. Do not share one. |

The hard gate changes one thing about how the card is run on stage: **answer reuse must be off**, so that every click is a provider call. That is `LOOKUP_CACHE_SECONDS=0`.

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

   Expect 197 tests to pass.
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

   Without Docker, the same fallback is `PORT=43173 npm start` in its own terminal.
5. Open [`examples/example-guide.html`](../examples/example-guide.html) from disk, follow its card link and choose **Check store savings**. The card says **Example data** and shows two example code offers and one code-free store offer. Keep this tab open.

## Rehearse live (about 3:30 pm)

1. In a second terminal:

   ```sh
   LOOKUP_CACHE_SECONDS=0 PORT=43174 DEALS_MODE=live npm start
   ```

   The terminal prints `Listening on http://127.0.0.1:43174 (live)`.
2. Open [`examples/example-guide-live.html`](../examples/example-guide-live.html) from disk and follow its card link, or open http://127.0.0.1:43174/cards/scarlett-2i2 directly.
3. Choose **Check store savings** once. Expect a SimplyCodes answer for Guitar Center within about seven seconds, including a line that starts "Store check by SimplyCodes:". A valid empty answer also counts.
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
3. Open https://github.com/wilsonhj/productai-publisher-card in a private browser window. Confirm it opens without signing in and shows the frozen commit.
4. Submit that link to the shared queue before 4:00 pm.
5. Make no further change to code, settings or the image.

## Go on stage (after 4:00 pm)

1. After 4:00 pm, start the live server again with the same command as the rehearsal:

   ```sh
   LOOKUP_CACHE_SECONDS=0 PORT=43174 DEALS_MODE=live npm start
   ```

   It starts with an empty session, on the new day's caps.
2. About five minutes before your slot, click **Check store savings** once. This opens the provider session, so the stage click answers in one or two seconds instead of five to seven. Skip this step if you would rather show the first call cold.
3. Reload the card so the page is clean. Arrange the screen: the live card (port 43174) in front, the server terminal one switch away.
4. On stage, follow the script. The click at 0:20 is the live MCP call.

Never present example data or a reused answer as live. The card labels both ("Example data", "Previous answer reused."), and the judges can read the label.

### 2.5-minute script

The base script runs 2:15. The optional beat adds 15 seconds, to 2:30. If you are running long, cut beat 7 to its first sentence.

| Time | With the optional beat | Do and say | Rubric |
|---|---|---|---|
| 0:00–0:10 | 0:00–0:10 | Card already on screen. Say exactly: "This is for someone buying a Focusrite Scarlett 2i2 as a Christmas gift for a musician: they are reading a buying guide, and before they pay, they want to know whether any code actually works at Guitar Center, without trying fake codes from the internet." | Real Holiday Shopper Utility |
| 0:10–0:20 | 0:10–0:20 | Point at the recommendation, its source link and **Visit retailer** ("this link always works"). Click **Check store savings** by 0:20. | Live MCP & Technical Craft |
| 0:20–0:35 | 0:20–0:35 | The answer appears. Read **Savings provider: SimplyCodes** and the sentence "Savings checks cover the store. Confirm whether this product qualifies at checkout." Say it is a store-level answer, not a promise about this product. | Trust, Honesty & Evidence |
| — | 0:35–0:50 | **[Shipped; cut this beat first if running long.]** Point at the line under the scope sentence, for example "Store check by SimplyCodes: 1 code listed as working · Last tested Dec 5, 2026", and read it. Say it is a SimplyCodes store check for Guitar Center from `get_merchant_verification`, a second live tool call: step 5, "Where to buy", which feeds step 7, checkout. | Live MCP & Technical Craft; Real Holiday Shopper Utility |
| 0:35–0:55 | 0:50–1:10 | Point at the first offer: its badge ("Last test worked" or "Mixed or uncertain test results") and its test date. Point at **Get code at SimplyCodes**: the code is revealed at SimplyCodes, never on the card, and there is no price. Read "SimplyCodes may earn a commission." This is the handoff from deals (step 6) to checkout (step 7). | Trust, Honesty & Evidence; Real Holiday Shopper Utility |
| 0:55–1:20 | 1:10–1:35 | Open **About this check**. Show the store, the source (SimplyCodes), the evidence date, the "Checked" time (now) and the provider's proof capsule text. | Trust, Honesty & Evidence |
| 1:20–1:40 | 1:35–1:55 | Switch to the terminal. Point at the newest `lookup` line: its duration and `"status":200`. Say answer reuse is off, so this line is the call that just happened. | Live MCP & Technical Craft |
| 1:40–2:05 | 1:55–2:20 | Honest fallback. Say: when SimplyCodes cannot answer, the card says so: "Store could not be matched.", "SimplyCodes is limiting store checks." or "The store check is unavailable. You can still visit the retailer." It never invents a saving and never shows a price, and **Visit retailer** still works. | Trust, Honesty & Evidence |
| 2:05–2:15 | 2:20–2:30 | Say exactly: "Next, we want to test this card with real gift shoppers and publishers, because today we have shown that it works against the live service, not yet that shoppers rely on it." | Polish & Demo Clarity |

If the stage click itself is refused, read the card's message aloud at 0:20, use it as the honest-fallback beat, and see the table below.

## Q&A prep (1.5 minutes)

| Likely question | Answer |
|---|---|
| How do you know that call was live? | Answer reuse is off (`LOOKUP_CACHE_SECONDS=0`), so every click calls `axioms_resolve_checkout` on `https://mcp.axioms.ai/mcp/deals`. The card has no **Example data** label, the "Checked" time is now, and the server logged the `lookup` line as it happened. |
| Why no price, and no code? | SimplyCodes deals are reveal-only on our key, so the shopper reveals the code at SimplyCodes. The card makes no claim about what the product costs, so it shows no price and no savings total. |
| Does the code work on this product? | We do not know, and the card says so: the check covers the store, and the shopper confirms at checkout whether the product qualifies. |
| What happens when the provider refuses, or the store isn't found? | The card shows the provider's state as itself: "Store could not be matched.", "SimplyCodes is limiting store checks." or "Store checks require SimplyCodes access." Any other failure shows "The store check is unavailable. You can still visit the retailer." It does not retry a rate-limited call automatically. |
| Why is this a real December problem? | Gift buyers reading a guide meet coupon codes that fail at checkout. We have not run user research; testing with real shoppers is the next step. |
| What did you build today, and what existed before? | The card was imported today from our earlier `productai-commerce` prototype; the organizers allowed pre-event code. Today we imported it, wrote its guides, and checked it live against the deals server. |
| What would you build with three weeks? | Test the card with real gift shoppers and publishers, and add a SimplyCodes store check (`get_merchant_verification`) so the card can also say whether the store is a safe place to buy. |
| How is the key kept safe? | It lives only in `AXIOMS_API_KEY` on the server, from a git-ignored `.env` or the shell. The browser sends only the card ID, and the server never logs or returns the key. |

## If something goes wrong

| What you see | Do this | Does the hard gate still pass? |
|---|---|---|
| "The store check is unavailable. You can still visit the retailer." | Click once more. An expired provider session is reopened on the next check. | Yes, when the second click answers. |
| The first click is slow | Wait. The deadline is 10 seconds. | Yes. |
| "SimplyCodes is limiting store checks." with "Try again in N seconds." | A burst limit (`rate_limited`). Wait the stated seconds, then click again. | Yes, when the next click answers. |
| "SimplyCodes is limiting store checks." with no wait shown | Probably the daily or promo cap (`rate_capped`). Both reset at 4:00 pm PT, so after 4:00 pm this means the key has been used heavily since then. Say so plainly: the provider refused a real call. | Probably not: the gate asks for a working call. Tell the judges plainly. |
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

To let guests open the card themselves, run the pilot profile behind a TLS proxy, with a passphrase and a request allowance. That is a separate exercise with its own preflight: see [deployment](deployment.md) and the [pilot field runbook](design-record/milestone-three/pilot-runbook.md). Do not publish example data on a public address.
