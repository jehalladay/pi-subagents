/**
 * git-census-live-judge.mjs - wb-p3i2 (MNI packet P07, slice PI-3, gate PI-GIT-CENSUS-LIVE): the judge of one live-journey receipt
 * and of a set of them, for requirements EAT-R054, EAT-R055, EAT-R056, EAT-R259, EAT-R260 and EAT-R263.
 *
 * Beyond the @param and @returns types, no comment here states what a function returns for an input: the claims are the titles of
 * the rows of test/workbench-git-census-live-judge.test.ts.
 */

/** The receipt's schema literal and the gate it belongs to. */
export const RECEIPT_SCHEMA = 'workbench.git-census-live/v1';
export const GATE = 'PI-GIT-CENSUS-LIVE';
/** What a receipt claims overall, and what one leg claims. */
export const STATUSES = Object.freeze(['PASS', 'PARTIAL', 'BLOCKED']);
export const LEG_STATUSES = Object.freeze(['PASS', 'BLOCKED']);
/** The provenance of a leg that ran live. */
export const LIVE = 'live';
/** The grammars of the evidence kinds (the git id and the digest are those of Pi's host binding and descriptor). */
export const GIT_ID_PATTERN = /^[0-9a-f]{40}$/;
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

/**
 * @typedef {{ readonly field: string, readonly kind: 'text' | 'gitid' | 'digest' | 'count' }} EvidenceField
 * @typedef {{ readonly field: string, readonly readback: 'sdkSessionIds' | 'forgeOperationIds' }} NativeId
 * @typedef {{ readonly id: string, readonly requirement: string, readonly denial: boolean, readonly evidence: readonly EvidenceField[], readonly native: NativeId | null }} LegSpec
 * @typedef {{ readonly rule: string, readonly path: string }} Finding
 */

/**
 * The legs of the gate, in order: the changed candidate (EAT-R054), the native Forge operation (EAT-R055) and the four live
 * controls (EAT-R056).
 * @type {readonly LegSpec[]}
 */
export const LEGS = Object.freeze([
  Object.freeze({
    id: 'candidate',
    requirement: 'EAT-R054',
    denial: false,
    evidence: Object.freeze([
      Object.freeze({ field: 'sdkSessionId', kind: 'text' }),
      Object.freeze({ field: 'hostIdentity', kind: 'digest' }),
      Object.freeze({ field: 'baseCommit', kind: 'gitid' }),
      Object.freeze({ field: 'baseTree', kind: 'gitid' }),
      Object.freeze({ field: 'candidateCommit', kind: 'gitid' }),
      Object.freeze({ field: 'candidateTree', kind: 'gitid' }),
    ]),
    native: Object.freeze({ field: 'sdkSessionId', readback: 'sdkSessionIds' }),
  }),
  Object.freeze({
    id: 'gate',
    requirement: 'EAT-R055',
    denial: false,
    evidence: Object.freeze([
      Object.freeze({ field: 'forgeOperationId', kind: 'text' }),
      Object.freeze({ field: 'verdict', kind: 'text' }),
      Object.freeze({ field: 'commit', kind: 'gitid' }),
      Object.freeze({ field: 'tree', kind: 'gitid' }),
      Object.freeze({ field: 'selection', kind: 'text' }),
    ]),
    native: Object.freeze({ field: 'forgeOperationId', readback: 'forgeOperationIds' }),
  }),
  Object.freeze({
    id: 'wrong-digest',
    requirement: 'EAT-R056',
    denial: true,
    evidence: Object.freeze([Object.freeze({ field: 'children', kind: 'count' })]),
    native: null,
  }),
  Object.freeze({
    id: 'missing-write-grant',
    requirement: 'EAT-R056',
    denial: true,
    evidence: Object.freeze([Object.freeze({ field: 'children', kind: 'count' })]),
    native: null,
  }),
  Object.freeze({
    id: 'cancellation',
    requirement: 'EAT-R056',
    denial: false,
    evidence: Object.freeze([Object.freeze({ field: 'outcome', kind: 'text' })]),
    native: null,
  }),
  Object.freeze({
    id: 'recovery-state',
    requirement: 'EAT-R056',
    denial: false,
    evidence: Object.freeze([Object.freeze({ field: 'retained', kind: 'text' })]),
    native: null,
  }),
]);

