/**
 * wb-p3i2 (MNI packet P07, slice PI-3, gate PI-GIT-CENSUS-LIVE): the receipt judge qa/workbench/git-census-live-judge.mjs, read on
 * the receipts and read-backs this file builds. No journey ran at this cut: every receipt below is built by this file, and no
 * native call, credential, binary or producer record is read.
 *
 * THE PINNED SET is ROWS below, one case per row, each case named case<id>. A row's title is its claim: it names the judge call,
 * the forms the case feeds it and the findings it reads, and this header claims nothing beyond the titles. A1 holds the rows to
 * EXPECTED_SHAPE (group, id, assertion count, title), to the functions named for them and to the Judged pins table of
 * docs/workbench/receipts/wb-p3i2.md; LIVENESS holds that every earlier row ran to its end and that the judge returned each rule
 * of RULES at least once.
 *
 * THE REQUIREMENT LINES the rows pin (EAT-R054, EAT-R055 and EAT-R056 of mechanical-workflows-interop-2026-11-04; EAT-R259,
 * EAT-R260 and EAT-R263 of mechanical-native-interoperability-2026-11-09):
 * - EAT-R263: "A harness dry run without credentials yields a receipt with status=BLOCKED naming the missing credential/binary and
 *   no populated native-ID fields." / "The evidence validator rejects a receipt claiming PASS with null native IDs, and rejects
 *   PARTIAL relabeled as PASS." / "Negative: a fabricated session/operation ID fails the producer-native cross-check of EAT-R259
 *   criterion 3."
 * - EAT-R259 criterion 3: "The receipt's SDK session ID and Forge operation ID match the producer-native records read back through
 *   producer APIs".
 * - EAT-R056: "Gate fails if any leg is omitted." EAT-R055 mutant: "Join a PASS from another candidate or omit the operation ID."
 *   EAT-R054 mutant: "Replace SDK with fake or use pre-existing standalone rig receipt."
 * - EAT-R260 criterion 4: "The three receipts carry distinct native operation IDs; the validator cross-checks that no ID is reused
 *   or fabricated".
 *
 * NOT CLAIMED by this census are a live journey, the evidence acquisition of EAT-R054, EAT-R055 and EAT-R056, and that an identifier
 * is real (the judge compares an identifier with a read-back the caller hands it); the three native variants and their domains
 * (EAT-R260 criteria 1 to 3); the label check of EAT-R261, the profile literals of EAT-R262 and the metadata census of EAT-R264;
 * the clean state of a candidate; the verdict's vocabulary; a harness that writes a receipt; a receipt or read-back that is not
 * plain JSON data (accessors, proxies, symbol keys, inherited or non-enumerable members, sparse lists); the order of findings;
 * a member of a receipt or a leg that the judge does not read.
 *
 * RESIDUALS (a named family and a pinned quiet row, rule 19(d)): R-PASS-LEG-MISSING (Q1: a PASS leg that names missing
 * prerequisites is accepted), R-EXTRA-LEG (Q2: a seventh leg beside the six is accepted), R-VERDICT-WORDS (Q3: the gate leg's
 * verdict is any non-blank text) and R-EXTRA-EVIDENCE (Q4: an evidence member beside a leg's fields is accepted).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  blockedReceipt,
  DIGEST_PATTERN,
  GATE,
  GIT_ID_PATTERN,
  judgeGitCensusLiveReceipt,
  judgeGitCensusLiveSet,
  LEG_STATUSES,
  LEGS,
  LIVE,
  RECEIPT_SCHEMA,
  RULES,
  STATUSES,
} from "../qa/workbench/git-census-live-judge.mjs";
import { MECHANICAL_DIGEST_PATTERN } from "../src/workbench/mechanical-descriptor.js";
import { MECHANICAL_HOST_BINDING_PATTERNS } from "../src/workbench/mechanical-host-binding.js";
import { docsSection, sectionTables } from "./helpers/census.js";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const RECEIPT = "docs/workbench/receipts/wb-p3i2.md";
const RECEIPT_ENTRY = "2026-12-05 receipt: the PI-GIT-CENSUS-LIVE receipt judge, cut 1 (machine seat ws-01)";
const PINS_HEADING = "Judged pins, wb-p3i2 cut 1";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };
const DELETE = Symbol("delete");

const LEG_IDS = ["candidate", "gate", "wrong-digest", "missing-write-grant", "cancellation", "recovery-state"] as const;
type LegId = (typeof LEG_IDS)[number];
const FIELD_LISTS: Readonly<Record<LegId, readonly string[]>> = {
  candidate: ["sdkSessionId", "hostIdentity", "baseCommit", "baseTree", "candidateCommit", "candidateTree"],
  gate: ["forgeOperationId", "verdict", "commit", "tree", "selection"],
  "wrong-digest": ["children"],
  "missing-write-grant": ["children"],
  cancellation: ["outcome"],
  "recovery-state": ["retained"],
};
const CONTROL_IDS = ["wrong-digest", "missing-write-grant", "cancellation", "recovery-state"] as const;
const ALL_FIELDS = LEG_IDS.flatMap((leg) => FIELD_LISTS[leg].map((field) => ({ leg, field })));

const BASE_COMMIT = "1".repeat(40);
const BASE_TREE = "2".repeat(40);
const CANDIDATE_COMMIT = "3".repeat(40);
const CANDIDATE_TREE = "4".repeat(40);
const OTHER_COMMIT = "5".repeat(40);
const OTHER_TREE = "6".repeat(40);
const HOST_IDENTITY = `sha256:${"7".repeat(64)}`;
const SESSION_A = "session-a1";
const SESSION_B = "session-b1";
const OPERATION_A = "operation-a1";
const OPERATION_B = "operation-b1";
const READBACK = { sdkSessionIds: [SESSION_A], forgeOperationIds: [OPERATION_A] };
const READBACK_AB = { sdkSessionIds: [SESSION_A, SESSION_B], forgeOperationIds: [OPERATION_A, OPERATION_B] };

const passLeg = (evidence: Obj): Obj => ({ status: "PASS", provenance: "live", missing: [], evidence });
const blockedLeg = (fields: readonly string[], missing: readonly string[]): Obj => ({
  status: "BLOCKED",
  provenance: null,
  missing: [...missing],
  evidence: Object.fromEntries(fields.map((field) => [field, null])),
});
const passReceipt = (session = SESSION_A, operation = OPERATION_A): Obj => ({
  schema: "workbench.git-census-live/v1",
  gate: "PI-GIT-CENSUS-LIVE",
  status: "PASS",
  legs: {
    candidate: passLeg({ sdkSessionId: session, hostIdentity: HOST_IDENTITY, baseCommit: BASE_COMMIT, baseTree: BASE_TREE, candidateCommit: CANDIDATE_COMMIT, candidateTree: CANDIDATE_TREE }),
    gate: passLeg({ forgeOperationId: operation, verdict: "passed", commit: CANDIDATE_COMMIT, tree: CANDIDATE_TREE, selection: "selection-a1" }),
    "wrong-digest": passLeg({ children: 0 }),
    "missing-write-grant": passLeg({ children: 0 }),
    cancellation: passLeg({ outcome: "cancelled" }),
    "recovery-state": passLeg({ retained: "worktree-kept" }),
  },
});
const partialReceipt = (): Obj => {
  const receipt = passReceipt();
  const legs = receipt.legs as Obj;
  for (const id of CONTROL_IDS) legs[id] = blockedLeg(FIELD_LISTS[id], ["mw-cancel"]);
  receipt.status = "PARTIAL";
  return receipt;
};
const blocked = (...missing: string[]): Obj => blockedReceipt(missing) as unknown as Obj;

/** A copy of `base` with the member at the dotted path set, or removed. */
const edit = (base: Json, path: string, value: Json | typeof DELETE): Json => {
  const copy = structuredClone(base);
  const keys = path.split(".");
  const last = keys[keys.length - 1] ?? "";
  let cursor = copy as Obj;
  for (const key of keys.slice(0, -1)) cursor = cursor[key] as Obj;
  if (value === DELETE) Reflect.deleteProperty(cursor, last);
  else cursor[last] = value;
  return copy;
};
const editAll = (base: Json, edits: ReadonlyArray<readonly [string, Json | typeof DELETE]>): Json => edits.reduce((acc, [path, value]) => edit(acc, path, value), base);
const sorted = (keys: readonly string[]): string[] => [...keys].sort();

