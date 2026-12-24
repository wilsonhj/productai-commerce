# Prepare the two Commerce callback registrations

The managed service and the independent self-host each need a permanent HTTPS hostname, a separate OpenID Connect (OIDC) issuer and a separate public Axioms OAuth client. Prepare both sets of URLs together so a second operator can check which client goes with which service.

## Confirm the origins

1. Each operator confirms control of their hostname, domain and TLS certificate renewal, and the intended issuer. Use port 443 and a permanent name. Exclude temporary tunnels and keep Node port 3000 private.
2. Keep a private deployment record per operator with the profile, origin, issuer, candidate Git revision, shared image digest and approval status. Keep credentials separately. See [startup settings](../configuration.md#required-startup-settings) for the deployment boundaries.
3. From the repository root with Node 24 and the locked dependencies installed (`npm ci`), run the [inventory tool](../../scripts/pilot/origins.ts) in a private terminal. Supply the managed origin first and the self-hosted origin second.

**Example data** for an offline rehearsal

```sh
node scripts/pilot/origins.ts https://managed.example https://team.example
```

Replace both examples with the confirmed origins for the private inventory. Use lowercase `https://` and a lowercase hostname only. Omit even `:443` and the trailing slash. A duplicate host, credentials, whitespace, path, query or fragment causes the entire command to fail. The tool checks syntax locally without reading credentials, contacting a host or registering a client.

## Check the two mappings

Expect one JSON object with `managed` and `self-hosted` entries. Check every field against the corresponding private record.

| Field | Where it goes |
|---|---|
| `origin` | Set `COMMERCE_ORIGIN` on that deployment. |
| `mcp` | Give invited assistants the exact `/mcp` endpoint. Use it as the resource audience for their access tokens. |
| `browserCallback` | Register the exact `/auth/callback` URL on the Commerce browser client at that deployment's OIDC issuer. |
| `axiomsCallback` | Copy the exact `/settings/providers/callback` URL into the matching line of the Axioms request below. |

Register each assistant's own redirect separately on its [assistant client](hosts.md#approved-registrations) at the OIDC issuer. Only the two `axiomsCallback` values go to Axioms. Have a second operator compare both redirects in the completed draft with the private records, character for character.

## Request Axioms approval

Ask the Product.ai MCP team to identify the Axioms registration administrator and the approved channel. The [provider guide](https://developers.axioms.ai/) covers OAuth and scopes. Confirm the recipient privately. An authorized sender should replace both placeholder URLs before sending. Omit the inventory, keys, authorization codes, tokens and screenshots of signed-in sessions.

> **Subject — Approve two Commerce callback URLs for Axioms Truth**
>
> Please approve the following exact HTTPS redirects for two independent public OAuth clients. Prior dynamic registrations returned HTTP 400 with `invalid_redirect_uri`.
>
> Managed — `https://<managed-host>/settings/providers/callback`
>
> Self-hosted — `https://<team-host>/settings/providers/callback`
>
> We use authorization code with PKCE S256, token endpoint authentication `none`, resource `https://mcp.axioms.ai` and scopes `fact_checking` and `offline_access`. Can we register each client after approval, or can you provide separate client IDs privately? Please confirm domain verification, refresh support, entitlement and usage limits.

Record each decision separately. Keep Axioms disabled until that redirect and account access are approved and the candidate includes [public-client support](https://github.com/wilsonhj/productai-commerce/pull/53). Approval alone does not verify sign-in or a live check.
