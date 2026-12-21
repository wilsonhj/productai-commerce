# Hybrid Commerce Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a shopper in Claude, ChatGPT, Gemini or Grok make a source-backed buying decision through a single Product.ai plugin running on either a managed or a self-hosted endpoint.

**Architecture:** A separate HTTPS service exposes four operations over Streamable HTTP MCP and versioned REST. A TypeScript client uses REST. Both deployments run one artifact with a PostgreSQL consent ledger shared by replicas within a deployment, an external identity provider and separately authorized evidence providers.

**Tech Stack:** Node 24, strict TypeScript, Node test runner, existing MCP SDK, Zod 4, pg, openid-client, PostgreSQL 16, operator-managed Vault KV v2, Docker and existing Playwright fixture tooling.

**Spec:** [Approved hybrid design at 3bf3818](../specs/2026-12-21-hybrid-commerce-plugin-design.md) · [Independent pilot and scorecard](2026-12-21-hybrid-commerce-pilot.md)

## Global Constraints

- Private Product.ai developer pilot. Keep local stdio, saved cases, quotes, files, feedback and existing web routes local. No orders, payments, alerts, subscriptions, public listing or package publication.
- Both HTTPS profiles expose `/mcp` and `/v1` with identical semantics. Bind every read, review, write and cache to organization, user and authorized client. Enforce scoped, short-lived, revocable OAuth access.
- Each developer links Axioms separately and supplies Perplexity access in protected settings. Only a pinned single-operator self-host may use server environment credentials. Never pool keys or forward Commerce tokens.
- One product, market and condition per preview, with one optional variant and one optional part number. Reject raw chats, URLs, postal details, private quotes and payment data. Never change a requested market. Live data only in the pilot.
- Two-minute unused preview, single use across replicas. Only a deliberate signed-in browser confirmation can spend. Bind the exact fields, sources, scopes and maxima. Changes, retries and claim follow-ups require fresh consent.
- At most one Perplexity search, one GET per named approved seller page, one Axioms guidance, claim or follow-up operation, one permitted merchant lookup, one separately listed optional verification and one ECB request per preview. Bound setup, discovery and cleanup separately. Unknown remaining allowance stays unknown.
- A 30-minute workspace holds opaque references and normalized evidence. Purge on expiry or disconnect. Record only aggregate latency, counts and error classes. Keep secrets, codes, URL queries, raw responses and identities out of telemetry and public artifacts.
- Compare two or three distinct selections, first as baseline. Import estimates require exactly two seller observations. Use integer hundredths and whole yen, a dated rate and explicit charges. No remote confirmed saving.
- Search leads, claims, seller observations and store offers have separate meanings. Preserve dates, limitations and provenance. Disable promotions on Gemini and everywhere lacking permission. No ads, sponsored ranking, affiliate guide links or third-party checkout.
- Use Product.ai typography and approved real photos of the exact item, actual unit for open-box. Fall back to name and specifications. Follow [repository rules](../../../AGENTS.md) and [product rules](../../product-rules.md).
- Keep CI offline with labelled **Example data** and reserved domains. Live checks require a supervising operator. Claim full compatibility only after **eight of eight** real chat and hosting combinations pass.

## Review Focus

1. A double click reaches two replicas and one times out after dispatch. Only one call may leave the service, even after restart (P02, P09).
2. A copied review link or changed client, privilege or provider connection must never authorize the old plan (P03, P07, P08).
3. A newer unselected observation invalidates an earlier recommendation even when the shopper only asks for the brief again (P06).
4. A model submits postal fragments across product fields or a disguised URL in a claim. No provider receives them (P01, P05).
5. A text-only host must receive the same dates, uncertainty and missing fees as the SDK, including when a seller blocks access (P10, P12).

---

## Parallel delivery

P01–P13 are proposed PRs. The coordinator checks the current upstream head against `0f9be38`, carries the approved design and these two documents in P01, and starts each worker in a clean worktree off its prerequisites. Use `plugin/p01-contract` through `plugin/p13-guide` following the slugs below. Keep the user's existing checkouts untouched. Each row owns its files until it lands.

| PR and branch suffix | Owner | Requires | Boundary and reviewable outcome |
| --- | --- | --- | --- |
| P01 `contract` | A | design | `contract.ts`, `ports.ts` and lockfile freeze the four operations |
| P02 `ledger` | B | P01 | `store.ts` and migration own approval, expiry and dispatch |
| P03 `access` | C | P01 | `identity.ts` and `sessions.ts` own Commerce authorization |
| P04 `research` | D | P01 | `discovery.ts` and `market.ts` own lead, seller and rate evidence |
| P05 `claims` | E | P01 | `claims.ts` and authorized store checks |
| P06 `decision` | F | P01 | `decision.ts` and `costs.ts` own comparison and brief |
| P07 `linking` | C | P02, P03 | `links.ts` and `vault.ts` own individual provider accounts |
| P08 `review` | G | P01 | `review.ts` owns browser consent using injected sessions |
| P09 `runs` | B | P01 | `runs.ts` coordinates injected ports, no concrete imports |
| P10 `mcp` | H | P01 | `mcp.ts` owns Streamable HTTP |
| P11 `sdk` | I | P01 | `rest.ts`, `sdk.ts` and OpenAPI own developer access |
| P12 `service` | A | P02–P11 | composition, container and two-profile parity |
| P13 `guide` | G | P12 | tested onboarding and pilot handoff |

