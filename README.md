# Product.ai commerce prototype

For the December 2 build, start with the [milestone-one scope, agent assignments and release criteria](docs/milestone-one/README.md).

This scaffold is the starting point for a shopping client using SimplyCodes Verified Deals. The first planned prototype is a publisher savings card with a sourced recommendation and a shopper-initiated offer lookup.

## Local development

Use Node.js 24 or later. The starter runs with the Node standard library and uses native TypeScript type stripping.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:3000. Use `npm run check` to validate the server syntax and `curl --fail http://127.0.0.1:3000/health` to check the running service. Set `PORT` to use another local port.

The starter serves a landing page and health endpoint. The publisher MVP specification proposes a Next.js UI and a server-side MCP client. That application work belongs in subsequent implementation changes.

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
