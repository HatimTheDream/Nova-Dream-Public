import { ModelChoices, responseModel } from './ModelChoices';
import type { ModelCatalogView } from './useModelCatalog';
import { useEffect, useRef, useState } from 'react';
import type { Conversation, PermissionMode } from '../../../packages/domain/assistant';
import { effortPreference, responseEffortLevels } from '../../../packages/domain/auto-effort';
import { request } from './api';
import { Check, ChevronDown, Reset, Shield, Zap } from './icons';
import { ArrowLeft } from './icons';

export type ResponsePreferences = { model: string | null; thinking: string | null; fastMode: boolean | 'auto' | null };
export const effortLabel = (value: string | null | undefined) => { const preference = effortPreference(value); return ({ xhigh: 'Extra high' }[preference] ?? preference[0].toUpperCase() + preference.slice(1)); };
export const accessLabels: Record<PermissionMode, string> = { 'read-only': 'Read only', guarded: 'Ask first', workspace: 'Workspace access', full: 'Full access' };
export { responseModel } from './ModelChoices';
export function ResponseControls({ value, models, modelStatus, retryModels, catalogSource, blocked, save, existing = false }:
  ModelCatalogView & { value: ResponsePreferences; blocked: boolean; existing?: boolean; save: (value: ResponsePreferences) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [selectingModel, setSelectingModel] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), back = useRef<HTMLButtonElement>(null);
  const applying = useRef(false);
  const model = responseModel(models, value.model), levels = responseEffortLevels(model?.reasoning), thinking = effortPreference(value.thinking);
  const locked = blocked || busy || modelStatus !== 'ready';
  const missing = modelStatus === 'ready' && (!!value.model || !!model) && !model?.available;
  const [announcement, announce] = useState('');
  const showList = (open: boolean) => {
    setSelectingModel(open); setError(''); announce('');
    requestAnimationFrame(() => (open ? back : trigger).current?.focus({preventScroll:true}));
  };
  const change = async (patch: Partial<ResponsePreferences>) => {
    if (locked || applying.current) return;
    applying.current = true; setBusy(true); setError(''); announce('');
    try {
      const next = { ...value, ...patch };
      const result = await save(next);
      if (result && typeof result === 'object' && 'pendingSettings' in result && result.pendingSettings)
        throw Error('Waiting for the host to confirm. Check the original setting.');
      if (patch.model !== undefined) showList(false);
      announce(existing ? 'Updated for this conversation.' : 'Saved for new chats on this device.');
    } catch (e) { setError(e instanceof Error ? e.message : 'The setting was not confirmed.'); }
    finally { applying.current = false; setBusy(false); }
  };
  const choose = (id: string | null) => {
    if (id === value.model) { showList(false); return; }
    if (id && !models.some(m => m.available && m.id === id)) return;
    const next = responseModel(models, id);
    if (next?.available === false) return;
    // Keep explicit effort. Require a separate decision if it is unsupported.
    if (thinking !== 'auto' && !next?.reasoning?.includes(thinking)) {
      setError('This model has different effort options. Set reasoning to Auto first. Your choice is still saved.'); return;
    }
    if (value.fastMode === true && next?.supportsFastMode === false) {
      setError('Turn off Fast first. This model does not support it.'); return;
    }
    void change({model:id});
  };
  return <div className="response-picker response-sheet">
    {selectingModel ? <>
      <button type="button" ref={back} className="response-back" onClick={()=>showList(false)}><ArrowLeft size={17}/>Choose Model</button>
      <ModelChoices models={models} modelStatus={modelStatus} retryModels={retryModels} catalogSource={catalogSource}
        selected={value.model} choose={choose} blocked={blocked || busy}/>
    </> : <>
      <div className="response-top"><strong>{existing ? 'This Chat' : 'New Chats'}</strong>
        <button type="button" aria-label="Reset response settings" title="Reset effort and speed" disabled={locked}
          onClick={() => void change({ thinking: 'auto', fastMode: null })}><Reset size={17}/>Reset</button></div>
      <button type="button" ref={trigger} className="response-model-choice" aria-label="Choose model" onClick={()=>showList(true)}>
        <span><small>{value.model ? 'Model' : 'OpenClaw Default'}</small><strong>{model?.name ?? value.model ?? 'OpenClaw'}</strong></span>
        <ChevronDown size={17}/></button>
      {missing && <p role="status" className="catalog-help">Saved model unavailable. Select another or refresh the list.</p>}
      {modelStatus !== 'ready' && <p className="catalog-help" role="status">{modelStatus==='loading' ? 'Checking models…'
        : modelStatus === 'offline' ? 'Connect the Assistant to change models.' : 'Model check failed. Open the list to refresh.'}</p>}
      <div className="response-reasoning"><strong>Reasoning</strong><small>{thinking==='auto' ? 'Adapts to each task' : 'Fixed effort'}</small></div>
      <div className="response-levels" role="group" aria-label="Response effort">
        {levels.map(level=><button type="button" key={level} aria-pressed={level===thinking}
          disabled={locked || (!!level && level!=='auto' && !model?.available)}
          onClick={()=>{ if(level!==thinking)void change({thinking:level}); }}>{effortLabel(level)}</button>)}
      </div>
      {!levels.includes(thinking) && <p className="catalog-help">Saved effort · {effortLabel(thinking)}. Choose Auto to use the current model’s options.</p>}
      {levels.length===1 && !missing && modelStatus==='ready' && <p className="catalog-help">The host manages effort for this model.</p>}
      <button type="button" className="response-quick" role="switch" aria-label="Fast speed" aria-checked={value.fastMode===true}
        disabled={locked || value.fastMode !== true && (model?.supportsFastMode === false || missing)}
        onClick={() => void change({ fastMode: value.fastMode === true ? false : true })}>
        <Zap size={17}/><span>Fast<small>{model?.supportsFastMode === false ? 'Unavailable for this model' :
          value.fastMode === 'auto' ? 'Automatic speed' : 'May use more of your allowance'}</small></span><i aria-hidden="true"/></button>
    </>}
    {(busy || announcement) && <p className="catalog-status" role="status">{busy ? 'Applying…' : announcement}</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}

export function AccessDetails({ conversation, preference, blocked, save }: { conversation?: Conversation; preference: PermissionMode; blocked: boolean; save: (mode: PermissionMode) => Promise<unknown> }) {
  const [state, setState] = useState<{ mode: PermissionMode; pending: boolean }>(), [error, setError] = useState(''), [retry, setRetry] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true; setState(undefined); setError('');
    if (conversation?.nativeId) void request<{ conversationId: string; nativeId: string; mode: PermissionMode; pending: boolean }>(`assistant/access/${conversation.id}`).then(result => { if (alive && result.conversationId === conversation.id && result.nativeId === conversation.nativeId) setState(result); }).catch(e => { if (alive) setError(e instanceof Error ? e.message : 'Access could not be checked.'); });
    return () => { alive = false; };
  }, [conversation?.id, conversation?.nativeId, conversation?.revision, retry]);
  const current = conversation ? state?.mode : preference;
  const descriptions: Record<PermissionMode, string> = { 'read-only': 'Inspect without changing files.', guarded: 'Ask before running commands.', workspace: 'Work within the app workspace.', full: 'Allow tools beyond the workspace.' };
  const change = async (mode: PermissionMode) => { setBusy(true); setError(''); try { await save(mode); setRetry(n => n + 1); } catch (e) { setError(e instanceof Error ? e.message : 'Access change was not confirmed.'); } finally { setBusy(false); } };
  return <div className="access-picker"><span className="menu-heading">Tool access</span>{(Object.keys(accessLabels) as PermissionMode[]).map(mode => <button key={mode} aria-pressed={current === mode} disabled={blocked || busy || !!conversation && (!state || state.pending)} onClick={() => void change(mode)}><Shield size={18}/><span>{accessLabels[mode]}<small>{descriptions[mode]}</small></span>{current === mode && <Check size={17}/>}</button>)}
    {conversation && !state && !error && <p role="status" className="metadata">Checking access…</p>}{(busy || state?.pending) && <p role="status" className="metadata">Confirming access…</p>}{error && <><p className="field-error" role="alert">{error}</p><button onClick={() => setRetry(n => n + 1)}>Retry</button></>}
  </div>;
}
