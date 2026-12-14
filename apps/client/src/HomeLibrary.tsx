import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { HomeAssistantHandoff, HomeCollection, HomeCollectionValue, HomeItem, HomeItemValue, HomeLibraryCommand, HomeLibraryState, HomeReference, HomeResource, HomeSourceCapture, HomeLibraryReceipt, HomeLibraryResult, HomeLibraryUndo, HomeShelvesUndo } from '../../../packages/domain/home-library';
import { homeIcons, homeQuote, homeReferenceKey, isHomeCollectionDraft, isHomeItemDraft, exactHomeReference, normalizeHomeUrl, isHomeLibraryReceipt, isHomeLibraryCommand, isHomeLibraryResult, isHomeLibraryUndo, isHomeShelvesCommand, isHomeShelvesReceipt, isHomeShelvesUndo, readHomeLibraryJournal, readHomeLibraryState, captureResultMatches } from '../../../packages/domain/home-library-view';
import { ApiError, readLocal, request, saveLocal } from './api';
import { ArrowLeft, ArrowUp, ArrowDown, FileText, CheckSquare2, Folder, Link2, GripVertical, MoreHorizontal, Pin, Plus, Search, X, ChevronDown, Filter } from './icons';
import { Dialog, Empty } from './ui';
import { LoadingRing } from './ModuleLoading';
import { retainedWindowId } from './useWorkspace';
import { useReorder } from './useReorder';
import { HomeSourcePicker } from './HomeSourcePicker';
import { ComposerMenu } from './ComposerMenu';
import { HomeWritingRecovery } from './HomeWritingRecovery';
import { readKeptHomeWriting, type KeptHomeWriting } from './home-writing-recovery';
import { LibrarySpaceEditor, type SpaceEditorRequest } from './LibrarySpaceEditor';
import { LibraryTransfer, type LibraryTransferRequest } from './LibraryTransfer';
import { keepImportedLibraryText } from './library-transfer-file';
import { draftBrowserStorage } from './draft-browser-storage';
import { captureLibraryActionFocus } from './library-action-focus';
import { routineGroups, routinePage } from './routine-results';
import type { LibraryWorkStart } from './library-work-draft';
import { admittedLibraryView, defaultLibraryView, libraryView, libraryTargetPreview, type LibraryTarget, type LibraryView } from './home-library-navigation';

export type ConfirmedLibrarySave = { command: HomeLibraryCommand; result: HomeLibraryResult; undo: HomeLibraryUndo | HomeShelvesUndo | null };
const definitiveRefusals = new Set(['home_preferences_changed', 'home_library_changed', 'home_library_kind', 'home_library_limit', 'home_link_large', 'home_source_changed', 'home_reference_conflict', 'home_undo_conflict', 'home_already_undone', 'home_organization_changed', 'home_shelves_unreadable', 'home_shelves_changed', 'home_shelves_undo_conflict', 'home_space_name', 'home_space_missing', 'home_shelves_limit']);
function resultMatches(command: HomeLibraryCommand, result: HomeLibraryResult) {
 if (command.type === 'items-capture') return captureResultMatches(command, result);
 if (isHomeLibraryReceipt(result)) return result.operationId === command.requestId && result.epoch === command.epoch && result.type === command.type;
 if (isHomeShelvesReceipt(result)) {
  if (!isHomeShelvesCommand(command) || result.operationId !== command.requestId || result.epoch !== command.epoch || result.type !== command.type ||
      result.shelves.revision !== command.expectedRevision + Number(result.changed)) return false;
  const value = result.shelves;
  switch (command.type) {
   case 'space-save': return value.spaces.some(space => space.id === command.id && space.name === command.name);
   case 'space-archive': return value.spaces.some(space => space.id === command.id && space.archived === command.archived);
   case 'collection-assign': return command.spaceId === null ? !value.assignments.some(row => row.collectionId === command.collection.id) : value.assignments.some(row => row.collectionId === command.collection.id && row.spaceId === command.spaceId);
   case 'up-next-add': return value.upNext.some(ref => exactHomeReference(ref, command.reference));
   case 'up-next-remove': return !value.upNext.some(ref => homeReferenceKey(ref) === homeReferenceKey(command.reference));
   case 'up-next-order': return value.upNext.length === command.references.length && value.upNext.every((ref, index) => exactHomeReference(ref, command.references[index]));
   case 'shelves-undo': return result.undoneOperationId === command.operationId;
  }
 }
 if (command.type === 'preferences-save') return 'saved' in result && result.revision === command.expectedRevision + 1;
 if (command.type === 'collection-save') return 'references' in result && result.id === command.id && result.revision === command.expectedRevision + 1;
 if (command.type === 'item-save') return 'kind' in result && result.kind === command.value.kind && result.id === command.id && result.revision === command.expectedRevision + 1;
 return false;
}
function readConfirmedSave(key: string, epoch: string): ConfirmedLibrarySave | undefined {
 const value = readLocal<ConfirmedLibrarySave>(key);
 if (!value || !isHomeLibraryCommand(value.command) || value.command.epoch !== epoch || !isHomeLibraryResult(value.result) || !resultMatches(value.command, value.result) || !(value.undo === null || isHomeLibraryUndo(value.undo) || isHomeShelvesUndo(value.undo))) return;
 const { command, result } = value;
 if (isHomeLibraryReceipt(result) || isHomeShelvesReceipt(result)) return result.operationId === command.requestId && result.epoch === command.epoch && result.type === command.type && JSON.stringify(value.undo) === JSON.stringify(result.undo) ? value : undefined;
 if (command.type === 'preferences-save') return 'saved' in result && result.revision === command.expectedRevision + 1 && value.undo === null ? value : undefined;
 if (!['collection-save', 'item-save'].includes(command.type) || !('id' in command) || !('id' in result) || result.id !== command.id || result.revision !== command.expectedRevision + 1) return;
 if (value.undo !== null && (command.type !== 'collection-save' || !('references' in result) || JSON.stringify(value.undo) !== JSON.stringify({ operationId: command.requestId, expected: { collections: [{ id: result.id, expectedRevision: result.revision }], organizationRevision: null } }))) return;
 return value;
}

