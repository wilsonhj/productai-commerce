# External access to SimplyCodes

**Do not share the operator's API key.** The provider's rules say: "Keys are per developer. Do not share or resell one." They also require each caller to "attribute calls to your own key and platform." A shared key would also draw on the operator's daily lookup cap, which is counted per account, and revoking it would cut off everyone at once. [Rules of the road](https://developers.axioms.ai/#access-limits-and-fair-use)

## How an external team works without the key

1. **Build and test in fixture mode.** No credential is needed. Run `npm ci`, `npm run check` and `npm test`; the suite runs offline against a transport stub. Run `DEALS_MODE=fixture npm start` to use the reader with labeled example data.
2. **Hand live checks to the operator.** Push a branch and ask the operator to run it with `DEALS_MODE=live`. The operator records a redacted result in [verification](verification.md), as for A10. Live lookups count against the operator's daily cap, so batch requests for them.
3. **Get your own access for independent live work.** Each developer creates an Axioms.ai account, requests developer access on the [console home](https://console.axioms.ai/) and creates a personal key at [console keys](https://console.axioms.ai/account/keys). The SimplyCodes tools are open by invite or approval until public self-serve, which opens no earlier than December 15, 2026. Ask the product owner to request invitations through the event organizer. [Access](https://developers.axioms.ai/#access-limits-and-fair-use)

## Keeping your own key safe

- Put it only in `AXIOMS_API_KEY`, set in your shell or in a local `.env` file. `.env` is gitignored; never commit a key, and never paste one into an issue, pull request, chat or log.
- **OpenAI Codex cloud:** secrets are removed before the agent phase starts, so a key saved as a Codex secret reaches only the setup script, never the agent. Codex environment variables last for the whole task but are not stored as secrets, so never put a key in one. Codex cloud agents should work in fixture mode; run live checks on a developer's own machine with that developer's key. [Codex cloud environments](https://developers.openai.com/codex/cloud/environments)
- If a key is exposed, revoke it at [console keys](https://console.axioms.ai/account/keys) and create a new one.