**Scheduling.** Up to 15 subagent roles across the implementation, with three active workers plus the coordinator in this environment. Use A–I for implementation, J for independent privacy and authorization review, K for independent behavior and parity review, L–O for Claude, ChatGPT, Gemini and Grok respectively. Keep authors out of their own approvals. Start B, C and D after P01. Start P07 when B and C land. Fill available slots with P05, P06 and P08–P11 using P01 doubles. Prepare host checklists concurrently. P12 is the first deployable cut. Run the supervised pilot against the final candidate after P13. Open sibling PRs against the agreed contract base. Retarget each to main once its prerequisites land. J and K review each proposed merge, then repeat their checks on the combined candidate. Assign every failure to its owning PR for repair and independent retest.

**Per PR.** Read both linked documents. Use Node 24 and `npm ci`. Each green step includes `npm run check && npm test` and a manual fixture exercise of the affected route once mounted. Keep type definitions in `src`, use erasable TypeScript and import local `.ts` files explicitly. Stage only the named files, check `git diff --cached --check`, scan with `gitleaks git --staged --redact=100 --no-banner` and use GitHub noreply for commits. Require a clean diff, independent spec and code review, and green checks against the integrated head before advancing a dependency. Route schema changes through A with a new contract test. Never resolve a conflict by discarding a regression.

## Shared contract for parallel workers

All new module names below are under `src/plugin/` unless qualified. P01 owns the types. Tests pass small local doubles to the ports. A transport receives only `PluginApi` and a verified actor.

| MCP | REST POST | SDK | Input → output |
| --- | --- | --- | --- |
| `commerce_preview` | `/v1/previews` | `preview` | `PreviewInput → Preview` with outbound fields, per-source availability and caps, preview ID, review URL and expiry |
| `commerce_research` | `/v1/research` | `research` | `{previewId} → Research` with state, run ID once started, source results and stable option IDs |
| `commerce_compare` | `/v1/comparisons` | `compare` | `{selections: Ref[], estimate?: EstimateInput} → Comparison` with comparison ID, baseline, exclusions and evidence |
| `commerce_brief` | `/v1/briefs` | `brief` | `{comparisonId} → Brief` with current decision, reasons, top unknown, sources and next step |

`Ref = {runId: string, optionId: string}`. Each `PluginApi` method takes `(actor: Actor, input: Input)` and returns `Promise<Output>` using its row. Every output carries `version: 1` and `summary`. Comparisons and briefs include `decision: 'review' | 'incomplete' | 'unavailable'` and `reasons`. Map typed errors consistently across transports. Never accept an actor, provider credential or authorization flag in a tool input.

Use `Operation = 'preview' | 'research' | 'compare' | 'brief'`. Map preview to `commerce:preview`, compare to `commerce:compare` and both reads to `commerce:read`. In `ports.ts` define `OperationSpec` with unique key, provider, action, frozen outbound fields and cap, `SourceResult` with key, status, observed time, evidence and limitations, and `Workspace` with owned runs, saved comparison inputs and fixed expiry. `Decision` is the comparison before assigning an ID. `AuthorizedIO.fetch` is a guarded `typeof fetch`, with credentials scoped to the chosen provider. Keep projections and test doubles independent of PostgreSQL and identity libraries.

### Task 1 · P01 · Freeze schemas and ports

**Files** · Create `src/plugin/contract.ts`, `src/plugin/ports.ts` and `test/plugin-contract.test.ts`. Modify `package.json`, `package-lock.json` and `src/contract.ts` (type-only reference to the independent remote contract).

**Interfaces** · `parseInput<K extends Operation>(op: K, raw: unknown): Inputs[K]` and `parseOutput<K extends Operation>(op: K, raw: unknown): Outputs[K]` in `contract.ts`. Export `PluginApi`, `PluginError` and the input/output schema registry. In `ports.ts` define `Actor` (tenant, subject, registered client, host, scopes, grant version), `Clock = () => number`, `Plan` (immutable operations, versioned grants and policy, usage limits, expiry), `Workspace`, `Evidence` and the named ports specified in P02–P11. Use a minimal typed fake per consumer.