export function useHomeLibrary(snapshot: Snapshot) {
 const key = `e3:home-library-command:${snapshot.deviceId}:${snapshot.epoch}:${retainedWindowId}`;
 const journalOwner = { deviceId: snapshot.deviceId, epoch: snapshot.epoch, windowId: retainedWindowId };
 const journal = () => { try { return readHomeLibraryJournal(localStorage.getItem(key), journalOwner); } catch { return { status: 'invalid' as const, reason: 'Browser storage is unavailable. Keep this window open.' }; } };
 const [state, setState] = useState<HomeLibraryState>(), [error, setError] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [pending, setPending] = useState<HomeLibraryCommand>(), [journalError, setJournalError] = useState(''), [lastSave, setLastSave] = useState<ConfirmedLibrarySave>();
 type Owner = { key: string; active: boolean; flight: boolean; generation: number; known?: ConfirmedLibrarySave };
 const owner = useRef<Owner | undefined>(undefined), publishedKey = useRef<string | undefined>(undefined);
 const load = useCallback(async (expected?: Owner) => {
  const scope = expected ?? owner.current;if (!scope || scope.key !== key || !scope.active || owner.current !== scope) return;
  const ticket = ++scope.generation, current = () => scope.active && owner.current === scope && ticket === scope.generation;
  setLoading(true);
  try { const next = readHomeLibraryState(await request<unknown>('home/library'));if (current()) { if (!next || next.epoch !== snapshot.epoch) throw Error('The workspace changed or Library could not be verified. Reload Home before continuing.');publishedKey.current = key;setState(next);setError(''); } }
  catch (reason) { if (current()) setError(reason instanceof Error ? reason.message : 'Library could not refresh.'); }
  finally { if (current()) setLoading(false); }
 }, [key, snapshot.epoch]);
 useEffect(() => {
  const scope: Owner = { key, active: true, flight: false, generation: 0 };owner.current = scope;publishedKey.current = undefined;setState(undefined);setError('');setBusy(false);
  const kept = journal(), confirmed = readConfirmedSave(key + ':confirmed', snapshot.epoch);
  if (kept.status === 'valid' && confirmed && JSON.stringify(confirmed.command) === JSON.stringify(kept.journal.command)) scope.known = confirmed;
  setPending(kept.status === 'valid' ? kept.journal.command : undefined);setJournalError(kept.status === 'invalid' ? 'The original Library save cannot be read. Keep browser data; new saves are blocked.' : '');setLastSave(confirmed);void load(scope);
  return () => { scope.active = false;scope.generation++; };
 }, [key, load]);
 const run = async (input: HomeLibraryCommand, legacyUndo = false) => {
  const scope = owner.current, current = () => !!scope && scope.active && owner.current === scope && scope.key === key;
  if (!current() || !scope || scope.flight) return;
  const kept = journal();if (kept.status === 'invalid') { setJournalError('The original Library save cannot be read. Keep browser data; new saves are blocked.');return; }
  if (!isHomeLibraryCommand(input) || input.epoch !== snapshot.epoch) { setError('Review this Library change before saving.');return; }
  const original = kept.status === 'valid' ? kept.journal.command : input;
  if (JSON.stringify(original) !== JSON.stringify(input)) { setError('Check the original save before making another change. Your newer writing is kept.');return; }
  if (scope.known && JSON.stringify(scope.known.command) !== JSON.stringify(original)) { setError('Keep the confirmed original reply before making another change.');return; }
  if (kept.status === 'absent' && !saveLocal(key + ':undo-request', legacyUndo ? original : null)) { setError('Free browser storage before saving. Your writing remains open.');return; }
  const retainedUndo = readLocal<HomeLibraryCommand>(key + ':undo-request');
  const canUndoLegacy = !!retainedUndo && JSON.stringify(retainedUndo) === JSON.stringify(original);
  // A verified reply retries only its local acknowledgement. Unknown outcomes retain the original POST.
  if (!scope.known && !saveLocal(key, { format: 1, ...journalOwner, command: original, uncertain: true })) { setError('Free browser storage before saving. Your writing remains open.');return; }
  scope.flight = true;setBusy(true);setPending(original);setError('');
  try {
   const saved = scope.known?.result ?? await request<HomeLibraryResult>('home/library', original);if (!current()) return;
   if (!isHomeLibraryResult(saved) || !resultMatches(original, saved)) throw Error('The save response could not be matched to the original request. Check it again.');
   const undo = isHomeLibraryReceipt(saved) || isHomeShelvesReceipt(saved) ? saved.undo : canUndoLegacy && original.type === 'collection-save' && 'references' in saved ? { operationId: original.requestId, expected: { collections: [{ id: saved.id, expectedRevision: saved.revision }], organizationRevision: null } } : null;
   const confirmed = { command: original, result: saved, undo };
   scope.known = confirmed;
   const stillKept = journal();if (stillKept.status !== 'valid' || JSON.stringify(stillKept.journal.command) !== JSON.stringify(original)) throw Error('The kept request changed. Its confirmed response remains in this window; it has not replaced other writing.');
   if (!saveLocal(key + ':confirmed', confirmed) || !saveLocal(key, null)) throw Error('Saved on the host. Free browser storage, then check the original save.');
   scope.known = undefined;setLastSave(confirmed);setPending(undefined);await load(scope);return current() ? saved : undefined;
  }
  catch (reason) { if (current()) { setError(reason instanceof Error ? reason.message : 'Save unconfirmed. Check the original save.');
   // A later authentication/version/refusal cannot establish what an earlier unknown request did.
   if (!scope.known && kept.status === 'absent' && reason instanceof ApiError && definitiveRefusals.has(reason.code)) { const stillKept = journal();if (stillKept.status === 'valid' && JSON.stringify(stillKept.journal.command) === JSON.stringify(original) && saveLocal(key, null)) setPending(undefined); }
  } }
  finally { scope.flight = false;if (current()) setBusy(false); }
 };
 const current = owner.current?.active && owner.current.key === key;
 return { state: current && publishedKey.current === key ? state : undefined, error: current ? error : '', journalError: current ? journalError : '', lastSave: current ? lastSave : undefined, loading: !current || loading, busy: !!current && busy, pending: current ? pending : undefined, load: () => load(), run };
}
export type HomeLibraryController = ReturnType<typeof useHomeLibrary>;
export async function captureHomeContext(snapshot: Snapshot, references: HomeReference[], scope: string): Promise<HomeSourceCapture> {
 const key = `e3:home-capture:${snapshot.deviceId}:${snapshot.epoch}:${scope}`;
 const original = readLocal<{ requestId: string; epoch: string; references: HomeReference[] }>(key);
 if (original && JSON.stringify(original.references) !== JSON.stringify(references)) { const reconciled = await request<HomeSourceCapture>('home/context', original);acknowledgeHomeCapture(snapshot, scope);throw Error(`The earlier capture is kept as ${reconciled.id}. Sources changed; review the current selection and try again.`); }
 const input = original ?? { requestId: crypto.randomUUID(), epoch: snapshot.epoch, references };
 if (!saveLocal(key, input)) throw Error('Free browser storage before capturing source context.');
 try { return await request<HomeSourceCapture>('home/context', input); }
 catch (reason) { if (reason instanceof ApiError && reason.status && reason.status < 500) saveLocal(key, null);throw reason; }
}
export function acknowledgeHomeCapture(snapshot: Snapshot, scope: string) { if (!saveLocal(`e3:home-capture:${snapshot.deviceId}:${snapshot.epoch}:${scope}`, null)) throw Error('The context is captured. Free browser storage before starting another handoff.'); }
export type HomeSourceActions = { onAssistantHandoff?: (handoff: HomeAssistantHandoff) => void | Promise<void>; openResource?: (reference: HomeReference) => void; onPrepareAssignment?: (input: LibraryWorkStart) => boolean };
function CollectionMark({icon}:{icon:HomeCollectionValue['icon']}) {
 return <span className="home-library-symbol" aria-hidden="true" data-symbol={icon}/>;
}
const emptyCollection = (): HomeCollectionValue => ({ title: '', subtitle: '', icon: 'folder', pinned: false, archived: false, references: [] });
type LibraryWriter<T> = { id: string; revision: number; value: T; destination?: string };
function readLibraryWriter<T>(key: string, valid: (value: T) => boolean): LibraryWriter<T> | undefined {
 const draft = readLocal<LibraryWriter<T>>(key);
 try { return draft && typeof draft.id === 'string' && /^[a-zA-Z0-9:_-]{1,200}$/.test(draft.id) && Number.isInteger(draft.revision) && draft.revision >= 0 && valid(draft.value) && (draft.destination === undefined || typeof draft.destination === 'string' && draft.destination.length <= 200) ? draft : undefined; } catch { return undefined; }
}

function retainedValue(key: string) { try { const raw = localStorage.getItem(key);return raw !== null && JSON.parse(raw) !== null; } catch { return true; } }
function readLibraryPaste(key: string) {
 try { const raw = localStorage.getItem(key), value: unknown = raw === null ? null : JSON.parse(raw);if (value === null) return { text: '', invalid: false };if (typeof value === 'string' && value.length <= 50000) return { text: value, invalid: false }; } catch { /* Keep unknown original bytes. */ }
 return { text: '', invalid: true };
}
function acknowledgedItem(writer: LibraryWriter<HomeItemValue> | undefined, saved: ConfirmedLibrarySave) {
 if (!writer) return writer;const { command, result } = saved;
 const submitted = command.type === 'item-save' && command.id === writer.id && command.expectedRevision === writer.revision ? command.value : command.type === 'items-capture' && writer.revision === 0 && writer.destination === command.destination.id ? command.rows.find(row => row.id === writer.id)?.value : undefined;
 if (!submitted) return writer;
 if (JSON.stringify(writer.value) === JSON.stringify(submitted)) return undefined;
 const item = isHomeLibraryReceipt(result) ? result.createdItems.find(item => item.id === writer.id) : 'kind' in result && result.kind !== 'shelves' && result.id === writer.id ? result : undefined;
 return item ? { ...writer, revision: item.revision, destination: undefined } : writer;
}
function acknowledgedCollection(writer: LibraryWriter<HomeCollectionValue> | undefined, saved: ConfirmedLibrarySave) {
 if (!writer || saved.command.type !== 'collection-save' || saved.command.id !== writer.id || saved.command.expectedRevision !== writer.revision || !('references' in saved.result)) return writer;
 return JSON.stringify(writer.value) === JSON.stringify(saved.command.value) ? undefined : { ...writer, revision: saved.result.revision };
}

const readLibraryView = (key: string): LibraryView => libraryView(readLocal(key)) ?? defaultLibraryView();
const libraryUrl = (value: string) => { const url = normalizeHomeUrl(value);return url && url.length <= 2048 ? url : undefined; };
export function previewLibraryLinks(text: string, destination: HomeCollection | undefined, resources: HomeResource[]) {
 const seen = new Set<string>();
 const existing = destination?.references.filter(ref => ref.kind === 'link').map(ref => resources.find(r => exactHomeReference(r.reference, ref))?.url) ?? [];
 return text.split(/\r?\n/).map((input, index) => ({ input: input.trim(), index })).filter(row => row.input).map(row => {
  const url = libraryUrl(row.input);
  const disposition = !url ? 'invalid' : existing.includes(url) ? 'already saved' : seen.has(url) ? 'duplicate line' : 'ready';
  if (url) seen.add(url);
  return { ...row, url, disposition };
 });
}
const itemValue = (item: HomeItem): HomeItemValue => item.kind === 'note' ? { kind: 'note', title: item.title, body: item.body, archived: item.archived } : { kind: 'link', title: item.title, body: item.body, url: item.url, archived: item.archived };
const collectionValue = (item: HomeCollection): HomeCollectionValue => ({ title: item.title, subtitle: item.subtitle, icon: item.icon, pinned: item.pinned, archived: item.archived, references: item.references });
const resourceLabel = (item: HomeResource) => item.availability === 'missing' ? 'Source unavailable · reference kept' : item.availability === 'changed' ? 'Earlier saved version' : item.subtitle;

