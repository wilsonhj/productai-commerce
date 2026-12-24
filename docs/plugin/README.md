# Commerce plugin for developers

**Private pilot · 0/8 real-chat combinations verified.** Invited developers can rehearse a comparison offline today. The [scorecard](validation.md#real-chat-scorecard) tracks Claude, ChatGPT, Gemini and Grok on managed and self-hosted deployments. No public endpoint, listing or published SDK is provided.

[Try it offline](#try-it-offline) · [Connect a chat host](hosts.md) · [Prepare callbacks](deployment.md) · [Run the service](#run-the-service) · [Verify a build](validation.md)

## Try it offline

Use a clean checkout of the candidate revision and Node.js 24. From the repository root, install the locked dependencies and run the bundled TypeScript client directly.

```sh
npm ci
node examples/plugin.ts
node --test test/plugin-decision.test.ts test/plugin-sdk.test.ts
```

**Example data.** In a private terminal type `read` once. Expect `awaiting_approval`. The [example](../../examples/plugin.ts) simulates a review path and never opens it. Redirected output omits the path and prompt. No keys, database or provider traffic are needed.

The tests then run a [fixture comparison](../../test/plugin-decision.test.ts). Look for **explicit cost inputs** and **unselected sellout withdraws brief**. A $2,500 local price and ¥300,000 at ¥150 per dollar leave the difference unknown while duty is missing. With all other fees explicitly zero, $20 shipping and a 3% exchange fee, the import estimate is $420 lower. A later sellout withdraws the affected estimate. [Run the browser and service checks](validation.md#offline-verification) to exercise both profiles.

For private files, saved cases and written quotes use the [local stdio engine](../purchase-decisions.md#connect-the-purchase-case-tools) via `npm run engine`. Keep local routes, feedback and files off the public internet. Cloud chats need the separate HTTPS service, including when your team hosts it.

## Follow one decision

A registered chat client uses Streamable HTTP at `/mcp`. The [TypeScript SDK](../../src/plugin/sdk.ts) uses [REST v1](../api.md#commerce-rest-v1). All four operations return the [same versioned fields](openapi.json) with a summary.

| MCP tool | REST POST | SDK | Scope | What the caller does |
|---|---|---|---|---|
| `commerce_preview` | `/v1/previews` | `preview` | `commerce:preview` | Request one product, market and condition. Show the fields, limits and private review link. |
| `commerce_research` | `/v1/research` | `research` | `commerce:read` | Read status and dated evidence using `previewId`. |
| `commerce_compare` | `/v1/comparisons` | `compare` | `commerce:compare` | Save two or three distinct `{runId, optionId}` selections, baseline first. |
| `commerce_brief` | `/v1/briefs` | `brief` | `commerce:read` | Read the current decision, gaps and next check using `comparisonId`. |

**Example data** for the first preview

```json
{
  "item": {"name":"Sony a7 V body only","market":"JP","condition":"new","partNumber":"ILCE-7M5"},
  "sources": {"sellers":true,"rates":true}
}
```

1. Send only structured fields. Omit conversations, URLs, postal details, private quotes, credentials and payment data. A five-digit set or model number passes only with the evidence that [local product discovery](../api.md#product-discovery) asks for, such as `partNumber` holding just that number. The postal checks also read past a few exact product phrases, such as `UK version`, `2024 model` or `16/512 GB`, each only for the check it would otherwise trip. Use a separate preview for a new US body without the Japanese part number.
2. Open the review link in a browser, sign in as the requester and check the client, fields, unavailable sources and maxima. Opening costs no research calls. **Cancel** spends nothing. Only **Approve these checks** starts a run. Unused previews expire within two minutes. Every change, retry or pending claim follow-up needs new consent.
3. Return to the same chat or app and request status. Reading adds no calls. Treat leads, claims and store offers separately from dated seller observations. Keep refusals and unknown stock visible.
4. Select the US listing first for a US baseline. An import estimate requires exactly two seller observations, explicit charges and a dated rate across currencies. Keep missing costs unknown. Check language, warranty and shipping before relying on a comparison. The service never confirms a saving. Orders, payment, checkout, alerts and subscriptions are outside the pilot.

### Read from TypeScript

Import from the checkout. For a supervised integration supply the bare deployment origin, an async callback returning the current Commerce access token for `/v1` and a preview reference from this REST client. This function reads once on user request.

```ts
import { createCommerceClient } from './src/plugin/sdk.ts';

export async function readOnce(origin: URL, token: () => Promise<string>, previewId: string) {
  const client = createCommerceClient(origin, token);
  return client.research({ previewId });
}
```

For the complete handoff, `runExample` in the example accepts a private review prompt and an optional transport double. Request results only when the shopper asks. Never log links, references, tokens or responses. Keep SDK reads and comparisons within the originating grant. A REST client cannot retrieve a chat client's workspace.

## Run the service

**Invited tester.** Get the exact HTTPS endpoint and approved registration from the operator. Follow the [host instructions](hosts.md), then [link your accounts](#link-and-disconnect). An operator must supervise live checks.

**Operator.** Use one build on two isolated installations. Set `COMMERCE_PROFILE=managed` on the operator's service or `COMMERCE_PROFILE=self-hosted` on the team's infrastructure. Each needs a separate reachable HTTPS origin on 443, PostgreSQL 16 database, Vault KV v2 mount, issuer configuration and secrets. Replicas within a deployment share them. Only a [single-member self-host](../configuration.md#provider-settings) can use operator provider credentials.

1. Follow the [required startup settings](../configuration.md#required-startup-settings) and [client registrations](hosts.md#approved-registrations). Start with all five daily limits at zero. Before supervised testing, set positive limits only for approved sources within the agreed budget. Supply secrets in the protected environment. Local dotenv files do not apply.
2. Keep port 3000 private behind the [trusted TLS proxy](../configuration.md#startup-and-operation). Preserve the canonical Host, Origin, cookies, challenges and security headers. Strip untrusted forwarding headers and set `X-Forwarded-Proto` to `https`. Disable request logging and POST retries.
3. Back up PostgreSQL and Vault consistently. With Node 24 and dependencies installed, run the migration once, then start each replica.

```sh
node src/plugin/migrate.ts
node src/plugin/start.ts
```

For containers, build `docker build -f Dockerfile.plugin -t commerce-plugin:pilot .` once. Pin the same tested digest in both environments. Override the image command with `node src/plugin/migrate.ts` for a single job with `COMMERCE_DATABASE_URL`. Run the default command for service replicas. The first startup binds the database to its deployment.

**Rollback.** Migration failure rolls back the transaction. Stop traffic if the candidate fails after migration. Restore the previous matching image and consistent database and Vault backups. Reconcile revocations and allowance debits, discard stale previews and verify access before reopening. Never replay pending calls or edit applied migrations.

### Link and disconnect

Create a preview even if providers are disabled. Open it and choose **Provider settings** (`/settings/providers`). Save your own Perplexity key there and use **Connect Axioms** for separate OAuth when permitted. **Renew Axioms access** appears when the connection has a refresh token that was never sent. Request a fresh preview after changes. The review page says “Daily limit reached” for a source that cannot run again before midnight UTC, and offers no approval when none can run. Review [provider limits and retention](../provider-access.md#private-commerce-plugin) before approval.

Each refresh token gets one renewal attempt. The current access token stays in use until the replacement is published.

| What happened during renewal | What the shopper has afterwards |
|---|---|
| Renewed | A new connection. Request a fresh preview. |
| No connection to the issuer (DNS, refused or connect timeout), HTTP 429 or `invalid_client` | The same connection. **Renew Axioms access** can be tried again. |
| Timeout, reset, server error, unreadable answer, failed secret write or a stopped service | Access until the current token expires, then reconnect. The refresh token is not sent again. |
| `invalid_grant`, or a grant outside the approved scopes | Disconnected and the secret is deleted. Reconnect. |

A disconnect or revocation during renewal wins, and the late token is discarded.

**Upgrading an earlier pilot?** Reconnect existing provider links. The new checks bind permissions separately for each provider. Axioms merchant permissions require an approved host at linking and renewal as well as at dispatch.

Use **Disconnect and clear research** in those settings for each client. This ends the grant and sessions, removes its workspace and schedules deletion of linked secrets. Revoke upstream credentials separately when needed. Disconnect the host too. Assistant chat history follows that host's controls.

## Troubleshooting

| Symptom | Next check |
|---|---|
| Startup fails | The message names a rejected setting when it can, never its value. Check the protected settings, migration history and database binding. Never reuse the other profile's database. |
| HTTP 401 or 403 | Check token expiry, resource, client mapping, invitation and scope. For browser forms, check the original session and the proxy's Origin handling. |
| Review closed or expired | Read the existing status first. If nothing started, request a new preview after correcting the account or provider link. |
| Result unavailable or incomplete | Inspect each source's status and limitations. A refusal or timeout cannot establish stock. Respect rate limits and ask for fresh consent before another check. |