- [ ] Write `strict product input`. Assert `assert.throws(() => parseInput('preview', splitPostal))`, likewise for full-width postal digits, arbitrary URLs, payment text, chat, additional keys and private quotes. Assert `assert.equal(valid.item.partNumber, 'MGDN4LL/A')`. Reject one or four selections, duplicates, malformed IDs and three-way imports.
- [ ] Run `node --test test/plugin-contract.test.ts`. Expect missing schema export.
- [ ] Run `npm install --save-exact zod@4 pg openid-client && npm install --save-dev --save-exact @types/pg` and review the lockfile. Keep the existing MCP SDK.
- [ ] Build strict schemas, using `parseDiscoveryItem` on the normalized product subset. `PreviewInput` contains `item`, optional enumerated guide criteria and `sources` (search, approved sellers, one typed truth choice, optional exact merchant with verification flag, rates). Derive currency from market. Limit the composed search to 200 characters. Construct the atomic claim on the server from vetted product and attribute fields. Validate across field boundaries before projecting any source input. Generate JSON Schema from the same wire definitions.
- [ ] Define `Evidence` with source kind, permitted destination, observed time, match, condition, stock, nullable price in hundredths, currency including JPY, amount basis, limitations and next check. Keep internal identifiers and credentials out of public projections. Test `assert.equal(JSON.stringify(output).includes(privateMarker), false)`.
- [ ] Run `node --test test/plugin-contract.test.ts`. Expect valid round trips and all negative cases passing.
- [ ] Commit `git add -- src/plugin/contract.ts src/plugin/ports.ts src/contract.ts package.json package-lock.json test/plugin-contract.test.ts && git commit -m "Define Commerce v1 operations and execution boundaries"`. Include the earlier design and plan commits in this branch.

### Task 2 · P02 · Make consent durable

**Files** · Create `src/plugin/store.ts`, `src/plugin/sql/001-workspace.sql`, `test/plugin-store.test.ts`, `scripts/validation/plugin-postgres.mjs` and `.github/workflows/plugin-postgres.yml`.

**Interfaces** · `createStore(pool: Pool, now: Clock): Store`. Define async `owner(tenant, subject, previewId) → Actor`, `put(actor, plan) → Preview`, `inspect(actor, previewId) → Plan`, `activate(actor, previewId, version) → Activation`, `cancel(actor, previewId) → void`, `reserve(actor, runId, operationKey, debit) → boolean`, `finish(actor, runId, result) → void`, `status(actor, previewId) → Research`, `workspace(actor) → Workspace`, `save(actor, comparison) → void` and `disconnect(actor) → void`. `Activation` identifies the single winning transaction and its run. Use database time in production.

- [ ] Write `two instances, one approval` with two pools against one loopback database. Assert `assert.equal(winners.length, 1)`, `assert.equal(reservations.filter(Boolean).length, 1)`, rejection at `120_000` ms and no read after `1_800_000` ms. Race cancellation, revocation, late finish, malformed foreign IDs and comparison writes.
- [ ] Run `node --test test/plugin-store.test.ts`. Expect missing store.
- [ ] Implement tenant, subject, client and grant predicates for every query. Lock the preview, verify current versions, atomically consume and create the run. Commit a unique reservation before outbound I/O. Invoke `debit(tx: PoolClient): Promise<boolean>` from P09 inside that transaction. Roll back the reservation on denial. Use a fake debit in P02. Never retry ambiguous attempts. Store normalized results once. Use a fixed workspace ending 30 minutes after first activation, bounded by earlier revocation. A comparison cannot extend any contributing lifetime.
- [ ] Implement logical expiry on access and physical deletion on disconnect and scheduled sweep. Expired reads return a safe state or generic absence after purge. Guard late writes with the active grant generation. Keep non-identifying counters separate.
- [ ] Run `node --test test/plugin-store.test.ts` and `node --test scripts/validation/plugin-postgres.mjs` against disposable loopback PostgreSQL 16 in CI. Refuse remote test databases. Require two real connections, restart and purge checks with zero skipped tests.
- [ ] Commit `git add -- src/plugin/store.ts src/plugin/sql/001-workspace.sql test/plugin-store.test.ts scripts/validation/plugin-postgres.mjs .github/workflows/plugin-postgres.yml && git commit -m "Consume approvals once across Commerce replicas"`.

### Task 3 · P03 · Authenticate the client and the reviewer

**Files** · Create `src/plugin/identity.ts`, `src/plugin/sessions.ts`, `src/plugin/sql/002-sessions.sql` and `test/plugin-identity.test.ts`.

**Interfaces** · `createIdentity(config: IdentityConfig, pool: Pool): Identity` exposes `authenticate(request: Request): Promise<Actor>`, `metadata(request: Request): Response` and `active(actor: Actor): Promise<boolean>`. `createSessions(identity: Identity, pool: Pool, owner: ReviewOwner): Sessions` exposes `signIn(request)`, `callback(request)` and `reviewer(request, previewId): Promise<Actor>`. Sign-in and callback return `Promise<Response>`. Inject `ReviewOwner(tenant: string, subject: string, previewId: string): Promise<Actor>` from the store at composition. Reject unowned IDs before returning any client details.