export function HomeLibrary({ snapshot, controller, libraryTarget, ...actions }: HomeSourceActions & { snapshot: Snapshot; controller: HomeLibraryController; openWidgets?: () => void; libraryTarget?: LibraryTarget }) {
 const { state, error, journalError, loading, busy, pending, lastSave, run, load } = controller;
 const blocked = busy || !!pending || !!journalError;
 const detailSequence = useRef(0), libraryRoot = useRef<HTMLElement>(null);
 const prepareAction = useRef<HTMLButtonElement>(null);
 const writerKey = `e3:home-library-writer:${snapshot.deviceId}:${snapshot.epoch}:${retainedWindowId}`, viewKey = `e3:home-library-view:${snapshot.deviceId}:${snapshot.epoch}`;
 type Writers = { key: string; collection?: LibraryWriter<HomeCollectionValue>; item?: LibraryWriter<HomeItemValue>; invalidCollection: boolean; invalidItem: boolean };
 const readWriters = (): Writers => { const collection = readLibraryWriter<HomeCollectionValue>(writerKey + ':collection', isHomeCollectionDraft), item = readLibraryWriter<HomeItemValue>(writerKey + ':item', isHomeItemDraft);return { key: writerKey, collection, item, invalidCollection: !collection && retainedValue(writerKey + ':collection'), invalidItem: !item && retainedValue(writerKey + ':item') }; };
 const [writers, setWriters] = useState<Writers>(readWriters);
 const [recoveryOpen, setRecoveryOpen] = useState(false);
 const recoveryOwner = useRef({ key: writerKey, active: true, blocked, writers });
 recoveryOwner.current = { ...recoveryOwner.current, key: writerKey, blocked, writers };
 useEffect(() => { recoveryOwner.current.active = true;return () => { recoveryOwner.current.active = false; }; }, [writerKey]);
 const canAdoptHomeWriting = () => {
  const current = recoveryOwner.current;
  return current.active && current.key === writerKey && !current.blocked && current.writers.key === writerKey && !current.writers.invalidItem && !current.writers.invalidCollection && !current.writers.item && !current.writers.collection;
 };
 const adoptHomeWriting = (copy: KeptHomeWriting) => {
  try {
   const item = readKeptHomeWriting(localStorage, copy, { epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId }, canAdoptHomeWriting);
   setWriters(current => current.key === writerKey && !current.item && !current.collection ? { ...current, item } : current);
   setRecoveryOpen(false);return true;
  } catch (reason) { setNotice(reason instanceof Error ? reason.message : 'The kept Library draft could not open.');return false; }
 };
 const openRecoveredItem = (reference: HomeReference) => {
  if (!canAdoptHomeWriting() || retainedValue(writerKey + ':item') || retainedValue(writerKey + ':collection') || retainedValue(`e3:home-library-command:${snapshot.deviceId}:${snapshot.epoch}:${retainedWindowId}`)) return;
  const item = state?.items.find(row => row.id === reference.id && row.kind === reference.kind);
  if (!item) { setNotice('The recovered Library item is unavailable. Its original source remains kept.');return; }
  const draft = { id: item.id, revision: item.revision, value: itemValue(item) };
  if (!saveLocal(writerKey + ':item', draft)) { setNotice('The editor could not be kept on this device. Original writing is unchanged.');return; }
  setWriters(current => current.key === writerKey && !current.item && !current.collection ? { ...current, item: draft } : current);setRecoveryOpen(false);
 };
 const collectionEditor = writers.key === writerKey ? writers.collection : undefined, itemEditor = writers.key === writerKey ? writers.item : undefined;
 const setCollectionEditor = (collection: Writers['collection']) => setWriters(current => { const kept = current.key === writerKey ? current : readWriters();return kept.invalidCollection ? kept : { ...kept, collection }; });
 const setItemEditor = (item: Writers['item']) => setWriters(current => { const kept = current.key === writerKey ? current : readWriters();return kept.invalidItem ? kept : { ...kept, item }; });
 const [keptView, setKeptView] = useState(() => ({ key: viewKey, value: readLibraryView(viewKey) }));
 const view = keptView.key === viewKey ? keptView.value : readLibraryView(viewKey);
 const [searchOpen, setSearchOpen] = useState(false), [add, setAdd] = useState(false), [picking, setPicking] = useState(false), [picked, setPicked] = useState<HomeReference[]>([]), [detail, setDetail] = useState<HomeResource>(), [detailBusy, setDetailBusy] = useState(false), [notice, setNotice] = useState(''), [writerError, setWriterError] = useState('');
 const [destination, setDestination] = useState(''), [pasteOpen, setPasteOpen] = useState(false), [paste, setPaste] = useState(() => readLibraryPaste(writerKey + ':links').text), [pasteInvalid, setPasteInvalid] = useState(() => readLibraryPaste(writerKey + ':links').invalid), [reviewPaste, setReviewPaste] = useState(false), [acceptedRows, setAcceptedRows] = useState<number[]>([]), [transfer, setTransfer] = useState<'move' | 'copy'>(), [target, setTarget] = useState(''), [before, setBefore] = useState(''), [unfiledLimit, setUnfiledLimit] = useState(40);
 const [spaceRequest, setSpaceRequest] = useState<SpaceEditorRequest>(), [assignmentState, setAssignmentState] = useState<{ key: string; value: HomeCollection }>(), [spaceDestination, setSpaceDestination] = useState('');
 const [fileRequest, setFileRequest] = useState<LibraryTransferRequest>();
 const fileAuthority = useRef({ key: writerKey, active: true, state, selection: view.selection });
 fileAuthority.current = { ...fileAuthority.current, key: writerKey, state, selection: view.selection };
 useEffect(() => { fileAuthority.current.active = true;return () => { fileAuthority.current.active = false; }; }, [writerKey]);
 const fileScope = { deviceId: snapshot.deviceId, epoch: snapshot.epoch, windowId: retainedWindowId };
 const startImport = () => setFileRequest({ ...fileScope, nonce: crypto.randomUUID(), kind: 'import' });
 const startExport = (chosen: HomeCollection, selected = false) => {
  const refs = selected && view.selection?.collectionId === chosen.id ? view.selection.references : undefined;
  if (selected && (!refs?.length || refs.some(ref => !chosen.references.some(kept => exactHomeReference(kept, ref))))) { setNotice('Review the exact selected sources before exporting.');return; }
  const positions = refs && chosen.references.map((ref, index) => refs.some(kept => exactHomeReference(kept, ref)) ? index : -1).filter(index => index >= 0);
  const selection = JSON.stringify(view.selection);
  setFileRequest({ ...fileScope, nonce: crypto.randomUUID(), kind: 'export', query: { epoch: snapshot.epoch, collection: chosen.id, revision: chosen.revision, ...(positions ? { positions } : {}) },
   current: () => fileAuthority.current.active && fileAuthority.current.key === writerKey && fileAuthority.current.state?.collections.some(row => row.id === chosen.id && row.revision === chosen.revision) === true && (!selected || JSON.stringify(fileAuthority.current.selection) === selection) });
 };
 const acceptImportedText = (text: string, replace: boolean) => {
  const current = () => fileAuthority.current.active && fileAuthority.current.key === writerKey && !recoveryOwner.current.blocked && !pasteInvalid;
  if (!keepImportedLibraryText(draftBrowserStorage, writerKey + ':links', paste, text, replace, current)) return false;
  setPaste(text);setReviewPaste(false);setWriterError('');return true;
 };
 const assignment = assignmentState?.key === writerKey ? assignmentState.value : undefined;
 const setAssignment = (value?: HomeCollection) => setAssignmentState(value ? { key: writerKey, value } : undefined);
 const acceptedTarget = useRef<string | undefined>(undefined);
 useEffect(() => {
  if (!libraryTarget || acceptedTarget.current === libraryTarget.nonce) return;
  if (libraryTarget.restoreScrollTop !== undefined && !state) return;
  const kept = admittedLibraryView({ epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId }, libraryTarget, { read: readLocal });
  if (!kept) { setNotice('The exact Library selection could not be confirmed. Return to Search.'); return; }
  if (!libraryTarget.restore && libraryTarget.target?.kind !== 'collection' && !state) return;
  const preview = state && libraryTargetPreview(state, libraryTarget);
  setKeptView({ key: viewKey, value: kept }); acceptedTarget.current = libraryTarget.nonce;
  detailSequence.current++; setDetailBusy(false); setDetail(preview);
  if (libraryTarget.restoreScrollTop !== undefined) {
   const offset = libraryTarget.restoreScrollTop;
   requestAnimationFrame(() => {
    const root = libraryRoot.current, scroll = root?.closest<HTMLElement>('.page-scroll');
    if (!root?.isConnected || root.closest('[hidden],[inert]') || !scroll) return;
    scroll.scrollTop = offset;
    (prepareAction.current ?? root.querySelector<HTMLElement>('.home-library-title h1'))?.focus({preventScroll:true});
   });
  }
  setNotice(!libraryTarget.restore && libraryTarget.target?.kind !== 'collection' && !preview ? 'The exact saved Library item changed or is unavailable. Return to Search to review it.' : '');
 }, [libraryTarget?.nonce, state, snapshot.epoch, snapshot.deviceId]);
 const updateView = (patch: Partial<LibraryView>) => { const value = { ...view, ...patch };setKeptView({ key: viewKey, value });if (!saveLocal(viewKey, value)) setNotice('View preferences could not be kept on this device.'); };
 const query = view.query, setQuery = (value: string) => updateView({ query: value });
 const searchId = useId();
 const searchTrigger = useRef<HTMLButtonElement>(null), searchInput = useRef<HTMLInputElement>(null);
 const closeSearch = () => { setSearchOpen(false);searchTrigger.current?.focus({ preventScroll: true }); };
 useEffect(() => { if (searchOpen) searchInput.current?.focus({ preventScroll: true }); }, [searchOpen]);
 useEffect(() => { if (writers.key !== writerKey) { setWriters(readWriters());setWriterError('');const paste = readLibraryPaste(writerKey + ':links');setPaste(paste.text);setPasteInvalid(paste.invalid);setDestination('');setPasteOpen(false);setReviewPaste(false);setTransfer(undefined);setDetail(undefined);setSearchOpen(false);setRecoveryOpen(false);detailSequence.current++; } }, [writerKey, writers.key]);
 useEffect(() => { if (writers.key !== writerKey) return;const itemKept = writers.invalidItem || saveLocal(writerKey + ':item', writers.item ?? null), collectionKept = writers.invalidCollection || saveLocal(writerKey + ':collection', writers.collection ?? null);setWriterError(writers.invalidItem || writers.invalidCollection ? 'A kept Library draft cannot be read. Its original browser data is preserved; that editor is blocked. Use another window for new writing.' : itemKept && collectionKept ? '' : 'This draft could not be kept on this device. Keep this window open and free browser storage before leaving.'); }, [writerKey, writers]);
 useEffect(() => {
  if (!lastSave || lastSave.command.epoch !== snapshot.epoch) return;
  setWriters(current => { if (current.key !== writerKey) return current;const item = acknowledgedItem(current.item, lastSave), collection = acknowledgedCollection(current.collection, lastSave);return item === current.item && collection === current.collection ? current : { ...current, item, collection }; });
 }, [lastSave, writerKey, snapshot.epoch]);
 const setPasteText = (value: string) => { if (pasteInvalid) return;setPaste(value);setReviewPaste(false);if (!saveLocal(writerKey + ':links', value)) setWriterError('These links could not be kept on this device. Keep this window open.'); };
 const shelves = state?.shelves?.status === 'ready' ? state.shelves.value : undefined, shelvesBlocked = blocked || !shelves;
 const route = view.route ?? { kind: 'all' as const }, space = route.kind === 'space' ? shelves?.spaces.find(row => row.id === route.id) : undefined;
 const organizationUnavailable = route.kind !== 'all' && (!shelves || route.kind === 'space' && !space);
 const collection = state?.collections.find(c => c.id === view.collectionId), needle = query.trim().toLocaleLowerCase();
 const byReference = (ref: HomeReference): HomeResource => state?.resources.find(r => exactHomeReference(r.reference, ref)) ?? { reference: ref, title: 'Saved source', subtitle: ref.kind, availability: 'missing', updatedAt: '' };
 const matches = (item: HomeResource) => `${item.title} ${item.subtitle} ${item.url ?? ''} ${item.reference.kind}`.toLocaleLowerCase().includes(needle);
 const collections = state?.collections.filter(c => route.kind !== 'up-next' && (route.kind !== 'space' || shelves?.assignments.some(row => row.collectionId === c.id && row.spaceId === route.id)) && (route.kind !== 'unassigned' || !shelves?.assignments.some(row => row.collectionId === c.id)) && (!view.collectionId || c.id === view.collectionId) && (view.filter === 'archived' ? c.archived : !c.archived) && (view.filter !== 'pinned' || c.pinned) && (!needle || `${c.title} ${c.subtitle}`.toLocaleLowerCase().includes(needle) || c.references.some(ref => matches(byReference(ref))))) ?? [];
 const chooseRoute = (next: LibraryView['route'], filter: LibraryView['filter'] = 'all') => { const value = { ...view, route: next, filter, collectionId: null };if (!saveLocal(viewKey, value)) { setNotice('The Library location could not be kept. Your current view and writing remain open.');return; }setKeptView({ key: viewKey, value }); };
 const startSpace = (id?: string) => { if (!shelves) return;const original = shelves.spaces.find(row => row.id === id);setSpaceRequest({ deviceId: snapshot.deviceId, epoch: snapshot.epoch, windowId: retainedWindowId, nonce: crypto.randomUUID(), restoreFocus: prepareFocus(), draft: { id: original?.id ?? 'space:' + crypto.randomUUID(), name: original?.name ?? '', expectedRevision: shelves.revision } }); };
 const envelope = () => ({ requestId: crypto.randomUUID(), epoch: snapshot.epoch });
 const focusRoute = JSON.stringify([view.route, view.collectionId, view.filter]), focusRouteOwner = useRef(focusRoute);focusRouteOwner.current = focusRoute;
 const prepareFocus = () => captureLibraryActionFocus(libraryRoot.current, () => fileAuthority.current.active && fileAuthority.current.key === writerKey && focusRouteOwner.current === focusRoute);
 const runFocused = async (command: HomeLibraryCommand) => { const restore = prepareFocus();const result = await run(command);if (result) restore();return result; };
 const addUpNext = (reference: HomeReference) => { if (!shelves || shelvesBlocked) return;void runFocused({ ...envelope(), type: 'up-next-add', expectedRevision: shelves.revision, reference }); };
 const queued = (ref: HomeReference) => !!shelves?.upNext.some(row => homeReferenceKey(row) === homeReferenceKey(ref));
 const editCollection = (item?: HomeCollection) => setCollectionEditor(item ? { id: item.id, revision: item.revision, value: collectionValue(item) } : { id: 'collection:' + crypto.randomUUID(), revision: 0, value: emptyCollection() });
 const saveCollection = (item: HomeCollection, patch: Partial<HomeCollectionValue>, undo = true) => run({ ...envelope(), type: 'collection-save', id: item.id, expectedRevision: item.revision, value: { ...collectionValue(item), ...patch } }, undo);
 const chooseCollection = (id: string | null) => { updateView({ collectionId: id }); };
 const newItem = (kind: 'note' | 'link', into?: string) => { setAdd(false);setDestination(into ?? collection?.id ?? state?.collections.find(c => !c.archived)?.id ?? '');setItemEditor({ id: 'library:' + crypto.randomUUID(), revision: 0, destination: into ?? collection?.id ?? state?.collections.find(c => !c.archived)?.id ?? '', value: kind === 'note' ? { kind, title: '', body: '', archived: false } : { kind, title: '', body: '', url: '', archived: false } }); };
 const openPaste = (into?: string) => { setAdd(false);setDestination(into ?? collection?.id ?? state?.collections.find(c => !c.archived)?.id ?? '');setReviewPaste(false);setPasteOpen(true); };
 const destinationCollection = state?.collections.find(c => c.id === destination && !c.archived);
 const saveEditedItem = async () => {
  if (!itemEditor || blocked) return;
  const itemDestination = state?.collections.find(c => c.id === itemEditor.destination && !c.archived);
  if (itemEditor.destination && !itemDestination) { setNotice('The chosen collection is unavailable. Choose where to save; your writing is kept.');return; }
  const input: HomeLibraryCommand = !itemEditor.revision && itemDestination ? { ...envelope(), type: 'items-capture', destination: { id: itemDestination.id, expectedRevision: itemDestination.revision }, rows: [{ rowId: itemEditor.id, id: itemEditor.id, value: itemEditor.value }] } : { ...envelope(), type: 'item-save', id: itemEditor.id, expectedRevision: itemEditor.revision, value: itemEditor.value };
  const saved = await run(input);if (saved) { setWriters(current => { if (current.key !== writerKey) return current;return { ...current, item: acknowledgedItem(current.item, { command: input, result: saved, undo: null }) }; });setNotice(itemDestination && !itemEditor.revision ? 'Saved in the collection.' : 'Saved in Library. Earlier collection versions are unchanged.'); }
 };
 const open = async (item: HomeResource) => { const ticket = ++detailSequence.current;setDetail(item);setNotice('');setDetailBusy(false);if (item.availability !== 'current') return;setDetailBusy(true);try { const scope = 'preview:' + homeReferenceKey(item.reference);const capture = await captureHomeContext(snapshot, [item.reference], scope);if (ticket === detailSequence.current) setDetail(capture.sources[0]);acknowledgeHomeCapture(snapshot, scope); } catch (reason) { if (ticket === detailSequence.current) setNotice(reason instanceof Error ? reason.message : 'The source could not open.'); } finally { if (ticket === detailSequence.current) setDetailBusy(false); } };
 const discuss = async () => { if (!detail || !actions.onAssistantHandoff) return;setDetailBusy(true);try { const scope = 'discuss:' + homeReferenceKey(detail.reference);const capture = await captureHomeContext(snapshot, [detail.reference], scope);await actions.onAssistantHandoff({ title: detail.title, text: `Discuss this saved source with me.\n\n${homeQuote(capture)}`, space: 'chat', projectId: null, sourceCaptureId: capture.id, sourceRefs: [detail.reference] });acknowledgeHomeCapture(snapshot, scope);setDetail(undefined); } catch (reason) { setNotice(reason instanceof Error ? reason.message : 'The conversation could not open.'); } finally { setDetailBusy(false); } };
 const closeCollectionEditor = () => { if (collectionEditor && (collectionEditor.value.title || collectionEditor.value.subtitle) && !confirm('Discard these collection edits?')) return;setCollectionEditor(undefined); };
 const closeItemEditor = () => { if (itemEditor && !confirm('Discard these item edits?')) return;setItemEditor(undefined); };
 const saveFeedback = <>{(error || writerError || journalError) && <p className="field-error" role="alert">{error || writerError || journalError}</p>}{pending && <p className="metadata" role="status">{busy ? 'Saving the original request…' : 'Check the original save before making another change. Your writing is kept.'}</p>}</>;
 const selectedCollection = state?.collections.find(c => c.id === view.selection?.collectionId), selectedRefs = view.selection?.references ?? [];
 const selectionChanged = !!selectedCollection && selectedRefs.some(ref => !selectedCollection.references.some(current => exactHomeReference(current, ref)));
 const toggleReference = (c: HomeCollection, ref: HomeReference, selected: boolean) => { const refs = view.selection?.collectionId === c.id ? selectedRefs : [];updateView({ selection: { collectionId: c.id, references: selected ? [...refs.filter(r => homeReferenceKey(r) !== homeReferenceKey(ref)), ref] : refs.filter(r => homeReferenceKey(r) !== homeReferenceKey(ref)) } }); };
 const transferDestination = state?.collections.find(c => c.id === target && !c.archived);
 const transferSelection = async () => {
  if (!transfer || !selectedCollection || !transferDestination || selectionChanged || blocked) return;
  const anchor = before ? transferDestination.references.find(r => homeReferenceKey(r) === before) : null;if (before && !anchor) return;
  const saved = await run({ ...envelope(), type: 'references-transfer', mode: transfer, source: { id: selectedCollection.id, expectedRevision: selectedCollection.revision }, destination: { id: transferDestination.id, expectedRevision: transferDestination.revision }, references: selectedRefs, before: anchor ?? null });
  if (saved) { setTransfer(undefined);updateView({ selection: null }); }
 };
 const shelvesReceipt = lastSave && isHomeShelvesReceipt(lastSave.result) ? lastSave.result : undefined;
 const undoLast = () => { if (!lastSave?.undo) return;const undo = lastSave.undo;if (isHomeShelvesUndo(undo)) void run({ ...envelope(), type: 'shelves-undo', ...undo });else void run({ ...envelope(), type: 'library-undo', ...undo }); };
 const receipt = lastSave && isHomeLibraryReceipt(lastSave.result) ? lastSave.result : undefined;
 const pasteRows = previewLibraryLinks(paste, destinationCollection, state?.resources ?? []), validRows = pasteRows.filter(row => row.disposition === 'ready' && acceptedRows.includes(row.index));
 const available = destinationCollection ? 200 - destinationCollection.references.length : 0;
 const capturePaste = async () => {
  if (!destinationCollection || !validRows.length || validRows.length > 20 || validRows.length > available || blocked) return;
  const saved = await run({ ...envelope(), type: 'items-capture', destination: { id: destinationCollection.id, expectedRevision: destinationCollection.revision }, rows: validRows.map(row => ({ rowId: `line:${row.index}`, id: 'library:' + crypto.randomUUID(), value: { kind: 'link', title: new URL(row.url!).hostname.slice(0, 150), body: '', url: row.url!, archived: false } })) });
  if (saved) { if (readLocal<string>(writerKey + ':links') === paste) { setPasteText('');setPasteOpen(false); } }
 };
 const organization = state?.organization;
 const orderCollections = async (ids: string[]) => { if (!organization || blocked) return false;const shown = new Set(ids), replacements = [...ids];const all = organization.collectionIds.map(id => shown.has(id) ? replacements.shift()! : id);return !!await run({ ...envelope(), type: 'collections-order', expectedRevision: organization.revision, collectionIds: all }); };
 const stepCollection = (id: string, delta: number) => { const ids = collections.map(c => c.id), index = ids.indexOf(id), next = index + delta;if (index < 0 || next < 0 || next >= ids.length) return;[ids[index], ids[next]] = [ids[next], ids[index]];void orderCollections(ids); };
 const showLoose = !view.collectionId && view.filter === 'all' && (route.kind === 'all' || route.kind === 'unassigned');
 const unfiled = showLoose && state ? state.resources.filter(r => r.availability === 'current' && matches(r) && !state.collections.some(c => c.references.some(ref => exactHomeReference(ref, r.reference)))) : [];
 const loose = showLoose && routinePage(routineGroups(unfiled, snapshot), unfiledLimit, (item, date) =>
  <LibraryResource key={`${homeReferenceKey(item.reference)}:${item.reference.revision}`} item={item} date={date} inspect={() => void open(item)} openResource={actions.openResource}>
   <button className="text-button" disabled={shelvesBlocked || queued(item.reference)} onClick={() => addUpNext(item.reference)}>{queued(item.reference) ? 'In Up Next' : 'Add To Up Next'}</button>
  </LibraryResource>);

 const scopeTitle = collection?.title ?? (view.collectionId ? 'Collection Unavailable' : route.kind === 'up-next' ? 'Up Next' : route.kind === 'unassigned' ? 'Unassigned' : route.kind === 'space' ? space?.name ?? 'Space Unavailable' : view.filter === 'pinned' ? 'Pinned' : view.filter === 'archived' ? 'Archived' : 'All Collections');
 return <section ref={libraryRoot} className="home-library" aria-label="Library">
  <header className="home-approved-heading home-library-heading">
   <div className="home-library-heading-copy">
    {view.collectionId && <button className="compact-action compact-utility" onClick={() => chooseCollection(null)}><ArrowLeft size={16}/>All Collections</button>}
    <div className="home-library-title"><h1 className="page-title" aria-label={scopeTitle} tabIndex={-1}><ComposerMenu label={`Browse Library: ${scopeTitle}`} icon={<ChevronDown size={17}/>} text={<span className="preserve-case">{scopeTitle}</span>} className="home-library-scope" placement="below" kind="menu">{close => <div className="compact-choice-menu home-library-options">{(['all', 'pinned', 'archived'] as const).map(filter => <button className="compact-action" key={filter} role="menuitemradio" aria-checked={route.kind === 'all' && view.filter === filter && !view.collectionId} onClick={() => { chooseRoute({ kind: 'all' }, filter);close(); }}>{filter === 'all' ? 'All Collections' : filter === 'pinned' ? 'Pinned' : 'Archived'}</button>)}<button className="compact-action" role="menuitemradio" aria-checked={route.kind === 'up-next'} onClick={() => { chooseRoute({ kind: 'up-next' });close(); }}>Up Next</button><button className="compact-action" role="menuitemradio" aria-checked={route.kind === 'unassigned'} onClick={() => { chooseRoute({ kind: 'unassigned' });close(); }}>Unassigned</button>{shelves?.spaces.map(row => <button key={row.id} className="compact-action preserve-case" role="menuitemradio" aria-checked={route.kind === 'space' && route.id === row.id} onClick={() => { chooseRoute({ kind: 'space', id: row.id });close(); }}>{row.name}{row.archived ? ' · Archived Space' : ''}</button>)}</div>}</ComposerMenu></h1><span className="metadata home-library-count" role="status">{state ? organizationUnavailable ? 'Organization unavailable' : route.kind === 'up-next' ? `${shelves?.upNext.length ?? 0} Saved ${(shelves?.upNext.length ?? 0) === 1 ? 'Source' : 'Sources'}` : view.collectionId ? collection ? `${collection.references.length} ${collection.references.length === 1 ? 'Source' : 'Sources'}` : 'Unavailable' : `${collections.length} ${collections.length === 1 ? 'Collection' : 'Collections'}` : loading ? 'Loading…' : 'Unavailable'}</span></div>
    {collection?.subtitle && <p className="preserve-case">{collection.subtitle}</p>}
   </div>
   <div className="compact-actions home-library-tools">
    <button ref={searchTrigger} type="button" className="compact-action compact-utility compact-icon" aria-label="Search Library" title="Search Library" aria-expanded={searchOpen} aria-controls={searchOpen ? searchId : undefined} onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}><Search size={17}/></button>
    <ComposerMenu label="View Options" icon={<Filter size={17}/>} className="home-library-view-options" placement="below" align="right" kind="menu">{close => <div className="compact-choice-menu home-library-options">
     <div className="compact-actions" role="group" aria-label="Library View">{(['cards', 'compact'] as const).map(mode => <button className="compact-action" key={mode} role="menuitemradio" aria-checked={view.mode === mode} aria-pressed={view.mode === mode} onClick={() => { updateView({ mode });close(); }}>{mode === 'cards' ? 'Cards' : 'Compact'}</button>)}</div>
     <button className="compact-action" role="menuitem" disabled={blocked} onClick={() => { close();openPaste(); }}>Paste Links</button>
     <button className="compact-action" role="menuitem" disabled={blocked} onClick={() => { close();setAdd(true); }}>Add To Library</button>
     <button className="compact-action" role="menuitem" onClick={() => { close();startImport(); }}>Import File</button>
     <button className="compact-action" role="menuitem" disabled={!collection} onClick={() => { if (collection) { close();startExport(collection); } }}>Export Collection</button>
     <button className="compact-action" role="menuitem" disabled title="Browser-tab capture is not connected">Open Tabs</button><p className="metadata">Browser-tab capture is not connected. Paste links from any browser.</p>
     <button className="compact-action" role="menuitem" disabled={shelvesBlocked} onClick={() => { close();startSpace(); }}>New Space</button>
     <button className="compact-action" role="menuitem" onClick={() => { close();setRecoveryOpen(true); }}>Recovered Home Writing</button>
    </div>}</ComposerMenu>
    <button type="button" className="primary compact-action compact-utility compact-icon" disabled={blocked} aria-label="New Collection" title="New Collection" onClick={() => editCollection()}><Plus size={18}/></button>
   </div>
  </header>
  <LibraryTransfer key={`transfer:${writerKey}`} scope={fileScope} request={fileRequest} controller={controller} acceptText={acceptImportedText} showPaste={() => { if (fileAuthority.current.active && fileAuthority.current.key === writerKey) setPasteOpen(true); }}/>
  <LibrarySpaceEditor key={writerKey} scope={{ deviceId: snapshot.deviceId, epoch: snapshot.epoch, windowId: retainedWindowId }} shelves={shelves} request={spaceRequest} controller={controller} prepareFocus={prepareFocus}/>
  {state?.shelves?.status === 'needs-review' && <p className="notice warning" role="alert">{state.shelves.message} Other Library writing remains available.</p>}
  {space && <div className="compact-actions home-library-space-actions"><span className="metadata">{shelves?.assignments.filter(row => row.spaceId === space.id).length} assigned {shelves?.assignments.filter(row => row.spaceId === space.id).length === 1 ? 'collection' : 'collections'}{space.archived ? ' · Archived Space' : ''}</span><button className="compact-action compact-utility" disabled={shelvesBlocked} onClick={() => startSpace(space.id)}>Rename Space</button><button className="compact-action compact-utility" disabled={shelvesBlocked} onClick={() => { if (shelves) void runFocused({ ...envelope(), type: 'space-archive', id: space.id, archived: !space.archived, expectedRevision: shelves.revision }); }}>{space.archived ? 'Restore Space' : 'Archive Space'}</button><p className="metadata">Archiving keeps every assigned collection and source.</p></div>}
  {searchOpen ? <div id={searchId} className="home-library-search-disclosure" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault();event.stopPropagation();closeSearch(); } }}><label className="search-input"><Search size={17}/><input ref={searchInput} type="search" aria-label={collection ? `Search ${collection.title}` : 'Search Collections And Saved Sources'} placeholder={collection ? 'Search this collection' : 'Search collections and saved sources'} value={query} onChange={e => setQuery(e.target.value)}/></label><button type="button" className="compact-action compact-utility compact-icon" aria-label="Close Library Search" title="Close Search" onClick={closeSearch}><X size={16}/></button></div> : query.trim() && <div className="compact-actions home-library-active-search"><button className="compact-action compact-utility" onClick={() => setSearchOpen(true)}><Search size={15}/><span className="preserve-case">Search: {query}</span></button><button type="button" className="compact-action compact-utility compact-icon" aria-label="Clear Library Search" title="Clear Search" onClick={() => { setQuery('');closeSearch(); }}><X size={15}/></button></div>}
  {state?.homePreservation && ['changed', 'needs-review', 'pending'].includes(state.homePreservation.status) && <div className="notice"><span>{state.homePreservation.message}</span><button onClick={() => setRecoveryOpen(true)}>Review Home Writing</button></div>}
  {recoveryOpen && <HomeWritingRecovery key={writerKey} snapshot={snapshot} scope={{ epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId }} preservation={state?.homePreservation} canAdopt={canAdoptHomeWriting} hasWriter={!!itemEditor || !!collectionEditor} adopt={adoptHomeWriting} returnToWriter={() => setRecoveryOpen(false)} openSaved={openRecoveredItem} close={() => setRecoveryOpen(false)}/>}
  {error && <div className="notice warning" role="alert"><span>{error}</span><button disabled={busy} onClick={() => void load()}>Refresh</button></div>}{journalError && <p className="notice warning" role="alert">{journalError}</p>}{writerError && <p className="notice warning" role="alert">{writerError}</p>}{pending && <div className="notice"><span>{busy ? 'Saving the original Library request…' : 'A Library save is unconfirmed. Your original request is kept.'}</span><button disabled={busy} onClick={() => void runFocused(pending)}>Check original save</button></div>}{notice && <p role="status">{notice}</p>}
  {lastSave && !pending && <div className="home-library-outcome" role="status"><span>{shelvesReceipt ? shelvesReceipt.type === 'shelves-undo' ? 'Spaces or Up Next change undone. Sources are kept.' : shelvesReceipt.changed ? 'Library organization saved.' : 'Already kept unchanged.' : receipt ? receipt.type === 'library-undo' ? 'Organization change undone. Saved sources are kept.' : receipt.type === 'collections-order' ? 'Collection order saved.' : receipt.type === 'references-order' ? 'Source order saved.' : `${receipt.outcomes.filter(row => ['created-and-added', 'added', 'moved'].includes(row.disposition)).length} sources organized. ${receipt.outcomes.filter(row => ['already-in-destination', 'duplicate-in-batch'].includes(row.disposition)).length} duplicates kept unchanged.` : 'Library change saved.'}</span>{lastSave.undo && <button disabled={blocked} onClick={undoLast}>Undo</button>}</div>}
  {selectedRefs.length > 0 && <div className="home-library-selection" role="region" aria-label="Selected sources"><span>{selectedRefs.length} selected in {selectedCollection?.title ?? 'an unavailable collection'}{selectionChanged && ' · sources changed; review your selection'}</span>{actions.onPrepareAssignment && <button ref={prepareAction} className="primary" onClick={() => {
   const scrollTop = libraryRoot.current?.closest<HTMLElement>('.page-scroll')?.scrollTop ?? 0;
   if (!actions.onPrepareAssignment?.({origin:{view,scrollTop:Math.max(0,scrollTop)},references:selectedRefs})) setNotice('Your selection is kept. Keep your current writing before opening Agent Work.');
  }}>Use In Agent Work</button>}<button disabled={blocked || selectionChanged || !selectedCollection || selectedCollection.archived} onClick={() => { setTarget('');setBefore('');setTransfer('move'); }}>Move</button><button disabled={blocked || selectionChanged || !selectedCollection || selectedCollection.archived} onClick={() => { setTarget('');setBefore('');setTransfer('copy'); }}>Copy</button><button disabled={selectionChanged || !selectedCollection} onClick={() => { if (selectedCollection) startExport(selectedCollection, true); }}>Export Selected</button><button onClick={() => updateView({ selection: null })}>Clear selection</button></div>}
  {loading && !state ? <LoadingRing label="Loading Library…"/> : !state ? <Empty title="Library is unavailable">Reconnect or refresh to reopen your saved collections.</Empty> : <>
   {organizationUnavailable ? <Empty title="Library Organization Is Unavailable" action={<button className="compact-action" onClick={() => chooseRoute({ kind: 'all' })}>Browse All Collections</button>}>Your collections and saved sources are kept. Their Space or Up Next membership cannot be confirmed from the current organization data.</Empty> : route.kind === 'up-next' ? <UpNextShelf references={shelves?.upNext ?? []} resources={state.resources} query={query} mode={view.mode} blocked={shelvesBlocked} inspect={open} openResource={actions.openResource} remove={ref => { if (shelves) void runFocused({ ...envelope(), type: 'up-next-remove', expectedRevision: shelves.revision, reference: ref }); }} reorder={refs => { if (shelves) void runFocused({ ...envelope(), type: 'up-next-order', expectedRevision: shelves.revision, references: refs }); }}/> : <>
   <CollectionCanvas collections={collections} order={orderCollections} blocked={blocked || !!query || !!view.collectionId} render={(c, handle) => <LibraryCollection key={c.id} collection={c} focused={view.collectionId === c.id} mode={view.mode} query={query} resources={state.resources} blocked={blocked} selected={view.selection?.collectionId === c.id ? selectedRefs : []} select={(ref, checked) => toggleReference(c, ref, checked)} inspect={open} openResource={actions.openResource} handle={handle} spaceName={shelves?.spaces.find(row => row.id === shelves.assignments.find(entry => entry.collectionId === c.id)?.spaceId)?.name} moveSpace={() => { setAssignment(c);setSpaceDestination(shelves?.assignments.find(row => row.collectionId === c.id)?.spaceId ?? ''); }} shelvesBlocked={shelvesBlocked} addUpNext={addUpNext} queued={queued} orderEarlier={!query && !view.collectionId && collections[0]?.id !== c.id ? () => stepCollection(c.id, -1) : undefined} orderLater={!query && !view.collectionId && collections.at(-1)?.id !== c.id ? () => stepCollection(c.id, 1) : undefined} focus={() => chooseCollection(c.id)} edit={() => editCollection(c)} pin={() => void saveCollection(c, { pinned: !c.pinned })} archive={() => void saveCollection(c, { archived: !c.archived })} add={() => openPaste(c.id)} addExisting={() => { chooseCollection(c.id);setPicked([]);setPicking(true); }} remove={ref => saveCollection(c, { references: c.references.filter(r => !exactHomeReference(r, ref)) })} reorder={refs => run({ ...envelope(), type: 'references-order', collection: { id: c.id, expectedRevision: c.revision }, references: refs })}/>} />
   {!collections.length && !(needle && unfiled.length) && <Empty title={needle ? 'No matching collections' : view.filter === 'archived' ? 'No archived collections' : 'Your First Collection'} action={view.filter !== 'archived' && <button className="compact-action" disabled={blocked} onClick={() => editCollection()}>Create A Collection</button>}>{needle ? 'Try a title, domain or source type.' : 'Group notes, links and saved work. Archived collections keep their sources.'}</Empty>}
   {loose && <section className="home-library-loose"><div className="home-library-section"><h2>Other Saved Sources</h2><span className="metadata">{unfiled.length} {needle ? 'matching' : 'available'}</span></div><div className={`home-library-items ${view.mode}`}>{loose.rows}</div>{loose.remaining > 0 && <button onClick={() => setUnfiledLimit(value => value + 40)}>Show more sources ({loose.remaining} remaining)</button>}{!unfiled.length && <p className="metadata">Saved sources outside your collections will appear here.</p>}</section>}
  </>}</>}
  {assignment && <Dialog title="Move Collection To Space" size="choice" close={() => setAssignment(undefined)}><p className="preserve-case">{assignment.title}</p><label>Space<select value={spaceDestination} disabled={shelvesBlocked} onChange={event => setSpaceDestination(event.target.value)}><option value="">Unassigned</option>{shelves?.spaces.filter(row => !row.archived || row.id === spaceDestination).map(row => <option key={row.id} value={row.id} disabled={row.archived}>{row.name}{row.archived ? ' (archived)' : ''}</option>)}</select></label><p className="metadata">The collection keeps its original sources and order.</p>{saveFeedback}<div className="compact-actions"><button onClick={() => setAssignment(undefined)}>Cancel</button><button className="primary" disabled={shelvesBlocked || assignment.archived || !!shelves?.spaces.find(row => row.id === spaceDestination)?.archived} onClick={async () => { if (!shelves) return;const saved = await run({ ...envelope(), type: 'collection-assign', expectedRevision: shelves.revision, collection: { id: assignment.id, expectedRevision: assignment.revision }, spaceId: spaceDestination || null });if (saved) setAssignmentState(current => current?.key === writerKey && current.value === assignment ? undefined : current); }}>Move Collection</button></div></Dialog>}
  {add && <Dialog title="Add To Library" size="choice" close={() => setAdd(false)}><div className="compact-actions home-add-options"><button className="compact-action" onClick={() => openPaste()}>Paste Links</button><button className="compact-action" onClick={() => newItem('note')}>Write A Note</button><button className="compact-action" onClick={() => newItem('link')}>Link With Notes</button><button className="compact-action" disabled={!state?.collections.some(c => !c.archived)} onClick={() => { setAdd(false);setPicked([]);setPicking(true); }}>Existing Source</button></div><p className="metadata">Paste addresses from any browser. Live browser-tab capture is not connected.</p></Dialog>}
  {collectionEditor && <Dialog title={collectionEditor.revision ? 'Edit collection' : 'New collection'} close={closeCollectionEditor}>{saveFeedback}<form className="home-library-form" onSubmit={async e => { e.preventDefault();if (blocked) return;const saved = await run({ ...envelope(), type: 'collection-save', id: collectionEditor.id, expectedRevision: collectionEditor.revision, value: collectionEditor.value });if (saved) { setWriters(current => current.key === writerKey && JSON.stringify(current.collection) === JSON.stringify(collectionEditor) ? { ...current, collection: undefined } : current);updateView({ collectionId: collectionEditor.id, filter: collectionEditor.value.archived ? 'archived' : 'all' }); } }}><fieldset disabled={blocked}><label>Title<input required maxLength={100} value={collectionEditor.value.title} onChange={e => setCollectionEditor({ ...collectionEditor, value: { ...collectionEditor.value, title: e.target.value } })}/></label><label>Description<input maxLength={240} value={collectionEditor.value.subtitle} onChange={e => setCollectionEditor({ ...collectionEditor, value: { ...collectionEditor.value, subtitle: e.target.value } })}/></label><label>Icon<span className="collection-icon-choice"><CollectionMark icon={collectionEditor.value.icon}/><select value={collectionEditor.value.icon} onChange={e => setCollectionEditor({ ...collectionEditor, value: { ...collectionEditor.value, icon: e.target.value as HomeCollectionValue['icon'] } })}>{homeIcons.map(icon => <option key={icon} value={icon}>{icon[0].toUpperCase()+icon.slice(1)}</option>)}</select></span></label><label className="check-label"><input type="checkbox" checked={collectionEditor.value.pinned} onChange={e => setCollectionEditor({ ...collectionEditor, value: { ...collectionEditor.value, pinned: e.target.checked } })}/>Pinned</label></fieldset><div className="button-row"><button type="button" onClick={closeCollectionEditor}>Discard edits</button><button className="primary" disabled={blocked}>Save collection</button></div></form></Dialog>}
  {itemEditor && <Dialog title={itemEditor.revision ? 'Edit current item' : `New ${itemEditor.value.kind === 'note' ? 'note' : 'link'}`} close={closeItemEditor}>{saveFeedback}<form className="home-library-form" onSubmit={e => { e.preventDefault();void saveEditedItem(); }}><fieldset disabled={blocked}>{!itemEditor.revision && <label>Save in<select value={itemEditor.destination ?? ''} onChange={e => setItemEditor({ ...itemEditor, destination: e.target.value })}><option value="">Library, outside a collection</option>{state?.collections.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}<label>Title<input required maxLength={150} value={itemEditor.value.title} onChange={e => setItemEditor({ ...itemEditor, value: { ...itemEditor.value, title: e.target.value } })}/></label>{itemEditor.value.kind === 'link' && <label>Address<input type="url" required aria-invalid={!!itemEditor.value.url && !libraryUrl(itemEditor.value.url)} aria-describedby="library-link-help" maxLength={2048} value={itemEditor.value.url} onChange={e => setItemEditor({ ...itemEditor, value: { ...itemEditor.value, url: e.target.value } as HomeItemValue })}/><small id="library-link-help">Use an HTTP or HTTPS address without credentials.</small></label>}<label>{itemEditor.value.kind === 'note' ? 'Note' : 'Your notes'}<textarea rows={8} maxLength={itemEditor.value.kind === 'note' ? 100000 : 10000} value={itemEditor.value.body} onChange={e => setItemEditor({ ...itemEditor, value: { ...itemEditor.value, body: e.target.value } })}/></label></fieldset>{itemEditor.revision > 0 && <p className="metadata">Earlier collection captures keep their saved version.</p>}<div className="button-row"><button type="button" onClick={closeItemEditor}>Discard edits</button><button className="primary" disabled={blocked || itemEditor.value.kind === 'link' && !libraryUrl(itemEditor.value.url)}>Save {itemEditor.value.kind}</button></div></form></Dialog>}

  {pasteOpen && <Dialog title="Paste links" close={() => setPasteOpen(false)}>{saveFeedback}{pasteInvalid && <p role="alert">The kept pasted links cannot be read. Original browser data is preserved. Use another window to paste new links.</p>}<label>Collection<select disabled={blocked} value={destination} onChange={e => { setDestination(e.target.value);setReviewPaste(false); }}><option value="">Choose a collection</option>{state?.collections.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label><label>One address per line<textarea disabled={blocked || pasteInvalid} rows={7} maxLength={50000} value={paste} onChange={e => setPasteText(e.target.value)} aria-describedby="library-paste-help"/></label><p id="library-paste-help" className="metadata">Review up to 20 links per save. Addresses keep their path, query and fragment. {available} spaces available.</p>{reviewPaste && <div className="home-library-paste-review" role="group" aria-label="Review pasted links">{pasteRows.map(row => <label key={row.index} className="check-label"><input type="checkbox" disabled={blocked || row.disposition !== 'ready'} checked={row.disposition === 'ready' && acceptedRows.includes(row.index)} onChange={e => setAcceptedRows(rows => e.target.checked ? [...rows, row.index] : rows.filter(index => index !== row.index))}/><span>{row.url ?? row.input}<small>{row.disposition === 'invalid' ? 'Invalid address — edit or leave it out explicitly' : row.disposition}</small></span></label>)}<p role="status">{validRows.length} selected; {pasteRows.length - validRows.length} not included. {validRows.length > Math.min(20, available) && 'Choose fewer links before saving.'}</p></div>}<div className="button-row"><button onClick={() => setPasteOpen(false)}>Keep for later</button>{!reviewPaste ? <button className="primary" disabled={blocked || pasteInvalid || !destinationCollection || !paste.trim()} onClick={() => { setAcceptedRows(pasteRows.filter(row => row.disposition === 'ready').map(row => row.index));setReviewPaste(true); }}>Review links</button> : <button className="primary" disabled={blocked || pasteInvalid || !destinationCollection || !validRows.length || validRows.length > Math.min(20, available)} onClick={() => void capturePaste()}>Save {validRows.length} selected links</button>}</div></Dialog>}
  {picking && state && <SourcePicker state={state} collection={collection} busy={blocked} close={() => setPicking(false)} selected={picked} select={setPicked} save={async (chosen, references) => { const saved = await saveCollection(chosen, { references: [...chosen.references, ...references.filter(r => !chosen.references.some(x => homeReferenceKey(x) === homeReferenceKey(r)))] });if (saved) setPicking(false); }}/>}
  {transfer && selectedCollection && <Dialog title={`${transfer === 'move' ? 'Move' : 'Copy'} selected sources`} close={() => setTransfer(undefined)}>{saveFeedback}<p>{selectedRefs.length} references from {selectedCollection.title}. {transfer === 'copy' ? 'The original sources and collection stay unchanged.' : 'Already-saved duplicates stay in the source collection.'}</p><label>Destination<select disabled={blocked} value={target} onChange={e => { setTarget(e.target.value);setBefore(''); }}><option value="">Choose a collection</option>{state?.collections.filter(c => !c.archived && c.id !== selectedCollection.id).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label><label>Position<select disabled={blocked} value={before} onChange={e => setBefore(e.target.value)}><option value="">At the end</option>{transferDestination?.references.map(ref => <option key={homeReferenceKey(ref)} value={homeReferenceKey(ref)}>Before {byReference(ref).title}</option>)}</select></label>{selectionChanged && <p role="alert">The selected references changed. Close this dialog and review the selection.</p>}<div className="button-row"><button onClick={() => setTransfer(undefined)}>Cancel</button><button className="primary" disabled={blocked || selectionChanged || !transferDestination} onClick={() => void transferSelection()}>{transfer === 'move' ? 'Move references' : 'Copy references'}</button></div></Dialog>}
  {detail && <Dialog title={detail.title} close={() => { detailSequence.current++;setDetail(undefined); }}><p className="metadata">{resourceLabel(detail)}</p>{detailBusy ? <LoadingRing label="Opening source…"/> : <pre className="home-source-text">{detail.text || 'Open the exact saved source to read it. Unavailable versions are never replaced by newer text.'}</pre>}{detail.url && normalizeHomeUrl(detail.url) && <a href={detail.url} target="_blank" rel="noopener noreferrer">Open saved link</a>}<div className="button-row">{['note', 'link'].includes(detail.reference.kind) && state?.items.find(i => i.id === detail.reference.id) && <button disabled={blocked} onClick={() => { const item = state.items.find(i => i.id === detail.reference.id)!;setItemEditor({ id: item.id, revision: item.revision, value: itemValue(item) });setDetail(undefined); }}>Edit current item</button>}{detail.reference.kind === 'widget' && state?.homePreservation?.mappings.filter(mapping => mapping.widgetId === detail.reference.id).map(mapping => <button key={mapping.reference.id} disabled={!canAdoptHomeWriting()} onClick={() => { openRecoveredItem(mapping.reference);setDetail(undefined); }}>Open Current Recovered {mapping.reference.kind === 'note' ? 'Note' : 'Link'}</button>)}{actions.openResource && detail.reference.kind !== 'widget' && <button onClick={() => actions.openResource?.(detail.reference)}>Read exact saved source</button>}<button className="primary" disabled={detailBusy || detail.availability !== 'current' || !actions.onAssistantHandoff} onClick={() => void discuss()}>Discuss</button></div>{notice && <p role="alert">{notice}</p>}</Dialog>}
 </section>;
}

export function UpNextShelf({ references, resources, query, mode, blocked, inspect, openResource, remove, reorder }: {
 references: HomeReference[]; resources: HomeResource[]; query: string; mode: LibraryView['mode']; blocked: boolean;
 inspect: (item: HomeResource) => void; openResource?: (reference: HomeReference) => void; remove: (reference: HomeReference) => void; reorder: (references: HomeReference[]) => void;
}) {
 const [limit, setLimit] = useState(40), needle = query.trim().toLocaleLowerCase();
 const items = references.map(reference => resources.find(item => exactHomeReference(reference, item.reference)) ?? { reference, title: 'Saved source', subtitle: reference.kind, availability: 'missing' as const, updatedAt: '' });
 const matching = items.filter(item => `${item.title} ${item.subtitle} ${item.url ?? ''} ${item.reference.kind}`.toLocaleLowerCase().includes(needle));
 const move = (reference: HomeReference, delta: number) => {
  if (blocked || needle) return;
  const next = [...references], index = next.findIndex(row => exactHomeReference(row, reference)), to = index + delta;
  if (index < 0 || to < 0 || to >= next.length) return;
  [next[index], next[to]] = [next[to], next[index]];reorder(next);
 };
 return <section className="home-library-up-next" aria-label="Up Next">
  <p className="metadata">{references.length} saved {references.length === 1 ? 'source' : 'sources'}{needle ? ` · ${matching.length} matching` : ''}. Exact saved versions stay here until you remove them.</p>
  <div className={`home-library-items ${mode}`}>{matching.slice(0, limit).map(item => {
   const index = references.findIndex(ref => exactHomeReference(ref, item.reference));
   return <LibraryResource key={`${homeReferenceKey(item.reference)}:${item.reference.revision}`} item={item} inspect={() => inspect(item)} openResource={openResource}>
    {references.length > 1 && <><button className="compact-action compact-utility compact-icon" aria-label={`Move ${item.title} earlier in Up Next`} disabled={blocked || !!needle || index === 0} onClick={() => move(item.reference, -1)}><ArrowUp size={16}/></button>
    <button className="compact-action compact-utility compact-icon" aria-label={`Move ${item.title} later in Up Next`} disabled={blocked || !!needle || index === references.length - 1} onClick={() => move(item.reference, 1)}><ArrowDown size={16}/></button></>}
    <button className="text-button" disabled={blocked} onClick={() => remove(item.reference)}>Remove From Up Next</button>
   </LibraryResource>;
  })}</div>
  {matching.length > limit && <button onClick={() => setLimit(value => value + 40)}>Show more ({matching.length - limit} remaining)</button>}
  {!matching.length && <Empty title={needle ? 'No matching saved sources' : 'Choose what comes next'}>{needle ? 'Try a title, address or source type.' : 'Use Add To Up Next on a collection source or another saved source. Removing it here keeps the original.'}</Empty>}
 </section>;
}

function CollectionCanvas({ collections, order, blocked, render }: { collections: HomeCollection[]; order: (ids: string[]) => Promise<boolean>; blocked: boolean; render: (collection: HomeCollection, handle: React.ReactNode) => React.ReactNode }) {
 const ids = collections.map(c => c.id), drag = useReorder(ids, order, 'library-collections', { motion: true, disabled: blocked });
 return <div ref={drag.containerRef} data-reorder-host className="home-library-canvas"><p className="sr-only" role="status">{drag.announcement}</p>{drag.order.map(id => { const c = collections.find(row => row.id === id);if (!c) return null;return <div key={id} data-reorder-group="library-collections" data-reorder-item={id}>{render(c, ids.length > 1 && <button type="button" className="home-library-grip" disabled={blocked || drag.saving} aria-label={`Move collection ${c.title}. Alt and arrow keys change position.`} {...drag.bind(id)} onKeyDown={e => { if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault();drag.move(id, ids.indexOf(id) + (e.key === 'ArrowUp' ? -1 : 1)); } }} title="Drag to reorder"><CollectionMark icon={c.icon}/><GripVertical size={16}/></button>)}</div>; })}</div>;
}
function LibraryResource({ item, date, inspect, openResource, handle, children }: { handle?: React.ReactNode; item: HomeResource; date?: string; inspect: () => void; openResource?: (reference: HomeReference) => void; children?: React.ReactNode }) {
 const url = item.url && normalizeHomeUrl(item.url);
 const SourceIcon = item.reference.kind === 'task' ? CheckSquare2 : item.reference.kind === 'project' ? Folder : item.reference.kind === 'link' ? Link2 : FileText;
 const body = <><span className="home-library-resource-kind" data-kind={item.reference.kind} aria-hidden="true"><SourceIcon size={20}/></span><span><strong>{item.title}</strong><small>{date && `${date} · `}{resourceLabel(item)}</small>{url && <span className="home-library-domain">{new URL(url).hostname}</span>}</span></>;
 return <article className="home-library-resource">{item.reference.kind === 'link' && url ? <a className="home-library-resource-open" href={url} target="_blank" rel="noopener noreferrer">{body}</a> : <button className="home-library-resource-open" onClick={() => openResource && item.reference.kind !== 'widget' ? openResource(item.reference) : inspect()}>{body}</button>}{handle}<div className="home-library-resource-actions">{children}<button className="text-button home-library-inspect" aria-label={`Inspect ${item.title}`} title="Read details for this saved version" onClick={inspect}>Details</button></div></article>;
}
function LibraryCollection({ collection: c, focused, mode, query, resources, blocked, selected, select, inspect, openResource, handle, orderEarlier, orderLater, spaceName, moveSpace, shelvesBlocked, addUpNext, queued, focus, edit, pin, archive, add, addExisting, remove, reorder }: { collection: HomeCollection; focused: boolean; mode: LibraryView['mode']; query: string; resources: HomeResource[]; blocked: boolean; selected: HomeReference[]; select: (ref: HomeReference, checked: boolean) => void; inspect: (item: HomeResource) => void; openResource?: (ref: HomeReference) => void; handle: React.ReactNode; orderEarlier?: () => void; orderLater?: () => void; spaceName?: string; moveSpace: () => void; shelvesBlocked: boolean; addUpNext: (ref: HomeReference) => void; queued: (ref: HomeReference) => boolean; focus: () => void; edit: () => void; pin: () => void; archive: () => void; add: () => void; addExisting: () => void; remove: (ref: HomeReference) => Promise<unknown>; reorder: (refs: HomeReference[]) => Promise<unknown> }) {
 const [limit, setLimit] = useState(40), needle = query.trim().toLocaleLowerCase(), ids = c.references.map(homeReferenceKey);
 const resource = (ref: HomeReference): HomeResource => resources.find(row => exactHomeReference(row.reference, ref)) ?? { reference: ref, title: 'Saved source', subtitle: ref.kind, availability: 'missing', updatedAt: '' };
 const items = c.references.map(resource), matching = items.filter(item => `${item.title} ${item.subtitle} ${item.url ?? ''} ${item.reference.kind}`.toLocaleLowerCase().includes(needle));
 const drag = useReorder(ids, async order => !!await reorder(order.map(id => c.references.find(ref => homeReferenceKey(ref) === id)!)), `library-members-${c.id}`, { motion: true, disabled: blocked || c.archived || !!needle || limit < c.references.length });
 const visible = drag.order.map(id => matching.find(item => homeReferenceKey(item.reference) === id)).filter((item): item is HomeResource => !!item).slice(0, limit);
 return <section className={`home-library-collection${focused ? ' is-focused' : ''}`} aria-label={c.title}><header className="home-library-collection-heading">{focused ? <span className="metadata home-library-focused-count">{c.references.length} saved {c.references.length === 1 ? 'source' : 'sources'}{c.archived ? ' · archived' : ''}</span> : <>{handle || <CollectionMark icon={c.icon}/>}<div><h2><button className="text-button" onClick={focus}>{c.title}</button></h2><p>{c.subtitle || `${c.references.length} saved ${c.references.length === 1 ? 'source' : 'sources'}`}</p></div></>}<button className="icon-button" disabled={blocked} aria-pressed={c.pinned} aria-label={`${c.pinned ? 'Unpin' : 'Pin'} ${c.title}`} onClick={pin}><Pin size={17}/></button><details className="home-library-menu"><summary aria-label={`Manage ${c.title}`}><MoreHorizontal size={18}/></summary><div><button disabled={blocked} onClick={edit}>Rename or edit</button><button disabled={shelvesBlocked || c.archived} onClick={moveSpace}>Move To Space{spaceName ? ` · ${spaceName}` : ''}</button><button disabled={blocked || !orderEarlier} onClick={orderEarlier}><ArrowUp size={14}/>Move earlier</button><button disabled={blocked || !orderLater} onClick={orderLater}><ArrowDown size={14}/>Move later</button><button disabled={blocked} onClick={archive}>{c.archived ? 'Restore collection' : 'Archive collection'}</button></div></details>{!c.archived && <button disabled={blocked} onClick={add}><Plus size={16}/>Add links</button>}</header><p className="sr-only" role="status">{drag.announcement}</p>{needle && <p className="metadata">{matching.length} matching sources in this collection</p>}<div ref={drag.containerRef} data-reorder-host className={`home-library-items ${mode}`}>{visible.map(item => { const ref = item.reference, id = homeReferenceKey(ref), index = ids.indexOf(id);return <div key={`${id}:${ref.revision}`} data-reorder-group={`library-members-${c.id}`} data-reorder-item={id}><LibraryResource item={item} inspect={() => inspect(item)} openResource={openResource} handle={ids.length > 1 && !c.archived && !needle && limit >= ids.length && <button type="button" className="home-library-grip" disabled={blocked || drag.saving} aria-label={`Move ${item.title}. Alt and arrow keys change position.`} {...drag.bind(id)} onKeyDown={e => { if (e.altKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault();drag.move(id, index + (['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1)); } }}><GripVertical size={14}/></button>}><label className="home-library-select"><input type="checkbox" disabled={blocked || c.archived} aria-label={`Select ${item.title} in ${c.title}`} checked={selected.some(row => exactHomeReference(row, ref))} onChange={e => select(ref, e.target.checked)}/></label><details className="home-library-menu"><summary aria-label={`Organize ${item.title}`}><MoreHorizontal size={16}/></summary><div><button disabled={shelvesBlocked || item.availability !== 'current' || queued(ref)} onClick={() => addUpNext(ref)}>{queued(ref) ? 'In Up Next' : 'Add To Up Next'}</button><button disabled={blocked || c.archived || index === 0} onClick={() => { const refs = [...c.references];[refs[index - 1], refs[index]] = [refs[index], refs[index - 1]];void reorder(refs); }}><ArrowUp size={14}/>Move earlier</button><button disabled={blocked || c.archived || index === ids.length - 1} onClick={() => { const refs = [...c.references];[refs[index], refs[index + 1]] = [refs[index + 1], refs[index]];void reorder(refs); }}><ArrowDown size={14}/>Move later</button><button disabled={blocked || c.archived} onClick={() => void remove(ref)}>Remove from collection</button></div></details></LibraryResource></div>; })}</div>{matching.length > limit && <button className="home-library-show-more" onClick={() => setLimit(value => value + 40)}>Show more ({matching.length - limit} remaining)</button>}{!matching.length && <p className="home-library-empty">{needle ? 'No sources in this collection match the search.' : 'Add links, a note or an existing source to this collection.'}</p>}{!c.archived && <footer><button className="text-button" disabled={blocked} onClick={addExisting}>Add an existing source</button><span className="metadata">{c.references.length} / 200</span></footer>}</section>;
}
function SourcePicker({ state, collection, busy, close, selected, select, save }: { state: HomeLibraryState; collection?: HomeCollection; busy: boolean; close: () => void; selected: HomeReference[]; select: (refs: HomeReference[]) => void; save: (collection: HomeCollection, refs: HomeReference[]) => Promise<void> }) {
 const [target, setTarget] = useState(collection?.id ?? state.collections.find(c => !c.archived)?.id ?? '');
 const chosen = state.collections.find(c => c.id === target && !c.archived), additions = selected.filter(ref => !chosen?.references.some(kept => homeReferenceKey(ref) === homeReferenceKey(kept))), available = chosen ? 200 - chosen.references.length : 0;
 return <Dialog title="Add Existing Sources" close={close}><label>Collection<select disabled={busy} value={target} onChange={e => setTarget(e.target.value)}>{state.collections.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label><HomeSourcePicker resources={state.resources} selected={selected} select={select} busy={busy} disabled={ref => !!chosen?.references.some(kept => homeReferenceKey(kept) === homeReferenceKey(ref))}/><p className="metadata">{additions.length} to add · {selected.length - additions.length} already saved · {available} spaces available. {additions.length > available && 'Choose fewer sources before saving.'}</p><div className="button-row"><button onClick={close}>Cancel</button><button className="primary" disabled={!chosen || !additions.length || additions.length > available || busy} onClick={() => { if (chosen) void save(chosen, additions); }}>Add {additions.length || ''} {additions.length === 1 ? 'Source' : 'Sources'}</button></div></Dialog>;
}
