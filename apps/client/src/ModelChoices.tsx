import { useState } from 'react';
import type { AssistantModel } from '../../../packages/domain/assistant';
import type { ModelCatalogView } from './useModelCatalog';
import { Check, RefreshCw, Search, Sparkles, X } from './icons';
import { modelSections } from './model-list';
import './model-choices.css';

export function responseModel(models: AssistantModel[], id: string | null) {
  if (id) return models.find(model => model.id === id);
  const defaults = models.filter(model => model.isDefault);
  return defaults.length === 1 ? defaults[0] : undefined;
}
const clean = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export function matchModel(model: AssistantModel, query: string) {
  const fields = clean([model.name, model.provider, model.id].join(' '));
  return query.trim().split(/\s+/).every(word => fields.includes(clean(word)));
}
const providerName = (provider: string) => provider === 'openai' ? 'OpenAI' : provider;
const unavailable = 'Unavailable';
export function ModelChoices({ models, modelStatus, retryModels, catalogSource, selected, choose, blocked = false }: ModelCatalogView & {
  selected?: string | null;
  choose?: (id: string | null) => void;
  blocked?: boolean;
}) {
  const [query, setQuery] = useState('');
  const ready = modelStatus === 'ready', loading = modelStatus === 'loading';
  const allowed = models.filter(m => m.available), fallback = responseModel(models, null);
  const looking = !!query.trim();
  const matches = models.filter(m => matchModel(m, query));
  const { current, earlier, unavailable: unavailableRows } = modelSections(matches, selected);
  const available = looking ? [...current, ...earlier] : current;
  const missingAstra = looking && /(?:astra|gpt63|^63)/.test(clean(query)) && !available.length;
  const row = (model: AssistantModel) => {
    const active = model.id === selected;
    const detail = <><span><strong>{model.name}</strong>
      <small>{providerName(model.provider)}{model.isDefault ? ' · Default' : ''}{!model.available ? ' · ' + unavailable : ''}</small>
      {models.some(other => other.id !== model.id && other.name === model.name && other.provider === model.provider) &&
        <small>{model.id}</small>}</span>{active && <Check size={17}/>}</>;
    return choose
      ? <button type="button" key={model.id} className="catalog-row" disabled={blocked || !ready || !model.available}
          aria-pressed={active} onClick={() => choose(model.id)}>{detail}</button>
      : <div className="catalog-row" key={model.id}>{detail}</div>;
  };
  return <div className="model-catalog">
    <div className="catalog-bar">
      <div className="catalog-search"><Search size={17}/><input type="search" value={query} placeholder="Find a model" aria-label="Find a model"
        autoComplete="off" spellCheck={false} onChange={e => setQuery(e.target.value)}/>
        {query && <button type="button" aria-label="Clear model search" onClick={event => {
          setQuery(''); event.currentTarget.parentElement?.querySelector<HTMLInputElement>('input[type=search]')?.focus();
        }}><X size={15}/></button>}
      </div>
      <button type="button" className="catalog-refresh" aria-label="Refresh models" title="Refresh models" aria-disabled={loading || modelStatus==='offline'}
        onClick={() => { if (!loading && modelStatus!=='offline') void retryModels(); }}><RefreshCw size={18}/></button>
    </div>
    <div role="status" className="catalog-status">{!ready ? loading ? 'Checking models…' : modelStatus==='offline'
      ? 'Connect the Assistant to check models.' : 'Refresh failed. Check your connection and try again.' : looking
      ? available.length + ' available' : catalogSource === 'prepared' ? 'From the saved provider list' :
        (allowed.length === 1 ? '1 model' : allowed.length + ' models') + ' · Updates automatically'}</div>
    {selected && ready && !models.some(m=>m.available && m.id===selected) && <p className="catalog-help">
      Saved choice unavailable. <strong>{selected}</strong> is still selected.</p>}
    <div className="catalog-options" role="group" aria-label={choose ? 'Select model' : 'Connected models'}>
      {choose && !looking && <button type="button" className="catalog-row catalog-default" disabled={blocked || !ready || !allowed.length || fallback?.available === false}
        aria-pressed={selected===null} onClick={() => choose(null)}>
        <span><strong><Sparkles size={15}/>Use OpenClaw Default</strong><small>{fallback?.name ?? 'Follows OpenClaw'}{fallback?.available === false && ' · Unavailable'}</small></span>
        {selected===null && <Check size={17}/>}</button>}
      {available.map(row)}
      {!looking && !!earlier.length && <details className="catalog-hidden catalog-earlier">
        <summary>Earlier GPT Models ({earlier.length})</summary>{earlier.map(row)}
      </details>}
      {ready && !matches.length && !missingAstra && <p className="catalog-help">{looking ? 'No matching models. Check the name or refresh.' :
        'Connect an account in Assistant Setup, then refresh here.'}</p>}
      {!!unavailableRows.length && <details className="catalog-hidden" key={looking ? 'search' : 'all'} open={looking || !available.length}>
        <summary>Unavailable ({unavailableRows.length})</summary>{unavailableRows.map(row)}
      </details>}
    </div>
    {missingAstra && ready && <p className="catalog-help">
      This connection doesn’t offer that model. Check the connected account and OpenClaw version, then refresh.
    </p>}
  </div>;
}
