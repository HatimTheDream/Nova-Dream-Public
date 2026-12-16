import type { ApprovalSnapshot, ReviewApproval } from '../../../packages/domain/approvals';

import { canonical } from '../../../packages/domain/contracts';

type Presentation = ApprovalSnapshot['presentation'];
type Decision = Presentation['allowedDecisions'][number];

export function reviewIdentity(item: ReviewApproval, epoch: string, deadline: number) {
  // A replacement, revision or deadline change invalidates an open confirmation.
  return canonical([epoch, item.epoch, item.id, item.revision, item.conversationId,
    item.connectionGeneration, item.nativeKey, item.nativeId, item.snapshot, deadline]);
}

export function reviewSummary(p: Presentation) {
  const scope = 'scope' in p ? p.scope : undefined;
  if (scope?.kind === 'message-send') return [
    scope.audience === 'external' ? 'External' : scope.audience === 'internal' ? 'Internal' : 'Message',
    `${scope.recipientCount} recipient${scope.recipientCount === 1 ? '' : 's'}`,
  ].join(' · ');
  if (scope?.kind === 'external-post') return scope.visibility === 'public' ? 'Public post' : 'Restricted post';
  if (scope?.kind === 'payment') return 'Payment';
  if (scope?.kind === 'standing-grant' || p.allowedDecisions.some(choice => choice === 'allow-always')) return 'Ongoing access offered';
  return p.kind === 'exec' ? 'Command' : 'Action';
}

export function providerDecisionLabel(p: Presentation, decision: Decision) {
  return p.kind === 'plugin' && decision !== 'deny' &&
    p.externalResolution?.decisions.some(value => value === decision) ? p.externalResolution.label : undefined;
}

export function checkedReview(item: ReviewApproval, result: ReviewApproval, epoch: string, deadlineAt?: number) {
  // A 200 response may be a different revision or an unresolved application.
  // Only an explicit status read and a matching live card may reopen choices.
  if (result?.id !== item.id || result.epoch !== epoch || result.conversationId !== item.conversationId ||
    result.connectionGeneration !== item.connectionGeneration || result.nativeId !== item.nativeId ||
    result.nativeKey !== item.nativeKey || result.snapshot?.id !== item.snapshot.id ||
    result.snapshot?.createdAtMs !== item.snapshot.createdAtMs || result.snapshot?.status !== 'pending' ||
    !Number.isSafeInteger(result.revision) || result.revision < item.revision || result.action) return;
  return reviewIdentity(result, epoch, Math.min(result.snapshot.expiresAtMs, deadlineAt ?? Infinity));
}

export function approvalScope(p: Presentation) {
  const scope = 'scope' in p ? p.scope : undefined;
  if (!scope) return;
  if (scope.kind === 'message-send') {
    const list = scope.recipients ?? [];
    const count = scope.recipientCount;
    const length = list.length;
    const shown = length > 0 && length !== count ? ` · Showing ${length} of ${count}` :
      length === 0 ? ' · Names unavailable' : '';
    return `${scope.target} · ${reviewSummary(p)}${shown}${length ? '\n' + list.join(', ') : ''}`;
  }
  if (scope.kind === 'payment') return `${scope.amount} ${scope.currency} to ${scope.target}`;
  if (scope.kind === 'external-post') return `${scope.target} · ${scope.visibility}`;
  return `Always allow applies to ${scope.command} in ${scope.automation}${scope.expiresInDays
    ? ` for ${scope.expiresInDays} day${scope.expiresInDays === 1 ? '' : 's'}`
    : ' until revoked or the automation changes'}.`;
}
