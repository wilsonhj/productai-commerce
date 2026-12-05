# Product.ai commerce prototype

For the December 2 build, start with the [milestone-one scope, agent assignments and release criteria](docs/milestone-one/README.md).

The publisher savings card pairs a sourced product recommendation with a shopper-initiated SimplyCodes store lookup. The local preview uses two clearly labeled example offers. Live mode uses the operator’s approved credential.

## Run the card

Use Node 24. From this directory run:

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000 and choose **Check store savings**. The source and ordinary retailer links also work with JavaScript disabled. Set `PORT` to use another local port or use `npm run dev` for watch mode.

For an approved live session, set `AXIOMS_API_KEY` in the server environment or the ignored local `.env` file. Restart with `DEALS_MODE=live npm start` and check the named store once. Behind an HTTPS proxy, also set `NODE_USE_ENV_PROXY=1`: Node's built-in fetch ignores `HTTPS_PROXY` without it, and the provider then reports an access error. Lookup errors are displayed in live mode. Feedback appears for eligible live offers and requires an explicit shopper observation. The server discards feedback tokens on restart and expires them after 30 minutes. See the [operator preflight and release gates](docs/milestone-one/delivery.md).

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
