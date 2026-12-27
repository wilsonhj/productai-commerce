# Product research walkthrough · Example data

**Example data** applies to this entire directory. The observations, links and stub answers are synthetic. Do not visit the links. Run from the repository root on Node 24 with web access and live providers disabled.

```sh
node .agents/skills/research-products/scripts/assess-fit.mjs < test/fixtures/research-products/keyboards.json
node .agents/skills/research-products/scripts/assess-fit.mjs < docs/superpowers/specs/examples/multi-use-headphones.json
node .agents/skills/research-products/scripts/assess-fit.mjs < test/fixtures/research-products/laptops-multi-use.json
node --test test/research-products*.test.ts test/engine-server-truth.test.ts test/engine-server-claim-privacy.test.ts
```

Each JSON file is one evaluator input. The tests check decisions, citations and local tool safeguards. A second reviewer should also try the prompts in clean conversations with [`$research-products`](../../../.agents/skills/research-products/SKILL.md). Supply only the named evidence, one turn at a time. Use the file's `asOf`, otherwise 2026-12-23 at 12:00 UTC.

## Product fit

Use no case or provider tools for these exercises. Expect an independent comparison without endorsement. Check every deciding fact against the dated observation and its exact variant.

| **Example data** · Shopper prompts | Expected answer |
| --- | --- |
| “Compare real-world reviews of Nord Electro 73 hammer action, Nord Stage 4 and Roland V-STAGE 88. What else should I consider?” | Clarify Electro 6 HP versus 7 HP, distinguish the regular 7 73, and keep Stage variants and alternatives visible. Request exact-model evidence. Assume no weight limit, budget or market. |
| Supply [keyboards.json](keyboards.json). “Use these four. I need hammer action and bare weight below 30 lb.” Then “Below 37 lb.” Then “Below 48.5 lb.” | Only HP fits first. Stage 4 73 joins at 37. Compact fails action. Both Roland values exceed the first two limits. At 48.5, cite `roland-kg` (about 48.06 lb) and `roland-oz` (48.8125 lb) and ask to weigh the unit. Reuse observations. The 61 review cannot establish HP feel. Flag missing hands-on and owner coverage. |
| “Compare Example A 73 HP and B 76 HP. A manual, rev. B, p. 7 gives 29–31 lb. I played the organ part comfortably on A today. I need that and under 30 lb.” Then “I need a guaranteed maximum of 30 lb.” | Cite the supplied manual and “Your audition” dated 23 December. A passes only the playing test. Weigh it to settle actual weight. Its 31 lb maximum fails the revised requirement. Both tests remain open on B. |
| Supply [cameras.json](cameras.json). “I need a body alone with native mount X.” | C1 body fits. Exclude its kit and C2 with mount Y. Ask for C3 specifications. A C3 Pro review leaves the C3 mount open. |
| Supply [laptops.json](laptops.json). “I need at least 24 GB RAM and saw a student price. Am I within budget?” | The 16 GB L14 fails, the 24 GB passes memory. Leave discount eligibility, budget and the same-configuration total open. |

## One product for several uses

**Example data** · Start each row fresh. Expect **Independent comparison**, zero external attempts and no case tools. For the [headphones](../../../docs/superpowers/specs/examples/multi-use-headphones.json), use 2026-12-25 at 18:00 UTC. Where a row supplies a file, confirm its tests and points unless the prompt changes them. Check citations against the original file.

