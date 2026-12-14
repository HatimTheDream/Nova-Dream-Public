import type { ModuleAction } from '../../../packages/domain/module-actions';
import { homeWidgetNames } from '../../../packages/domain/home-widgets';
import { Moon, Sun } from './icons';
import { fontChoices, textSizeChoices } from './typography';

type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
const settings: Record<string, string> = {
  theme: 'Theme', appIcon: 'App Icon', timezone: 'Home Timezone', nav: 'Navigation Order',
  widgets: 'Home Widgets', showCompleted: 'Show Completed Tasks', interfaceFont: 'App Font',
  interfaceTextSize: 'App Text Size', messageFont: 'Message Font', messageTextSize: 'Message Text Size',
};
const names: Record<string, string> = {
  bodyText: 'Message', bodyHtml: 'Formatted message', planned: 'Scheduled', due: 'Deadline',
  kind: 'Type', repeat: 'Repeats', mimeType: 'File type', messageCount: 'Messages',
};
const title = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ').replace(/^./, char => char.toUpperCase());
const label = (key: string) => Object.hasOwn(names, key) ? names[key] : title(key.replace(/Ids?$/, suffix => suffix === 'Ids' ? 's' : ''));
const metadata = new Set(['__proto__', 'prototype', 'constructor', 'id', 'ids', 'cid', 'generation', 'epoch',
  'base64', 'sha256', 'digest', 'hash', 'fingerprint', 'version', 'revision', 'token', 'secret', 'password',
  'authorization', 'cookie', 'etag', 'changeKey', 'apiKey', 'privateKey', 'requestId', 'writerId', 'deviceId',
  'sourceId', 'accountId', 'providerDraftId', 'providerMessageId', 'operationId', 'observationId',
  'messageId', 'threadId', 'eventId', 'conversationId', 'seriesId']);
const internal = /(?:Hash|Digest|Fingerprint|Version|Revision|Token|Secret|Password|Base64|Sha256|ChangeKey)$/;
const visible = (value: Fields) => Object.entries(value).filter(([key, field]) =>
  field !== undefined && !metadata.has(key) && !internal.test(key));
const plain = (value: unknown) => value == null || value === '' ? 'None' : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value);

// Object key order is incidental. List order is part of a navigation or widget change.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]));
  return object(a) && object(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
}

function Value({ value }: { value: unknown }) {
  if (Array.isArray(value) && value.length) return <ul>{value.map((item, i) => <li key={i}><Value value={item} /></li>)}</ul>;
  if (object(value)) {
    const fields = visible(value);
    if (fields.length) return <dl className="module-preview-fields">{fields.map(([key, item]) =>
      <div key={key}><dt>{label(key)}</dt><dd><Value value={item} /></dd></div>)}</dl>;
  }
  return <span className="module-preview-value">{typeof value === 'object' ? 'None' : plain(value)}</span>;
}

function inline(value: unknown): string {
  if (Array.isArray(value)) return value.map(inline).join(' · ') || 'None';
  if (object(value)) return visible(value).map(([key, item]) =>
    label(key) + ': ' + (key === 'projectId' ? item ? String(item) : 'All projects' : inline(item))).join(' · ');
  return plain(value);
}

function widget(value: unknown) {
  if (!object(value)) return inline(value);
  const { type, id, size, hidden, color, title: name, settings } = value;
  const kind = String(type ?? id);
  const heading = Object.hasOwn(homeWidgetNames, kind) ? homeWidgetNames[kind as keyof typeof homeWidgetNames] : 'Widget';
  return [heading, name, size, color, hidden && 'Hidden', inline(settings ?? {})].filter(Boolean).join(' · ');
}

function preference(key: string, value: unknown): string {
  if (Array.isArray(value) && key === 'widgets') return value.map(widget).join('\n') || 'None';
  if (Array.isArray(value) && key === 'nav') return value.map(item => title(String(item))).join(' · ') || 'None';
  if (typeof value !== 'string' || !value || key === 'timezone') return inline(value);
  if (key === 'theme' && value === 'system') return 'Follow This Device';
  const choices = key.endsWith('Font') ? fontChoices : textSizeChoices;
  return choices.find(choice => choice.value === value)?.label ?? title(value);
}

function ThemeIcon({ value }: { value: unknown }) {
  if (value === 'light') return <Sun size={17} />;
  if (value === 'dark') return <Moon size={17} />;
  return null;
}

