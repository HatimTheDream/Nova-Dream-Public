import type { HomeLibraryState, HomeReference, HomeResource } from '../../../packages/domain/home-library';
import { homeReferenceKey } from '../../../packages/domain/home-library-view';

// Match exactHomeReference, including archived versions and captured output hashes.
// Up Next membership intentionally uses the source identity alone.
const versionKey = (ref: HomeReference) => JSON.stringify([ref.kind, ref.id, ref.revision, ref.sha256]);

export function librarySourceIndex(state?: Pick<HomeLibraryState, 'resources' | 'collections'>) {
  const versions = new Map<string, HomeResource>();
  const filed = new Set<string>();
  const loose: HomeResource[] = [];
  for (const collection of state?.collections ?? []) {
    for (const ref of collection.references) filed.add(versionKey(ref));
  }
  for (const item of state?.resources ?? []) {
    const key = versionKey(item.reference);
    if (!versions.has(key)) versions.set(key, item);
    if (item.availability === 'current' && !filed.has(key)) loose.push(item);
  }
  const lookup = (reference: HomeReference): HomeResource => versions.get(versionKey(reference)) ?? {
    reference, title: 'Saved source', subtitle: reference.kind, availability: 'missing', updatedAt: '',
  };
  return { lookup, loose };
}

export function matchLibrarySource(item: HomeResource, needle: string) {
  return !needle || `${item.title} ${item.subtitle} ${item.url ?? ''} ${item.reference.kind}`
    .toLocaleLowerCase().includes(needle);
}

export function visibleSources(order: string[], matching: HomeResource[], limit: number) {
  const bySource = new Map(matching.map(item => [homeReferenceKey(item.reference), item]));
  const visible: HomeResource[] = [];
  for (const id of order) {
    const item = bySource.get(id);
    if (item) visible.push(item);
    if (visible.length >= limit) break;
  }
  return visible;
}
