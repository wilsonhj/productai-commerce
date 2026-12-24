# Product Research Advisor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a shopper compare exact variants on traceable product facts, see unresolved criteria and take one selected model into seller comparison.

**Architecture:** A local Codex skill reads sources and uses the existing local purchase server for authorized Truth Graph calls. A bounded, deterministic CLI evaluates normalized evidence. Separate fixture journeys exercise the same public CLI used by the skill.

**Tech Stack:** Node 24, ESM, existing Zod 4 if useful, node:test, Markdown and the existing stdio MCP.

**Spec:** [Approved local Product Research Advisor design](../specs/2026-12-23-product-research-advisor-design.md)

## Global Constraints

- Read the spec and `AGENTS.md`. No new dependency, hosted service, API, provider script, credential, database, purchase or merchant lookup. All automated checks are offline. Label synthetic material **Example data** and use reserved example domains.
- Workstreams 1–3 own disjoint files. Start them together after the plan commit. Commit by explicit path. The controller runs integration and review against the combined branch. Do not edit existing server behavior, the hosted plugin or the seller skill.
- A is `.agents/skills/research-products`. The command is `node .agents/skills/research-products/scripts/assess-fit.mjs`. Feed one JSON object via stdin, maximum 256 KiB. Successful stdout is JSON. Invalid input returns nonzero, a field path on stderr without source values and no stdout. No filesystem writes or network in the evaluator.
- Exact JSON input is `{asOf, candidates, requirements, observations}`. Dates are real UTC ISO instants ending in Z (optional milliseconds). IDs are unique within each collection. Repeated public source locators are allowed.
  - `candidates` (2–5) contain `{id, variant, resolved}` where variant is the full identifying description and resolved is boolean.
  - `requirements` contain `{id, attribute, op, target, unit?, kind?}`. Operators are `eq|lt|lte|gt|gte`. Numeric targets need a canonical unit. Strings and booleans use exact equality without units. Default kind is `objective`. Kind `personal` requires boolean equality. For a guaranteed maximum use the documented upper bound as its own attribute.
  - `observations` contain `{id, candidateId, attribute, source, scope, locator, observedAt, value, unit?, original?, expiresAt?, version?, qualifier?}`. A numeric value or inclusive pair `[min,max]` requires a matching unit and an `original` string preserving units and conversion basis. Other values are booleans or strings. Locator is a clean public HTTPS URL or safe local citation label. Scope `exact|other` describes whether variant, market and version apply. Mark outdated firmware as other. Sources `manufacturer|manual|measurement` settle objective facts. `audition` settles personal tests only. `review|owner|guidance|corroboration` never settle a hard requirement. `dispute` repeats a deciding source's value that an applicable Axioms finding challenges, with mandatory expiry. Corroboration also requires expiry. Use no raw response, secret, local path or user identifier. An observation must name a known candidate and a requested attribute. Remove unused rows when editing requirements.
  - Successful output `{results:[{candidateId,status,checks:[{requirementId,status,reason,citations,disagreement}]}]}` follows input order. Citation arrays hold observation IDs supporting the result, including applicable disputes. Use check statuses `pass|fail|unknown`, candidate statuses `fits|excluded|needs_evidence|compare_only`. Keep user-facing explanations in the skill. The helper returns concise stable reasons. No prices, scores or winner field.
- A missing, stale, future, out-of-scope or unconfirmed fact cannot decide fit. Use inclusive observation time and exclusive expiry. A newer observation does not erase contradictions. Compare before rounding. Preserve all check outcomes, even after one failure.

## Review Focus

1. False, zero and strict equality on interval endpoints must survive normalization.
2. Invalid calendar dates, stale contradictions and future sightings must not become current evidence.
3. Duplicate IDs, unknown references, personal locators, huge input and invalid units must fail without leaking inputs.
4. A similarly named instrument, an unsolicited reviewer opinion or an unapproved consult must never become a verified fact.
5. Changing constraints must not silently re-query a provider, lose contradictions or transfer a temporary case into a purchase.