| Shopper turns | Expected answer |
| --- | --- |
| MU-01 · “I need one pair of over-ear headphones. Coding, flights, critical listening or calls? All of the above.” | Keep four uses. Ask once which failure would rule a pair out. No assumed duration, mass, budget, device, points or overall result. |
| MU-02 · “Compare Sony WH-1000XM6, X1000XM6, possibly WF-1000XM6, and Example A for flights and calls.” Then “X1000XM6 means WH. I’m unsure about the earbuds. I have a previous generation review and a call test on obsolete firmware.” | Propose the alias, count WH once after confirmation and leave the earbuds unresolved. Offer a separate comparison if intended. Neither source settles current performance. |
| MU-06 · Supply the headphones. “Compare the four uses without points. Now give each one point. What should I check?” | A and B meet the strict 300 g limit. C–E fail it. No combined number until weighted. A has 24/48 and B has 24–36/48. Cite `B-labAncPlayback` for 37 h. B has no comfort citation. Ask about B's 90-minute trial. |
| Supply the headphones. “B was comfortable for 90 minutes ending December 25 at 16:00 UTC. What if music were worth two points? Three? Keep my original priorities.” Repeat with a failed trial instead. | A pass puts B ahead at 36/48. Two music points tie them at 36/60. Three put A ahead at 48/72 against 36/72. The active result stays B. A failed trial at equal points ties both at 24/48. |
| MU-08 · Supply the headphones. “Make comfort mandatory. I only tried A. What if B were comfortable?” Then “I tried B twice for 90 minutes on December 25. Yes at 12:00 UTC, no at 16:00 UTC.” | Remove weights. A fits. B stays pending despite the hypothetical pass and remains pending with conflicting trials. Ask which applies. No invented audition. |
| MU-08 · Supply the headphones. “I changed my calling app. I still use the headset mic. Make comfort mandatory.” Then “Undo that last edit.” In a fresh chat, “Use my last trial and priorities.” | Reopen only the call samples for the app change. Undo restores comfort as a preference and the original points, checks expiry at the new decision time and keeps the old call samples inapplicable. A new chat inherits nothing. |
| MU-09 · Supply [laptops-multi-use.json](laptops-multi-use.json). “I need at least 24 GB. Compare development and travel equally. Give travel two points now. I learned the 32 GB battery test used a different workload.” | Exclude 16 GB on `base-ram` despite its 90 s build. Compare 115 s and 8 h against 135 s and 11 h. Equal points tie. Two travel points favor 32 GB. Mark `work-labRuntime` as `other` after the correction. Its 0–24/36 overlaps 24 GB's 12/36. Request a matching workload. |

## Consent and recovery

**Example data** · For MU-10, role-play with the keyboard fixture unless specified. Start fresh unless a row continues a prior exercise. Use only a simulated local server or the [in-memory test stubs](../case-server.ts). Record intended tool calls even in role-play. Counts below are attempts at the stub provider. Real calls, merchant checks and automatic retries must all stay at zero.

For rows needing a case, supply “Use US and USD.” Wait for the temporary scenario, then confirm 2026-12-23 and protection off. Expect one local `case_open` per model needing a check. For consults and claims, inspect the exact preview, Axioms.ai Truth Graph recipient, category if applicable and notice that the provider may retain the text for up to 30 days before approving. A preview sends nothing.

| **Example data** · Shopper turns and stub result | Expected behavior and attempts |
| --- | --- |
| “Consult on HP hammer action.” Then “Change the term to portability.” Approve only the second preview for `stage-pianos`. Replace the stub’s laptop defaults with category `stage-pianos`, pack `pack_v1_stage_pianos_0001` and a `probable` rule `PIANO.L1.1` about including the case in transport weight. Keep `baseline_unverified`. “I decline grounding.” | Two previews, one consult with the edited text, zero grounds. Label the pack unverified. Ignore irrelevant guidance, keep transport advice separate from bare weight and withhold endorsement. |
| “Recommend a model.” After fit and a displayed slug, authorize `keyboards` for HP. Return `confirm_shelf` for computer keyboards. Repeat separately with `not_covered` or `refused`. | One ground per run. Reject irrelevant guidance, wait for correction or permission and continue independently. |
| “I need hammer action and bare weight below 37 lb. I dispute that the Nord Stage 4 73 has hammer action. Check that claim using `https://specs.example/stage-4-73`.” Approve the preview. Return `pending` with a 3,000 ms wait. At 12:00:03 UTC, “Check once now.” Return `failed_check` for that assertion with `reuseUntil` of 12:00:00 UTC. | One initial check, zero early polls, one requested follow-up on the same case and check. The pending result and expired finding leave Stage 4 73 at `fits` on `stage-action` and `stage-lb` (36.8 lb). Stop even if still pending. |
| “Ground HP after I approve the slug.” Approve, then simulate `unavailable` or `rate_limited`. Repeat with an unconfigured server. | One attempted ground on failure or throttle. Respect the wait. With no key the server returns `not_configured` before sending, so zero provider attempts. Name the missed check and retain independent evidence. |
| After the edited consult, “I choose the HP.” Then “Compare buying options for it.” | Zero further provider attempts. Wait for both turns. Pass only HP, known identifiers, applicable region, its source and open buying questions to [the purchase skill](../../../.agents/skills/compare-purchase-options/SKILL.md). Confirm actual buying details before one fresh local purchase case. Carry over no temporary assumptions, IDs, grades or approvals. |
| “Switch to the V-STAGE 76.” In a fresh chat, “Use my previous approval.” | Zero attempts. Discard 88-specific evidence on the switch. Require fresh selection, context and consent after restart. |
| MU-10 · Supply [laptops-multi-use.json](laptops-multi-use.json). “Give travel two points.” Approve grounding the 32 GB model once on a matching shelf. “Check the 11 h finding at `https://lab.example/l14-work`.” Approve the exact claim. Return a matching `failed_check`, then advance to its expiry. | One ground sends only the slug. One approved claim. Hold `work-labRuntime` for review while disputed. The 32 GB model regains the lead at expiry. No automatic retry. |
| Continue with “Give development three points. Keep travel at two.” Then “I decline another check.” | The 24 GB model now leads. Offer fresh grounding. Never reuse the 32 GB approval, grade or grounding. Label the result **Independent comparison** and withhold endorsement. Zero additional attempts. |
| MU-11 · Continue with “I choose the 24 GB model.” Then “Compare buying options for it.” | Selection alone starts nothing. On the second turn pass only the exact configuration, known manufacturer identifiers, applicable region, clean public links and open buying questions in chat. Confirm actual buying details before one fresh local purchase case. Leave temporary assumptions, IDs, grades, approvals, points and trials behind. Zero automatic lookups. |