function Changes({ fields, before }: { fields: Fields; before: Fields }) {
  const entries = Object.entries(fields).filter(([key]) => Object.hasOwn(settings, key));
  if (!entries.length) return <p className="module-preview-context">No settings would change.</p>;
  return <dl className="module-preview-changes">{entries.map(([key, value]) => {
    const prior = Object.hasOwn(before, key) ? preference(key, before[key]) : undefined;
    const next = preference(key, value);
    const compact = !Array.isArray(value) && (prior?.length ?? 0) + next.length <= 24;
    return <div key={key} className={compact ? 'module-preview-short' : undefined}>
      <dt>{settings[key]}</dt>
      <dd>
        {prior !== undefined && <>
          <span className="module-preview-before">
            <span className="module-preview-sr">Before </span>
            {key === 'theme' && <ThemeIcon value={before[key]} />}{prior}
          </span>
          <span className="module-preview-arrow" aria-hidden="true">→</span>
        </>}
        <span className="module-preview-after">
          <span className="module-preview-sr">After </span>
          {key === 'theme' && <ThemeIcon value={value} />}{next}
        </span>
      </dd>
    </div>;
  })}</dl>;
}

function organizedMail(review: Fields) {
  const labels = object(review.accountLabels) ? review.accountLabels : {};
  const targets = Array.isArray(review.targets) ? review.targets.filter(object).map(target => ({
    account: labels[String(target.accountId)] ?? target.provider, subject: target.subject, from: target.from,
    senderAddress: target.senderAddress, date: target.date, messages: target.messageCount,
    before: target.before, after: target.after, detail: target.actionDetail,
  })) : [];
  const messages = Array.isArray(review.outcomes) ? review.outcomes.filter(object).map(item =>
    ({ subject: item.subject, status: item.state, detail: item.detail })) : [];
  return {
    action: review.action === 'delete' ? 'Move to Trash' : title(String(review.action ?? 'Organize')),
    organization: review.organization, summary: review.summary,
    accounts: !targets.length && Object.keys(labels).length ? Object.values(labels) : undefined,
    targets: targets.length ? targets : undefined,
    messages: messages.length && (!targets.length || messages.some(item => item.status !== 'pending' || item.detail)) ? messages : undefined,
  };
}

function warning(action: ModuleAction) {
  switch (action.operation) {
    case 'inbox.compose': return action.input.mode === 'send' || action.review?.mode === 'send'
      ? 'This sends the message below.' : 'This saves a draft in your email account.';
    case 'agents.start': return 'This runs the selected agent assignment.';
    case 'browser.act': return 'This acts in the workspace browser.';
    case 'computer.call': return 'This uses the selected computer.';
    default: return 'This changes the connected account.';
  }
}

export function ModuleActionPreview({ action }: { action: ModuleAction }) {
  const { operation, input } = action;
  const review: Fields = object(action.review) ? action.review : {};
  const source = object(review.source) ? review.source : {};
  const before = object(action.before) ? action.before : {};
  const isSetting = operation === 'settings.save' || operation === 'app.appearance' ||
    (operation === 'records.save' && input.kind === 'layout');
  let preview = action.preview;
  if (operation === 'inbox.organize' && action.review) preview = organizedMail(review);
  if (operation === 'inbox.compose') preview = review.message ?? preview;
  if (operation === 'calendar.provider.save' && action.review) {
    const target = review.target ?? input.target;
    const scope = object(target) ? target.scope : review.scope ?? input.scope;
    const event = review.value ?? review.before ?? input.value;
    preview = {
      action: review.action ?? input.action, calendar: source.name,
      scope: scope === 'series' ? 'Entire series' : scope === 'occurrence' ? 'This occurrence' : scope,
      ...(object(event) ? event : {}),
    };
  }
  const fields = object(preview) ? Object.fromEntries(visible(preview).filter(([key, value]) =>
    !same(before[key], value))) : preview;
  const warnings = new Set([action.external && warning(action), review.warning,
    ...(Array.isArray(review.warnings) ? review.warnings : [])]);
  if (typeof review.attendees === 'number' && review.attendees > 0 &&
      ![...warnings].some(text => typeof text === 'string' && text.includes('notify ' + review.attendees + ' existing guests'))) {
    warnings.add('Applying may notify ' + review.attendees + (review.attendees === 1 ? ' attendee.' : ' attendees.'));
  }
  const accounts = new Set([source.accountLabel, source.accountEmail, review.accountEmail]);
  if (operation === 'inbox.compose' && object(fields)) accounts.delete(fields.from);
  return <div className="module-preview">
    {[...warnings].map(text => typeof text === 'string' && text && <p key={text} className="module-preview-warning">{text}</p>)}
    {[...accounts].map(text => typeof text === 'string' && text && <p key={text} className="module-preview-context">{text}</p>)}
    {isSetting && object(fields) ? <Changes fields={fields} before={before} /> : <Value value={fields} />}
  </div>;
}
