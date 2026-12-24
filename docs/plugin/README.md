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

**Operator.** Use one build on two isolated installations. Set `COMMERCE_PROFILE=managed` on the operator's service or `COMMERCE_PROFILE=self-hosted` on the team's infrastructure. Each needs a separate stable HTTPS origin on 443, PostgreSQL 16 database, Vault KV v2 mount, issuer configuration and secrets. Replicas within a deployment share them. Use the [callback inventory](deployment.md#check-the-two-mappings) when preparing permanent origins. Keep each deployment record private.

1. Follow the [required startup settings](../configuration.md#required-startup-settings) and [client registrations](hosts.md#approved-registrations). Start with all five daily limits at zero. Before supervised testing, set positive limits only for approved sources within the agreed budget. Supply secrets in the protected environment. Local dotenv files do not apply.
2. Keep port 3000 private behind the [trusted TLS proxy](../configuration.md#startup-and-operation). Preserve the canonical Host, Origin, cookies, challenges and security headers. Strip untrusted forwarding headers and set `X-Forwarded-Proto` to `https`. Disable request logging and POST retries.
3. Back up PostgreSQL and Vault consistently. With Node 24 and dependencies installed, run the migration once, then start each replica.

```sh
node src/plugin/migrate.ts
node src/plugin/start.ts
```

For containers, build `docker build -f Dockerfile.plugin -t commerce-plugin:pilot .` once. Pin the same tested digest in both environments. Override the image command with `node src/plugin/migrate.ts` for a single job with `COMMERCE_DATABASE_URL`. Run the default command for service replicas. The first startup binds the database to its deployment.

**Rollback.** Migration failure rolls back the transaction. Drain traffic if the candidate fails after migration. Restore the previous matching image and consistent database and Vault backups as needed. Reconcile revocations and allowance debits, discard stale previews and verify discovery and fresh consent before reopening. Never replay pending calls or edit applied migrations.

### Prepare Axioms access

**While awaiting approval**, omit all `COMMERCE_AXIOMS_*` settings and operator provider credentials. Keep the `axioms` daily limit at zero. Rehearse with only authorized seller checks, mark Axioms unavailable and repeat affected rows after enabling it.

**After approval**, the operator checks [issuer discovery](https://auth.axioms.ai/.well-known/oauth-authorization-server/api/auth) and [resource metadata](https://mcp.axioms.ai/.well-known/oauth-protected-resource) for the expected issuer, resource, S256 and public client support. Obtain a pre-registered ID or use the advertised registration endpoint for the exact approved Commerce origin plus `/settings/providers/callback`. Use a separate ID for each deployment. On rejection, stop and leave Axioms disabled. Send only the error class and approved redirect to the administrator through an authorized channel. Verify the origin, suffix and client type before retrying.

Apply these [provider settings](../configuration.md#provider-settings) through the protected environment. Replace the placeholder with the assigned ID.

```dotenv
COMMERCE_AXIOMS_ISSUER=https://auth.axioms.ai/api/auth
COMMERCE_AXIOMS_CLIENT_ID=<assigned-per-deployment>
COMMERCE_AXIOMS_TOKEN_AUTH_METHOD=none
COMMERCE_AXIOMS_RESOURCE=https://mcp.axioms.ai
COMMERCE_AXIOMS_SCOPES="fact_checking offline_access"
```

The OAuth resource is the origin. The [claim endpoint](https://developers.axioms.ai/) adds `/mcp`. Omit `COMMERCE_AXIOMS_CLIENT_SECRET` and `COMMERCE_OPERATOR_AXIOMS`. Keep the confidential browser's `COMMERCE_CLIENT_SECRET`. Leave promotions off. Enable individual Perplexity entry with `COMMERCE_PERPLEXITY_ALLOWED=1` only if authorized. Operator provider credentials are restricted to [single-member self-hosts](../configuration.md#provider-settings) and excluded from this pilot.

Confirm the ceiling for each account, including setup, operations and cleanup. In `COMMERCE_DAILY_LIMITS`, enable only approved sources within that ceiling. Increase `COMMERCE_POLICY_REVISION` after a policy change and restart all replicas.

### Link and disconnect

Axioms requires separate consent. Repeat the link for each client that needs access. During a supervised check, verify a real grant and claim separately on each installation. If Axioms is disabled, skip the provider steps and use step 4 to disconnect after the rehearsal.

1. Create a preview even if providers are disabled. Open it and choose **Provider settings** (`/settings/providers`). If permitted, save your own Perplexity key here. Choose **Connect Axioms**, review the provider's consent page (it may be on another site) and check that the callback returns to **Connected**. Never reuse an authorization code.
2. Request a fresh preview after every change. Review [provider limits and retention](../provider-access.md#private-commerce-plugin), then approve one atomic product claim in Commerce. The page says “Daily limit reached” for a source that cannot run again before midnight UTC. Privately check the dated result against the provider response. A pending or inaccessible result leaves coverage unverified. A follow-up needs a new preview and approval. A grade cannot establish inventory.
3. **Renew Axioms access** appears when the connection has a refresh token that was never sent. If it is missing, record renewal as unavailable. Otherwise keep an unused Axioms preview open and choose **Renew Axioms access**.
   - If renewal does not succeed, record which outcome in the table below applies, stop the renewal check and proceed to cleanup.
   - Only after the renewal returns to **Connected**, verify before the original two-minute deadline that the old plan is blocked with zero research requests. An expired preview proves nothing about renewal. Request a fresh preview and confirm Axioms is available. Leave it unapproved.
4. Use **Disconnect and clear research** in those settings for each client. Verify later reads fail, sessions and the workspace are cleared, and the operator confirms eventual deletion of linked secrets. Revoke upstream authorizations separately when needed. Disconnect the host too. Assistant chat history follows that host's controls.

Each refresh token gets one renewal attempt. The current access token stays in use until the replacement is published.

| What happened during renewal | What the shopper has afterwards |
|---|---|
| Renewed | A new connection. Request a fresh preview. |
| No connection to the issuer (DNS, refused or connect timeout), HTTP 429 or `invalid_client` | The same connection. **Renew Axioms access** can be tried again. |
| Timeout, reset, server error, unreadable answer, failed secret write or a stopped service | Access until the current token expires, then reconnect. The refresh token is not sent again. |
| `invalid_grant`, or a grant outside the approved scopes | Disconnected and the secret is deleted. Reconnect. |

A disconnect or revocation during renewal wins, and the late token is discarded.

**Upgrading an earlier pilot?** Reconnect existing provider links. The new checks bind permissions separately for each provider. Axioms merchant permissions require an approved host at linking and renewal as well as at dispatch.

## Troubleshooting

| Symptom | Next check |
|---|---|
| Startup fails | The message names a rejected setting when it can, never its value. Check the protected settings, migration history and database binding. Never reuse the other profile's database. |
| HTTP 401 or 403 | Check token expiry, resource, client mapping, invitation and scope. For browser forms, check the original session and the proxy's Origin handling. |
| “Codes are not shown here” beside a store offer | Expected when the provider answers with the codes themselves, as it does on paid plans. The discount, minimum spend, dates and test result are shown without a link, because a link can contain the code. Look up the store on SimplyCodes. |
| “Do not match this service’s settings” when connecting Axioms | Compare `COMMERCE_AXIOMS_ISSUER` with the issuer in its public metadata, including any trailing slash. Check that it lists the configured token authentication method and S256. |
| Wrong identity, unexpected spend or sensitive logging | Suspend affected traffic, revoke grants and follow incident response. Preserve only approved diagnostics. Replace exposed credentials and require independent isolation and quota checks before reopening. |
| Review closed or expired | Read the existing status first. If nothing started, request a new preview after correcting the account or provider link. |
| Result unavailable or incomplete | Inspect each source's status and limitations. A refusal or timeout cannot establish stock. Respect rate limits and ask for fresh consent before another check. |