- [ ] Write `wrong resource or client`. Assert `assert.equal(challenge.status, 401)`, `assert.match(challenge.headers.get('www-authenticate'), /resource_metadata/)` and `assert.equal(denied.status, 403)` on missing scope. Reject wrong issuer, audience, forged client name, replayed state, stale grants and copied links across accounts.
- [ ] Run `node --test test/plugin-identity.test.ts`. Expect missing identity module.
- [ ] Use the operator's authorization server for authorization code, S256 PKCE, registered redirects, short-lived grants and revocation. Validate issuer, resource audience, expiry, client binding, tenant membership and `commerce:preview`, `commerce:read` or `commerce:compare` per operation. Use introspection and local grant versions for revocation. Publish protected resource metadata and challenges for actual resources per [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization).
- [ ] Bind a separate browser OIDC session to the same tenant and subject. Recover the originating authorized client and scope from the server-side pending record. Validate state, nonce and return path. Rotate secure HttpOnly SameSite cookies. Check grants again before dispatch. Only verified registrations select host privileges.
- [ ] Run `node --test test/plugin-identity.test.ts` against a loopback issuer. Expect zero accepted cross-account or cross-client requests.
- [ ] Commit `git add -- src/plugin/identity.ts src/plugin/sessions.ts src/plugin/sql/002-sessions.sql test/plugin-identity.test.ts && git commit -m "Bind Commerce requests and reviews to active grants"`.

### Task 4 · P04 · Retrieve market evidence

**Files** · Modify `src/discovery.ts`. Create `src/plugin/market.ts` and `test/plugin-market.test.ts`.

**Interfaces** · Export the pure `plan` and `displayLead` helpers from discovery. `createMarket(now: Clock): Market` supplies `plan(input: PreviewInput): OperationSpec[]` and `read(plan: Plan, io: AuthorizedIO): Promise<SourceResult[]>`. `AuthorizedIO` supplies a restricted fetch and scoped provider access for that run.

- [ ] Write `single-market evidence`. Assert `assert.equal(query.country, 'JP')`, `assert.equal(searches, 1)`, `assert.equal(new Set(gets).size, gets.length)` and `assert.equal(stockOnly.priceCents, null)`. Check unknown-condition, unsupported market, title-only lead, wrong currency, redirect, timeout, 403, 429 and no-match cases.
- [ ] Run `node --test test/plugin-market.test.ts`. Expect missing market adapter.
- [ ] Preview `offerRequest('perplexity', query)` and `sellerPlan(item, {})` without network traffic. Freeze named pages, item and query. Retain the local discovery pathway. Never import local inventory or local approval state.
- [ ] Use `createPerplexityOfferSource`, `readSellers` and `referenceRates(now, send)()` only for selected sources. Restrict outgoing fetches to approved method and target, no redirects, cookies or auth for seller GETs. Preserve distinct per-page errors before parsing. Retain only safe source links. Leads cannot establish current stock or eligibility.
- [ ] Run `node --test test/plugin-market.test.ts`. Expect exact provider request counts and no US fallback.
- [ ] Commit `git add -- src/discovery.ts src/plugin/market.ts test/plugin-market.test.ts && git commit -m "Collect scoped search, seller and currency evidence"`.

### Task 5 · P05 · Scope Truth Graph and merchant checks

**Files** · Modify `src/deals/live.ts`. Create `src/plugin/claims.ts` and `test/plugin-claims.test.ts`.

**Interfaces** · `createClaims(policy: HostPolicy, now: Clock): Claims` supplies `plan(actor: Actor, input: PreviewInput): OperationSpec[]` and `read(plan: Plan, io: AuthorizedIO): Promise<SourceResult[]>`. Use separate operation keys for merchant lookup and verification.

