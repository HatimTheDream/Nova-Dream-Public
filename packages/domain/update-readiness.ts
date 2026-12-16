import type { AssistantConnection } from './assistant.js';
import type { AgentServiceInfo } from './agent-service.js';

/** A read-only description of the connector contracts. The managed runtime,
 * direct plugin, schedule editor and native suspension keep independent guards.
 * A correction tag cannot inherit the base SDK's qualification. */
export const connectorProfile = {
  protocol: 4,
  managed: ['2026.9.2', '2026.9.6', '2026.9.8'],
  direct: ['2026.9.8'],
  scheduleRevision: ['2026.8.1', '2026.9.8'],
  voice: ['talk.client.create', 'talk.client.transcript', 'talk.client.toolCall', 'talk.client.close'],
  directMethods: ['e3.direct.policy','e3.accounts.direct-profile','agent','chat.history','sessions.create','sessions.patch','chat.abort','agent.wait'],
  team: ['e3.assignments.capabilities','e3.assignments.run','e3.assignments.stop','e3.assignments.status','chat.abort','chat.history'],
  scheduleRead: ['cron.status','cron.list'],
} as const;

export type ConnectionSignal = 'reported' | 'unknown' | 'version' | 'methods' | 'access';
export type ConnectionSignals = Record<'protocol' | 'runtime' | 'model' | 'voice' | 'team' | 'direct' | 'scheduleRead' | 'scheduleHistory' | 'scheduleRevision', ConnectionSignal>;
export type ActivityGroup = 'voice' | 'schedules' | 'recovery' | 'connections' | 'agents' | 'messages' | 'changes' | 'unknown';
export type UpdateActivity = { observedAt: number; groups: ActivityGroup[] };
export type UpdateReadiness = { activity?: UpdateActivity; connection: ConnectionSignals };

export function connectionSignals(agent: AgentServiceInfo, source?: AssistantConnection): ConnectionSignals {
  const unknown: ConnectionSignals = { protocol:'unknown', runtime:'unknown', model:'unknown', voice:'unknown',
    team:'unknown', direct:'unknown', scheduleRead:'unknown', scheduleHistory:'unknown', scheduleRevision:'unknown' };
  if (agent.id !== 'openclaw' || agent.state !== 'ready' || !agent.version || source?.state !== 'ready' ||
    !source.generation || source.protocol === undefined || !Array.isArray(source.methods) || !Array.isArray(source.grantedScopes)) return unknown;
  if (source.protocol !== connectorProfile.protocol) return { ...unknown, protocol:'version' };
  function report(methods: readonly string[], scopes: string[], versions?: readonly string[]): ConnectionSignal {
    if (versions && !versions.includes(agent.version!)) return 'version';
    if (!scopes.every(scope => source!.grantedScopes.includes(scope))) return 'access';
    return methods.every(method => source!.methods.includes(method)) ? 'reported' : 'methods';
  }
  return {
    protocol:'reported', runtime:report([],[],connectorProfile.managed),
    model:source.modelAuthReady === true ? 'reported' : 'unknown',
    voice:report(connectorProfile.voice,['operator.read','operator.write']),
    team:report(connectorProfile.team,['operator.write']),
    direct:report(connectorProfile.directMethods,['operator.read','operator.write'],connectorProfile.direct),
    scheduleRead:report(connectorProfile.scheduleRead,['operator.read']),
    scheduleHistory:report([...connectorProfile.scheduleRead,'cron.get','cron.runs'],['operator.read']),
    // The separate management connection and job-specific guards are still required.
    scheduleRevision:report([...connectorProfile.scheduleRead,'cron.get'],['operator.read'],connectorProfile.scheduleRevision),
  };
}

/** Never export free text, provider identifiers or native method names. */
export function activityGroups(codes: string[]): ActivityGroup[] {
  const groups = new Set<ActivityGroup>();
  for (const code of codes) {
    if (['voice','dictation'].includes(code)) groups.add('voice');
    else if (['backup','backups','recovery','workspace_switch'].includes(code)) groups.add('recovery');
    else if (['automatic-queue','automatic-research','automatic-contacts','agent-routines'].includes(code)) groups.add('schedules');
    else if (['account-refresh','account-order','accounts','sign-in','native_readiness'].includes(code)) groups.add('connections');
    else if (['assistant','assistant-group','assistant-context','teams','meetings','assignments','suggestions','native_busy'].includes(code)) groups.add('agents');
    else if (['mail-delivery','calendar-write','mail-triage','contact-write'].includes(code)) groups.add('messages');
    else if (['requests','module-actions','work-checkout','work-publication','skills','computer','repositories','github','feed-composition'].includes(code)) groups.add('changes');
    else groups.add('unknown');
  }
  return [...groups];
}
