# Connect a private chat client

**Pilot instructions only.** Recheck account eligibility, region, permissions and official instructions on the test date. Use a distinct name for each deployment and connect one at a time. Example data uses `https://commerce.example/mcp`. Replace it with the exact operator-approved public HTTPS URL on port 443. Never expose the local app or paste credentials into chat.

## Approved registrations

The operator's authorization server handles OAuth registration. Commerce accepts only exact client IDs approved in `COMMERCE_CLIENTS`. Each assistant has its own `host` and an audience of the origin plus `/mcp`. Register REST and the SDK as `rest` with the origin plus `/v1`. Keep the browser login client separate.

**Example data** for the JSON array, granting the scopes needed for a full comparison. Replace the synthetic IDs with the issuer's actual registrations and include only authorized clients.

```json
[
  {"clientId":"example-claude","host":"claude","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-chatgpt","host":"chatgpt","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-gemini","host":"gemini","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-grok","host":"grok","scopes":["commerce:preview","commerce:read","commerce:compare"]},
  {"clientId":"example-api","host":"rest","scopes":["commerce:preview","commerce:read","commerce:compare"]}
]
```

1. Check that unauthenticated requests receive HTTP 401 with a Bearer challenge. GET `/.well-known/oauth-protected-resource/mcp` or `/.well-known/oauth-protected-resource/v1` and verify the exact resource, issuer and scopes. Require code flow, S256 PKCE and an exact client callback. For client ID metadata documents (CIMD) or dynamic registration (DCR), verify the resulting identity before adding the exact ID to the allowlist and restarting replicas. If the host rotates IDs faster than you can approve them, block the pilot row.
2. Configure the [issuer and browser client](../configuration.md#required-startup-settings). Use same-origin issuer discovery, authorization, token, introspection and signing-key endpoints. The confidential client uses `client_secret_basic` and the Commerce origin plus `/auth/callback`. The signed OpenID Connect ID token must match the login nonce and invited `tenant` and `sub`.
3. Introspection must return `active: true`, `token_type: Bearer`, `iss`, a single correct `aud`, `tenant`, `sub`, `client_id`, space-separated `scope`, positive integer `grant_version`, `iat` and `exp` in epoch seconds. Limit bearer lifetimes to ten minutes. Increase the grant version on replacement, privilege change or reconnection after revocation.
4. Verify `initialize`, `notifications/initialized` and `tools/list` over stateless Streamable HTTP POST with `Accept: application/json, text/event-stream`. Expect exactly the [four tools](README.md#follow-one-decision). A GET may return 405. A supplied Origin must match the deployment. Stop on missing permissions, incompatible OAuth or extra tools. Then [cancel a preview first](validation.md#supervised-checks).

## Claude

**Connect** through Connectors → Add custom connector. For Team or Enterprise, have an authorized owner or administrator add a Web connector under Organization settings → Connectors → Add → Custom. Select OAuth and the agreed CIMD, DCR or pre-registered client. Sign in individually and enable the connector in the chat composer. [Claude setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

**Recovery** · Free has one custom connector slot. Leave an existing connection intact. Check cloud reachability and the client registration. For a pre-registered client allow exactly `https://claude.ai/api/mcp/auth_callback`. [Claude authentication](https://claude.com/docs/connectors/building/authentication)

## ChatGPT

**Connect** on web with a Business owner or admin, or an Enterprise/Edu administrator, owner or authorized developer. Open Plugins → + → Add custom MCP server. Choose OAuth, review the warning and create a plugin. Install privately. In a fresh conversation select it with `@`. [Workspace permissions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Connection steps](https://developers.openai.com/plugins/deploy/connect-chatgpt)

**Recovery** · Check workspace controls and rescan changed tools. Verify the exact callback shown for this registration. A stable callback depends on issuer support for RFC 9207. Reauthorize if access expires without refresh. A chat confirmation never substitutes for the Commerce browser review. [ChatGPT OAuth](https://developers.openai.com/plugins/build/auth)

## Gemini

**Connect** on web with an invited US adult using English, a personal Google Account and History already on. Under Settings → Connected Apps → Custom apps, add the URL. Complete OAuth with DCR or an approved pre-registered client where available. Select the app using `@`. [Gemini setup](https://support.google.com/gemini/answer/17209137?hl=en) · [Google OAuth](https://developers.google.com/connected-apps/mcp/oauth)

**Recovery** · Leave History settings unchanged. Check the exact Google redirect and registration. Inspect the text JSON if structured content is unavailable. For authenticated tool calls, terminal JSON-RPC errors are `-32300` for rate limits, `-32302` for access failures, `-32400` for invalid output and `-32502` for unavailability. Stop the call. Correctable input errors remain in tool content and source failures remain in evidence. Missing bearer authentication still gets HTTP 401. Promotions are disabled before dispatch. [Integration standards](https://developers.google.com/connected-apps/mcp/server-optimization) · [Connected Apps policy](https://developers.google.com/connected-apps/connected-apps-policy)

## Grok

**Connect** on web through [Connectors](https://grok.com/connectors) → New Connector → Custom. Enter the URL, complete individual OAuth and request a preview in ordinary chat. Business and Enterprise need prior provisioning by a team admin with Team Read-Write under Grok Business → Connectors → Add Connector → Other. [Grok setup](https://docs.grok.com/grok/connectors#custom-mcp-connectors) · [Team administration](https://docs.grok.com/grok/connector-management)

**Recovery** · Check public HTTPS reachability and admin provisioning. Confirm the observed callback, registration, S256 exchange and audience with the operator. The public guide does not establish these details. Mark an incompatible flow blocked. Never substitute a shared key.
