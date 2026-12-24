# Connect a private chat client

**Pilot instructions only.** Recheck account eligibility, region, permissions and official instructions on the test date. Use a distinct name for each deployment and connect one at a time. Example data uses `https://commerce.example/mcp`. Replace it with the exact operator-approved public HTTPS URL on port 443. Never expose the local app or paste credentials into chat.

## Approved registrations

Each operator configures a separate issuer realm, one confidential browser client and four distinct OAuth clients for the web assistants. Keep [issuer administration](https://www.keycloak.org/server/reverseproxy) on the private network. Set these [protected settings](../configuration.md#required-startup-settings) independently on each installation.

| Setting | What to bind |
|---|---|
| `COMMERCE_ISSUER` | The realm's exact HTTPS issuer. Serve discovery, authorization, token, introspection and signing-key endpoints on its origin. |
| `COMMERCE_CLIENT_ID` and `COMMERCE_CLIENT_SECRET` | The browser client only. Register exactly the Commerce origin plus `/auth/callback`. Require authorization code, S256 PKCE and `client_secret_basic`. The signed OpenID Connect ID token must match the login nonce and invited `tenant` and `sub`. |
| `COMMERCE_MEMBERS` | Invite each member separately by `tenant` and `subject` matching the issuer's `tenant` and `sub` in both flows. |
| `COMMERCE_CLIENTS` | Start with a pre-registered ID per assistant. Require authorization code, S256 and the host's exact callback. Approve only verified IDs and scopes. Never use wildcards or a shared bearer. |

**Example data** for `COMMERCE_CLIENTS`, granting the scopes needed for a full comparison. Replace the synthetic IDs with the issuer's actual registrations and include only authorized clients.

```json
[
  {"clientId":"example-claude","host":"claude","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-chatgpt","host":"chatgpt","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-gemini","host":"gemini","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-grok","host":"grok","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-api","host":"rest","scopes":["commerce:preview","commerce:read","commerce:compare"]}
]
```

If a host requires client ID metadata documents (CIMD) or dynamic registration (DCR), verify that method and the resulting identity before adding the exact ID. Block the row if the identity changes too quickly to approve. Restart all replicas after configuration changes.

### Verify the issuer with a disposable member

1. Check that an unauthenticated POST receives HTTP 401 with a Bearer challenge. GET `/.well-known/oauth-protected-resource/mcp` or `/.well-known/oauth-protected-resource/v1` and verify the exact resource, issuer and scopes. Require exactly one audience per access token, `<origin>/mcp` for assistants or `<origin>/v1` for separate REST and SDK clients registered as `rest`.
2. Verify introspection returns `active: true`, `token_type: Bearer`, exact `iss`, `aud`, `tenant`, `sub`, `client_id`, space-separated `scope`, positive integer `grant_version`, and `iat` and `exp` in epoch seconds. Limit access tokens to ten minutes. Check the mappings without retaining responses.
3. Have the issuer POST JSON containing exactly `iss`, `tenant`, `sub`, `client_id` and `grant_version` to `/auth/revocation`, authenticated with the dedicated `COMMERCE_REVOCATION_SECRET` as a Bearer token. Confirm later reads fail. Advance the version on grant replacement, privilege change or reconnection. A fresh token with the retired version must still fail. If versioning or authenticated revocation is missing, assign the integration to the identity owner and block acceptance.

### Verify each connection

Sign in personally and authorize the selected deployment. Verify `initialize`, `notifications/initialized` and `tools/list` over stateless Streamable HTTP POST with `Accept: application/json, text/event-stream`. A GET may return 405. A supplied Origin must match the deployment. Expect exactly [these four tools](README.md#follow-one-decision) — `commerce_preview`, `commerce_research`, `commerce_compare` and `commerce_brief`.

Open the private review in a browser as the same member and check the requesting client. Stop on any mismatch, missing permission or incompatible OAuth flow. Sign-in and discovery alone cannot pass a row. [Cancel a preview first](validation.md#supervised-checks).

## Claude

**Connect** after checking for a free custom connector slot. For manual registration allow exactly `https://claude.ai/api/mcp/auth_callback`. Open Connectors → Add custom connector. For Team or Enterprise, have an authorized owner or administrator add a Web connector under Organization settings → Connectors → Add → Custom. Select OAuth and the approved client. Sign in individually and enable the connector in the chat composer. [Claude setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

**Recovery** · Leave an existing connection intact. Check cloud reachability, the client registration and the exact redirect. [Claude authentication](https://claude.com/docs/connectors/building/authentication)

## ChatGPT

**Connect** on web with a Business owner or admin, or an Enterprise/Edu administrator, owner or authorized developer. Confirm workspace permission for a private server. Open Plugins → + → Add custom MCP server. Choose OAuth and copy the exact redirect from the management page into the registration. Check RFC 9207 issuer identification before relying on a stable redirect. Review the warning, create a plugin and install privately. In a fresh conversation select it with `@`. [Workspace permissions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Connection steps](https://developers.openai.com/plugins/deploy/connect-chatgpt)

**Recovery** · Check workspace controls and rescan changed tools. Verify that the issuer advertised and returned in `iss` matches exactly. Reauthorize if access expires without refresh. A chat confirmation never substitutes for the Commerce browser review. [ChatGPT OAuth](https://developers.openai.com/plugins/build/auth)

## Gemini

**Connect** on web with an invited US adult using English, a personal Google Account and History already on. Under Settings → Connected Apps → Custom apps, add the URL. Use Advanced features for pre-registration when required. Record the exact callback privately, complete OAuth and select the app using `@`. [Gemini setup](https://support.google.com/gemini/answer/17209137?hl=en) · [Google OAuth](https://developers.google.com/connected-apps/mcp/oauth)

**Recovery** · Leave History settings unchanged. Check the exact Google redirect and registration. Inspect the text JSON if structured content is unavailable. For authenticated tool calls, terminal JSON-RPC errors are `-32300` for rate limits, `-32302` for access failures, `-32400` for invalid output and `-32502` for unavailability. Stop the call. Correctable input errors remain in tool content and source failures remain in evidence. Missing bearer authentication still gets HTTP 401. Promotions are disabled before dispatch. [Integration standards](https://developers.google.com/connected-apps/mcp/server-optimization) · [Connected Apps policy](https://developers.google.com/connected-apps/connected-apps-policy)

## Grok

**Connect** on web through [Connectors](https://grok.com/connectors) → New Connector → Custom. Verify Custom is available and confirm the actual registration method and redirect with the operator. Enter the URL, complete individual OAuth and request a preview in ordinary chat. Business and Enterprise need prior provisioning by a team admin with Team Read-Write under Grok Business → Connectors → Add Connector → Other. [Grok setup](https://docs.grok.com/grok/connectors#custom-mcp-connectors) · [Team administration](https://docs.grok.com/grok/connector-management)

**Recovery** · Check public HTTPS reachability, admin provisioning, S256 exchange and audience. If Grok cannot use a stable approved identity, mark the row blocked and evaluate supported registration separately. Never substitute a shared key.
