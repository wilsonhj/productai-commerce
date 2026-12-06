# Demo runbook

For the Holiday Shopping MCP Hackathon on Sunday, December 6, 2026. All times are Pacific. The same steps work for any later demo; only the schedule changes.

## The rules of the room

From the organizer's room screen, photographed at 12:10 pm:

| Rule | What it means here |
|---|---|
| **Code freeze 4:00 pm** | The demonstrated revision is committed and pushed before 4:00 pm. Nothing changes after that. |
| **Live demos from 4:15 pm** | The stage run happens after the provider's daily allowance resets (see below). |
| **Hard gate: one live MCP call in your demo** | The stage click must reach the provider. Example data does not pass. A reused answer does not pass either. |
| Two servers, one key | The card uses the deals server only, `https://mcp.axioms.ai/mcp/deals`. |
| Deals are reveal-only | The card never shows a code. Offers link to SimplyCodes. |
| Exact domain or full brand name | Each card names its store by exact domain (`guitarcenter.com`). |

The hard gate changes one thing about how the card is run on stage: **answer reuse must be off**, so that every click is a provider call. That is `LOOKUP_CACHE_SECONDS=0`.

## Why the timing works

The account allows 50 calls per UTC day, and the day rolls over at 00:00 UTC, which is 4:00 pm Pacific. Rehearsals before 4:00 pm spend the old day's allowance. The stage run after 4:15 pm starts on a fresh one.

A stage run costs about seven requests: five for the first check after the server starts, one for each further check, one when the server stops. See [provider access](provider-access.md) for the counting rule.

## What was verified, and when

On December 6 at 12:14 pm, on the imported revision, with the stage configuration below:

| Check | Result |
|---|---|
| First click after start (opens the provider session) | Live answer in 4.7 seconds |
| Second click (session already open) | Live answer in 1.4 seconds |
| Both answers | "Savings provider: SimplyCodes", one Guitar Center store offer, no **Example data** label |
| Reuse | None: the `cache_reuse` counter stayed at zero |

An earlier run at 11:40 am with reuse on took 7.0 seconds for the first click. The provider deadline is 10 seconds, so a first click on a slow network can fail. Warming the session before going on stage avoids that.

## Set up the presenting machine (by 3:00 pm)

1. Install Node 24 and clone this repository.
2. Install and test:

   ```sh
   npm ci
   npm run check
   npm test
   ```

   Expect 184 tests to pass.
3. Put the operator's own key in `.env` in the project folder. The file is ignored by git.

   ```
   AXIOMS_API_KEY=<your key>
   ```

4. Start the example-data fallback in Docker and leave it running:

   ```sh
   docker build -t productai-publisher-card:fixture .
   docker run -d --name publisher-card-fixture -e PORT=43173 -p 127.0.0.1:43173:43173 productai-publisher-card:fixture
   ```

   Without Docker, the same fallback is `PORT=43173 npm start` in its own terminal.
5. Open `examples/example-guide.html` from disk, follow its card link and choose **Check store savings**. The card says **Example data** and shows two example code offers and one code-free store offer. Keep this tab open.

## Rehearse live (about 3:30 pm)

1. In a second terminal:

   ```sh
   LOOKUP_CACHE_SECONDS=0 PORT=43174 DEALS_MODE=live npm start
   ```

   The terminal prints `Listening on http://127.0.0.1:43174 (live)`.
2. Open `examples/example-guide-live.html` from disk and follow its card link, or open http://127.0.0.1:43174/cards/scarlett-2i2 directly.
3. Choose **Check store savings** once. Expect a SimplyCodes answer for Guitar Center within about seven seconds. A valid empty answer also counts.
4. Check the four signs that the call was live:
   - the page has no **Example data** label;
   - the result says **Savings provider: SimplyCodes**;
   - under **About this check**, the "Checked" time is now;
   - the terminal shows a line like `{"operation":"lookup","durationMs":4657,"state":"offers","status":200}`.
5. Rehearse the three-minute script below on the projector. Check the text is readable from the back of the room.
6. Stop the server with Ctrl-C. Add about seven requests to the ledger.

## Freeze (before 4:00 pm)

1. Commit and push. Write down the commit hash.
2. Make no further change to code, settings or the image.

## Go on stage (after 4:00 pm)

1. After 4:00 pm, start the live server again with the same command as the rehearsal. It starts with an empty session, on the new day's allowance.
2. About five minutes before your slot, click **Check store savings** once. This opens the provider session, so the stage click answers in one or two seconds instead of five to seven. Skip this step if you would rather show the first call cold.
3. Reload the card so the page is clean.
4. On stage, follow the script. The click in the second step is the live MCP call.

### Three-minute script

| Time | Do | The judge sees |
|---|---|---|
| 0:00–0:45 | Open the example guide and follow the 2i2 card link. Point at the claim, its source link and **Visit retailer**. | Where the recommendation came from, and that the ordinary store link needs no check. |
| 0:45–1:45 | Choose **Check store savings** once. Read out the provider line and the scope sentence. Open **About this check** and show the store and the "Checked" time. | A live SimplyCodes answer for the named store, fetched now. It covers the store; it does not promise this product qualifies. No code and no price is shown. |
| 1:45–2:30 | Show the terminal's `lookup` log line. Follow the offer link to SimplyCodes or skip it, and return to the card. | The call happened on this machine a moment ago. The reader stays in control of whether to leave. |
| 2:30–3:00 | Say what is and is not proven: the card works against the live service; reader comprehension and publisher interest are still to be tested. | The difference between technical operation and product evidence. |

Say which parts of the code predate the event if asked. The organizer has confirmed that pre-event code may be used.

## If something goes wrong

| What you see | Do this | Does the hard gate still pass? |
|---|---|---|
| "The store check is unavailable." | Click once more. An expired provider session is reopened on the next check. | Yes, when the second click answers. |
| The first click is slow | Wait. The deadline is 10 seconds. | Yes. |
| "Store checks require SimplyCodes access." | The key is missing or rejected. Check `.env`, restart the server. | Only after a successful check. |
| "SimplyCodes is limiting store checks." | Say so. This is the provider refusing a real call. Wait for the stated delay if one is shown. | The call reached the provider, but there is no answer to show. Tell the judges plainly. |
| No network | Move to the example-data tab and say that it is example data. | No. Do not present example data as a live call. |
| The page says **Example data** | You are on the fallback tab or port 43173. Switch to the live tab on port 43174. | Not until you do. |

Never describe a reused or example answer as live. The card labels both, and the judges can read the label.

## After the demo

1. Stop the live server with Ctrl-C. This ends the provider session.
2. Stop the fallback: `docker stop publisher-card-fixture`.
3. Finish the ledger for both UTC days.
4. If the presenting machine is shared, delete `.env`.

## Showing it on other people's devices

Screen sharing from the presenting machine needs no public host. Links to `127.0.0.1` open each guest's own machine, so do not hand them out.

To let guests open the card themselves, run the pilot profile behind a TLS proxy, with a passphrase and a request allowance. That is a separate exercise with its own preflight: see [deployment](deployment.md) and the [pilot field runbook](design-record/milestone-three/pilot-runbook.md). Do not publish example data on a public address.
