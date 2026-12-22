import { useState } from 'react';
import { quickCalculation } from '../../../packages/domain/quick-calculation';
import { Check, Copy } from './icons';
import './calculation-preview.css';

/** A local preview only. Sending a message still takes the normal Assistant path. */
export function CalculationPreview({ input }: { input: string }) {
  const result = quickCalculation(input);
  if (!result) return null;
  return <CalculationResult key={result.value} value={result.value} approximate={result.approximate}/>;
}

function CalculationResult({ value, approximate }: { value: string; approximate: boolean }) {
  const [state, setState] = useState<'ready' | 'copied' | 'failed'>('ready');
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setState('copied'); }
    catch { setState('failed'); }
  };
  return <div className="calculation-preview">
    <div>
      <span>Local Calculator</span>
      <output aria-label={approximate ? 'Approximate result' : 'Result'}>{approximate ? '≈' : '='} {value}</output>
    </div>
    <button type="button" aria-label="Copy Calculation Result" onClick={() => void copy()}>
      {state === 'copied' ? <Check size={16}/> : <Copy size={16}/>}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy Failed' : 'Copy'}</span>
    </button>
  </div>;
}