/** The rule of every finding the judge returned in any row, read by LIVENESS. */
const SEEN = new Set<string>();
const keyed = (found: ReadonlyArray<{ readonly rule: string; readonly path: string }>): string[] => {
  for (const finding of found) SEEN.add(finding.rule);
  return found.map((finding) => `${finding.rule}@${finding.path}`).sort();
};
const run = (receipt: unknown, readback: unknown): string[] => keyed(judgeGitCensusLiveReceipt(receipt, readback));
const ok = (receipt: unknown): string[] => run(receipt, READBACK);
const runSet = (receipts: unknown, readback: unknown): string[] => keyed(judgeGitCensusLiveSet(receipts, readback));
const unusable = (leg: string, field: string): string => `evidence-unusable@legs.${leg}.evidence.${field}`;

function caseV1(): void {
  expect(RECEIPT_SCHEMA).toBe("workbench.git-census-live/v1");
  expect(GATE).toBe("PI-GIT-CENSUS-LIVE");
  expect([...STATUSES]).toEqual(["PASS", "PARTIAL", "BLOCKED"]);
  expect([...LEG_STATUSES]).toEqual(["PASS", "BLOCKED"]);
  expect(LIVE).toBe("live");
}
function caseV2(): void {
  const lines = LEGS.map((spec) =>
    [spec.id, spec.requirement, spec.denial ? "denial" : "-", spec.evidence.map((item) => `${item.field}=${item.kind}`).join(","), spec.native === null ? "-" : `${spec.native.field}>${spec.native.readback}`].join(" "),
  );
  expect(lines).toEqual([
    "candidate EAT-R054 - sdkSessionId=text,hostIdentity=digest,baseCommit=gitid,baseTree=gitid,candidateCommit=gitid,candidateTree=gitid sdkSessionId>sdkSessionIds",
    "gate EAT-R055 - forgeOperationId=text,verdict=text,commit=gitid,tree=gitid,selection=text forgeOperationId>forgeOperationIds",
    "wrong-digest EAT-R056 denial children=count -",
    "missing-write-grant EAT-R056 denial children=count -",
    "cancellation EAT-R056 - outcome=text -",
    "recovery-state EAT-R056 - retained=text -",
  ]);
}
function caseV3(): void {
  expect([...RULES]).toEqual([
    "schema",
    "gate",
    "status-unknown",
    "leg-omitted",
    "leg-status-unknown",
    "status-mismatch",
    "missing-unnamed",
    "blocked-leg-populated",
    "leg-not-live",
    "evidence-unusable",
    "candidate-unchanged",
    "gate-without-candidate",
    "gate-candidate-mismatch",
    "child-dispatched",
    "native-id-not-read-back",
    "native-id-reused",
  ]);
}
function caseV4(): void {
  expect(GIT_ID_PATTERN.source).toBe(MECHANICAL_HOST_BINDING_PATTERNS.gitId);
  expect(GIT_ID_PATTERN.flags).toBe("");
  expect(DIGEST_PATTERN.source).toBe(MECHANICAL_DIGEST_PATTERN.source);
  expect(DIGEST_PATTERN.flags).toBe(MECHANICAL_DIGEST_PATTERN.flags);
}
function caseH1(): void {
  const schemas: Array<Json | typeof DELETE> = ["x", "workbench.git-census-live/v2", " workbench.git-census-live/v1", null, DELETE];
  for (const value of schemas) expect(ok(edit(passReceipt(), "schema", value))).toEqual(["schema@schema"]);
  const gates: Array<Json | typeof DELETE> = ["x", "pi-git-census-live", "PI-GIT-CENSUS-LIVE ", null, DELETE];
  for (const value of gates) expect(ok(edit(passReceipt(), "gate", value))).toEqual(["gate@gate"]);
}
function caseB1(): void {
  const names = ["claude-sdk-credential", "forge-binary"];
  const receipt = blockedReceipt(names);
  expect(receipt).toStrictEqual({
    schema: "workbench.git-census-live/v1",
    gate: "PI-GIT-CENSUS-LIVE",
    status: "BLOCKED",
    legs: Object.fromEntries(LEG_IDS.map((id) => [id, blockedLeg(FIELD_LISTS[id], names)])),
  });
  const legs = receipt.legs as Record<string, { missing: string[] }>;
  for (const id of LEG_IDS) expect(legs[id]?.missing).not.toBe(names);
  expect(new Set(LEG_IDS.map((id) => legs[id]?.missing)).size).toBe(LEG_IDS.length);
}
function caseB2(): void {
  expect(run(blocked("claude-sdk-credential"), undefined)).toEqual([]);
  expect(run(blocked("claude-sdk-credential", "forge-binary"), undefined)).toEqual([]);
  expect(ok(blocked("forge-binary"))).toEqual([]);
  expect(run(edit(blocked("x"), "legs.candidate.evidence", DELETE), undefined)).toEqual([]);
  expect(run(edit(blocked("x"), "legs.gate.evidence.verdict", DELETE), undefined)).toEqual([]);
}
function caseB3(): void {
  expect(run(blocked(), undefined)).toEqual(sorted(LEG_IDS.map((id) => `missing-unnamed@legs.${id}.missing`)));
  const values: Array<Json | typeof DELETE> = [[], [""], ["  "], ["x", 5], "text", null, DELETE];
  for (const value of values) expect(run(edit(blocked("x"), "legs.gate.missing", value), undefined)).toEqual(["missing-unnamed@legs.gate.missing"]);
}
function caseB4(): void {
  for (const { leg, field } of ALL_FIELDS) {
    expect(run(edit(blocked("x"), `legs.${leg}.evidence.${field}`, "x"), undefined)).toEqual([`blocked-leg-populated@legs.${leg}.evidence.${field}`]);
  }
  expect(run(edit(blocked("x"), "legs.wrong-digest.evidence.children", 0), undefined)).toEqual(["blocked-leg-populated@legs.wrong-digest.evidence.children"]);
  expect(run(edit(blocked("x"), "legs.candidate.evidence.sdkSessionId", ""), undefined)).toEqual(["blocked-leg-populated@legs.candidate.evidence.sdkSessionId"]);
  expect(run(edit(blocked("x"), "legs.candidate.evidence.sdkSessionId", false), undefined)).toEqual(["blocked-leg-populated@legs.candidate.evidence.sdkSessionId"]);
}
function caseB5(): void {
  expect(ok(partialReceipt())).toEqual([]);
}
function caseS1(): void {
  const values: Array<Json | typeof DELETE> = ["pass", "Pass", "DONE", "", null, DELETE, 1];
  for (const value of values) expect(ok(edit(passReceipt(), "status", value))).toEqual(["status-unknown@status"]);
}
function caseS2(): void {
  expect(ok(edit(partialReceipt(), "status", "PASS"))).toEqual(["status-mismatch@status"]);
  expect(ok(edit(partialReceipt(), "status", "BLOCKED"))).toEqual(["status-mismatch@status"]);
  expect(run(edit(blocked("x"), "status", "PASS"), undefined)).toEqual(["status-mismatch@status"]);
  expect(run(edit(blocked("x"), "status", "PARTIAL"), undefined)).toEqual(["status-mismatch@status"]);
  expect(ok(edit(passReceipt(), "status", "BLOCKED"))).toEqual(["status-mismatch@status"]);
  expect(ok(edit(passReceipt(), "status", "PARTIAL"))).toEqual(["status-mismatch@status"]);
}
function caseS3(): void {
  const nulled = editAll(passReceipt(), [
    ["legs.candidate.evidence.sdkSessionId", null],
    ["legs.gate.evidence.forgeOperationId", null],
  ]);
  expect(ok(nulled)).toEqual(sorted([unusable("candidate", "sdkSessionId"), unusable("gate", "forgeOperationId")]));
}
function caseS4(): void {
  expect(ok(editAll(passReceipt(), [["legs.gate", DELETE], ["status", "BLOCKED"]]))).toEqual(["leg-omitted@legs.gate"]);
  expect(ok(editAll(passReceipt(), [["legs.gate.status", "pass"], ["status", "BLOCKED"]]))).toEqual(["leg-status-unknown@legs.gate.status"]);
}
function caseL1(): void {
  for (const id of LEG_IDS) {
    const expected = id === "candidate" ? ["leg-omitted@legs.candidate", "gate-without-candidate@legs.gate.status"] : [`leg-omitted@legs.${id}`];
    expect(ok(edit(passReceipt(), `legs.${id}`, DELETE))).toEqual(sorted(expected));
  }
  const all = sorted(LEG_IDS.map((id) => `leg-omitted@legs.${id}`));
  expect(ok(edit(passReceipt(), "legs", DELETE))).toEqual(all);
  expect(ok(edit(passReceipt(), "legs", []))).toEqual(all);
  expect(ok(edit(passReceipt(), "legs.candidate", "x"))).toEqual(sorted(["leg-omitted@legs.candidate", "gate-without-candidate@legs.gate.status"]));
  expect(ok(edit(passReceipt(), "legs.candidate", []))).toEqual(sorted(["leg-omitted@legs.candidate", "gate-without-candidate@legs.gate.status"]));
}
function caseL2(): void {
  for (const id of LEG_IDS) {
    const expected = id === "candidate" ? ["leg-status-unknown@legs.candidate.status", "gate-without-candidate@legs.gate.status"] : [`leg-status-unknown@legs.${id}.status`];
    expect(ok(edit(passReceipt(), `legs.${id}.status`, "pass"))).toEqual(sorted(expected));
  }
  const values: Array<Json | typeof DELETE> = ["PARTIAL", null, DELETE, "BLOCKED "];
  for (const value of values) expect(ok(edit(passReceipt(), "legs.gate.status", value))).toEqual(["leg-status-unknown@legs.gate.status"]);
}
function caseL3(): void {
  for (const id of LEG_IDS) expect(ok(edit(passReceipt(), `legs.${id}.provenance`, "fixture"))).toEqual([`leg-not-live@legs.${id}.provenance`]);
  const values: Array<Json | typeof DELETE> = ["proxy", "Live", "LIVE", null, DELETE, ""];
  for (const value of values) expect(ok(edit(passReceipt(), "legs.candidate.provenance", value))).toEqual(["leg-not-live@legs.candidate.provenance"]);
}
function caseL4(): void {
  for (const { leg, field } of ALL_FIELDS) expect(ok(edit(passReceipt(), `legs.${leg}.evidence.${field}`, null))).toEqual([unusable(leg, field)]);
}
function caseL4k(): void {
  const text: Json[] = ["", "   ", 5, true, {}];
  for (const value of text) expect(ok(edit(passReceipt(), "legs.candidate.evidence.sdkSessionId", value))).toEqual([unusable("candidate", "sdkSessionId")]);
  const gitid: Json[] = ["abc", "A".repeat(40), "1".repeat(39), "1".repeat(41), ` ${"1".repeat(40)}`, "g".repeat(40)];
  for (const value of gitid) expect(ok(edit(passReceipt(), "legs.candidate.evidence.baseCommit", value))).toEqual([unusable("candidate", "baseCommit")]);
  const digest: Json[] = [`sha256:${"7".repeat(63)}`, "7".repeat(64), `SHA256:${"7".repeat(64)}`, `sha256:${"7".repeat(63)}A`];
  for (const value of digest) expect(ok(edit(passReceipt(), "legs.candidate.evidence.hostIdentity", value))).toEqual([unusable("candidate", "hostIdentity")]);
  const count: Json[] = ["0", -1, 0.5, Number.NaN, true];
  for (const value of count) expect(ok(edit(passReceipt(), "legs.wrong-digest.evidence.children", value))).toEqual([unusable("wrong-digest", "children")]);
}
function caseL5(): void {
  for (const id of ["wrong-digest", "missing-write-grant"] as const) {
    for (const count of [1, 2]) expect(ok(edit(passReceipt(), `legs.${id}.evidence.children`, count))).toEqual([`child-dispatched@legs.${id}.evidence.children`]);
  }
}
function caseC1(): void {
  const commit = editAll(passReceipt(), [
    ["legs.candidate.evidence.candidateCommit", BASE_COMMIT],
    ["legs.gate.evidence.commit", BASE_COMMIT],
  ]);
  const tree = editAll(passReceipt(), [
    ["legs.candidate.evidence.candidateTree", BASE_TREE],
    ["legs.gate.evidence.tree", BASE_TREE],
  ]);
  const both = editAll(commit, [
    ["legs.candidate.evidence.candidateTree", BASE_TREE],
    ["legs.gate.evidence.tree", BASE_TREE],
  ]);
  expect(ok(commit)).toEqual(["candidate-unchanged@legs.candidate.evidence.candidateCommit"]);
  expect(ok(tree)).toEqual(["candidate-unchanged@legs.candidate.evidence.candidateTree"]);
  expect(ok(both)).toEqual(sorted(["candidate-unchanged@legs.candidate.evidence.candidateCommit", "candidate-unchanged@legs.candidate.evidence.candidateTree"]));
}
function caseC2(): void {
  expect(ok(edit(passReceipt(), "legs.gate.evidence.commit", OTHER_COMMIT))).toEqual(["gate-candidate-mismatch@legs.gate.evidence.commit"]);
  expect(ok(edit(passReceipt(), "legs.gate.evidence.tree", OTHER_TREE))).toEqual(["gate-candidate-mismatch@legs.gate.evidence.tree"]);
  const both = editAll(passReceipt(), [
    ["legs.gate.evidence.commit", OTHER_COMMIT],
    ["legs.gate.evidence.tree", OTHER_TREE],
  ]);
  expect(ok(both)).toEqual(sorted(["gate-candidate-mismatch@legs.gate.evidence.commit", "gate-candidate-mismatch@legs.gate.evidence.tree"]));
}
function caseC3(): void {
  const noCandidate = editAll(passReceipt(), [
    ["legs.candidate", blockedLeg(FIELD_LISTS.candidate, ["claude-sdk-credential"])],
    ["status", "PARTIAL"],
  ]);
  expect(ok(noCandidate)).toEqual(["gate-without-candidate@legs.gate.status"]);
  const neither = editAll(noCandidate, [["legs.gate", blockedLeg(FIELD_LISTS.gate, ["forge-binary"])]]);
  expect(ok(neither)).toEqual([]);
}
function caseR1(): void {
  const both = sorted(["native-id-not-read-back@legs.candidate.evidence.sdkSessionId", "native-id-not-read-back@legs.gate.evidence.forgeOperationId"]);
  for (const readback of [undefined, {}, null, { sdkSessionIds: SESSION_A, forgeOperationIds: OPERATION_A }]) expect(run(passReceipt(), readback)).toEqual(both);
}
function caseR2(): void {
  expect(ok(edit(passReceipt(), "legs.candidate.evidence.sdkSessionId", "session-zz"))).toEqual(["native-id-not-read-back@legs.candidate.evidence.sdkSessionId"]);
  expect(ok(edit(passReceipt(), "legs.gate.evidence.forgeOperationId", "operation-zz"))).toEqual(["native-id-not-read-back@legs.gate.evidence.forgeOperationId"]);
}
function caseR3(): void {
  const swapped = { sdkSessionIds: [OPERATION_A], forgeOperationIds: [SESSION_A] };
  expect(run(passReceipt(), swapped)).toEqual(sorted(["native-id-not-read-back@legs.candidate.evidence.sdkSessionId", "native-id-not-read-back@legs.gate.evidence.forgeOperationId"]));
}
function caseR4(): void {
  expect(run(passReceipt(), { sdkSessionIds: ["other-1", SESSION_A], forgeOperationIds: [OPERATION_A, "other-2"] })).toEqual([]);
}
function caseT1(): void {
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), passReceipt(SESSION_B, OPERATION_B), blocked("claude-sdk-credential")], READBACK_AB)).toEqual([]);
}
function caseT2(): void {
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), passReceipt(SESSION_A, OPERATION_B)], READBACK_AB)).toEqual(["native-id-reused@receipts[1].legs.candidate.evidence.sdkSessionId"]);
}
function caseT3(): void {
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), passReceipt(SESSION_B, OPERATION_A)], READBACK_AB)).toEqual(["native-id-reused@receipts[1].legs.gate.evidence.forgeOperationId"]);
}
function caseT4(): void {
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), edit(passReceipt(SESSION_B, OPERATION_B), "schema", "x")], READBACK_AB)).toEqual(["schema@receipts[1].schema"]);
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), 5], READBACK_AB)).toEqual(["schema@receipts[1].receipt"]);
  const empty = ["schema@receipts[1].schema", "gate@receipts[1].gate", "status-unknown@receipts[1].status", ...LEG_IDS.map((id) => `leg-omitted@receipts[1].legs.${id}`)];
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), {}], READBACK_AB)).toEqual(sorted(empty));
  const bare = (session: string, operation: string): Json => edit(passReceipt(session, operation), "legs.candidate.evidence", DELETE);
  const bareFindings = [0, 1].flatMap((index) => FIELD_LISTS.candidate.map((field) => `evidence-unusable@receipts[${index}].legs.candidate.evidence.${field}`));
  expect(runSet([bare(SESSION_A, OPERATION_A), bare(SESSION_B, OPERATION_B)], READBACK_AB)).toEqual(sorted(bareFindings));
}
function caseT5(): void {
  for (const value of [undefined, null, {}]) expect(runSet(value, READBACK_AB)).toEqual(["schema@receipts"]);
}
function caseT6(): void {
  const readback = { sdkSessionIds: [SESSION_A, OPERATION_A], forgeOperationIds: [OPERATION_A, OPERATION_B] };
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), passReceipt(OPERATION_A, OPERATION_B)], readback)).toEqual([]);
}
function caseT7(): void {
  expect(runSet([passReceipt(SESSION_A, OPERATION_A), edit(blocked("x"), "legs.candidate.evidence.sdkSessionId", SESSION_A)], READBACK_AB)).toEqual(["blocked-leg-populated@receipts[1].legs.candidate.evidence.sdkSessionId"]);
}
function caseT8(): void {
  const nulled = (session: string, operation: string): Json => edit(passReceipt(session, operation), "legs.candidate.evidence.sdkSessionId", null);
  expect(runSet([nulled(SESSION_A, OPERATION_A), nulled(SESSION_B, OPERATION_B)], READBACK_AB)).toEqual(
    sorted(["evidence-unusable@receipts[0].legs.candidate.evidence.sdkSessionId", "evidence-unusable@receipts[1].legs.candidate.evidence.sdkSessionId"]),
  );
}
function caseG1(): void {
  for (const value of [null, undefined, 42, "text", []]) expect(ok(value)).toEqual(["schema@receipt"]);
}
function caseG2(): void {
  const every = sorted(FIELD_LISTS.candidate.map((field) => unusable("candidate", field)));
  const values: Array<Json | typeof DELETE> = [null, "x", [], DELETE];
  for (const value of values) expect(ok(edit(passReceipt(), "legs.candidate.evidence", value))).toEqual(every);
}
function caseQ1(): void {
  expect(ok(edit(passReceipt(), "legs.gate.missing", ["claude-sdk-credential"]))).toEqual([]);
}
function caseQ2(): void {
  expect(ok(edit(passReceipt(), "legs.extra", { status: "PASS" }))).toEqual([]);
}
function caseQ3(): void {
  expect(ok(edit(passReceipt(), "legs.gate.evidence.verdict", "banana"))).toEqual([]);
}
function caseQ4(): void {
  expect(ok(edit(passReceipt(), "legs.candidate.evidence.children", 3))).toEqual([]);
}

