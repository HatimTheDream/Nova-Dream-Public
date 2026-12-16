import type { HomeReference, HomeResource } from '../../../packages/domain/home-library';
import { normalizeHomeUrl } from '../../../packages/domain/home-library-view';
import { Bot, CheckSquare2, ContentIcon, FileText, Folder, Home, Link2, Sparkles, type Icon } from './icons';

const sourceIcons = {
 note: FileText, link: Link2, content: ContentIcon, project: Folder,
 task: CheckSquare2, output: Sparkles, assignment: Bot, widget: Home,
} satisfies Record<HomeReference['kind'], Icon>;

export function SourceMark({ kind }: { kind: HomeReference['kind'] }) {
 const Glyph = sourceIcons[kind];
 return <span className="home-library-resource-kind" data-kind={kind} aria-hidden="true"><Glyph size={19}/></span>;
}

export const resourceLabel = (item: HomeResource) => item.availability === 'missing' ? 'Source unavailable · reference kept' : item.availability === 'changed' ? 'Earlier saved version' : item.subtitle;

export function SourceCaption({ item, date }: { item: HomeResource; date?: string }) {
 const prefix = date && `${date} · `;
 const address = item.reference.kind === 'link' && item.url && normalizeHomeUrl(item.url);
 const label = resourceLabel(item);
 const warning = item.availability === 'current' ? undefined : 'home-source-warning';
 if (!address) return <small className={warning}>{prefix}{label}</small>;

 const url = new URL(address);
 // Pasted links use the hostname as their title. Keep the path, query and
 // fragment visible there so two pages on the same site stay distinguishable.
 const automaticTitle = item.title === url.hostname;
 const site = url.protocol === 'https:' ? url.host : url.origin;
 const caption = automaticTitle ? (site === url.hostname ? '' : site) + address.slice(url.origin.length) : site;
 return <small className={warning}>{prefix}{label && label !== item.url && <>{label} · </>}
  <span className={automaticTitle ? 'home-source-path preserve-case' : 'preserve-case'} title={item.url}>{caption}</span>
 </small>;
}
