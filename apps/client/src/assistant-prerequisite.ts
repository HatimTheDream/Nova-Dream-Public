import type { AssistantConnection, Conversation } from '../../../packages/domain/assistant';
import type { ChatGptAccountStatus } from '../../../packages/domain/sign-in';

export type AssistantPrerequisite = { title: string; message: string; section: 'accounts' | 'assistant' };
export function assistantPrerequisite(connection: AssistantConnection, read: 'loading' | 'ready' | 'error',
  account?: ChatGptAccountStatus, stale = false, conversation?: Conversation): AssistantPrerequisite | undefined {
  if (read === 'loading') return { title: 'Checking Assistant', message: 'Checking the connection to your Assistant.', section: 'assistant' };
  if (read === 'error') return { title: 'Status unavailable', message: 'Nova could not check the Assistant connection. You can keep writing and check again.', section: 'assistant' };
  if (connection.state !== 'ready') {
    const titles = {
      pairing: 'Approval needed', connecting: 'Connecting…', unconfigured: 'Set up Assistant',
      disconnected: 'Assistant offline', error: 'Connection error',
    };
    return { title: titles[connection.state], message: connection.message, section: 'assistant' };
  }
  if (!connection.grantedScopes.includes('operator.write')) return {
    title: 'Read-only access', section: 'assistant',
    message: 'You can write a draft. To send messages, check that your Assistant connection allows writing.',
  };
  // A previous reply's account is evidence about that reply, never the preference.
  const selected = conversation?.preferredAccountId;
  const preferred = stale ? undefined : account?.accounts?.find(item => item.profileId === selected);
  if (preferred?.health === 'reconnect') return { title: 'Reconnect account', message: `Reconnect ${preferred.label}, the account selected for the next message.`, section: 'accounts' };
  if (!connection.modelAuthReady && !stale && account?.state === 'empty') return { title: 'Connect an account', message: 'Connect a ChatGPT account on the Assistant host before sending.', section: 'accounts' };
  if (!connection.modelAuthReady) return { title: 'Check model access', message: 'Nova could not confirm model access. Check your ChatGPT accounts before sending.', section: 'accounts' };
  return undefined;
}