interface Row {
  readonly group: string;
  readonly id: string;
  readonly title: string;
  readonly assertions: number;
  readonly run: () => void;
}
/** The pins of this file, one row per line: the frozen set A1 holds to its literal list and to the receipt's table. */
const ROWS: readonly Row[] = [
  { group: "V", id: "V1", title: "the vocabulary reads as the schema, the gate, the claimed statuses, the leg statuses and the provenance this file spells", assertions: 5, run: caseV1 },
  { group: "V", id: "V2", title: "LEGS reads as the six lines this file spells: id, requirement, denial flag, evidence fields with their kinds, native identifier with its read-back list", assertions: 1, run: caseV2 },
  { group: "V", id: "V3", title: "RULES reads as the rule ids this file spells, in order", assertions: 1, run: caseV3 },
  { group: "V", id: "V4", title: "the git id pattern and the digest pattern read as the sources of mechanical-host-binding.ts gitId and mechanical-descriptor.ts MECHANICAL_DIGEST_PATTERN", assertions: 4, run: caseV4 },
  { group: "H", id: "H1", title: "a receipt whose schema member is x, a v2 spelling, padded, null or absent, or whose gate member is x, a lower-case spelling, padded, null or absent, is refused schema, or gate, alone", assertions: 10, run: caseH1 },
  { group: "B", id: "B1", title: "blockedReceipt returns the BLOCKED receipt of six BLOCKED legs, each holding null for every evidence field and naming the prerequisites given in a list of its own", assertions: 8, run: caseB1 },
  { group: "B", id: "B2", title: "the judge accepts blockedReceipt with one prerequisite and with two, with no read-back given, and a BLOCKED receipt whose evidence member or one field is absent", assertions: 5, run: caseB2 },
  { group: "B", id: "B3", title: "a BLOCKED leg whose missing member is empty, blank, not all strings, not a list or absent is refused missing-unnamed, and blockedReceipt() with none is refused on all six legs", assertions: 8, run: caseB3 },
  { group: "B", id: "B4", title: "a BLOCKED leg is refused blocked-leg-populated alone for a string in each of the fifteen evidence fields, for zero in children, and for the empty string and false in sdkSessionId", assertions: 18, run: caseB4 },
  { group: "B", id: "B5", title: "a PARTIAL receipt whose candidate and gate legs PASS and whose four control legs are BLOCKED is accepted", assertions: 1, run: caseB5 },
  { group: "S", id: "S1", title: "a claimed status of pass, Pass, DONE, the empty string, null, absent or 1 is refused status-unknown alone", assertions: 7, run: caseS1 },
  { group: "S", id: "S2", title: "status-mismatch alone is the finding for PARTIAL legs claimed PASS or BLOCKED, BLOCKED legs claimed PASS or PARTIAL, and PASS legs claimed BLOCKED or PARTIAL", assertions: 6, run: caseS2 },
  { group: "S", id: "S3", title: "a PASS receipt whose candidate sdkSessionId and gate forgeOperationId are null is refused evidence-unusable on those two paths and no other", assertions: 1, run: caseS3 },
  { group: "S", id: "S4", title: "BLOCKED claimed over five PASS legs and an omitted gate leg is refused leg-omitted alone, and over five PASS legs and a gate leg of status pass is refused leg-status-unknown alone", assertions: 2, run: caseS4 },
  { group: "L", id: "L1", title: "each of the six legs absent is refused leg-omitted (an absent candidate also refuses the PASS gate leg as gate-without-candidate); legs absent or a list refuse all six; the candidate as the text x or a list is refused as an absent one is", assertions: 10, run: caseL1 },
  { group: "L", id: "L2", title: "the status pass on each of the six legs is refused leg-status-unknown (on the candidate also gate-without-candidate), and PARTIAL, null, absent and a padded BLOCKED on the gate leg are refused leg-status-unknown alone", assertions: 10, run: caseL2 },
  { group: "L", id: "L3", title: "a PASS leg whose provenance is fixture, on each of the six legs, or proxy, Live, LIVE, null, absent or empty, on the candidate, is refused leg-not-live alone", assertions: 12, run: caseL3 },
  { group: "L", id: "L4", title: "a PASS leg whose evidence field is null is refused evidence-unusable alone, for each of the fifteen fields", assertions: 15, run: caseL4 },
  { group: "L", id: "L4k", title: "evidence-unusable alone is the finding for sdkSessionId as the empty string, blanks, 5, true or an empty object; for baseCommit as abc, 40 upper-case A, 39 or 41 ones, a padded 40 ones or 40 g; for hostIdentity as a 63-digit sha256, 64 digits without the prefix, an upper-case prefix or an upper-case digit; for children as the text 0, -1, 0.5, NaN or true", assertions: 20, run: caseL4k },
  { group: "L", id: "L5", title: "a PASS denial leg whose children count is 1 or 2 is refused child-dispatched, on wrong-digest and on missing-write-grant", assertions: 4, run: caseL5 },
  { group: "C", id: "C1", title: "a candidate commit equal to its base commit, a candidate tree equal to its base tree, or both (the gate leg moved with it), is refused candidate-unchanged on that path alone", assertions: 3, run: caseC1 },
  { group: "C", id: "C2", title: "a gate commit other than the candidate commit, a gate tree other than the candidate tree, or both, is refused gate-candidate-mismatch on that path alone", assertions: 3, run: caseC2 },
  { group: "C", id: "C3", title: "a PASS gate leg beside a BLOCKED candidate leg is refused gate-without-candidate, and a BLOCKED gate leg beside it is accepted", assertions: 2, run: caseC3 },
  { group: "R", id: "R1", title: "with no read-back, an empty one, null or string lists, both native identifiers are refused native-id-not-read-back", assertions: 4, run: caseR1 },
  { group: "R", id: "R2", title: "a session identifier outside the read-back, and an operation identifier outside it, are each refused native-id-not-read-back alone", assertions: 2, run: caseR2 },
  { group: "R", id: "R3", title: "the two read-back lists swapped, both native identifiers are refused native-id-not-read-back", assertions: 1, run: caseR3 },
  { group: "R", id: "R4", title: "a read-back whose lists hold other identifiers beside the receipt's is accepted", assertions: 1, run: caseR4 },
  { group: "T", id: "T1", title: "two PASS receipts with distinct native identifiers and a BLOCKED one are an accepted set", assertions: 1, run: caseT1 },
  { group: "T", id: "T2", title: "a later PASS receipt repeating an earlier session identifier is refused native-id-reused at its own path", assertions: 1, run: caseT2 },
  { group: "T", id: "T3", title: "a later PASS receipt repeating an earlier operation identifier is refused native-id-reused at its own path", assertions: 1, run: caseT3 },
  { group: "T", id: "T4", title: "a set's findings keep their rule and carry the receipt's index in their path, for a wrong schema, a receipt that is not an object, an empty object and two receipts whose candidate evidence is absent", assertions: 4, run: caseT4 },
  { group: "T", id: "T5", title: "a set that is undefined, null or an object is refused schema at receipts", assertions: 3, run: caseT5 },
  { group: "T", id: "T6", title: "a session identifier equal to an earlier operation identifier is no reuse", assertions: 1, run: caseT6 },
  { group: "T", id: "T7", title: "an identifier a BLOCKED leg holds is refused blocked-leg-populated at its own path and is no reuse", assertions: 1, run: caseT7 },
  { group: "T", id: "T8", title: "two PASS receipts whose session identifiers are null are each refused evidence-unusable and are no reuse", assertions: 1, run: caseT8 },
  { group: "G", id: "G1", title: "a receipt that is null, undefined, a number, a string or a list is refused schema at receipt", assertions: 5, run: caseG1 },
  { group: "G", id: "G2", title: "a PASS candidate leg whose evidence is null, a string, a list or absent has each of its six fields refused evidence-unusable", assertions: 4, run: caseG2 },
  { group: "Q", id: "Q1", title: "R-PASS-LEG-MISSING quiet row: a PASS leg that names a missing prerequisite is accepted", assertions: 1, run: caseQ1 },
  { group: "Q", id: "Q2", title: "R-EXTRA-LEG quiet row: a seventh leg beside the six is accepted", assertions: 1, run: caseQ2 },
  { group: "Q", id: "Q3", title: "R-VERDICT-WORDS quiet row: a gate verdict of any non-blank text is accepted", assertions: 1, run: caseQ3 },
  { group: "Q", id: "Q4", title: "R-EXTRA-EVIDENCE quiet row: an evidence member beside a leg's fields, a children count on the candidate leg, is accepted", assertions: 1, run: caseQ4 },
  { group: "A", id: "A1", title: "this file's rows read as the shape it spells (group, id, assertion count, title), their cases as the functions named for them, and their ids as the Judged pins table of the receipt", assertions: 3, run: caseA1 },
  { group: "Z", id: "LIVENESS", title: "every earlier row ran to its end and the judge returned each rule of RULES, and none outside it", assertions: 2, run: caseLIVENESS },
];
const EXPECTED_SHAPE = [
  "V|V1|5|the vocabulary reads as the schema, the gate, the claimed statuses, the leg statuses and the provenance this file spells",
  "V|V2|1|LEGS reads as the six lines this file spells: id, requirement, denial flag, evidence fields with their kinds, native identifier with its read-back list",
  "V|V3|1|RULES reads as the rule ids this file spells, in order",
  "V|V4|4|the git id pattern and the digest pattern read as the sources of mechanical-host-binding.ts gitId and mechanical-descriptor.ts MECHANICAL_DIGEST_PATTERN",
  "H|H1|10|a receipt whose schema member is x, a v2 spelling, padded, null or absent, or whose gate member is x, a lower-case spelling, padded, null or absent, is refused schema, or gate, alone",
  "B|B1|8|blockedReceipt returns the BLOCKED receipt of six BLOCKED legs, each holding null for every evidence field and naming the prerequisites given in a list of its own",
  "B|B2|5|the judge accepts blockedReceipt with one prerequisite and with two, with no read-back given, and a BLOCKED receipt whose evidence member or one field is absent",
  "B|B3|8|a BLOCKED leg whose missing member is empty, blank, not all strings, not a list or absent is refused missing-unnamed, and blockedReceipt() with none is refused on all six legs",
  "B|B4|18|a BLOCKED leg is refused blocked-leg-populated alone for a string in each of the fifteen evidence fields, for zero in children, and for the empty string and false in sdkSessionId",
  "B|B5|1|a PARTIAL receipt whose candidate and gate legs PASS and whose four control legs are BLOCKED is accepted",
  "S|S1|7|a claimed status of pass, Pass, DONE, the empty string, null, absent or 1 is refused status-unknown alone",
  "S|S2|6|status-mismatch alone is the finding for PARTIAL legs claimed PASS or BLOCKED, BLOCKED legs claimed PASS or PARTIAL, and PASS legs claimed BLOCKED or PARTIAL",
  "S|S3|1|a PASS receipt whose candidate sdkSessionId and gate forgeOperationId are null is refused evidence-unusable on those two paths and no other",
  "S|S4|2|BLOCKED claimed over five PASS legs and an omitted gate leg is refused leg-omitted alone, and over five PASS legs and a gate leg of status pass is refused leg-status-unknown alone",
  "L|L1|10|each of the six legs absent is refused leg-omitted (an absent candidate also refuses the PASS gate leg as gate-without-candidate); legs absent or a list refuse all six; the candidate as the text x or a list is refused as an absent one is",
  "L|L2|10|the status pass on each of the six legs is refused leg-status-unknown (on the candidate also gate-without-candidate), and PARTIAL, null, absent and a padded BLOCKED on the gate leg are refused leg-status-unknown alone",
  "L|L3|12|a PASS leg whose provenance is fixture, on each of the six legs, or proxy, Live, LIVE, null, absent or empty, on the candidate, is refused leg-not-live alone",
  "L|L4|15|a PASS leg whose evidence field is null is refused evidence-unusable alone, for each of the fifteen fields",
  "L|L4k|20|evidence-unusable alone is the finding for sdkSessionId as the empty string, blanks, 5, true or an empty object; for baseCommit as abc, 40 upper-case A, 39 or 41 ones, a padded 40 ones or 40 g; for hostIdentity as a 63-digit sha256, 64 digits without the prefix, an upper-case prefix or an upper-case digit; for children as the text 0, -1, 0.5, NaN or true",
  "L|L5|4|a PASS denial leg whose children count is 1 or 2 is refused child-dispatched, on wrong-digest and on missing-write-grant",
  "C|C1|3|a candidate commit equal to its base commit, a candidate tree equal to its base tree, or both (the gate leg moved with it), is refused candidate-unchanged on that path alone",
  "C|C2|3|a gate commit other than the candidate commit, a gate tree other than the candidate tree, or both, is refused gate-candidate-mismatch on that path alone",
  "C|C3|2|a PASS gate leg beside a BLOCKED candidate leg is refused gate-without-candidate, and a BLOCKED gate leg beside it is accepted",
  "R|R1|4|with no read-back, an empty one, null or string lists, both native identifiers are refused native-id-not-read-back",
  "R|R2|2|a session identifier outside the read-back, and an operation identifier outside it, are each refused native-id-not-read-back alone",
  "R|R3|1|the two read-back lists swapped, both native identifiers are refused native-id-not-read-back",
  "R|R4|1|a read-back whose lists hold other identifiers beside the receipt's is accepted",
  "T|T1|1|two PASS receipts with distinct native identifiers and a BLOCKED one are an accepted set",
  "T|T2|1|a later PASS receipt repeating an earlier session identifier is refused native-id-reused at its own path",
  "T|T3|1|a later PASS receipt repeating an earlier operation identifier is refused native-id-reused at its own path",
  "T|T4|4|a set's findings keep their rule and carry the receipt's index in their path, for a wrong schema, a receipt that is not an object, an empty object and two receipts whose candidate evidence is absent",
  "T|T5|3|a set that is undefined, null or an object is refused schema at receipts",
  "T|T6|1|a session identifier equal to an earlier operation identifier is no reuse",
  "T|T7|1|an identifier a BLOCKED leg holds is refused blocked-leg-populated at its own path and is no reuse",
  "T|T8|1|two PASS receipts whose session identifiers are null are each refused evidence-unusable and are no reuse",
  "G|G1|5|a receipt that is null, undefined, a number, a string or a list is refused schema at receipt",
  "G|G2|4|a PASS candidate leg whose evidence is null, a string, a list or absent has each of its six fields refused evidence-unusable",
  "Q|Q1|1|R-PASS-LEG-MISSING quiet row: a PASS leg that names a missing prerequisite is accepted",
  "Q|Q2|1|R-EXTRA-LEG quiet row: a seventh leg beside the six is accepted",
  "Q|Q3|1|R-VERDICT-WORDS quiet row: a gate verdict of any non-blank text is accepted",
  "Q|Q4|1|R-EXTRA-EVIDENCE quiet row: an evidence member beside a leg's fields, a children count on the candidate leg, is accepted",
  "A|A1|3|this file's rows read as the shape it spells (group, id, assertion count, title), their cases as the functions named for them, and their ids as the Judged pins table of the receipt",
  "Z|LIVENESS|2|every earlier row ran to its end and the judge returned each rule of RULES, and none outside it",
];

