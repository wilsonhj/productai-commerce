# Evaluate product fit

Read the original evidence before transcribing it. The [offline evaluator](../scripts/assess-fit.mjs) checks the supplied observations. It cannot verify that a source says what you recorded or applies to this model.

From the repository root on Node 24, run `node .agents/skills/research-products/scripts/assess-fit.mjs`. Send one JSON object on stdin (maximum 256 KiB). Pass JSON as data, never interpolate source text into shell commands. The evaluator makes no network calls or file writes. On success read JSON from stdout. Invalid input exits nonzero with a field path on stderr and empty stdout. A refused citation also names the rule it broke. Correct the input before drawing conclusions.

## Input

Supply `asOf`, `candidates`, `requirements` and `observations`. Add `multiUse` only for [several uses](multi-use.md). Omit optional fields when absent. Use nonblank, trimmed text without control characters. IDs must be unique within each array and at most 128 characters. Start IDs with an ASCII letter or digit and use only those characters, underscores, dots and hyphens. Use real UTC instants like `2026-12-23T12:00:00Z` with up to three optional fractional digits. Set `asOf` to the decision instant.

- **Candidates** · Give 2–5 objects with `id`, full identifying `variant` and boolean `resolved`. Keep uncertain identities visible with `false`.
- **Requirements** · Use `id`, `attribute`, `op`, `target`, optional `unit` and optional `kind` (default `objective`). For finite numbers supply a canonical unit and use `eq`, `lt`, `lte`, `gt` or `gte`. For text and booleans use exact `eq` without units. Text ignores capitals only, so “hammer action” does not match “hammer” and would exclude the model. Pick one term per attribute, record every source that means it with that exact term and keep the published wording in `original`. If the meaning is unclear, leave the row out and show the gap. A `personal` test needs a shopper-defined yes/no question with a boolean target. Use the same type and case-sensitive unit throughout an attribute. Keep price, budget and other buying conditions outside the evaluator. Without hard limits use `requirements: []`, and for a single use `observations: []` too. Only `multiUse` can include preferred tests.
- **Observations** · Give each value a separate `id`, existing `candidateId`, requested `attribute`, `source`, `scope`, `locator`, `observedAt` and `value`. Remove rows for dropped attributes. Record relevant `version`, `qualifier` and `expiresAt` when available. Use `exact` only if variant, market, version and conditions apply. Use `other` for mismatches, outdated firmware or uncertain applicability. Evidence counts from `observedAt` inclusive through `expiresAt` exclusive, so `expiresAt` must be the later one. Never invent a date or replace older contradictions with newer values.

Use a clean public HTTPS URL without credentials, port, query, fragment, tracking or personal details. For supplied material use a safe label with title, revision and page. Multiple IDs can share a locator of up to 2,000 characters. Keep private paths, personal identifiers, secrets and raw provider responses out of all fields. The evaluator checks only `locator`, and only for common patterns.

The citation check errs on the side of refusing. Labels take letters, digits, spaces, `.` `,` `&` `_`, quotes, dashes, brackets and a colon followed by a space. Numbers of seven or more digits pass in a link only directly after a segment such as `products`, `manuals`, `docs` or `articles`. Words such as “session”, “account” or “token” are refused anywhere. If a genuine public page is refused, cite it by a plain label with its title, publisher and date, such as “Maker help guide, 21 December 2026”, and show the real link in chat. Never alter a link to make it pass.

| `source` | What it can establish |
| --- | --- |
| `manufacturer`, `manual`, `measurement` | Objective facts from specifications, manuals or documented reproducible measurements. |
| `audition` | Only the shopper's explicit, dated boolean answer on this model. Cite “Your audition” and keep it in chat. No test means unknown. |
| `review`, `owner`, `guidance` | Context only. Retain attribution and scope. Exclude seller snippets and store checks. |
| `corroboration`, `dispute` | Matching Axioms findings only. Set `expiresAt` from `reuseUntil` and preserve qualifications. Agreement cannot settle a requirement. A direct challenge to deciding evidence holds that fact for review. Add a `dispute` only when the challenged value is one a deciding source states. Record that same value and label the dispute, never infer the opposite value. A challenge to a claim no deciding source makes belongs in the brief, because any `dispute` row holds the check. Omit pending or unusable grades. |

For numbers, supply `unit` and `original` with the published value, units and conversion basis. Each field must contain a letter, % or °. Convert before comparing and round only for display. Preserve zero and `false`. A numeric `value` can be an inclusive pair `[min,max]`. It passes if every point passes, fails if none pass and stays unknown otherwise. Differences in the last digits left by a unit conversion count as equal. Test a requested guaranteed maximum as its own attribute using the documented upper bound.

## Optional multi-use input

Use [the headphone input](../../../../docs/superpowers/specs/examples/multi-use-headphones.json) as **Example data**. Set `multiUse.version` to `1` and supply these arrays inside `multiUse`.

