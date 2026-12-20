# Shortlist model

The shortlist compares exact configurations for one buying decision. The comparison model and its two **Example data** scenarios run locally in memory. The camera example compares camera rigs for interviews and documentary work. The MacBook Pro example compares memory, storage and exact builds for local inference and parallel builds. Example specs, part numbers, store-unit records and observation dates describe illustrative data.

## Identity and evidence

[model.js](../src/shortlist/model.js) holds a versioned decision with an ordered list of candidates, a baseline, and required or optional features. A hardware group identifies an exact configuration by part number, with its included items. A body and a kit have different groups. The same applies to builds with different memory capacities. A new candidate and an open-box candidate can share a hardware group and have distinct case IDs. Another seller of the same new configuration does not create another candidate. Each hardware group can have one unresolved open-box candidate alongside individually identified units. A unit ID is scoped to the seller's store ID, which identifies a specific location across sellers. Two units at that location can share a part number.

The model validates duplicate identities and references within the decision, including which hardware, requirement and baseline candidates exist. It validates nonblank labels and observations and requires a dated source with a time zone for a definitive observation. An absent or unverified observation shows an open question. Case IDs identify intended purchase cases and are currently local references. Seller quotes and their financial comparisons belong to the [purchase-case engine](../src/engine/case.ts).

## Comparison

`compareShortlist` puts the baseline first and shows required features before optional ones. An unmet active requirement blocks fit even when other requirements are unverified or optional features are met. With zero active required features, overall fit is unverified. The differences filter matches the visible candidates against the baseline by feature value and status. It leaves all rows visible for a single candidate. Removing a pinned candidate selects the first remaining candidate. Clearing returns an empty comparison and keeps the decision's known configuration groups for later selections.

[examples.js](../src/shortlist/examples.js) lists the scenario titles and default selections. Each scenario's `create()` returns an independent shortlist with its full example candidate palette.