/** Every rule a finding can name. */
export const RULES = Object.freeze([
  'schema',
  'gate',
  'status-unknown',
  'leg-omitted',
  'leg-status-unknown',
  'status-mismatch',
  'missing-unnamed',
  'blocked-leg-populated',
  'leg-not-live',
  'evidence-unusable',
  'candidate-unchanged',
  'gate-without-candidate',
  'gate-candidate-mismatch',
  'child-dispatched',
  'native-id-not-read-back',
  'native-id-reused',
]);

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value @returns {value is string} */
const text = (value) => typeof value === 'string' && value.trim() !== '';
/** @param {unknown} value @returns {boolean} */
const absent = (value) => value === null || value === undefined;
/**
 * @param {unknown} value
 * @param {EvidenceField['kind']} kind
 * @returns {boolean}
 */
const usable = (value, kind) => {
  if (kind === 'count') return Number.isInteger(value) && /** @type {number} */ (value) >= 0;
  if (kind === 'gitid') return typeof value === 'string' && GIT_ID_PATTERN.test(value);
  if (kind === 'digest') return typeof value === 'string' && DIGEST_PATTERN.test(value);
  return text(value);
};
/**
 * @param {string} rule
 * @param {string} path
 * @returns {Finding}
 */
const finding = (rule, path) => ({ rule, path });

/**
 * A receipt every leg of which is BLOCKED on the prerequisites given (EAT-R263 criterion 1).
 * @param {readonly string[]} missing
 */
export function blockedReceipt(missing) {
  /** @type {Record<string, unknown>} */
  const legs = {};
  for (const spec of LEGS) {
    /** @type {Record<string, null>} */
    const evidence = {};
    for (const { field } of spec.evidence) evidence[field] = null;
    legs[spec.id] = { status: 'BLOCKED', provenance: null, missing: [...missing], evidence };
  }
  return { schema: RECEIPT_SCHEMA, gate: GATE, status: 'BLOCKED', legs };
}

/**
 * Judges one receipt against the native identifiers the producers read back (EAT-R263 criteria 2 and 3, EAT-R259 criterion 3).
 * @param {unknown} receipt
 * @param {unknown} [readback] an object whose sdkSessionIds and forgeOperationIds are lists of the identifiers the producers hold
 * @returns {Finding[]}
 */
