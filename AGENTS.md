# Contributor guide

For the December 2 build, start with the [milestone-one scope, agent assignments and release criteria](docs/milestone-one/README.md).

Start with the [critical review](docs/critical-review.md) and [engineering handoff](docs/platform/delivery-handoff.md). The [hackathon research](docs/research/hackathon_research.md) includes a tool inventory, source index and proposed test matrix. Use Node 24 and the development commands in the [README](README.md).

Keep each change tied to one verifiable shopper action. Run the syntax check and exercise the affected route. The current server runs locally without credentials.

For the future SimplyCodes integration, use a developer-specific server-side credential and enumerate the tools on the approved deals endpoint. Keep secrets, session IDs and raw responses out of logs and commits. Validate responses including tool-level errors. Preserve provider order and the original permitted destination. Display SimplyCodes attribution, evidence scope and provider timestamps when available. Make one merchant lookup on explicit shopper intent. Submit feedback only for a shopper-confirmed outcome bound to the original merchant and served code reference. Keep illustrative examples offline.

Treat the archived briefs as dated research. Consult the [provider manual](https://developers.axioms.ai/) and test the approved account before relying on schemas or entitlements.
