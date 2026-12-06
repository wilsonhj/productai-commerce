# Publisher savings card

A publisher card pairs one sourced product recommendation with a store-savings check the shopper starts. When the reader chooses **Check store savings**, the server makes one SimplyCodes store-level lookup over MCP and shows who supplied the answer, how it was tested and when. The ordinary retailer link stays available throughout.

The card never shows a coupon code or a price. Offers link out to SimplyCodes or the store, and every answer says that it covers the store, not this product.

## Run it

Use Node 24 (see `.nvmrc`). There is no build step: Node runs the TypeScript directly.

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000, pick a card and choose **Check store savings**. This is fixture mode: the page carries an **Example data** label and no provider is contacted. Set `PORT` for another port, or use `npm run dev` to restart on changes.

For a live check, put your own provider key in an ignored `.env` file as `AXIOMS_API_KEY=...`, then:

```sh
DEALS_MODE=live npm start
```

Read [provider access](docs/provider-access.md) first. The key is personal, and each account has a daily call cap.

## Check it

```sh
npm run check   # type check, and a syntax check of the browser script
npm test        # 197 tests, offline, about five seconds
```

With a fixture server running, `scripts/validate-fixture.sh` exercises the HTTP routes with curl. The [testing and validation guide](docs/testing-and-validation.md) has the full procedures, including the hosted, pilot and live profiles.

## Ways to run it

| Profile | Turned on by | Who can open it | Data |
|---|---|---|---|
| Local | nothing (the default) | this machine only | fixture or live |
| Docker preview | the `Dockerfile` | the Docker host only | fixture only |
| Hosted | `PUBLIC_HOST` and `ACCESS_TOKEN` | anyone with the access link | fixture or live |
| Pilot | `PILOT_MODE=1` on top of hosted | guests with the passphrase, up to a grant limit | fixture, or live within a request allowance |
| Vercel container preview | `VERCEL=1` (set by the platform) | whoever the platform admits | fixture only |

Settings for each are in [configuration](docs/configuration.md); step-by-step instructions are in [deployment](docs/deployment.md).

On any recommendation, choose **Compare buying options** to compare retailer checkout totals and optional protection for that product. The worksheet uses prices you enter and runs entirely in your browser.

## Documentation

| Read this | When you want to |
|---|---|
| [Purchase-decision skill](docs/purchase-decisions.md) | Compare exact configurations, local inventory, checkout totals and optional protection across sellers. |
| [Demo runbook](docs/demo-runbook.md) | Present the card: schedule, setup, three-minute script and fallbacks. |
| [Testing and validation](docs/testing-and-validation.md) | Run the tests, validate a build by hand, or sign off a release. |
| [Architecture](docs/architecture.md) | Understand the modules, the request lifecycle and the access profiles. |
| [API reference](docs/api.md) | Call a route, or read a response field by field. |
| [Configuration](docs/configuration.md) | Look up a setting, its default and its startup error. |
| [Deployment](docs/deployment.md) | Run it locally, in Docker, behind a TLS proxy or as a pilot. |
| [Product rules](docs/product-rules.md) | Check what the card must and must not do before changing it. |
| [Provider access](docs/provider-access.md) | Get a key, keep it safe and count calls against the allowance. |
| [Design record](docs/design-record/README.md) | See the dated plans and decisions behind the current design. |

Contributors and coding agents should also read [AGENTS.md](AGENTS.md).

## Layout

```
src/server.ts          reads settings, wires the pieces, listens
src/app.ts             HTTP routes, access gates, origin and host checks
src/pilot.ts           pilot settings and their startup rules
src/cards.ts           the card catalog
src/contract.ts        shared types and the provider error type
src/feedback.ts        outcome tokens and receipts
src/metrics.ts         per-card event counts
src/deals/fixture.ts   example data
src/deals/live.ts      the SimplyCodes MCP client
src/deals/result.ts    validates and maps provider answers
src/deals/cache.ts     answer reuse
src/deals/budget.ts    the pilot request allowance
src/reader/            the page, its stylesheet and the browser script
test/                  node:test suites and fixtures
scripts/               validation helpers
examples/              an example buying guide that links to a local card
docs/                  the guides listed above
```

## Status

Imported on December 6, 2026 from the `productai-commerce` prototype at revision `d02c0c4`. At that revision the test suite passes on Node 24, the fixture flow was exercised in a browser, and a live store check returned a SimplyCodes answer for the catalog's store. The Docker image was built by a container host but has not been run by the importer; see the validation guide for what was and was not run.