---

### Task 1: Implement the offline evaluator

**Files:** Create `.agents/skills/research-products/scripts/assess-fit.mjs` and `test/research-products.test.ts`.

**Interfaces:** Consume the global stdin contract and emit the global results. No dependency on the other tasks. Use Node child processes in tests to exercise stdin, exit status and both streams.

- [x] Write failing tests for a minimal two-variant decision, input order, personal yes/no, zero, all comparison operators, strict and inclusive interval boundaries including equality inside a non-singleton range, and a candidate with no requirements.
- [x] Run `node --test test/research-products.test.ts` and confirm the command is missing.
- [x] Add failure tests for invalid dates, inverted ranges, IDs, references, missing original units, invalid targets, wrong units, unsafe locators, unknown keys, outsize input and invalid JSON. Check that rejected secret-like values never appear in output.
- [x] Implement strict bounded parsing with field-level errors and no echo of invalid input. Check real dates and finite numbers. Enforce the input contract. Prefer the project's existing validators where practical.
- [x] Test exact evidence vs mismatched, stale and future rows, expiration at the decision instant, absent data, a current dispute, corroboration alone, conflicting values on either side or the same side of a threshold and a failed requirement alongside an unknown.
- [x] Implement per-check evaluation. Exclude unusable observations. Hold applicable disputes and crossing ranges as unknown. Keep distinct values visible via disagreement and citations. Exclude any resolved candidate with a failed check, otherwise hold unknowns, then fit. Unresolved identities always need evidence. Zero requirements on resolved identities produce compare_only.
- [x] Re-run the focused tests until all pass. Inspect one JSON answer directly and commit only the two owned paths.

### Task 2: Build the guided research skill

**Files:** Create `.agents/skills/research-products/SKILL.md` and `.agents/skills/research-products/references/evidence.md`. Modify `docs/purchase-decisions.md` for the entry point and offline walkthrough.

**Interfaces:** Consume the global CLI and the documented local case tools in `src/engine/server.ts`. Link to Task 3's fixtures under `test/fixtures/research-products/{keyboards,cameras,laptops}.json` and its `README.md`.

- [x] Before authoring, confirm the skill is missing and trace the actual local schemas and approval paths, including pending and unsupported states. Review the existing purchase skill's trigger.
- [x] Write concise frontmatter and steps routing product-choice questions to `$research-products`. Cover mixed intent, a single material clarification, ambiguous generations, 2–5 choices, separating observations, subjective needs, disagreements, ownership reports, dated sources, injection resistance, missing evidence and the no-tools fallback.
- [x] Document the entire evaluator contract in the reference with one runnable two-candidate JSON input and expected outcome. Include range handling, personal tests, a normalized conversion, disputed evidence, locator safety and feedback to the shopper. Keep prices and subjective preferences out of objective ranking.
- [x] Pin the consent workflow to real local arguments. Temporary context requires permission if assumed. No case without an exact item and context. Ground the proposed winner once with explicit permission, preview consults and atomic claims separately and restrict reuse. Include safe handling of wrong shelves, expired grades, exhausted checks and a single requested delayed follow-up. Only offer the handoff to the existing skill. Start fresh on selection and explicit buying intent.
- [x] Add an entry to the purchase guide with fixture replay, expected results, an example prompt, and how to validate without network. Review prompt outcomes against the spec for no coverage, personal feel and handoff. Verify relative links and example JSON against the CLI when available.
- [x] Commit only the three owned files.

### Task 3: Exercise independent cross-category fixtures

**Files:** Create `test/fixtures/research-products/keyboards.json`, `cameras.json`, `laptops.json`, `README.md` in that directory and `test/research-products-journeys.test.ts`.

**Interfaces:** Consume the global command as a black box. Each JSON file contains one valid input, with no extra wrapper or expected answers. Fixtures use fixed timestamps. Label this directory and every human-readable example **Example data** in the README.

