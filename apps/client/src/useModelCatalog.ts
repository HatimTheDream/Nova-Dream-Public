import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantConnection, AssistantModel } from '../../../packages/domain/assistant';
import { canonical } from '../../../packages/domain/contracts';
import { ApiError, request } from './api';
import { RefreshReader } from './refresh-reader';
import { pollReader } from './polling';

type Catalog = { scope: string; rows: AssistantModel[]; source: 'connected' | 'prepared' };
export type ModelCatalogView = Pick<ReturnType<typeof useModelCatalog>, 'models' | 'modelStatus' | 'retryModels' | 'catalogSource'>;

/** One picker for the whole workspace. A replacement connection cannot show
 * or accept choices from the previous host, even for one render. */
export function useModelCatalog(epoch: string, device: string, connection: AssistantConnection, visible: boolean, currentState: boolean) {
  const scope = canonical([epoch, device, connection.state, connection.generation, connection.url,
    connection.grantedScopes.includes('operator.read'), connection.modelAuthReady]);
  const current = useRef({ scope, visible }); current.current = {scope, visible};
  const [catalog, setCatalog] = useState<Catalog>();
  const [checking, setChecking] = useState(false), [failed, setFailed] = useState(false);
  const manual = useRef(false);
  const [reader] = useState(() => new RefreshReader<Catalog>({
    identity: () => current.current.scope,
    read: async signal => {
      const {scope,visible} = current.current;
      const mode = manual.current ? 'refresh' : visible && !document.hidden ? 'auto' : '';
      manual.current = false;
      const prepared = () => request<AssistantModel[]>('assistant/models', undefined, signal);
      if (!mode) return {scope,rows:await prepared(),source:'prepared'};
      try {
        const rows = await request<AssistantModel[]>('assistant/models?discovery=' + mode, undefined, signal, 30000);
        return {scope,rows,source:'connected'};
      } catch (error) {
        if (signal.aborted || current.current.scope !== scope || !(error instanceof ApiError) ||
            ![404,501].includes(error.status ?? 0)) throw error;
        return {scope,rows:await prepared(),source:'prepared'};
      }
    },
    accept: value => {
      setCatalog(before => before?.scope === value.scope && before.source === value.source &&
        canonical(before.rows) === canonical(value.rows) ? before : value);
      setChecking(false); setFailed(false);
    },
    fail: () => { setChecking(false); setFailed(true); },
  }));
  const connected = currentState && connection.state === 'ready' && connection.grantedScopes.includes('operator.read');
  useEffect(() => {
    manual.current = false; setFailed(false); setChecking(false); setCatalog(undefined);
    return () => reader.cancel();
  }, [reader,scope]);
  useEffect(() => {
    if (!connected || !visible) { setCatalog(undefined); return; }
    // A suspended tab can return with different access on the same host.
    // During that first check, stale rows cannot accept a new choice.
    const suspend = () => {
      if (document.hidden) {
        reader.cancel(); manual.current = false;
        setChecking(false); setFailed(false); setCatalog(undefined);
      }
    };
    document.addEventListener('visibilitychange', suspend);
    const stop = pollReader(reader, () => reader.failed ? 30000 : 60000);
    return () => {
      document.removeEventListener('visibilitychange', suspend);
      stop(); reader.cancel(); manual.current=false; setChecking(false); setFailed(false);
    };
  }, [connected,scope,visible,reader]);
  const retryModels = useCallback(async () => {
    if (!connected || !current.current.visible || document.hidden || current.current.scope !== scope) return;
    manual.current = true; setChecking(true);
    await reader.refresh();
  }, [connected,reader,scope]);
  const found = connected && visible && catalog?.scope === scope ? catalog : undefined;
  const modelStatus: 'loading' | 'ready' | 'error' | 'offline' =
    !connected || !visible ? 'offline' : checking ? 'loading' : failed ? 'error' : found ? 'ready' : 'loading';
  return { models: found?.rows ?? [], modelStatus, retryModels, catalogSource: found?.source,
    catalogHost: canonical([epoch,device,connection.generation,connection.url]) };
}
