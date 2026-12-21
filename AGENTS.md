# Contributor guide

This file is for anyone changing the code, including coding agents. The [README](README.md) says how to run the application; the [product rules](docs/product-rules.md) say what it must and must not do.

## Before you change anything

1. Use Node 24. Run `npm ci`.
2. Read the [product rules](docs/product-rules.md). They are short and they are the reason most of the code looks the way it does.
3. Find the route or module you are changing in the [architecture guide](docs/architecture.md).

## While you work

- Keep each change tied to one verifiable shopper action.
- Run `npm run check` and `npm test`, then exercise the affected route by hand. The [validation guide](docs/testing-and-validation.md) has the commands.
- Work in fixture mode. It needs no credential. Tests are offline: they use local HTTP and a stubbed MCP transport, and they must stay that way.
- Never make a live provider call from a test, a script or an unattended agent. Live calls spend a per-account daily cap. Ask the operator to run a live check, or use your own key by hand. See [provider access](docs/provider-access.md).
- Keep secrets, session IDs, codes, code references, link queries and raw provider responses out of logs, commits, test fixtures and chat. Use reserved example domains in fixtures. Only an offline test of a country or private suffix may use an invented host under that suffix. Explain it inline and never contact the host.
- Do not share the operator's API key, and do not ask for it.

## Rules the code must keep

- Prefer a real [photo of the exact product](docs/product-rules.md#product-photos) in the live app. If no approved photo matches, show the product name and specifications. Never substitute mockups, generated product art, SVG drawings or a similar model. Use an actual unit photo for open-box condition.
- Make one merchant lookup on explicit shopper intent. Loading a page makes zero provider calls.
- Use a server-side credential. For the publisher card and worksheet the browser sends only a card ID, or a feedback token and an outcome, or, for research, a card ID with the shopper's research prompt and an optional US ZIP.
- Keep [written quotes](docs/api.md#post-apishortlistquotes) on the local server and in the tab. Send only the fields in the [approved live plan](docs/api.md#shortlist-research) to providers. The optional ZIP belongs only in the US pickup policy search.
- Validate provider responses, including tool-level errors, before showing anything.
- Preserve the provider's order and the original permitted destination.
- Display SimplyCodes attribution, the store-level scope sentence and provider timestamps when available.
- Submit feedback only for a shopper-confirmed outcome bound to the original merchant and the served code reference.
- Keep illustrative examples offline. Fixture data is for local runs, rehearsals and clearly labelled previews, and it always carries the **Example data** label.

## Where things go

- A new setting: `src/server.ts` or `src/pilot.ts`, a startup test, and a row in [configuration](docs/configuration.md).
- A new route or response field: `src/app.ts` or `src/contract.ts`, a test, and [the API reference](docs/api.md).
- A new reader state or wording: `src/reader/client.js` (or `src/reader/compare.js` for worksheet and research states), a test in `test/reader.test.ts`, and the state table in the [validation guide](docs/testing-and-validation.md).
- The local shortlist uses `src/shortlist/` for comparison logic, `src/reader/shortlist.js` for interactions, `test/shortlist-*.test.ts` for regressions and `scripts/validation/fixture.mjs` for [browser journeys](docs/testing-and-validation.md#compare-configurations).
- A new case page state or wording: `src/reader/case.ts`, a test in `test/case-page.test.ts`, and the case page table in the [validation guide](docs/testing-and-validation.md#47-case-pages).
- A new card: `src/cards.ts`. IDs must be unique, and the merchant must be an exact store domain.

Treat the [design record](docs/design-record/README.md) as dated history. Consult the [provider manual](https://developers.axioms.ai/) and test with an approved account before relying on a provider schema or entitlement.
