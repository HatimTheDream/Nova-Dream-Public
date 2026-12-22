import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronDown } from './icons';

// Keep the form mounted. Background refreshes must not close an open disclosure,
// reset a client registration, or hide an interrupted sign-in on return.
export function ServiceRow({ name, icon, detail, action, attention, children }: {
  name: string; icon: ReactNode; detail: string; action: string; attention: boolean; children: ReactNode;
}) {
  const row = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (attention && row.current) row.current.open = true; }, [attention]);
  return <details className="account-service" ref={row}>
    <summary>
      <span className="account-symbol" aria-hidden="true">{icon}</span>
      <span className="account-identity"><strong>{name}</strong><span className="metadata">{detail}</span></span>
      <span className="account-disclosure">{action}<ChevronDown size={16} aria-hidden="true"/></span>
    </summary>
    <div className="account-service-body">{children}</div>
  </details>;
}
