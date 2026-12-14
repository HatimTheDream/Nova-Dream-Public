import { moduleDecisionSchema, type ModuleAction } from '../../../packages/domain/module-actions';

export type Choice = 'apply' | 'cancel';
type Request = ReturnType<typeof moduleDecisionSchema.parse>;
type Receipt = { scope: string; last: Request; earlier?: Request };
export type DecisionView =
  | { kind: 'empty'; raw: null }
  | { kind: 'held'; raw: string; receipt: Receipt }
  | { kind: 'invalid'; raw: string }
  | { kind: 'unavailable'; raw: undefined };

type Disk = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Origin = { action: ModuleAction; deviceId: string; epoch: string };

export const decisionKey = (id: string) => 'e3:module-decision:' + id;

// Bind local recovery to both the requester and the device doing the review.
// Save identifiers only. Never duplicate an email, message, or task in this journal.
function scope({ action, deviceId }: Origin) {
  return JSON.stringify([deviceId, action.deviceId, action.conversationId, action.assignmentId,
    action.operationId, action.operation, action.inputHash]);
}

function belongs(value: unknown, origin: Origin) {
  const parsed = moduleDecisionSchema.safeParse(value);
  if (!parsed.success) return;
  const { action, epoch } = origin;
  const request = parsed.data;
  if (request.decision !== 'check' && request.actionId === action.id &&
      request.epoch === epoch && epoch === action.epoch) return request;
}

function decode(raw: string, origin: Origin): Receipt | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    // Earlier clients stored just the request. A human must check its current
    // proposal and choose again, even when the original request is intact.
    const legacy = belongs(value, origin);
    if (legacy) return { scope: scope(origin), last: legacy };
    if (!value || typeof value !== 'object' || !('scope' in value) ||
        value.scope !== scope(origin) || !('last' in value)) return;
    const last = belongs(value.last, origin);
    if (!last) return;
    if (!('earlier' in value)) return { scope: value.scope, last };
    const earlier = belongs(value.earlier, origin);
    if (earlier && earlier.decision !== last.decision && earlier.requestId !== last.requestId &&
        earlier.expectedRevision === last.expectedRevision) return { scope: value.scope, last, earlier };
  } catch { /* Preserve unreadable bytes until the owner has checked the proposal. */ }
}

export function readDecision(origin: Origin, disk?: Disk): DecisionView {
  try {
    const raw = (disk ?? localStorage).getItem(decisionKey(origin.action.id));
    if (raw === null) return { kind: 'empty', raw };
    const receipt = decode(raw, origin);
    return receipt?.last.expectedRevision === origin.action.revision
      ? { kind: 'held', receipt, raw }
      : { kind: 'invalid', raw };
  } catch {
    return { kind: 'unavailable', raw: undefined };
  }
}

export function clearInvalid(origin: Origin, raw: string, disk?: Disk) {
  const current = readDecision(origin, disk);
  if (current.kind !== 'invalid' || current.raw !== raw) return false;
  try {
    (disk ?? localStorage).removeItem(decisionKey(origin.action.id));
    return true;
  } catch { return false; }
}

// Only a newer, terminal service observation resolves a matching local intent.
// A timeout, missing card, permission failure or still-pending list never does.
export function reconcileDecision(origin: Origin, disk?: Disk) {
  const { action } = origin;
  if (!['applied', 'cancelled', 'partial', 'failed'].includes(action.state)) return;
  try {
    const key = decisionKey(action.id);
    const storage = disk ?? localStorage;
    const raw = storage.getItem(key);
    if (!raw) return;
    const receipt = decode(raw, origin);
    if (receipt && action.revision > receipt.last.expectedRevision && storage.getItem(key) === raw) {
      storage.removeItem(key);
    }
  } catch { /* The service result still wins if cleanup is unavailable. */ }
}

const changed = 'This review changed. Refresh its status before deciding.';
const unavailable = 'This browser could not save your choice. Free some storage and try again.';

export function retainChoice(origin: Origin, choice: Choice, checked: string | null, disk?: Disk): Request {
  const current = readDecision(origin, disk);
  if (current.kind === 'unavailable') throw Error(unavailable);
  const { action, deviceId, epoch } = origin;
  if (current.kind === 'invalid' || current.raw !== checked || !deviceId ||
      action.state !== 'pending' || action.epoch !== epoch) throw Error(changed);

  const previous = current.kind === 'held' ? current.receipt : undefined;
  // A retry keeps the exact identity. A different button must never reuse
  // another decision, even when both choices have lost a response.
  const matching = [previous?.last, previous?.earlier].find(entry => entry?.decision === choice);
  const input = matching ?? moduleDecisionSchema.parse({
    requestId: crypto.randomUUID(), epoch, actionId: action.id,
    expectedRevision: action.revision, decision: choice,
  });
  const receipt: Receipt = { scope: scope(origin), last: input,
    earlier: previous?.last.decision === choice ? previous.earlier : previous?.last };
  const raw = JSON.stringify(receipt);
  const key = decisionKey(action.id);
  try {
    const storage = disk ?? localStorage;
    if (raw !== current.raw) storage.setItem(key, raw);
    if (storage.getItem(key) === raw) return input;
  } catch { throw Error(unavailable); }
  throw Error(changed);
}

const active = new Set<string>();
export async function withDecisionLock(id: string, work: () => Promise<void>) {
  const key = decisionKey(id);
  const inUse = 'A decision is already in progress. Refresh to see the result.';
  if (active.has(key)) throw Error(inUse);
  active.add(key);
  try {
    if (typeof navigator === 'undefined' || !navigator.locks) return await work();
    await navigator.locks.request(key, { ifAvailable: true }, async lock => {
      if (!lock) throw Error(inUse);
      await work();
    });
  } finally {
    active.delete(key);
  }
}
