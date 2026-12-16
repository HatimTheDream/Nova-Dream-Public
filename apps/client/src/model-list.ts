import type { AssistantModel } from '../../../packages/domain/assistant';

function series(model: AssistantModel) {
  const parts = /^(?:openai|openai-codex)\/gpt-(\d{1,3})(?:\.(\d{1,3}))?(?:-|$|o(?:-|$))/.exec(model.id);
  return parts ? { major: Number(parts[1]), minor: Number(parts[2] ?? 0) } : undefined;
}

/** Only group versions the gateway actually offers. Keep the chosen model
 * discoverable even when a new generation appears during a conversation. */
export function modelSections(models: AssistantModel[], selected?: string | null) {
  const available = models.filter(model => model.available).map(model => ({ model, version: series(model) }));
  const latest = available.reduce((max, row) => Math.max(max, row.version?.major ?? 0), 0);
  const current: AssistantModel[] = [], earlier: AssistantModel[] = [];
  available.sort((a, b) => Number(b.model.id === selected) - Number(a.model.id === selected) ||
    (b.version?.major ?? 0) - (a.version?.major ?? 0) || (b.version?.minor ?? 0) - (a.version?.minor ?? 0));
  for (const { model, version } of available) {
    const old = version && version.major < latest && model.id !== selected;
    (old ? earlier : current).push(model);
  }
  return { current, earlier, unavailable: models.filter(model => !model.available) };
}
