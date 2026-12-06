# Design record

These files are the dated planning and decision record for the publisher card. They were copied from the original prototype repository, `productai-commerce`, at revision `d02c0c4` on December 6, 2026, and are kept unedited apart from repaired links and one removed personal name.

Read them for why the application is shaped the way it is. For how it works today, use the current documentation in the [docs index](../README.md). Where the two disagree, the current documentation and the code are right.

| File | What it records |
|---|---|
| [applications/01-publisher-card.md](applications/01-publisher-card.md) | The original product proposal: buyer, user, promise and one-day scope. |
| [milestone-one/README.md](milestone-one/README.md) | Scope, schedule and release gates for the first build (December 2–5). |
| [milestone-one/contract.md](milestone-one/contract.md) | The reader, server and provider contract the code was built against. |
| [milestone-one/product-decision.md](milestone-one/product-decision.md) | Why this application was chosen and the rule for stopping. |
| [milestone-one/delivery.md](milestone-one/delivery.md) | Work assignments, operator preflight and acceptance cases A1–A10. |
| [milestone-one/verification.md](milestone-one/verification.md) | Recorded release checks, including the first live acceptance. |
| [milestone-one/external-access.md](milestone-one/external-access.md) | How a contributor works without the operator's provider key. |
| [milestone-two/plan.md](milestone-two/plan.md) | Offer terms, code-free offers, answer reuse, several cards, counts and hosted mode (B1–B6). |
| [milestone-three/plan.md](milestone-three/plan.md) | The external pilot: passphrase entry, request allowance, reader states (C1–C4) and the decision rule. |
| [milestone-three/pilot-runbook.md](milestone-three/pilot-runbook.md) | The field runbook for the pilot: readers, editors, evidence and shutdown. |

Things that changed after these were written:

- Container and image names. The record says `productai-commerce`; this repository uses the names in the [deployment guide](../deployment.md).
- The event schedule. The record's stage checklist assumed a 4:00 pm presentation. The room schedule is code freeze at 4:00 pm and live demos from 4:15 pm, and each demo must include one live MCP call. The [demo runbook](../demo-runbook.md) is current.
- The example buying guide moved to [`examples/example-guide.html`](../../examples/example-guide.html).