| Field | Contents |
| --- | --- |
| `uses` | 2–6 ordered `{id, must, prefer}` objects. Use distinct requirement IDs within each `must`. A shared requirement counts once. An unreferenced requirement applies to every use. Any requirement failure excludes the whole product. |
| `preferences` | 0–24 tests shaped like requirements. Use unique IDs across both lists. Put each preference ID in exactly one `prefer` array, at most four per use. Use empty arrays for missing tests. |
| `weights` | Omit until confirmed. Then supply one `{useId, points}` per use, with integer points from 1 to 100. Every weighted use needs at least one preference. |

Define each attribute's meaning, protocol, eligible sources, kind, type and canonical unit before transcribing. Keep these consistent across all tests and observations. Use at most one preference per attribute. Flag equivalent tests under other names. A preference can share a required attribute only as a stricter numeric bound in the same direction, such as requiring ≥20 h and preferring ≥30 h. With a required range such as 100–300 g, preferring ≤250 g is fine, but the preference must leave values that meet both limits.

Separate `ratedAncPlayback`, `labAncPlayback` and `callRuntime`. A 30 h rating can coexist with a 27 h measurement. Only a documented, comparable measurement can answer the lab question. Retain protocol, volume, codec, noise cancellation mode, firmware when relevant and original readings. The evaluator cannot infer applicability from names or qualifiers. Use separate attributes or `scope: "other"` for incompatible setups and explain why in the brief. The measurement exception below applies only to the same quantity. Include observations for current requirements and preferences only.

## Example data

Copy this object to stdin. The shopper needs a keyboard under 30 lb and has to play a fast organ part comfortably.

```json
{
  "asOf": "2026-12-23T12:00:00Z",
  "candidates": [
    {"id": "a", "variant": "Example A 73 HP, US", "resolved": true},
    {"id": "b", "variant": "Example B 76 HP, US", "resolved": true}
  ],
  "requirements": [
    {"id": "carry", "attribute": "weight", "op": "lt", "target": 30, "unit": "lb"},
    {"id": "play", "attribute": "organ", "kind": "personal", "op": "eq", "target": true}
  ],
  "observations": [
    {
      "id": "spec", "candidateId": "a", "attribute": "weight",
      "source": "manufacturer", "scope": "exact", "locator": "https://specs.example/a73",
      "observedAt": "2026-12-21T10:00:00Z", "value": 28.660094084034085,
      "unit": "lb", "original": "13 kg divided by 0.45359237 kg per lb"
    },
    {
      "id": "trial", "candidateId": "a", "attribute": "organ",
      "source": "audition", "scope": "exact", "locator": "Your audition",
      "observedAt": "2026-12-22T18:00:00Z", "value": true
    },
    {
      "id": "book", "candidateId": "b", "attribute": "weight",
      "source": "manual", "scope": "exact", "locator": "B manual, rev. A, p. 8",
      "observedAt": "2026-12-21T10:00:00Z", "value": [29, 31],
      "unit": "lb", "original": "29 to 31 lb"
    }
  ]
}
```

Expect `a` to return `fits` with two passes citing `spec` and `trial`. For `b`, expect `needs_evidence` with two unknowns. The range in `book` crosses the limit and there is no audition. Tell the shopper A clears both tests among these two. Weigh B and try the same passage before ruling it out. A `measurement` of 29.4 lb would settle its weight as a pass. A guaranteed maximum of 30 lb would exclude B because its documented maximum is 31 lb.

## Interpret the output

The hard requirements give `{results:[{candidateId,status,checks:[{requirementId,status,reason,citations,disagreement}]}]}`. Expect input order and every check, even after a failure. Translate each `reason` into the decisive fact or missing check. Map `citations` back to observation IDs, including applicable disputes, and show the source link or label and date.

- A check passes (`pass`) or fails (`fail`) only when all admissible observations agree on that outcome. Otherwise it is `unknown`, including empty evidence or an unresolved variant. One exception lets the shopper settle an open number by weighing or measuring the item. When the published values leave the check open and every `measurement` lies within their span, give or take 1% for the scale, the measurements decide. A reading further out cannot settle it, so recheck the model and the scale. Show differing values when `disagreement` is true, even if both fall on the same side. If they straddle a limit, cite both and explain exactly what to recheck.
- Compare your observation IDs with every `citations` list. The evaluator silently ignores a row whose scope, dates, source or test `kind` does not apply, and `disagreement` covers cited rows only. Say which rows were left out and why. If `missing_evidence` appears for a test you supplied, check those fields before asking the shopper again. Raise a shopper's failed try of an objective test in the brief, because an `audition` cannot settle it.
- Any failure means `excluded`. An unresolved identity or remaining unknown without a failure means `needs_evidence`. All passes mean `fits`. A resolved candidate without hard requirements is `compare_only`.
- State a sole fit only within the evaluated set when every other candidate failed. Show pending alternatives separately. For a single use with multiple fits, explain the trade-off using the shopper's stated priorities or offer a deciding test. If all fail, propose one relaxation without applying it. Do not invent a score, saving or winner.

Only multi-use input adds `multiUse` to the output. In each candidate row under `rows`, read `uses` in order. Each `mustStatus` summarizes that use's required and global checks, with failure before unknown before pass, or `none` when empty. Look up mandatory citations in `results`. In `preferences`, each check's `requirementId` names a preference. A preference miss never excludes a candidate. Follow the [worksheet](multi-use.md#explain-the-result) for ranges, outcomes and edits.
