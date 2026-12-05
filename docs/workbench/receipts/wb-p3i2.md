# wb-p3i2: [MWI-git-census] Compose the installed Git-census host in an isolated Pi-owned invocation

## 2026-12-05 receipt: the PI-GIT-CENSUS-LIVE receipt judge, cut 1 (machine seat ws-01)

- Status: explicitly partial. PI-GIT-CENSUS-LIVE is not run at this cut: no journey ran, and no credential, binary, native identifier or producer record was read. The slice (PI-3) is not claimed live or closed (EAT-R085), and the bead stays open. What lands is a judge for the receipt a live run will write, and the BLOCKED receipt a run that cannot start writes instead of an imitation pass (EAT-R263 criterion 1).
- Surface: `qa/workbench/git-census-live-judge.mjs` (new), `test/workbench-git-census-live-judge.test.ts` (new) and this file. No file under `src/` changes, so no display path is added.
- Pinned reader set: the rows of the table below, each a case of the suite; a row's title is its claim, and the suite's header claims nothing beyond the titles. As the rows pin it, the judge refuses a BLOCKED leg that names no prerequisite or holds evidence (B3, B4); a PASS leg whose provenance is not live, whose evidence field is null or malformed, or whose denial leg dispatched a child (L3, L4, L4k, L5); a claimed status the leg statuses do not derive (S1, S2, S4); an unchanged candidate and a gate leg not bound to it (C1 to C3); a native identifier the read-back does not hold (R1 to R3); and a native identifier a later receipt of a set repeats (T2, T3). It accepts the receipt `blockedReceipt` returns and a PARTIAL receipt of two PASS legs and four BLOCKED legs (B1, B2, B5).
- Requirement lines read: EAT-R263 criteria 1 to 3, EAT-R259 criterion 3, EAT-R260 criterion 4 and the gate sentence and mutants of EAT-R054, EAT-R055 and EAT-R056, quoted in the suite's header. The receipt's six legs are `candidate` (EAT-R054), `gate` (EAT-R055) and the four controls of EAT-R056 (`wrong-digest`, `missing-write-grant`, `cancellation`, `recovery-state`); their evidence fields and kinds are the `LEGS` table, case V2.
- Prerequisites a live run needs and this cut does not supply: an adopted function action spelling (`FUNCTION_ACTION_CONTRACT` in `src/workbench/function-authority.ts` is unadopted, blocked on MW-CONTRACT), the exact independently packed MechanicalWorkflows host (MW-HOST), a delivered cancellation (MW-CANCEL), and the native SDK and Forge binaries with their credentials. The first three are the bead's own external blockers as its notes record them (GRAPH-AUDIT 2026-11-12); whether the last are available in a given environment is not probed here, and `blockedReceipt` takes the names of whatever is missing.
- Not claimed: a live journey and the evidence acquisition of EAT-R054, EAT-R055 and EAT-R056; that an identifier is real beyond a caller-supplied read-back; the three native variants and their domains (EAT-R260 criteria 1 to 3); the gate-config label check (EAT-R261), the profile literals (EAT-R262) and the metadata census (EAT-R264); EAT-R053 and EAT-R159; the clean state of a candidate; the gate verdict's vocabulary; a harness that writes a receipt; receipts or read-backs that are not plain JSON data; the order of findings; members of a receipt or leg the judge does not read.
- Residuals (a named family and a pinned quiet row): R-PASS-LEG-MISSING (case Q1), R-EXTRA-LEG (case Q2), R-VERDICT-WORDS (case Q3) and R-EXTRA-EVIDENCE (case Q4).
- Red: test-first. The suite as delivered (43 tests) against the pre-implementation stub of the judge (every export present, `LEGS` and `RULES` empty, `blockedReceipt` returning an empty object, both judges returning no finding), on a throwaway copy, 2026-12-05T07:22:29Z: Tests 32 failed | 11 passed (43). 29 fail on assertions and three (B2, B4, T7) on a TypeError reading the stub's empty receipt; the 11 passing rows are V1, V4, B5, R4, T1, T6, Q1 to Q4 and A1, which a permissive stub meets. The first measurement of this cut, on 38 rows before five rows and several pins were added, read 28 failed | 10 passed (38).
- Green: the suite 43 of 43 on the delivered bytes (`VITEST_MAX_THREADS=8`, `--maxWorkers=8`, `--expect.requireAssertions`, `--testTimeout=60000`). The landed readers of the delivered files (`qa/workbench/receipt-lint.mjs --readers`, 96 test files, run through `qa/workbench/census-file.mjs --readers`): 91 passed and 5 failed, 65 of 4905 tests failed. Four of the five, the EDC, Furnace CAC, MW CAC and TrainingWorks doc censuses, fail only their git-tracked-list legs because this receipt is untracked in the seat's worktree, and pass 211 of 211 together with this suite, `test/workbench-receipts-shape.test.ts` and `test/workbench-receipts-convention.test.ts` in a throwaway copy that stages the three files. The fifth, `test/workbench-detached-grants.test.ts`, fails on 'requires the compiled distribution' in a worktree with no build and is outside the cut.
- Mutants, each alone on a throwaway copy with the unmutated copy green: 101 hand-written one-edit mutants of the judge (operators, guards, literals, table entries, the builder and the set judge), 101 red; an operator sweep over the judge's code lines (162 sites: comparison and logic operators, negations, booleans, `every` and `some`, `includes`, the numbers 40 and 64, `null` and `undefined`, dropped `continue` and `findings.push` statements), 162 red. The first hand-written pass left three mutants alive (an omitted or unknown-status leg still entering the status derivation, and a null identifier entering the reuse check); rows S4 and T8 were added for them and all three read red.
- Claim check (claim-falsify 1.1.0, ten claims of which seven are claimed and three are scope sentences): 7 of 7 controls green, 28 planted, 0 survived, no instrument fault.
- CT battery (rule 16 amendment 2) on throwaway copies of the suite and this file: `CT-BATTERY v2: CT1 red=1; CT1b red=1; CT2 red=2; CT3 red=2; CT4 red=2; CT5 red=2; CT6 red=2`. CT1 and CT1b delete one assertion line of S2 and of C2 (the row's assertion count reds it); CT2 shortens B5's title in the rows; CT3 gives R4 the case of Q1; CT4 deletes C3's row; CT5 deletes T5's row and its shape line, and the Judged pins table below reds it; CT6 is read three ways: the `recovery-state` leg removed from every literal reds 36 rows through the judge's `LEGS`, `native-id-reused` removed with its rows reds 3 through `RULES`, and T5 removed from the rows, the shape and its function reds 2 through the table below, the least of the three being 2.

### Judged pins, wb-p3i2 cut 1

| Row | Pin |
| --- | --- |
| V | V1 |
| V | V2 |
| V | V3 |
| V | V4 |
| H | H1 |
| B | B1 |
| B | B2 |
| B | B3 |
| B | B4 |
| B | B5 |
| S | S1 |
| S | S2 |
| S | S3 |
| S | S4 |
| L | L1 |
| L | L2 |
| L | L3 |
| L | L4 |
| L | L4k |
| L | L5 |
| C | C1 |
| C | C2 |
| C | C3 |
| R | R1 |
| R | R2 |
| R | R3 |
| R | R4 |
| T | T1 |
| T | T2 |
| T | T3 |
| T | T4 |
| T | T5 |
| T | T6 |
| T | T7 |
| T | T8 |
| G | G1 |
| G | G2 |
| Q | Q1 |
| Q | Q2 |
| Q | Q3 |
| Q | Q4 |
| A | A1 |
| Z | LIVENESS |