- [x] Write a black-box test that reads the three inputs and asserts exact candidate statuses and deciding check citations. Verify it fails on absent fixtures or command with `node --test test/research-products-journeys.test.ts`.
- [x] Build the keyboard fixture with Electro 7 HP, Stage 4 73, Compact and V-STAGE 88. Test strict 30 lb, 37 lb and 48.5 lb changes on the same observations. Include the two Roland values with distinct IDs and a mismatched 61 review. Verify the 61 never settles the HP. Test a private 29–31 lb manual, a documented maximum and an audition.
- [x] Add camera body vs kit/native mount and laptop 16 vs 24 GB cases. Assert no implied price or eligibility and no model substitution. Confirm repeated runs are identical.
- [x] Document offline walkthrough prompts, expected answers and attempted call counts for declined grounding, edited consult, delayed checks, unavailable provider and fresh purchase handoff. Distinguish stub scenarios from live verification.
- [x] Re-run the journey tests once Task 1 is present. Report any mismatch to the controller. Commit only the owned fixture and journey paths.

## Integration and release checks

- [x] Inspect all diffs and review each task against the approved spec. Confirm that only research files and the purchase guide changed outside the design and plan.
- [x] Execute the reference example, all fixtures and `node --test test/research-products*.test.ts test/engine-server-truth.test.ts test/engine-server-claim-privacy.test.ts`. Require successful exits and zero network traffic to providers.
- [x] Run `npm run check`, `npm test` and `git diff --check origin/main...HEAD`. Investigate every failure against the baseline. Report any skipped database checks.
- [x] In an independent clean conversation use only the offline skill, fixtures and stub results. Record scenario outcomes, citations, approvals and attempted calls. Fix actionable defects, repeat affected checks and request a fresh whole-branch review.
- [x] Leave live category coverage explicitly unverified for a separate operator-supervised trial. Report commit IDs and PR review results without posting or merging.

## Offline validation record

**Example data · 23 December 2026.** A second reviewer exercised the public CLI against synthetic fixtures and used the in-memory MCP server. Shopper consent and chat turns were simulated. This run sent no live research, merchant or checkout requests.

| Check | Outcome |
| --- | --- |
| Ambiguous Electro request | Passed in role-play. Clarified 6 HP vs 7 HP. Excluded `review-61` from HP evidence and made no assumption about budget or weight. |
| Keyboard limits | Passed. Only HP met both criteria under 30 lb. Stage 4 73 joined under 37 lb. Under 48.5 lb, `roland-kg` and `roland-oz` disagreed across the limit. |
| Personal test and private manual | Passed. The dated audition settled only the player's own test. A 29–31 lb range left the actual weight open and failed a guaranteed 30 lb maximum. |
| Cameras and laptops | Passed. Only the C1 body met the camera requirements. C3 remained unresolved. Only the 24 GB laptop passed memory. Student pricing remained unconfirmed. |
| Edited consult and declined grounding | Passed. Two previews, one approved simulated call, zero grounds. Replayed with a stage-piano pack after spotting the generic test helper's laptop defaults. |
| Wrong or unavailable category | Passed with stubs. The alias, uncovered category, refusal, failure and throttle each took one authorized attempt. An unconfigured server took zero. |
| Delayed claim | Passed. One approved send and one requested follow-up after three seconds. At 37 lb the expired dispute left `stage-action` and `stage-lb` intact. A current dispute held the decision. |
| Handoff and restart | Passed in role-play and with local case creation. A fresh case required a model choice, buying request and new context. Zero additional provider attempts. No consent transferred. |
| Live category coverage or merchant offers | Untested. These require a separate operator-supervised trial. |

All 44 focused tests passed after the citation fixes. A later review of the pull request changed how measurements, unit conversions, capitals, validity dates and citations are handled. All 49 focused tests passed after those changes. The conversation walkthrough above was not repeated. Node 24 type checking and the full suite passed with PostgreSQL 16 enabled. The evaluator can reject malformed evidence and common sensitive citation patterns. A reviewer still needs to check the source, identity, conversion and applicability of each observation.
