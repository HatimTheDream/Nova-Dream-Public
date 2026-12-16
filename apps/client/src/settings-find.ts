import type { SettingsSection } from './SettingsPage';

export type SettingTarget = 'theme' | 'icon' | 'interface' | 'message' | 'timezone' | 'motion' | 'sound' | 'navigation' | 'models';
type Section = { id: SettingsSection; label: string; description: string };
type Topic = { name: string; words: string; target: SettingTarget };
const appearance: Topic[] = [
  { name: 'Color Theme', target: 'theme', words: 'colour dark light mode system follow device' },
  { name: 'App Icon', target: 'icon', words: 'logo mascot lynx cream red' },
  { name: 'App Font And Text Size', target: 'interface', words: 'larger smaller bigger scale zoom interface typography' },
  { name: 'Assistant Font And Text Size', target: 'message', words: 'larger smaller bigger scale zoom message chat reading typography conversation' },
  { name: 'Home Timezone', target: 'timezone', words: 'clock time zone local' },
  { name: 'Motion', target: 'motion', words: 'animation reduce movement feedback app' },
  { name: 'Task Completion Sound', target: 'sound', words: 'chime audio mute silent feedback volume sounds app' },
  { name: 'Reset Navigation', target: 'navigation', words: 'restore order menu sidebar tabs dock rearrange reorder' },
];

const terms = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .split(/[^\p{Letter}\p{Number}]+/u).filter(Boolean);

// Index supported destinations, never live values or the contents of visited forms.
export function findSettings<T extends Section>(allowed: readonly T[], value: string, scope: { phone: boolean; recovery: boolean }) {
  const words = terms(value);
  const matches = (text: string) => {
    const keys = terms(text);
    return words.every(word => keys.some(key => key.startsWith(word) || key === word.replace(/s$/, '')));
  };
  const extras: Record<SettingsSection, string> = {
    general: 'preferences',
    accounts: 'connect sign in email gmail google microsoft outlook calendar contacts permissions ' + (scope.recovery ? '' : 'github repository'),
    assistant: 'openclaw gateway voice microphone models AI runtime reconnect connection reasoning effort speed provider GPT 6 3 Astra codex',
    usage: 'AI account quota limits activity allowance tokens credits',
    phone: scope.phone ? 'phone version about storage install' : 'phone iphone desktop pairing computer link download tailscale install',
    data: 'restore export import local data copy storage encryption recover security',
    updates: 'check version about release notes maintenance compatibility timing repairs install upgrade',
  };
  const result: { section: T; target?: SettingTarget; name: string; description: string }[] = [];
  for (const section of allowed) {
    if (scope.phone && section.id !== 'general' && section.id !== 'phone') continue;
    const description = section.id === 'phone' && scope.phone ? 'Phone access, installation and version.' : section.description;
    if (words.length && section.id === 'general' && !matches(section.label)) {
      const prefix = words.includes('appearance') ? section.label : '';
      const hits = appearance.filter(topic => matches([prefix, topic.name, topic.words].join(' ')));
      for (const topic of hits) result.push({ section, target: topic.target, name: topic.name, description: section.label });
      if (hits.length) continue;
    }
    if (section.id === 'assistant' && !scope.recovery && words.length &&
        words.some(word => /^(models?|gpt|astra|6|63|codex)$/.test(word)) &&
        matches('assistant setup openclaw AI provider models model list refresh search available default GPT 6 3 63 Astra codex')) {
      result.push({ section, name: 'Models', target:'models', description: 'Assistant Setup' });
      continue;
    }
    if (!words.length || matches([section.label, description, extras[section.id]].join(' '))) {
      result.push({ section, name: section.label, description });
    }
  }
  return result;
}
