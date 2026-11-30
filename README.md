# Product.ai commerce prototype

This scaffold is the starting point for a shopping client using SimplyCodes Verified Deals. The first planned prototype is a publisher savings card with a sourced recommendation and a shopper-initiated offer lookup.

## Local development

Use Node.js 24 or later. The starter runs with the Node standard library and uses native TypeScript type stripping.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:3000. Use `npm run check` to validate the server syntax and `curl --fail http://127.0.0.1:3000/health` to check the running service. Set `PORT` to use another local port.

The starter serves a landing page and health endpoint. The publisher MVP specification proposes a Next.js UI and a server-side MCP client. That application work belongs in subsequent implementation changes.