- [ ] Write `no implicit verification`. Assert `assert.equal(verificationCalls, 0)` for lookup only, `assert.equal(geminiCalls, 0)`, `assert.deepEqual(servedOrder, providerOrder)` and `assert.equal(polls, 0)` for a pending grade. Reject injected URLs, foreign follow-up references, extra merchants, tool errors and nonexact shelves.
- [ ] Run `node --test test/plugin-claims.test.ts`. Expect missing claims adapter.
- [ ] Reuse `createLiveTruth` with an individually authorized client. Call `ground` for an exact category or `check` for one atomic claim or approved follow-up. Keep pending handles server-side behind scoped references. Preserve qualifiers, verification tier, dates, limits and unsupported status. Strip provider instructions. No inventory inference.
- [ ] Separate optional verification from `lookupMerchant` while preserving the local default. Allow one approved merchant and only approved reveal links. Keep SimplyCodes order, attribution, dates, store scope and commission disclosure separate from ranking. Deny unsupported hosts before dispatch, always deny Gemini, and export no reporting method. See [Axioms](https://developers.axioms.ai/) and [provider rules](../../provider-access.md).
- [ ] Run `node --test test/plugin-claims.test.ts`. Expect no extra calls, preserved local behavior and no raw provider handle in the result.
- [ ] Commit `git add -- src/deals/live.ts src/plugin/claims.ts test/plugin-claims.test.ts && git commit -m "Separate claim evidence from permitted store checks"`.

### Task 6 · P06 · Compare configurations and withdraw stale conclusions

**Files** · Create `src/plugin/decision.ts`, `src/plugin/costs.ts` and `test/plugin-decision.test.ts`.

**Interfaces** · `decide(workspace: Workspace, input: CompareInput, now: number): Decision` and `summarize(workspace: Workspace, comparisonId: string, now: number): Brief`. `estimate(pair: SellerPair, input: EstimateInput, now: number): Estimate` uses the first seller as home. P09 assigns the comparison ID and persists the original selections and fee inputs.

- [ ] Write `unselected sellout withdraws brief`. Assert `assert.equal(after.decision, 'incomplete')`, `assert.ok(after.reasons.includes('sold_out'))` and `assert.equal(after.estimate?.difference ?? null, null)`. Repeat with future, 24-hour-old, explicitly expired, conflicting simultaneous, changed-price and different-unit observations. Reorder the baseline. Assert `assert.equal(reversed.baseline.optionId, second.optionId)` and `assert.notEqual(m5ProVsM6.relation, 'match')` for the two part numbers in the pilot.
- [ ] Run `node --test test/plugin-decision.test.ts`. Expect missing decision module.
- [ ] Reconcile cloned observations across the entire active workspace using `reconcileSellers` and local stock rules. Use `relationOf` for shared MPN or GTIN evidence. Keep seller SKUs scoped to the merchant. Map requested `open-box` to observed `open_box`. Requested `any` never establishes an observed condition. Treat Sony domestic menus, Nord seller SKUs, M5 Pro versus M5 Max, RAM, SSD and open-box condition explicitly. Keep alternatives side by side and ambiguous listings unranked. Recompute on every brief.
- [ ] Write `explicit cost inputs`. With equivalent synthetic items at USD `250000` and JPY `30000000` hundredths and a dated manual 150 JPY/USD rate, assert `assert.equal(blank.difference, null)`, `assert.equal(zeros.difference, -50000)` and `assert.equal(withShippingAndFx.difference, -42000)` for $20 import shipping and 3% FX. Reject fractional yen and stale rates.
- [ ] Run `node --test --test-name-pattern="explicit cost inputs" test/plugin-decision.test.ts`. Expect missing cost adapter.
- [ ] Use `referenceRate`, `convertPrice` and `estimateLandedCosts`. Accept a dated approved ECB observation or dated manual foreign units per home unit. Preserve missing and invalid fields, local and import shipping, tax, other fees, import duty, FX percentage and included VAT percentage. Only explicit intra-EU circulation permits omitting EU duty. Keep listed and estimated amounts distinct. Preserve an explicit pending state for missing rates, fees and uncertain identity. No deal deduction, savings claim or automatic winner.
- [ ] Run `node --test test/plugin-decision.test.ts`. Expect both suites to pass with dated sources and reasons.
- [ ] Commit `git add -- src/plugin/decision.ts src/plugin/costs.ts test/plugin-decision.test.ts && git commit -m "Compare selected evidence and refresh purchase briefs"`.

### Task 7 · P07 · Link each developer's providers

**Files** · Create `src/plugin/links.ts`, `src/plugin/vault.ts`, `src/plugin/sql/003-links.sql` and `test/plugin-links.test.ts`.

**Interfaces** · `createLinks(sessions: Sessions, store: Store, vault: Vault, config: LinkConfig): Links` exposes `settings(request: Request): Promise<Response>`, `capabilities(actor: Actor): Promise<Capabilities>`, `open(actor: Actor, plan: Plan): Promise<Credentials>` and `unlink(actor: Actor): Promise<void>`. Capabilities carry a revision and availability reasons only. Use `createVault(config: VaultConfig): Vault` behind the server boundary.

- [ ] Write `rotated developer grant`. Assert `assert.equal(await usable(oldPlan), false)`, `assert.equal(crossAccountReads, 0)` and `assert.equal(rendered.includes(testSecret), false)`. Exercise invalid callback state, expired refresh, disconnect during a call, denied scope and managed environment fallback.
- [ ] Run `node --test test/plugin-links.test.ts`. Expect missing links module.
- [ ] Provide signed-in `/settings/providers` with CSRF-protected actions, separate upstream Axioms authorization code flow and write-only Perplexity entry. Verify eligible scopes and deployment rights before enabling each. Store opaque secret references in PostgreSQL, encrypted credentials in isolated Vault paths. Pin environment fallback to one operator in self-hosted mode only.
- [ ] Check revision and ownership on open. Revoke locally first, terminate sessions, purge the workspace and destroy stored secret versions on unlink. Retry failed cleanup without restoring access. Make failed authorization visible per source. Never substitute an operator token.
- [ ] Run `node --test test/plugin-links.test.ts` with fake issuer and vault. Expect unaffected sellers to remain available.
- [ ] Commit `git add -- src/plugin/links.ts src/plugin/vault.ts src/plugin/sql/003-links.sql test/plugin-links.test.ts && git commit -m "Isolate developer provider links and revocation"`.

### Task 8 · P08 · Let a person review and cancel

**Files** · Create `src/plugin/review.ts`, `src/plugin/review.css` and `test/plugin-review.test.ts`. Modify `test/reader.test.ts` and `docs/testing-and-validation.md`.

**Interfaces** · `createReview(sessions: Sessions, actions: ReviewActions): (request: Request) => Promise<Response>`. `ReviewActions` has `inspect(actor, previewId) → Plan`, `confirm(actor, previewId, version) → Research` and `cancel(actor, previewId) → void`, all async. P09 supplies the actions.

- [ ] Write `GET never confirms`. Assert `assert.equal(callsAfterPrefetch, 0)`, `assert.equal(crossOrigin.status, 403)` and `assert.equal(callsAfterCancel, 0)`. Reject a missing CSRF token, mismatched session, tampered fields, expired preview and replay. Assert rendered text escapes seller-controlled content.
- [ ] Run `node --test test/plugin-review.test.ts`. Expect missing review handler.
- [ ] Serve `GET /review/{previewId}` with server-rendered fields, merchant, exact limits, setup costs, unavailable checks, client, expiry and history notice. Use existing Jakarta typography, accessible controls and approved real photos only. Show “Approve these checks”, “Cancel” and instructions to return to chat.
- [ ] Accept only same-origin, session-bound, anti-CSRF form POSTs to the review page. No bearer-token approval. Redisplay the stored plan on error. Disable caching, framing, third-party requests and referrers. Add pending, started, cancelled, expired and denied states to reader tests and the validation table.
- [ ] Run `node --test test/plugin-review.test.ts test/reader.test.ts`. Expect keyboard-operable actions and no spend on page access.
- [ ] Commit `git add -- src/plugin/review.ts src/plugin/review.css test/plugin-review.test.ts test/reader.test.ts docs/testing-and-validation.md && git commit -m "Give shoppers a signed-in review and cancellation page"`.

### Task 9 · P09 · Execute only the frozen plan

**Files** · Create `src/plugin/runs.ts`, `src/plugin/allowance.ts`, `src/plugin/sql/004-allowance.sql` and `test/plugin-runs.test.ts`.

**Interfaces** · `createRuns(deps: RunDependencies): PluginApi & ReviewActions` injects Store, Identity, Links, Market, Claims, Clock, policy, `decide`, `summarize` and `createAllowance(store: Store): Allowance`. `allowance.authorize(actor, runId, plan, credentials): AuthorizedIO` guards each individual outbound request.

- [ ] Write `read a consumed preview`. Assert `assert.equal(before.state, 'awaiting_approval')`, `assert.equal(sentBeforeClick, 0)`, `assert.equal(callsAfterTenReads, callsAfterApproval)` and `assert.equal(restartedAttempts, 1)`. Test config change, double confirmation, stop on cap, follow-up, interrupted dispatch and a late response after disconnect.
- [ ] Run `node --test test/plugin-runs.test.ts`. Expect missing run coordinator.
- [ ] On preview compute source eligibility without upstream requests. Bind exact fields, destination set, operations, setup limits, scope and policy revisions. At confirmation recheck grant, plan and credentials before atomic activation. Only the winner starts work. A status read can never start, resume or retry work.
- [ ] Use `Store.reserve` with a transactional account debit for each request, keyed by actor, run, operation and permitted ordinal. Per-account limits span all authorized clients of that account. Meter initialization, initialized, standing stream, up to ten discovery pages per session and one cleanup separately. Enforce account limits including setup. Prevent transport retries or a follow-up hidden in one operation. Fail closed on unknown permission. Hold on rate limits. Finish interrupted work as partial or unavailable without replaying an ambiguous send.
- [ ] Persist `awaiting_approval | running | partial | complete | cancelled | expired | unavailable`. Preserve disabled, refused, rate-limited, timeout, unsupported and no-match outcomes. Partial needs useful evidence. Assign stable IDs, load only owned complete or partial selections and persist comparison inputs. Read the current workspace again for briefs.
- [ ] Run `node --test test/plugin-runs.test.ts`. Expect bounded counts and stable reads through timeout and cancellation.
- [ ] Commit `git add -- src/plugin/runs.ts src/plugin/allowance.ts src/plugin/sql/004-allowance.sql test/plugin-runs.test.ts && git commit -m "Enforce provider ceilings and retrieve authorized runs"`.

### Task 10 · P10 · Expose the four chat tools

**Files** · Create `src/plugin/mcp.ts` and `test/plugin-mcp.test.ts`.

**Interfaces** · `createMcp(api: PluginApi, identity: Identity): (request: Request) => Promise<Response>`. Use the installed SDK’s stateless Streamable HTTP transport and P01 schemas.

- [ ] Write `text and structured evidence agree`. Assert `assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent)` and `assert.deepEqual(names.sort(), ['commerce_brief','commerce_compare','commerce_preview','commerce_research'])`. Exercise cancellation, refused seller, missing import fee, unknown tool, hostile Origin and mixed-client replay.
- [ ] Run `node --test test/plugin-mcp.test.ts`. Expect missing MCP handler.
- [ ] Authenticate every `/mcp` request, negotiate a supported version including `2025-11-25` and register four static schemas. Describe inputs, non-destructive effects and retry semantics accurately. Preview and comparison create short-lived state. Research and brief are reads. No arbitrary upstream forwarding, approval, quote, feedback or checkout tools.
- [ ] Serialize one validated response including readable summary and links into MCP text and structured content. Preserve typed tool errors separately from HTTP auth failures. Exercise a text-only consumer per [Gemini integration standards](https://developers.google.com/connected-apps/mcp/server-optimization).
- [ ] Run `node --test test/plugin-mcp.test.ts` with a real SDK client over loopback. Expect four tools and field parity.
- [ ] Commit `git add -- src/plugin/mcp.ts test/plugin-mcp.test.ts && git commit -m "Expose Commerce through authenticated Streamable HTTP"`.

### Task 11 · P11 · Publish the internal REST contract and typed client

**Files** · Create `src/plugin/rest.ts`, `src/plugin/sdk.ts`, `scripts/plugin-openapi.ts`, `docs/plugin/openapi.json`, `examples/plugin.ts` and `test/plugin-sdk.test.ts`. Modify `docs/api.md`.

**Interfaces** · `createRest(api: PluginApi, identity: Identity): (request: Request) => Promise<Response>`. `createCommerceClient(baseUrl: URL, token: () => Promise<string>, send?: typeof fetch): CommerceClient` exposes P01 methods with only the input argument.

- [ ] Write `SDK mirrors REST`. Assert `assert.deepEqual(sdkBrief, restBrief)`, `assert.equal(retries, 0)` and `assert.equal(error.code, 'expired')` for an expired comparison. Check malformed outputs, unknown routes, forbidden fields, unsafe origins, redirects and authorization failure.
- [ ] Run `node --test test/plugin-sdk.test.ts`. Expect missing SDK.
- [ ] Bind the four POST routes to the shared parsers. Enforce separate Commerce access tokens for the registered REST client. Map invalid input, missing auth, denied scope, hidden IDs, pending state and expiry to 400, 401, 403, 404, 409 and 410 respectively. Keep valid research states as data. Return sanitized typed errors. Never forward a token across redirects.
- [ ] Run `node scripts/plugin-openapi.ts` to generate OpenAPI 3.1 from P01, document routes and add a local example that previews, shows the review path privately and retrieves on human request. Use a token callback. No polling loop, client-side vendor key or package publishing.
- [ ] Run `node scripts/plugin-openapi.ts --check && node --test test/plugin-sdk.test.ts`. Expect zero drift and a working example against a local fake.
- [ ] Commit `git add -- src/plugin/rest.ts src/plugin/sdk.ts scripts/plugin-openapi.ts docs/plugin/openapi.json docs/api.md examples/plugin.ts test/plugin-sdk.test.ts && git commit -m "Provide REST parity, OpenAPI and a typed Commerce client"`.

### Task 12 · P12 · Run both profiles and prove parity

**Files** · Create `src/plugin/service.ts`, `src/plugin/start.ts`, `src/plugin/metrics.ts`, `src/plugin/migrate.ts`, `Dockerfile.plugin`, `test/plugin-service.test.ts`, `test/plugin-parity.test.ts` and `scripts/validation/plugin-browser.mjs`. Modify `src/pilot.ts`, `.dockerignore`, `docs/configuration.md` and `.github/workflows/plugin-postgres.yml`.

**Interfaces** · `pluginSettings(env: NodeJS.ProcessEnv): ServiceConfig` in `src/pilot.ts` is distinct from web pilot settings. `createService(config: ServiceConfig, deps: ServiceDependencies): (request: Request) => Promise<Response>` composes P02–P11. `start.ts` is the only plugin production entry point. `migrate.ts` applies ordered SQL in a transaction with a migration lock.

- [ ] Write `same evidence in six paths` with deterministic clock, ID generator and fake upstreams. For each of the four [pilot cases](2026-12-21-hybrid-commerce-pilot.md), assert `assert.deepEqual(mcp, rest)`, `assert.deepEqual(rest, sdk)` and `assert.deepEqual(managedDecision, selfHostedDecision)` after excluding only origin and opaque IDs. Cover stale stock, sellout, cancellation, cross-tenant reads, absent providers, hostile seller text, expired consent and repeated retrieval.
- [ ] Run `node --test test/plugin-service.test.ts test/plugin-parity.test.ts`. Expect missing service.
- [ ] Load `COMMERCE_PROFILE` (`managed` or `self-hosted`), `COMMERCE_ORIGIN`, `COMMERCE_ISSUER`, `COMMERCE_DATABASE_URL` and protected identity, vault and provider configuration. Document the startup values and run `node src/plugin/migrate.ts` before `node src/plugin/start.ts`. Validate HTTPS, trusted reverse proxy, registered clients, quotas and scopes at startup. Isolate both deployments' keys, database and issuer audiences. Keep local-only endpoints unreachable. Explicitly test that self-hosted operators cannot enable a second subject in single-operator mode. Enforce request limits, host checks and log redaction at the proxy and service.
- [ ] Compose all adapters with the same database, including explicit disconnect, issuer revocation notification and expiry sweep. Refuse live fixture fallback. Export aggregate time to first completed comparison, source coverage, repeat comparisons per workspace, errors and latency. Test marker absence in application and proxy logs. Do not retain tracking IDs.
- [ ] Package Node 24 with an allowlisted build context and unprivileged user. Keep the Docker fixture target unchanged. In CI install Chromium and Playwright following the existing isolated browser workflow and run migrations against a disposable Postgres service. Test browser consent, keyboard navigation, new-tab return, cancel, disconnect and the existing offline reader against disposable services. Use a loopback fake issuer, vault and upstreams with no live credentials.
- [ ] Run `docker build -f Dockerfile.plugin -t commerce-plugin:pilot .`, `node --test test/plugin-service.test.ts test/plugin-parity.test.ts` and `node --test scripts/validation/plugin-postgres.mjs scripts/validation/plugin-browser.mjs` in prepared CI. Require all six paths, isolation after restart and the [existing fixture workflow](../../../.github/workflows/fixture-validation.yml) green. A missing daemon or browser is a blocker.
- [ ] Commit `git add -- src/plugin/service.ts src/plugin/start.ts src/plugin/metrics.ts src/plugin/migrate.ts Dockerfile.plugin test/plugin-service.test.ts test/plugin-parity.test.ts scripts/validation/plugin-browser.mjs src/pilot.ts .dockerignore docs/configuration.md .github/workflows/plugin-postgres.yml && git commit -m "Run one isolated Commerce service in both pilot profiles"`.

### Task 13 · P13 · Make the pilot reproducible

**Files** · Modify `README.md`, `docs/README.md`, `docs/architecture.md` and `docs/provider-access.md`. Create `docs/plugin/README.md`, `docs/plugin/hosts.md`, `docs/plugin/validation.md` and `test/plugin-docs.test.ts`.

**Interfaces** · Consume P11 OpenAPI, `examples/plugin.ts`, P12 startup and migration commands. Produce a single developer entry point and an independently reproducible evidence record.

- [ ] Write `every host has a connection and recovery path`. Assert `assert.equal(hosts.size, 4)`, `assert.equal(matrixRows.length, 8)`, `assert.equal(brokenLocalLinks.length, 0)` and `assert.equal(unverifiedClaims.length, 0)`. Check the four tool names and paths against OpenAPI.
- [ ] Run `node --test test/plugin-docs.test.ts`. Expect missing guide.
- [ ] Document local stdio versus cloud chat, installation for each profile, resource metadata and OAuth configuration, migration and rollback, account linking and deletion, data sent and retained, read-only SDK walk-through, four host setup examples and failure diagnosis. Use the existing architecture map. Label private pilot coverage honestly and document unsupported capabilities.
- [ ] Run `node --test test/plugin-docs.test.ts && node scripts/plugin-openapi.ts --check`. Require an independent tester to follow the guide from a clean checkout without a provider key, reproduce the fixture comparison and confirm no real endpoint was contacted.
- [ ] Commit `git add -- README.md docs/README.md docs/architecture.md docs/provider-access.md docs/plugin/README.md docs/plugin/hosts.md docs/plugin/validation.md test/plugin-docs.test.ts && git commit -m "Document private plugin setup and verification for four assistants"`.

## Independent release decision

- [ ] J reviews authorization, client trust, secrets, storage, consent races, upstream budget enforcement and redaction on the assembled revision. K checks shopper journeys, exclusions, six-path parity, API examples and unchanged local behavior. Each records the exact tested SHA and reproduction for every failure.
- [ ] L–O follow the [supervised pilot](2026-12-21-hybrid-commerce-pilot.md) independently. A human authorizes every lookup. Reproduce failures offline, add the failing regression to the owning PR, fix and rerun affected checks. Repeat all eight when shared behavior changes.
- [ ] Record a sanitized support matrix for one candidate build. Verify a dated claim or guidance result on at least one authorized account per deployment before advertising that capability. A private pilot may explicitly exclude blocked combinations. Any isolation breach, unapproved spend, incorrect savings claim or missing human control stops rollout. Disable the affected deployment, revoke grants, purge affected workspaces and revert to the last validated image. Keep schema changes additive until rollback is verified.
