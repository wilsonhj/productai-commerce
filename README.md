# Product.ai commerce prototype

For the December 6 hackathon, start with the [Milestone 3 external pilot spec](docs/milestone-three/plan.md) and [field runbook](docs/milestone-three/pilot-runbook.md). Earlier work is documented in the [Milestone 1 scope](docs/milestone-one/README.md) and [Milestone 2 results](docs/milestone-two/plan.md).

The publisher savings card pairs a sourced product recommendation with a shopper-initiated SimplyCodes store lookup. The local preview uses two clearly labeled example offers. Live mode uses the operator’s approved credential.

## Run the card

Use Node 24. From this directory run:

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000 and choose **Check store savings**. The source and ordinary retailer links also work with JavaScript disabled. Set `PORT` to use another local port or use `npm run dev` for watch mode.

For an approved live session, set `AXIOMS_API_KEY` in the server environment or the ignored local `.env` file. Restart with `DEALS_MODE=live npm start` and check the named store once. Behind an HTTPS proxy, also set `NODE_USE_ENV_PROXY=1`: Node's built-in fetch ignores `HTTPS_PROXY` without it, and the provider then reports an access error. Lookup errors are displayed in live mode. Feedback appears for eligible live offers and requires an explicit shopper observation. The server discards feedback tokens on restart and expires them after 30 minutes. See the [operator preflight and release gates](docs/milestone-one/delivery.md).

### Cards

The server holds a small catalog in `src/cards.ts`. With one card, `/` shows it. With several, `/` lists them and `/cards/<id>` shows one. Each check names its card, and an unknown card gets a 404.

### Answer reuse

`LOOKUP_CACHE_SECONDS` sets how long a store's answer may be reused before the provider is asked again. The default is 900 (15 minutes) and 0 turns reuse off. A numeric provider lifetime can expire an answer sooner, measured from the provider’s generation time. Each card applies its own destination rules to the shared store answer. The value must be a whole number of seconds, 0 or more; any other value stops the server at startup. An empty value counts as unset.

### Counts

`GET /api/metrics` returns how often each card was checked, how often an answer was reused, how many outcomes were recorded and how many links were clicked:

```json
{ "since": "2026-12-05T09:00:00.000Z", "cards": { "scarlett-2i2": { "check": 3, "cache_reuse": 1, "retailer_click": 2 } } }
```

The event names are `check`, `cache_reuse`, `feedback`, `retailer_click`, `offer_click`, `deal_click` and `checkout_click`. The reader reports clicks to `POST /api/events`. Counts live in memory and reset on restart. Nothing about the shopper is stored or logged: no address, cookie, session or user agent.

### Hosted mode

Hosted mode is off by default and this change deploys nothing. To serve the card on a public host name, set both:

- `PUBLIC_HOST`: the host name alone, such as `cards.example.com`, with no scheme, port or path.
- `ACCESS_TOKEN`: a random secret of at least 24 characters, for example from `openssl rand -hex 24`.

With both set, the server listens on `0.0.0.0` and expects a TLS-terminating proxy in front of it. The server itself speaks plain HTTP, so never expose its port directly. The proxy must pass the original `Host` header through. With only one of the two set, a short token or a malformed host, the server refuses to start. With neither set, it runs locally as before.

In hosted mode the server:

- answers only requests for `PUBLIC_HOST`, and accepts API writes only from `https://<PUBLIC_HOST>`;
- marks every cookie `Secure` and sends `Strict-Transport-Security`;
- answers 401 until the browser has opened a page once with `?access=<ACCESS_TOKEN>`, for example `https://cards.example.com/?access=<token>`. That visit sets a 12-hour cookie and redirects to the same page without the token. `/api/metrics` needs the same access; `/health` stays open.

Paste the access link into the address bar. A browser that follows it from another website withholds the new cookie on the redirect and shows "Access required"; choose **Try again** on that page. Access ends after 12 hours or when the server restarts. The server never logs the token, but the proxy in front may log request URLs, so turn off query logging there or treat its logs as secret.

### Docker preview

Build and run the example card with the same port on both sides of the mapping. The app checks the browser’s Host header against the listening port.

```sh
docker build -t productai-commerce:pilot-preview .
docker run -d --name productai-commerce-fixture -e PORT=43173 -p 127.0.0.1:43173:43173 productai-commerce:pilot-preview
```

Open http://127.0.0.1:43173/cards/scarlett-2i2 on the Docker host. The image starts in fixture mode and contains no provider credential. Keep live pilot runs on a single controlled instance because each process has its own allowance, grants and metrics.

**Vercel container preview: team rehearsal only.** With `VERCEL=1` the server runs the same example data and answers only on the deployment's generated hostname (`VERCEL_URL`). It has no access link or passphrase of its own, so its privacy depends on Vercel's Deployment Protection, which puts generated hostnames behind a Vercel login and is on by default for new projects:

- Keep Deployment Protection on. Check it in the project's settings before every deploy.
- Do not attach a production or branch domain. The server refuses requests for any other hostname with 403, by design.
- Do not create a shareable link or a protection bypass for it, and do not send the address to guests. Guests use the pilot host, behind the passphrase.

With protection off, anyone with the address can read the example offers, which breaks the rule that illustrative examples stay offline. The server cannot detect that setting, so this is an operator check.

### Hackathon pilot

Set `PILOT_MODE=1` alongside `PUBLIC_HOST` and `ACCESS_TOKEN` to use passphrase entry at the clean card URL. Give guests the passphrase separately. Configure a distinct `PILOT_OPERATOR_TOKEN` of at least 24 characters. In pilot mode only an operator bearer token can read the metrics. The optional `PILOT_GRANT_LIMIT` defaults to 25 admissions per process.

Start rehearsal with `DEALS_MODE=fixture`. For an approved live run, set `DEALS_MODE=live`, the operator’s server-side `AXIOMS_API_KEY` and `PILOT_REQUEST_LIMIT` from the event allowance ledger. The request limit includes discovery, streams and shutdown traffic. Set `PILOT_FEEDBACK_LIMIT=0` to disable guest outcome reporting. Its default is the smaller of five or the request limit. The operator can read `pilotBudget` on the metrics endpoint in live mode.

The proxy must keep the app port private, terminate TLS, preserve the host, and limit `/pilot/access` requests per source. The [field runbook](docs/milestone-three/pilot-runbook.md) covers the cold-cache external browser preflight, separate stage allowance, evidence and shutdown. Use an [example buying guide](docs/milestone-three/example-guide.html) if an editor has yet to supply a placement.

## Verify

```sh
npm run check
npm test
```

The test suite uses local HTTP and a stubbed MCP transport. See the [release verification](docs/milestone-one/verification.md) for the live acceptance status.

## Research and implementation specs

- [Product decision and comparison](docs/README.md)
- [Truth Graph research and shared architecture](docs/platform/research-and-architecture.md)
- [Publisher savings card](docs/applications/01-publisher-card.md)
- [Gift-budget checker](docs/applications/02-budget-checker.md)
- [Earbud fit adviser](docs/applications/03-fit-adviser.md)
- [Merchant promotion evidence desk](docs/applications/04-promotion-qa.md)
- [Engineering handoff and acceptance cases](docs/platform/delivery-handoff.md)
- [Interface examples](docs/interaction-examples.html). Open the file locally to interact with the examples.

## Review of the supplied materials

Read the [critical review and first integration milestone](docs/critical-review.md) before implementing the specifications. The [original hackathon research](docs/research/hackathon_research.md) and [supplied agent brief](docs/research/supplied-agent-brief.md) are preserved for provenance. The [contributor guide](AGENTS.md) applies to this checkout.
