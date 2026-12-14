import type { AccountsState } from '../../../../packages/domain/accounts';
import type { MailTriageTarget } from '../../../../packages/domain/mail-triage';
import type { MailActionKind } from './types/RenderBlock';
import type { InboxTriageJournal } from './inbox-triage-journal';
import { captureInboxMailScope, getInboxMailApi } from './inbox-transport';

export type InboxSelection = {
  action: MailActionKind;
  organization?: string;
  targets: (Omit<MailTriageTarget, 'generation'> & { generation: string | undefined })[];
};

const accountChanged = 'This mail account changed. Refresh Inbox before reviewing it.';

function selectionIssue(targets: MailTriageTarget[], accounts?: AccountsState) {
  if (!accounts || !targets.length) return accountChanged;
  const byId = new Map(accounts.accounts.map(account => [account.id, account]));
  if (byId.size !== accounts.accounts.length) return accountChanged;
  for (const target of targets) {
    const account = byId.get(target.accountId);
    if (!account || account.provider !== (target.provider === 'gmail' ? 'google' : 'microsoft')
      || account.generation !== target.generation || !['connected', 'refreshing'].includes(account.state)) {
      return accountChanged;
    }
    if (!account.capabilities.mailRead || !account.capabilities.mailModify) {
      return 'Organizing mail needs additional account permission. Open Account permissions in Settings.';
    }
  }
}

// Recovery still checks the saved request after a reconnect. Only the original
// view and a matching set of connected accounts may open its result automatically.
export function checkInboxReview(
  recordId: string,
  currentAccounts: () => AccountsState | undefined,
  triage: Pick<InboxTriageJournal, 'check'>,
) {
  const api = getInboxMailApi();
  return triage.check(recordId, targets => {
    if (!api || getInboxMailApi() !== api) return false;
    try { api.assertCurrent(); } catch { return false; }
    return !selectionIssue(targets, currentAccounts());
  });
}

export async function prepareInboxSelection(
  input: InboxSelection,
  currentAccounts: () => AccountsState | undefined,
  displayedRead: Promise<unknown> | undefined,
  triage: Pick<InboxTriageJournal, 'prepare'>,
) {
  const { action, organization } = input;
  if (action === 'unsubscribe' || action === 'block-sender' || action === 'unblock-sender') {
    throw new Error('The original sender actions are still being connected. No mail was changed.');
  }
  const scope = captureInboxMailScope();
  // Preserve exactly what was selected. Never borrow a generation from a later poll.
  const targets = input.targets.map(({ provider, accountId, threadId, generation }) => {
    if (!generation || (provider !== 'gmail' && provider !== 'microsoft')) throw new Error(accountChanged);
    return { provider, accountId, threadId, generation };
  });
  function checkSelection() {
    scope.assertCurrent();
    const issue = selectionIssue(targets, currentAccounts());
    if (issue) throw new Error(issue);
  }

  checkSelection();
  // A deliberate Mark unread must follow the read update started by opening mail.
  await displayedRead?.catch(() => {});
  checkSelection();
  const plan = await triage.prepare({ action, organization, targets }, checkSelection);
  checkSelection();
  return { success: true, plan };
}