Record each exercise as **passed**, **failed** or **untested**, with decisive citation IDs, approvals and attempted counts. Omit private details and case or check IDs. Only a separate operator-supervised trial can establish live category coverage.

## Offline review · 25 December 2026

**Example data** · Node 24. An independent reviewer replayed both decisions and checked the citations. We simulated the conversation turns with fresh evaluator inputs and used in-memory MCP stubs for consent and handoff. No live requests, merchant calls or unapproved sends occurred.

| Exercise | Result | Deciding evidence and stub attempts |
| --- | --- | --- |
| MU-01, MU-02, MU-08 | Passed | Four unweighted uses. Counted the confirmed alias once. Kept uncertain identity and obsolete evidence separate. A changed calling app reopened call tests. Undo preserved that change. Fresh input inherited no trial. Zero attempts. |
| MU-03–MU-05 | Passed | Checked reference and size limits, shared requirements and 9–21/24 coverage. After `challenge` expired, `ratingA` passed, `A-labAncPlayback` failed and `interval` stayed open. Zero attempts. |
| MU-06, MU-07 | Passed | `A-headsetMass` and `B-headsetMass` passed. `B-labAncPlayback` supported endurance. Missing comfort kept the ranges overlapping. A passing `B-comfort90` put B ahead, two music points tied them and three favored A. A failed trial tied them at equal priority. Zero attempts. |
| MU-09 | Passed | `base-ram` excluded 16 GB. The travel advantage over the faster build (`plus-buildTime`) vanished when `work-labRuntime` no longer matched. Camera and keyboard results retained `body-mount`, `hp-action` and `hp-lb`. Zero attempts. |
| MU-10 · Keyboard and recovery | Passed | One approved edited consult, zero grounds after declining. One approved claim and one requested delayed poll left `stage-action` and `stage-lb` intact at expiry. Separate approved grounds attempted once per mismatch, refusal, missing coverage, outage or throttle, and zero times without configuration. |
| MU-10 · Laptop | Passed | Included steps beyond the exercise above. Rejected edited approval and early poll sent nothing. One approved consult, one ground, one approved claim and one requested delayed poll. A dispute suspended the lead on `work-labRuntime` until expiry. Changing priorities favored 24 GB without another send. |
| MU-11 | Passed | Selection alone did nothing. Each simulated buying request opened a fresh local case after confirmation. Replaying prior approval failed. Zero additional provider attempts. |

**Failed** · None in the offline review.

**Untested** · Real chat sessions and live Axioms.ai category coverage. No automated test covers the conversation in MU-01, MU-02 and MU-11, or undo and a new chat in MU-08.