/** The body rows of the receipt's Judged pins table, read through the shared docs reader: exactly one table, no HTML, the header kept. */
function receiptPins(): string[][] {
  const markdown = readFileSync(join(REPO, RECEIPT), "utf8");
  const parents = [(markdown.split("\n")[0] ?? "").replace(/^# /, ""), RECEIPT_ENTRY];
  const where = `${RECEIPT} section "${PINS_HEADING}"`;
  const section = docsSection(markdown, PINS_HEADING, 3, parents);
  if (!section.ok) throw new Error(`${where}: ${section.why}`);
  if (section.hasHtml) throw new Error(`${where} carries HTML, which can hide a row of its table`);
  const kinds = section.blocks.map((block) => (block.kind === "other" ? `other:${block.type}` : block.kind));
  if (JSON.stringify(kinds) !== JSON.stringify(["other:table"])) throw new Error(`${where} must render exactly one table and nothing else; it renders [${kinds.join(", ")}]`);
  const [head, ...rows] = sectionTables(markdown, PINS_HEADING, 3, parents).grids[0] ?? [];
  if (JSON.stringify(head ?? null) !== JSON.stringify(["Row", "Pin"])) throw new Error(`${where}: its header row is ${JSON.stringify(head ?? null)}`);
  return rows.map((row) => [...row]);
}
function caseA1(): void {
  expect(ROWS.map((row) => `${row.group}|${row.id}|${row.assertions}|${row.title}`)).toEqual(EXPECTED_SHAPE);
  expect(ROWS.map((row) => row.run.name)).toEqual(ROWS.map((row) => `case${row.id}`));
  expect(receiptPins()).toEqual(ROWS.map((row) => [row.group, row.id]));
}
/** The id of each row that ran to its end, in run order. */
const RAN: string[] = [];
function caseLIVENESS(): void {
  expect(RAN).toEqual(ROWS.slice(0, -1).map((row) => row.id));
  expect([...SEEN].sort()).toEqual([...RULES].sort());
}

describe("wb-p3i2: the PI-GIT-CENSUS-LIVE receipt judge", () => {
  for (const row of ROWS) {
    it(`${row.id}: ${row.title}`, () => {
      expect.assertions(row.assertions);
      row.run();
      RAN.push(row.id);
    });
  }
});