export function judgeGitCensusLiveReceipt(receipt, readback) {
  if (!object(receipt)) return [finding('schema', 'receipt')];
  /** @type {Finding[]} */
  const findings = [];
  if (receipt.schema !== RECEIPT_SCHEMA) findings.push(finding('schema', 'schema'));
  if (receipt.gate !== GATE) findings.push(finding('gate', 'gate'));
  const statusKnown = STATUSES.includes(/** @type {string} */ (receipt.status));
  if (!statusKnown) findings.push(finding('status-unknown', 'status'));
  const legs = object(receipt.legs) ? receipt.legs : {};
  const known = object(readback) ? readback : {};
  /** @type {Array<string | null>} */
  const states = [];
  /** @type {Map<string, Record<string, unknown>>} */
  const passed = new Map();
  for (const spec of LEGS) {
    const path = `legs.${spec.id}`;
    const leg = legs[spec.id];
    if (!object(leg)) {
      findings.push(finding('leg-omitted', path));
      states.push(null);
      continue;
    }
    if (!LEG_STATUSES.includes(/** @type {string} */ (leg.status))) {
      findings.push(finding('leg-status-unknown', `${path}.status`));
      states.push(null);
      continue;
    }
    states.push(/** @type {string} */ (leg.status));
    const evidence = object(leg.evidence) ? leg.evidence : {};
    if (leg.status === 'BLOCKED') {
      if (!Array.isArray(leg.missing) || leg.missing.length === 0 || !leg.missing.every(text)) findings.push(finding('missing-unnamed', `${path}.missing`));
      for (const { field } of spec.evidence) {
        if (!absent(evidence[field])) findings.push(finding('blocked-leg-populated', `${path}.evidence.${field}`));
      }
      continue;
    }
    passed.set(spec.id, evidence);
    if (leg.provenance !== LIVE) findings.push(finding('leg-not-live', `${path}.provenance`));
    for (const { field, kind } of spec.evidence) {
      if (!usable(evidence[field], kind)) findings.push(finding('evidence-unusable', `${path}.evidence.${field}`));
    }
    if (spec.denial && usable(evidence.children, 'count') && evidence.children !== 0) findings.push(finding('child-dispatched', `${path}.evidence.children`));
    if (spec.native !== null) {
      const id = evidence[spec.native.field];
      const held = known[spec.native.readback];
      if (text(id) && !(Array.isArray(held) && held.includes(id))) findings.push(finding('native-id-not-read-back', `${path}.evidence.${spec.native.field}`));
    }
  }
  if (statusKnown && !states.includes(null)) {
    const derived = states.every((state) => state === 'PASS') ? 'PASS' : states.every((state) => state === 'BLOCKED') ? 'BLOCKED' : 'PARTIAL';
    if (receipt.status !== derived) findings.push(finding('status-mismatch', 'status'));
  }
  const candidate = passed.get('candidate');
  const gate = passed.get('gate');
  if (candidate !== undefined) {
    if (usable(candidate.baseCommit, 'gitid') && candidate.baseCommit === candidate.candidateCommit) findings.push(finding('candidate-unchanged', 'legs.candidate.evidence.candidateCommit'));
    if (usable(candidate.baseTree, 'gitid') && candidate.baseTree === candidate.candidateTree) findings.push(finding('candidate-unchanged', 'legs.candidate.evidence.candidateTree'));
  }
  if (gate !== undefined && candidate === undefined) findings.push(finding('gate-without-candidate', 'legs.gate.status'));
  if (gate !== undefined && candidate !== undefined) {
    if (usable(gate.commit, 'gitid') && usable(candidate.candidateCommit, 'gitid') && gate.commit !== candidate.candidateCommit) findings.push(finding('gate-candidate-mismatch', 'legs.gate.evidence.commit'));
    if (usable(gate.tree, 'gitid') && usable(candidate.candidateTree, 'gitid') && gate.tree !== candidate.candidateTree) findings.push(finding('gate-candidate-mismatch', 'legs.gate.evidence.tree'));
  }
  return findings;
}

/**
 * Judges a set of receipts: each one as judgeGitCensusLiveReceipt does, and no native identifier repeated across them (EAT-R260
 * criterion 4).
 * @param {unknown} receipts
 * @param {unknown} [readback]
 * @returns {Finding[]}
 */
export function judgeGitCensusLiveSet(receipts, readback) {
  if (!Array.isArray(receipts)) return [finding('schema', 'receipts')];
  /** @type {Finding[]} */
  const findings = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const [index, receipt] of receipts.entries()) {
    const prefix = `receipts[${index}].`;
    for (const { rule, path } of judgeGitCensusLiveReceipt(receipt, readback)) findings.push(finding(rule, prefix + path));
    if (!object(receipt) || !object(receipt.legs)) continue;
    for (const spec of LEGS) {
      if (spec.native === null) continue;
      const leg = receipt.legs[spec.id];
      if (!object(leg) || leg.status !== 'PASS' || !object(leg.evidence)) continue;
      const id = leg.evidence[spec.native.field];
      if (!text(id)) continue;
      const key = `${spec.native.field}:${id}`;
      if (seen.has(key)) findings.push(finding('native-id-reused', `${prefix}legs.${spec.id}.evidence.${spec.native.field}`));
      seen.add(key);
    }
  }
  return findings;
}
