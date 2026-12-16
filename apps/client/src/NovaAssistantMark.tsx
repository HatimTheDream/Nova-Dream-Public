import type { AppIconChoice } from '../../../packages/domain/contracts';
import { useAssistantPeople } from './assistant-people';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { portraitLooks } from './nova/square-lynx/creator-looks';
import './assistant-portrait.css';

export type AssistantExpression = 'idle' | 'listening' | 'speaking';

export function NovaAssistantMark({ expression = 'idle', className = '', alt = '' }: {
  choice?: AppIconChoice; expression?: AssistantExpression; width?: string; height?: string; className?: string; alt?: string;
}) {
  const { lead } = useAssistantPeople();
  return <span className={`nova-assistant-mark ${className}`.trim()} data-expression={expression}>
    <SquareLynx size="hub" appearance={lead?.appearance ?? portraitLooks[0].appearance} expression={expression}
      accessibility={alt ? { mode: 'informative', label: alt } : { mode: 'decorative' }}/>
  </span>;
}
