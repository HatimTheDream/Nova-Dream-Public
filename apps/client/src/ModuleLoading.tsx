import { AlertCircle } from './shell-icons';

export function LoadingRing({ label = 'Loading' }: { label?: string }) {
  return <span className="nova-loading-ring" role="status" aria-label={label}/>;
}

type Props = { module: string; percent?: number; stage?: string; error?: string; retry?: () => void };
export function ModuleLoading({ module, percent, stage, error, retry }: Props) {
  const progress = percent !== undefined && Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? Math.floor(percent) : undefined;
  const title = error ? `Couldn’t Open ${module}` : `Loading ${module}`;
  return <section className="module-loading" aria-label={title}>
    {error ? <div className="module-loading-error">
      <AlertCircle size={26} tone="danger"/>
      <div role="alert"><strong>{title}</strong><p>{error}</p></div>
      {retry && <button type="button" onClick={retry}>Try Again</button>}
    </div> : <div className="module-load-status">
      {progress === undefined && <span className="nova-loading-ring" aria-hidden="true"/>}
      <div role="status" aria-atomic="true"><strong>{title}</strong>{stage && <span>{stage}</span>}</div>
      {progress !== undefined && <div className="module-load-meter">
        <progress value={progress} max={100} aria-label={title}/>
        <span aria-hidden="true">{progress}%</span>
      </div>}
    </div>}
  </section>;
}
