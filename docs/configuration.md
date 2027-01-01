# Configuration

The local npm commands select settings in [the local launcher](../src/local.ts). The [server](../src/server.ts) then reads environment variables once at startup.

- A bad value stops the process before it listens. Node prints the error on stderr and exits with code 1.
- Only the first failing check is reported. Fix it and start again.
- Startup errors name the setting. They never print its value.
- A change takes effect only after a restart. A restart clears everything the process holds in memory. See [state lost on a restart](deployment.md#state-lost-on-a-restart).

For step-by-step instructions, see the [deployment guide](deployment.md). For where each rule is enforced, see the [architecture](architecture.md).

## Local credentials

`npm start` and `npm run dev` use shell settings first, then `.local.env`, then `.env` at the repository root. Git ignores both files. On macOS or Linux, restrict access with `chmod 600 .local.env` and verify the rule with `git check-ignore .local.env`. See [provider access](provider-access.md) before enabling live calls.

For an optional [merchant inventory snapshot](merchant-inventory.md), set both `MERCHANT_FEED_FILE` and `MERCHANT_FEED_HOST` in local live mode. Leave both unset for page checks alone. Restart after changing these settings. A new snapshot at the same path is picked up at the next approved check.

With local modes unset, the available keys select the features.

| Keys | Result |
|---|---|
| `AXIOMS_API_KEY` and `PERPLEXITY_API_KEY` | Live store savings, claims, comparison and shortlist research |
| `AXIOMS_API_KEY` only | Live savings and claims. The terminal names the missing search key. |
| `PERPLEXITY_API_KEY` only | Live research. Claims stay hidden and store checks return an access error. |
| Neither | Startup stops with setup guidance. Run `npm run demo` for offline **Example data**. |

Explicit modes take precedence. The selected search provider must have its own key. Setting `COMPARISON_PROVIDER=serper` uses `SERPER_API_KEY` for comparison and disables the Perplexity-only shortlist. No call runs at startup or on page load. Failed checks never switch to example results.

The demo skips both files and runs fixtures on loopback, even when the shell selects live services. Hosted, pilot and container profiles configured in the shell or `.env` skip `.local.env` and keep the server defaults below. Deployment settings in `.local.env` cause local startup to stop before loading credentials. Running `node src/server.ts` directly reads neither file and leaves mode selection explicit.

## Profiles

A profile is a combination of settings. The server has no profile switch; it works the profile out from what is set.

| Profile | Selected by | Listens on | Answers requests for | Who can open a card |
|---|---|---|---|---|
| Local | nothing (the default) | `127.0.0.1` | `127.0.0.1:<PORT>` and `localhost:<PORT>` | anyone on this machine |
| Fixture container (Docker) | `FIXTURE_LISTEN_ALL=1` in fixture mode | `0.0.0.0` | `127.0.0.1:<PORT>` and `localhost:<PORT>` | anyone on the Docker host |
| Hosted link | `PUBLIC_HOST` and `ACCESS_TOKEN` | `0.0.0.0` | `PUBLIC_HOST`, with no port | a browser that opened the access link in the last 12 hours |
| Pilot | `PILOT_MODE=1` on top of hosted | `0.0.0.0` | `PUBLIC_HOST`, with no port | a browser that entered the passphrase in the last 12 hours, up to `PILOT_GRANT_LIMIT` admissions |

Each profile runs with `DEALS_MODE=fixture` (labelled example data, no provider) or `DEALS_MODE=live` (the provider is called with `AXIOMS_API_KEY`). The fixture container is fixture only. There is no Vercel profile: with `VERCEL=1` the server refuses to start. See [`VERCEL`](#vercel).

The server speaks plain HTTP in every profile. Hosted and pilot profiles expect a TLS proxy in front.

## Variable reference

The defaults below apply to the direct server entry point. The [local npm commands](#local-credentials) select modes before starting it.

| Variable | Purpose | Default | Secret |
|---|---|---|---|
| [`PORT`](#port) | Port to listen on | `3000` | no |
| [`DEALS_MODE`](#deals_mode) | Example data or the live provider | `fixture` | no |
| [`LOOKUP_CACHE_SECONDS`](#lookup_cache_seconds) | How long a store's answer is reused | `900` | no |
| [`AXIOMS_API_KEY`](#axioms_api_key) | Provider credential for live mode | none | **yes** |
| [`COMPARISON_MODE`](#comparison_mode) | Local buying-options research | `fixture` on local fixture, `off` otherwise | no |
| [`COMPARISON_PROVIDER`](#comparison_mode) | Search provider for live research | `perplexity` | no |
| [`PERPLEXITY_API_KEY`](#comparison_mode) | Required for live Perplexity Search | none | **yes** |
| [`SERPER_API_KEY`](#comparison_mode) | Required for live Serper search | none | **yes** |
| [`COMPARISON_AI`](#comparison_mode) | Optional Claude shortlist for live research | `off` | no |
| [`CASES_DIR`](#cases_dir) | Directory of purchase-case files for the local case pages, `case_save` and `case_load` | none (case pages off) | no |
| [`PUBLIC_HOST`](#public_host) | Public host name; turns hosted mode on | none | no |
| [`ACCESS_TOKEN`](#access_token) | Access-link token, or pilot passphrase | none | **yes** |
| [`PILOT_MODE`](#pilot_mode) | Turns pilot mode on | off | no |
| [`PILOT_OPERATOR_TOKEN`](#pilot_operator_token) | Bearer token for pilot metrics | none | **yes** |
| [`PILOT_GRANT_LIMIT`](#pilot_grant_limit) | Admissions allowed per process | `25` | no |
| [`PILOT_REQUEST_LIMIT`](#pilot_request_limit) | Provider requests allowed per process | none | no |
| [`PILOT_FEEDBACK_LIMIT`](#pilot_feedback_limit) | Feedback reports allowed per process | smaller of `5` and the request limit | no |
| [`FIXTURE_LISTEN_ALL`](#fixture_listen_all) | Listen on all interfaces in fixture mode | off | no |
| [`VERCEL`](#vercel) | With `1`, stops the server at startup | off | no |
| [`NODE_USE_ENV_PROXY`](#node_use_env_proxy) | Read by Node, not the application: send outbound requests through a proxy | off | no |

Two rules cover empty values. The details are in each entry.

- **Empty counts as unset** for `LOOKUP_CACHE_SECONDS`, `PUBLIC_HOST` and `ACCESS_TOKEN`.
- **Empty is an error** for `PORT`, `DEALS_MODE`, `PILOT_MODE`, `PILOT_GRANT_LIMIT`, and in live pilot mode for `PILOT_REQUEST_LIMIT` and `PILOT_FEEDBACK_LIMIT`. Leave these out entirely to get the default. A deployment tool that passes `PORT=` with nothing after it stops the server.

### Local purchase-case server

`npm run engine` keeps policy search separate from browser research. Set `TAVILY_API_KEY` for `case_find_policy`. With no key, the other case tools remain available. Keep search credentials on the server.

For `case_find_offers`, the server selects the first available key in this order — `PERPLEXITY_API_KEY`, `TAVILY_API_KEY`, then `SERPER_API_KEY`. Without one of these keys, offer search is unavailable. A failed request never triggers a second provider.

### `PORT`

| | |
|---|---|
| Purpose | The TCP port the server listens on. |
| Allowed | An integer from 1 to 65535. |
| Default | `3000` |
| Empty | Refused, with the error below. |
| Invalid | `PORT must be an integer from 1 to 65535` |
| Needed by | Optional in every profile. The Docker run command sets it. See [Docker fixture preview](deployment.md#3-docker-fixture-preview). |

A port that is already taken is a different failure. Node reports `listen EADDRINUSE: address already in use` and exits with code 1.

### `DEALS_MODE`

| | |
|---|---|
| Purpose | Where store answers come from. |
| Allowed | `fixture` or `live`, in lower case. |
| Default | `fixture` |
| Empty | Refused, with the error below. |
| Invalid | `DEALS_MODE must be fixture or live` |
| Needed by | Local live and pilot live set it to `live`. Every other profile leaves it unset or `fixture`. |

In fixture mode the page carries an **Example data** label and no provider request is made. In live mode the server calls the provider with `AXIOMS_API_KEY`.

### `LOOKUP_CACHE_SECONDS`

| | |
|---|---|
| Purpose | How long one store's answer may be reused before the provider is asked again. |
| Allowed | A whole number of seconds, written in digits only. `0` turns reuse off. |
| Default | `900` (15 minutes) |
| Empty | Counts as unset. The default applies. |
| Invalid | `LOOKUP_CACHE_SECONDS must be a whole number of seconds, 0 or more` |
| Needed by | Optional in every profile. It applies in fixture mode too. |

A provider-stated lifetime can end an answer sooner. Errors are never stored. Answers are keyed by store, so two cards for the same store share one answer. The two Scarlett cards and the Nord share `guitarcenter.com`. The three cameras share `bhphotovideo.com`.

### `AXIOMS_API_KEY`

| | |
|---|---|
| Purpose | Bearer token for store savings at `https://mcp.axioms.ai/mcp/deals` and local claim checks at `https://mcp.axioms.ai/mcp`. |
| Allowed | Any non-blank string. Spaces around it are trimmed. |
| Default | None. |
| Empty, in fixture mode | Ignored. The variable is not read. |
| Empty, in live mode without pilot | **No startup error.** Claim checks are disabled. The server starts and answers store checks locally with HTTP 403 and `"error":"access"`. |
| Empty, in live pilot mode | `Live pilot requires a separate AXIOMS_API_KEY` |
| Invalid | In live pilot mode, a key equal to `ACCESS_TOKEN` or `PILOT_OPERATOR_TOKEN` is refused with the same error. The server cannot tell whether the provider accepts a key until the first check. |
| Needed by | Local live, hosted live and pilot live. |

On loopback, `DEALS_MODE=live` with a nonblank key enables **Check product claim** independently of comparison settings. Each click sends the displayed claim and manufacturer link, or checks a pending result. The server permits one [claim check](api.md#post-apiclaimscheck) at a time and ten calls per start, including follow-ups.

See [provider access](provider-access.md) for how to get and protect a key.

### `COMPARISON_MODE`

Turns on **Find buying options** on the comparison page. Allowed values are `off`, `fixture` and `live`. The server refuses to start with any other value, or when research does not match `DEALS_MODE`.

- `off` removes the research form. `fixture` returns example listings without contacting anyone. It requires a loopback server and `DEALS_MODE=fixture`.
- `live` requires a loopback server, `DEALS_MODE=live` and the selected provider’s key. The server admits one live comparison at a time and 20 per process start.
- `COMPARISON_PROVIDER=perplexity` uses `PERPLEXITY_API_KEY` by default. To use Serper, set `COMPARISON_PROVIDER=serper` and `SERPER_API_KEY`. Live research rejects unknown providers and missing or blank selected keys at startup. It never switches providers automatically.
- `COMPARISON_AI` is `off` or `claude`. With `claude`, which requires `COMPARISON_MODE=live`, a local Claude CLI picks a shortlist from the listings already found. It receives what the shopper typed, so the page asks them to leave out personal details. If this step fails, the listings still appear.
  The step uses the Claude CLI's own login. No API key from the server's environment is passed to it, so an `ANTHROPIC_API_KEY` set for the server is not used or billed. The CLI receives only `HOME`, `PATH`, `USER` and `LANG`, and, when set, the proxy variables `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` (in upper or lower case), the certificate variables `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE`, and the configuration variables `CLAUDE_CONFIG_DIR`, `XDG_CONFIG_HOME` and `TMPDIR`.

Hosted, pilot and container settings keep research and claim checks off. Empty comparison settings use their defaults. [Comparison validation guide](comparison-validation.md)

### `CASES_DIR`

The directory the local case pages read purchase-case files from, and where the purchase-case server's `case_save` tool writes them and `case_load` reopens them. Saving also creates an empty `.cases.lock` file there, which keeps two sessions from saving at once. Unset or empty, the case pages do not exist and both tools answer `not_configured`.

- The pages run on a loopback server only. The server refuses to start with `CASES_DIR` in the hosted, pilot or container profile, and when the directory does not exist.
- Each `<name>.json` file is one case, at `/cases/<name>`. A name is letters, digits, `-` and `_`.
- A case file can hold the shopper's postal code and the sellers they chose. `cases/` at the repository root is ignored by git, so `CASES_DIR=cases` keeps case files out of commits.

### `PUBLIC_HOST`

| | |
|---|---|
| Purpose | The public host name. With `ACCESS_TOKEN`, it turns hosted mode on. |
| Allowed | A host name alone, such as `cards.example.com`: letters, digits, hyphens and dots. No scheme, port, path, spaces or user name. Capitals are accepted and lowered. |
| Default | None. Hosted mode is off. |
| Empty | Counts as unset. |
| Invalid, set without `ACCESS_TOKEN` | `PUBLIC_HOST and ACCESS_TOKEN must be set together, or both left unset` |
| Invalid, wrong shape | `PUBLIC_HOST must be a host name alone, with no scheme, port or path` |
| Needed by | Hosted link and pilot. |

In hosted mode the server:

- listens on `0.0.0.0`;
- answers only requests whose `Host` header equals `PUBLIC_HOST` exactly, with no port, and answers 403 to every other host, including on `/health`;
- accepts API writes only with `Origin: https://<PUBLIC_HOST>`;
- marks cookies `Secure` and sends `Strict-Transport-Security: max-age=31536000`.

### `ACCESS_TOKEN`

| | |
|---|---|
| Purpose | In hosted link mode, the token in the access link `https://<PUBLIC_HOST>/?access=<ACCESS_TOKEN>`. In pilot mode, the passphrase guests type. |
| Allowed | At least 24 characters. In pilot mode it must also have no space at either end. |
| Default | None. Hosted mode is off. |
| Empty | Counts as unset. |
| Invalid, set without `PUBLIC_HOST` | `PUBLIC_HOST and ACCESS_TOKEN must be set together, or both left unset` |
| Invalid, too short | `ACCESS_TOKEN must be at least 24 characters` |
| Invalid, pilot mode, space at either end | `ACCESS_TOKEN must have no surrounding whitespace in pilot mode` |
| Needed by | Hosted link and pilot. |

For the access link, use characters that need no URL encoding. `openssl rand -hex 24` prints 48 such characters. A pilot passphrase may contain spaces in the middle; the server trims what the guest types before comparing.

### `PILOT_MODE`

| | |
|---|---|
| Purpose | Turns pilot mode on. Pilot mode replaces the access link with a passphrase form, caps admissions, and gives the metrics to the operator only. |
| Allowed | `0` or `1`. |
| Default | Off when unset. |
| Empty | Refused, with the first error below. |
| Invalid | `PILOT_MODE must be 0 or 1` |
| Invalid, `1` without hosted mode | `Pilot mode requires PUBLIC_HOST and ACCESS_TOKEN` |
| Invalid, unset while another pilot setting is set | `<NAME> is set but PILOT_MODE is not. Set PILOT_MODE=1 for a pilot run, or PILOT_MODE=0 to run without it`, where `<NAME>` is the first of `PILOT_REQUEST_LIMIT`, `PILOT_FEEDBACK_LIMIT`, `PILOT_GRANT_LIMIT` and `PILOT_OPERATOR_TOKEN` that is set |
| Needed by | Pilot. |

When `PILOT_MODE` is unset and any of `PILOT_REQUEST_LIMIT`, `PILOT_FEEDBACK_LIMIT`, `PILOT_GRANT_LIMIT` or `PILOT_OPERATOR_TOKEN` is set to a non-empty value, the server refuses to start, so pilot settings left in place without the switch never start a hosted server with no request ceiling and no guest cap. When `PILOT_MODE=0`, none of the other `PILOT_*` variables is read. A mistake in them goes unnoticed until pilot mode is turned on.

### `PILOT_OPERATOR_TOKEN`

| | |
|---|---|
| Purpose | The bearer token that reads `GET /api/metrics` in pilot mode. A guest's cookie does not open the metrics. |
| Allowed | At least 24 characters, no space at either end, and different from `ACCESS_TOKEN`. |
| Default | None. |
| Empty | Refused in pilot mode, with the second error below. |
| Invalid, space at either end | `PILOT_OPERATOR_TOKEN must have no surrounding whitespace` |
| Invalid, missing, short, or equal to `ACCESS_TOKEN` | `PILOT_OPERATOR_TOKEN must be distinct from ACCESS_TOKEN and at least 24 characters` |
| Needed by | Pilot, fixture and live. |

### `PILOT_GRANT_LIMIT`

| | |
|---|---|
| Purpose | The number of admissions the process will issue. Each correct passphrase entry from a browser without a valid grant uses one. |
| Allowed | A whole number, 1 or more, written in digits only. |
| Default | `25` |
| Empty | Refused, with the error below. |
| Invalid | `PILOT_GRANT_LIMIT must be a whole number of at least 1` |
| Needed by | Optional in pilot, fixture and live. |

The count never goes down while the process runs. An expired admission does not free a place, and a guest who enters the passphrase on two devices uses two. A guest who enters it again in a browser that still holds a valid grant keeps that grant and uses no place. A browser whose grant has expired, or whose `access` cookie is unknown or malformed, uses a new one. When the limit is reached the next correct entry from a browser without a valid grant gets HTTP 503 and a page headed **Pilot session is full**. A guest already admitted who enters the passphrase again is redirected as usual. The metrics do not report how many admissions have been issued.

### `PILOT_REQUEST_LIMIT`

| | |
|---|---|
| Purpose | The ceiling on outbound HTTP requests to the provider for this process. |
| Allowed | A whole number, 0 or more, written in digits only. `0` sends nothing to the provider. |
| Default | None. It is required in live pilot mode. |
| Empty | Refused in live pilot mode, with the error below. |
| Invalid | `PILOT_REQUEST_LIMIT must be a whole number of at least 0` |
| Needed by | Pilot live. In pilot fixture mode it is not read, so any value is accepted. |

See [sizing the pilot request limit](#sizing-the-pilot-request-limit).

### `PILOT_FEEDBACK_LIMIT`

| | |
|---|---|
| Purpose | The ceiling on feedback reports sent to the provider for this process. Each report also uses one request from `PILOT_REQUEST_LIMIT`. |
| Allowed | A whole number from 0 to `PILOT_REQUEST_LIMIT`, written in digits only. `0` turns guest feedback off: offers are shown without a feedback form. |
| Default | The smaller of `5` and `PILOT_REQUEST_LIMIT`. |
| Empty | Refused in live pilot mode, with the first error below. |
| Invalid | `PILOT_FEEDBACK_LIMIT must be a whole number of at least 0` |
| Invalid, above the request limit | `PILOT_FEEDBACK_LIMIT must not exceed PILOT_REQUEST_LIMIT` |
| Needed by | Optional in pilot live. In pilot fixture mode it is not read, and feedback is always off. |

The largest value the three whole-number pilot settings accept is 9007199254740991.

### `FIXTURE_LISTEN_ALL`

| | |
|---|---|
| Purpose | Makes a fixture-mode server listen on `0.0.0.0` instead of `127.0.0.1`, so a container can publish its port. |
| Allowed | `1` turns it on. |
| Default | Off. |
| Empty or any other value | Off, with no error. `true` does not turn it on. |
| Needed by | Docker fixture. The `Dockerfile` sets it. |

It has no effect in live mode. It does not change which hosts are answered: without hosted settings the server still answers only `127.0.0.1:<PORT>` and `localhost:<PORT>`.

### `VERCEL`

| | |
|---|---|
| Purpose | Refuses a Vercel deployment. With `1`, the server stops at startup, whatever else is set, before it reads any other setting or opens a port. |
| Allowed | Leave it unset. |
| Default | Off. |
| Empty or any other value | Off, with no error. |
| `1` | `Vercel deployment is disabled. Rehearse fixtures locally and run live pilots on a single controlled instance.` |
| Needed by | No profile. Fixture runs are local or on the Docker host's loopback address. |

### `NODE_USE_ENV_PROXY`

| | |
|---|---|
| Purpose | Read by Node itself, not by the application. With `1`, Node's built-in `fetch` sends requests through the proxy named in `HTTPS_PROXY`, and honours `NO_PROXY`. |
| Allowed | `1` turns it on. |
| Default | Off. Node's `fetch` then connects directly and ignores `HTTPS_PROXY`. |
| Empty or invalid | Not checked by the application. No startup error. |
| Needed by | Any live profile on a network where outbound HTTPS must go through a proxy. |

Set it in the real environment of the server process: the shell, the service definition or the host's settings. **It does not work from `.env`.** On Node v24.23.0, `NODE_USE_ENV_PROXY=1` in `.env` was ignored and `fetch` connected directly. `HTTPS_PROXY` itself may be in `.env`.

### Set but not read

The `Dockerfile` sets `NODE_ENV=production`. No code in `src/` reads `NODE_ENV`. Whether a dependency reads it was not checked.

## Which settings go together

Lines in angle brackets are placeholders. Replace them; never commit the result.

### Local fixture

No setting is needed.

```sh
npm run demo
```

### Local live

Save these settings in `.local.env`, then run `npm start`.

```sh
AXIOMS_API_KEY=<your provider key>
PERPLEXITY_API_KEY=<your search key>
```

### Hosted link

```sh
PUBLIC_HOST=cards.example.com
ACCESS_TOKEN=<random string, 24 characters or more>
```

Add `DEALS_MODE=live` and `AXIOMS_API_KEY` for live answers. Hosted link mode has no request limit of its own.

### Pilot fixture rehearsal

```sh
PUBLIC_HOST=cards.example.com
ACCESS_TOKEN=<guest passphrase, 24 characters or more>
PILOT_MODE=1
PILOT_OPERATOR_TOKEN=<operator token, 24 characters or more, different from the passphrase>
PILOT_GRANT_LIMIT=25
```

No provider key is needed. `PILOT_REQUEST_LIMIT` and `PILOT_FEEDBACK_LIMIT` are not read, so the rehearsal does not prove those two values are valid.

### Pilot live

```sh
DEALS_MODE=live
AXIOMS_API_KEY=<the operator's provider key>
PUBLIC_HOST=cards.example.com
ACCESS_TOKEN=<guest passphrase, 24 characters or more>
PILOT_MODE=1
PILOT_OPERATOR_TOKEN=<operator token, 24 characters or more>
PILOT_GRANT_LIMIT=25
PILOT_REQUEST_LIMIT=<whole number from the allowance ledger>
PILOT_FEEDBACK_LIMIT=0
```

The three secrets must be three different values. Leave `PILOT_FEEDBACK_LIMIT` out to allow up to five guest reports.

### Docker fixture

The image sets these itself:

```sh
NODE_ENV=production
DEALS_MODE=fixture
FIXTURE_LISTEN_ALL=1
```

The run command adds one:

```sh
PORT=43173
```

### Combinations the server refuses

| Combination | Startup error |
|---|---|
| `VERCEL=1`, with any other settings or none | `Vercel deployment is disabled. Rehearse fixtures locally and run live pilots on a single controlled instance.` |
| `PUBLIC_HOST` without `ACCESS_TOKEN`, or the reverse | `PUBLIC_HOST and ACCESS_TOKEN must be set together, or both left unset` |
| `PILOT_MODE` unset, and `PILOT_REQUEST_LIMIT`, `PILOT_FEEDBACK_LIMIT`, `PILOT_GRANT_LIMIT` or `PILOT_OPERATOR_TOKEN` set to a non-empty value | `<NAME> is set but PILOT_MODE is not. Set PILOT_MODE=1 for a pilot run, or PILOT_MODE=0 to run without it`, naming the first of the four that is set |
| `PILOT_MODE=1` without `PUBLIC_HOST` and `ACCESS_TOKEN` | `Pilot mode requires PUBLIC_HOST and ACCESS_TOKEN` |
| `PILOT_MODE=1` and `ACCESS_TOKEN` with a space at either end | `ACCESS_TOKEN must have no surrounding whitespace in pilot mode` |
| `PILOT_MODE=1` and `PILOT_OPERATOR_TOKEN` missing, shorter than 24 characters, or equal to `ACCESS_TOKEN` | `PILOT_OPERATOR_TOKEN must be distinct from ACCESS_TOKEN and at least 24 characters` |
| `PILOT_MODE=1`, `DEALS_MODE=live`, and `AXIOMS_API_KEY` missing, blank, or equal to `ACCESS_TOKEN` or `PILOT_OPERATOR_TOKEN` | `Live pilot requires a separate AXIOMS_API_KEY` |
| `PILOT_MODE=1`, `DEALS_MODE=live`, and no `PILOT_REQUEST_LIMIT` | `PILOT_REQUEST_LIMIT must be a whole number of at least 0` |
| `PILOT_FEEDBACK_LIMIT` greater than `PILOT_REQUEST_LIMIT` in live pilot mode | `PILOT_FEEDBACK_LIMIT must not exceed PILOT_REQUEST_LIMIT` |

The server checks `VERCEL`, `PORT`, `DEALS_MODE`, `LOOKUP_CACHE_SECONDS`, the `PUBLIC_HOST` and `ACCESS_TOKEN` pair, pilot settings, [comparison settings](#comparison_mode) and finally the shape of `PUBLIC_HOST` and `ACCESS_TOKEN`.

### Combinations the server accepts but that do not do what you want

These start without an error.

| Combination | What happens |
|---|---|
| `DEALS_MODE=live` with no `AXIOMS_API_KEY`, outside pilot mode | Every store check answers 403 `access`. Claim checks are hidden. Search has its own credentials. |
| `FIXTURE_LISTEN_ALL=1` with `DEALS_MODE=live` and no hosted settings | The setting is ignored. The server listens on `127.0.0.1` only, so a container's published port reaches nothing. |
| `PILOT_*` settings with `PILOT_MODE=0` | They are ignored and not validated. |
| `PILOT_REQUEST_LIMIT` or `PILOT_FEEDBACK_LIMIT` in pilot fixture mode | They are ignored and not validated. |
| `PILOT_REQUEST_LIMIT` from 1 to 4 | The allowance is spent on session setup and no guest gets an answer. See below. |
| `NODE_USE_ENV_PROXY=1` in `.env` | Node ignores it there. |

## Secrets

Keep these credentials private.

| Variable | What it opens |
|---|---|
| `PERPLEXITY_API_KEY`, `SERPER_API_KEY` | Access to the selected search account. |
| `AXIOMS_API_KEY` | The provider account and its daily allowance. |
| `ACCESS_TOKEN` | The hosted card, and in pilot mode a guest admission. |
| `PILOT_OPERATOR_TOKEN` | The pilot metrics. |

A live pilot requires distinct values for `AXIOMS_API_KEY`, `ACCESS_TOKEN` and `PILOT_OPERATOR_TOKEN`.

A secret may live in three places:

1. **The shell** of the person starting the server, for one run.
2. **A local environment file** in the project folder. See [local credentials](#local-credentials) for file precedence.
3. **The host's secret store**, delivered to the process as environment variables.

A secret must never appear in:

- **git**: not in a commit, a branch, an issue or a pull request;
- **an image**: not in the `Dockerfile`, a build argument or a copied file;
- **logs**: not in the application's, the proxy's or the shell's;
- **chat**, email, screenshots or screen shares.

What the code does to help:

- The Docker image contains no credential. `.dockerignore` admits only `Dockerfile`, `package.json`, `package-lock.json` and `src/` into the build. The `Dockerfile` sets only `NODE_ENV`, `DEALS_MODE` and `FIXTURE_LISTEN_ALL`. Its start command does not load `.env`.
- Startup errors and the request log never contain a token, a passphrase, a cookie or the provider key. The tests assert this for the access token, the operator token and both cookies.
- The access cookie holds a random grant, not `ACCESS_TOKEN`.

What the code cannot do:

- The access link carries `ACCESS_TOKEN` in the URL. The server never logs it, but a proxy in front may. See [what the proxy must do](deployment.md#what-the-proxy-must-do).
- A secret typed on a command line can stay in shell history. Prefer `.env` or the host's secret store.

`.env.example` holds commented placeholders only. For local web use, copy it to `.local.env`, then uncomment and fill in the settings you need. Keep all real credentials in the ignored copy.

To rotate a secret, change the value and restart. A restart also ends every admission, whatever changed.

## Sizing the pilot request limit

`PILOT_REQUEST_LIMIT` counts **outbound HTTP requests to the provider**, not store checks. The count is taken in one place: the `fetch` wrapper that `src/deals/live.ts` gives the MCP transport calls `budget.dispatch()` before every request. `src/deals/budget.ts` refuses the request with `pilot_budget_exhausted` once the count reaches the limit.

### What counts

| Request | When it is sent | Count | Confirmed by |
|---|---|---|---|
| `POST` `initialize` | The first check or report after start opens a provider session | 1 | test |
| `POST` `notifications/initialized` | Same | 1 | test |
| `GET` standing stream | Same | 1 | test |
| `POST` `tools/list` | One request per discovery page | 1–10 per session | `test/session.test.ts` |
| `POST` `tools/call`, checkout | Each fresh lookup dispatches `axioms_resolve_checkout` first | 1 | test |
| `POST` `tools/call`, store verification | Each fresh lookup when the session advertises `get_merchant_verification` and the allowance covers it | 1 | test |
| `POST` `tools/call`, report | Each guest feedback report. It also counts against `PILOT_FEEDBACK_LIMIT` | 1 | test |
| `DELETE` | At shutdown, to end the session. Also after a session open fails part-way | 1 | test, for shutdown. Local run against a stub, for a failed open |

Discovery first finds checkout and reporting. After checkout starts, optional store verification can read additional pages within the same ten-page cap. Every extra page costs one request. If the optional search fails, a valid checkout still reaches the reader.

With one page of discovery, setup costs four requests. The tests `a pilot counts the verification request, and a budget refusal for it becomes null` and `a pilot charges for setup, discovery, lookup, standing GET, and DELETE` in `test/deals.test.ts` cover the two tool lists.

| Advertised lookup tools | First fresh lookup including setup | Later fresh lookup | Shutdown with an open session |
|---|---:|---:|---:|
| Checkout and store verification | 6 | 2 | 1 |
| Checkout only | 5 | 1 | 1 |

- A check served from a stored answer costs **0**. With reuse on, so does a second check for the same store that arrives while the first is still in flight.
- A check made while the server holds lookups after a provider rate limit costs **0**. The server answers it with 429 `rate_limited` and sends nothing. See [provider access](provider-access.md#when-a-live-check-fails).
- A call that passes its 10-second deadline costs only the requests already sent. No `notifications/cancelled` request follows. The one exception is a session that is still being opened when the deadline passes: once the provider has issued a session id, the server ends that session with one `DELETE`, under its own one-second deadline, and in a pilot that `DELETE` counts against the allowance. The test is `an abandoned discovery can still terminate its negotiated remote session` in `test/session.test.ts`.
- A **feedback report** costs **1** on an open session. A report that opens a session also pays setup.
- A clean **shutdown** costs **1**.

A request is charged when it is sent, whatever comes back. A provider error, a rate-limit answer or a timeout still spends it.

The following costs assume one discovery page per session.

| Event | Cost | Confirmed by |
|---|---|---|
| The provider drops the session, then the next call | Four to reopen plus the tool requests for the next action (six total for a fresh lookup with store verification). The adapter retires the session without replay or `DELETE` | test |
| Discovery omits a required checkout or reporting tool | 5 on **every** check: four to open, one `DELETE`, and the guest sees an access error | local run against a stub |

The last row matters. With a key that is not entitled to the deals tools, each guest click spends five requests and returns nothing. Make one check yourself before you admit guests.

### Why 1 to 4 are wasteful

Sending the first checkout requires at least five requests with one discovery page. With a limit of 1, 2, 3 or 4, the server spends the whole allowance opening the session and is refused before it can send the lookup. Guests get "This pilot has used its store checks for now", and the provider account has still been charged for the setup requests. A test with limits of 2 and 4 confirms that no tool call is sent. A local run with a limit of 3 gave the same result.

| Limit | Result |
|---|---|
| `0` | Nothing is sent to the provider. Every check answers 429 `pilot_budget_exhausted`. Use it to rehearse the exhausted state in live mode. |
| `1` to `4` | Setup requests are sent and charged. No lookup completes. |
| `5` | One lookup. The shutdown `DELETE` is refused locally, so the provider session is not ended cleanly. |
| `6` | With store verification advertised, the first lookup spends all six. Shutdown cannot send its `DELETE`. Checkout alone leaves one for shutdown. |
| `7` | One lookup with store verification and one shutdown, if no further calls intervene. |

### Working out a value

Add up:

1. **4** to open the session with one discovery page, plus one for each additional page.
2. **2 for each fresh lookup** when store verification is advertised, or **1** for checkout alone. With the default `LOOKUP_CACHE_SECONDS=900` and one store, that is at most one every 15 minutes. A shorter provider lifetime or a retry after an error can add another fresh lookup. Retries during a rate-limit hold cost zero.
3. **1 for each feedback report** you allow, up to `PILOT_FEEDBACK_LIMIT`.
4. **1** for the shutdown.
5. **A reserve** for recovery. Allow six for one additional cold lookup with both tools, including its four setup requests. An extra discovery page costs one more.

An example, not a recommendation: a 90-minute session, one store, the default cache, five feedback reports, six fresh lookups with store verification, and room for one additional cold lookup after session loss.

```text
4 setup + (6 lookups × 2) + 5 reports + 1 shutdown + 6 recovery = 28 requests
```

Then check that number against what the provider account can afford.

### What the application cannot know

- **The provider's own cap is per account and outside the application's knowledge.** The application never learns how much of it remains. It sees the cap only as a rate-limit answer, which the card shows as "SimplyCodes is limiting store checks." See [provider access](provider-access.md) for the cap and how to keep a ledger.
- **Other uses of the same key.** A developer's rehearsal, another process or another tool draws on the same account. `PILOT_REQUEST_LIMIT` does not see them.
- **Earlier runs.** The count is held in memory and starts at zero on every start. A restart hands the process the full `PILOT_REQUEST_LIMIT` again, although the account has already been charged for the earlier run. Turn off automatic restarts for a pilot, and charge a stopped run's whole allowance to the ledger unless you read its final count.
- **Whether the provider counts setup requests** against its cap. Counting every request is the conservative choice, and it is what the application does.

The operator can read the running count at any time. In live pilot mode `GET /api/metrics` returns a `pilotBudget` object with `limit`, `dispatched`, `remaining`, `feedbackLimit` and `feedbackDispatched`. See [reading the metrics](deployment.md#reading-the-metrics).

Outside pilot mode there is no request limit at all. A live server in the local or hosted link profile sends a provider request for every check that the cache does not answer.

## How this page was checked

Checked against the code on 2026-12-06 with Node v24.23.0.

| Statement | How |
|---|---|
| Error text for `PORT`, `DEALS_MODE`, `LOOKUP_CACHE_SECONDS`, `PUBLIC_HOST`, `ACCESS_TOKEN`, `PILOT_MODE`, `PILOT_OPERATOR_TOKEN` and `PILOT_GRANT_LIMIT` | Started `src/server.ts` in fixture mode with the bad value and read stderr. |
| Error text for `AXIOMS_API_KEY`, `PILOT_REQUEST_LIMIT` and `PILOT_FEEDBACK_LIMIT` | Called `pilotSettings` from `src/pilot.ts` directly. The server was not started in live mode. |
| Listening address and host rule for each profile | Started each profile in fixture mode and sent requests on loopback. |
| `VERCEL=1`; live mode with no key | Code reading and the test suite. Not run. |
| What counts against the request limit | The tests named above, plus a local run of `src/deals/live.ts` against a stub in place of the provider. |
| `.env` loading, shell precedence and `NODE_USE_ENV_PROXY` | Local runs of Node v24.23.0 against a loopback listener. |
| Docker image contents | Reading `Dockerfile` and `.dockerignore`. No image was built. |

## Private HTTPS Commerce plugin

The plugin runs in its own Node 24 process. Run the same image for the managed and self-hosted deployments. Each deployment needs its own public HTTPS origin, OAuth audiences, PostgreSQL 16 database, Vault KV v2 mount and secrets. Replicas of one deployment share those settings. The first startup binds the database to the profile, origin, issuer, Vault origin and mount. Keep the local web app and its environment separate.

### Required startup settings

Supply settings through the deployment's protected environment. The plugin does not load local dotenv files. Use distinct high-entropy secrets, at least 24 printable ASCII characters each, without spaces. Never put a secret in a command line, checked-in file or image layer. JSON settings reject duplicate keys.

| Variable | Value |
|---|---|
| `COMMERCE_PROFILE` | `managed` or `self-hosted` |
| `COMMERCE_ORIGIN` | Canonical public HTTPS origin on port 443, without a trailing slash, path or query |
| `COMMERCE_TRUSTED_PROXY` | One literal IP address of the immediate TLS proxy, as observed by the Node process. A zone id such as `%eth0` is rejected. Addresses are compared, so `10.0.0.5` also matches the IPv4-mapped form `::ffff:10.0.0.5` |
| `COMMERCE_DATABASE_URL` | Protected PostgreSQL URL with a database name. Use `?sslmode=verify-full` outside loopback. Other query settings are rejected. |
| `COMMERCE_ISSUER` | HTTPS OpenID Connect issuer with S256 PKCE, token introspection and revocation notifications |
| `COMMERCE_CLIENT_ID`, `COMMERCE_CLIENT_SECRET` | Confidential browser client and secret. Register the exact redirect at the origin plus `/auth/callback`. |
| `COMMERCE_GRANT_KEY` | Separate random 32-byte key encoded as unpadded base64url for encrypted, short-lived grant proofs |
| `COMMERCE_REVOCATION_SECRET` | Independent bearer secret for issuer notifications only |
| `COMMERCE_CLIENTS` | Nonempty JSON array of registered API clients with unique `clientId`, one `host` and a nonempty `scopes` array |
| `COMMERCE_MEMBERS` | Nonempty JSON array of invited accounts, each with `tenant` and `subject` |
| `COMMERCE_VAULT_ORIGIN`, `COMMERCE_VAULT_MOUNT`, `COMMERCE_VAULT_TOKEN` | HTTPS Vault origin, single-segment mount and dedicated token. Allow create, update and read under the mount's `data/*` and deletion under `metadata/*` for permanent version cleanup. |
| `COMMERCE_POLICY_REVISION` | Operator version string. Change it when access policy changes so old plans need fresh consent. |
| `COMMERCE_DAILY_LIMITS` | JSON object with nonnegative integer limits for `perplexity`, `seller`, `axioms`, `simplycodes` and `ecb`. Zero disables that source. Limits apply per UTC day and account across clients. |

**Example data** for the three JSON settings, with every research source disabled. These values demonstrate the shapes only.

```json
{
  "COMMERCE_CLIENTS": [
    {"clientId":"example-chat","host":"claude","scopes":["commerce:preview","commerce:read","commerce:compare"]},
    {"clientId":"example-api","host":"rest","scopes":["commerce:preview","commerce:read","commerce:compare"]}
  ],
  "COMMERCE_MEMBERS": [{"tenant":"example","subject":"developer"}],
  "COMMERCE_DAILY_LIMITS": {"perplexity":0,"seller":0,"axioms":0,"simplycodes":0,"ecb":0}
}
```

Register each assistant separately as `claude`, `chatgpt`, `gemini` or `grok`. Use `rest` for the API and SDK. The issuer must bind exactly one resource audience to each token, the origin plus `/mcp` or `/v1` respectively. Use a maximum ten-minute bearer lifetime. Introspection must return active status, bearer type, issuer, audience, tenant, subject, client ID, scopes, issued and expiry times and a positive integer `grant_version`. Advance that version on replacement. Browser ID tokens must identify the same tenant and subject.

Send an authenticated JSON POST to `/auth/revocation` with the dedicated bearer secret and fields `iss`, `tenant`, `sub`, `client_id`, `grant_version`. This removes the exact grant's workspace, browser sessions and provider links. A signed-in developer can also disconnect in `/settings/providers`. Revoking a Commerce link does not rotate an operator's environment key.

### Provider settings

Enable a provider only after confirming deployment and scope rights. Unknown provider balances stay unknown. Quotas count every outgoing request including session setup and cleanup. Each approved Axioms or SimplyCodes session allows one initialization, one initialized notification, one standing stream and one cleanup. SimplyCodes also allows up to ten discovery pages.

- Set `COMMERCE_PERPLEXITY_ALLOWED=1` for individual write-only Perplexity key entry. Default is disabled.
- Register each deployment's exact HTTPS origin plus `/settings/providers/callback` as a separate [Axioms OAuth client](https://developers.axioms.ai/#oauth). Keep the Commerce browser client and the upstream client separate. Omit all `COMMERCE_AXIOMS_*` settings to disable linking.
- For the public Axioms client, set `COMMERCE_AXIOMS_ISSUER=https://auth.axioms.ai/api/auth`, `COMMERCE_AXIOMS_CLIENT_ID` to the registered ID, `COMMERCE_AXIOMS_TOKEN_AUTH_METHOD=none`, `COMMERCE_AXIOMS_RESOURCE=https://mcp.axioms.ai` and `COMMERCE_AXIOMS_SCOPES="fact_checking offline_access"`. Omit `COMMERCE_AXIOMS_CLIENT_SECRET`. Commerce requires S256 PKCE and sends the same resource during authorization, code exchange and refresh. Each invited member grants access in the provider's browser prompt.
- `offline_access` asks for a refresh token, so members can renew without signing in again. Confirm that the registration allows it. If the provider returns no refresh token, the connection works until its access ends and the member then reconnects. Changing any configured scope requires existing members to reconnect.
- Existing confidential registrations default to `client_secret_basic`. They require `COMMERCE_AXIOMS_CLIENT_SECRET` and omit `COMMERCE_AXIOMS_RESOURCE`. The issuer must support RFC 8414 discovery, S256 and the configured method. Commerce refuses an authentication method mismatch. Changing the registration or resource requires fresh consent.
- Store offers are off by default. Enabling them requires all three space-separated lists, `COMMERCE_AXIOMS_MERCHANT_SCOPES` distinct from Truth permissions, registered `COMMERCE_PROMOTION_HOSTS` with explicit display permission and exact lowercase `COMMERCE_MERCHANTS` domains. Gemini cannot be enabled.
- Only a self-host with exactly one invited member may set `COMMERCE_OPERATOR` to that member's JSON account and provide `COMMERCE_OPERATOR_PERPLEXITY` or `COMMERCE_OPERATOR_AXIOMS`. Perplexity still requires explicit permission. An operator Axioms credential permits Truth only and cannot be combined with Axioms OAuth. The service never reads local web credentials.

### Startup and operation

Back up the database and Vault before a change. With protected settings injected, apply migrations once before starting replicas.

```sh
node src/plugin/migrate.ts
node src/plugin/start.ts
```

The migration command needs only `COMMERCE_DATABASE_URL`. It takes a transaction lock, checks the ordered SQL history and applies pending files together. A failure rolls back that transaction. Stop traffic before a rollback. Restore the previous matching image and consistent database and Vault backups, reconcile all revocations before resuming and discard stale approvals. Never replay interrupted requests.

For the Linux CI job only, an isolated PostgreSQL service listens on loopback. `TEST_DATABASE_URL` names that disposable test database. The job exercises the non-root image and overrides its normal startup command for the migration step.

```sh
docker build -f Dockerfile.plugin -t commerce-plugin:pilot .
docker run --rm --network host -e COMMERCE_DATABASE_URL="$TEST_DATABASE_URL" commerce-plugin:pilot node src/plugin/migrate.ts
```

In production, keep HTTP port 3000 private and accessible only to the configured proxy. Terminate TLS on 443, reject other hosts, strip incoming forwarding headers, set the canonical Host and overwrite `X-Forwarded-Proto` with `https`. Preserve Origin, cookies, authorization and response security headers. Do not rewrite redirect paths or retry POSTs. Limit requests at the edge to 64 KiB bodies, 16 KiB headers and 8 KiB request targets, with rate and connection limits. Allow at least three minutes for a confirmed research response. Disable access and error logs containing request lines, query strings, headers, payloads or upstream errors. Apply the same restrictions to traces and database logs.

Startup and one-minute maintenance passes purge expired data, abandoned work, old allowances and pending secret deletions. Logical expiry takes effect immediately. The process emits cumulative per-replica aggregate counts and milliseconds each minute. Collect deltas for the proxy and service separately. Divide `firstComparisonMs` by `firstComparisons` for mean time from first activation to first saved comparison, and `withEvidence` by `sources` for coverage. `repeatComparisons` counts comparisons after the first in an active workspace. When replicas save comparisons concurrently, only the first committed comparison counts toward `firstComparisons`. No distinct-person tracking, public metrics route or local application routes are enabled.
