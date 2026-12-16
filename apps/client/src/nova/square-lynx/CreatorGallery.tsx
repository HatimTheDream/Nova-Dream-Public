import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { defaultPortrait, mascotOptions, portraitOptions, type CharacterAppearance, type PortraitChoice, type PortraitDetails } from '../../../../../packages/domain/mascot-appearance';
import { Check } from '../../icons';
import { creatorChoices, creatorLabels, detailLabels, type CreatorChoice } from './creator-state';
import { creatorLooks, paletteOf, portraitLooks, samePalette } from './creator-looks';
import { MascotSvg } from './MascotSvg';

export type CreatorSection = 'looks' | 'details' | CreatorChoice;
type GallerySection = 'looks' | CreatorChoice | PortraitChoice;
const sections = ['looks', 'details', ...creatorChoices] as const;
const titleOf = (section: CreatorSection | GallerySection) =>
  section === 'looks' ? 'Looks' : section === 'details' ? 'Details' : creatorLabels[section];

export function CreatorTabs({ id, active, select }: {
  id: string;
  active: CreatorSection;
  select: (section: CreatorSection) => void;
}) {
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 :
      event.key === 'ArrowLeft' ? (index + sections.length - 1) % sections.length :
        event.key === 'ArrowRight' ? (index + 1) % sections.length : -1;
    if (next < 0) return;
    event.preventDefault();
    select(sections[next]);
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
  }
  return <div className="mc-tabs" role="tablist" aria-label="Character features">
    {sections.map((section, index) => <button type="button" key={section} role="tab"
      tabIndex={section === active ? 0 : -1} id={id + '-tab-' + section} aria-controls={id + '-panel-' + section}
      aria-selected={section === active} onKeyDown={event => move(event, index)} onClick={() => select(section)}>
      {titleOf(section)}
    </button>)}
  </div>;
}

type GalleryProps = {
  appearance: CharacterAppearance;
  previousDetails?: PortraitDetails;
  pick: (patch: Partial<CharacterAppearance>, message: string) => void;
};

// Keep the selected tile on screen inside this gallery. Opening a category
// must never scroll the containing editor away from the portrait.
function reveal(container: HTMLElement, tile: HTMLElement) {
  const top = tile.offsetTop - container.scrollTop;
  if (top < 0 || top + tile.offsetHeight > container.clientHeight) {
    container.scrollTop = tile.offsetTop - 3;
  }
}

// Moving focus should not replace the artwork under a finger or pointer.
const detailKeys = Object.keys(defaultPortrait) as (keyof PortraitDetails)[];
function sameArt(a: CharacterAppearance, b: CharacterAppearance) {
  return samePalette(a, b) && creatorChoices.every(key => a[key] === b[key]) &&
    (a.portrait === b.portrait || (!!a.portrait && !!b.portrait &&
      detailKeys.every(key => a.portrait?.[key] === b.portrait?.[key])));
}
const Sample = memo(function Sample({ appearance }: { appearance: CharacterAppearance }) {
  return <MascotSvg appearance={appearance}/>;
}, (a, b) => sameArt(a.appearance, b.appearance));

const isDetail = (key: GallerySection): key is PortraitChoice => Object.hasOwn(portraitOptions, key);
type Tile = { name: string; appearance: CharacterAppearance };
function tilesFor(section: GallerySection, appearance: CharacterAppearance, previousDetails?: PortraitDetails): Tile[] {
  if (section === 'looks') return appearance.portrait ? portraitLooks : creatorLooks;
  if (isDetail(section)) {
    return portraitOptions[section].map(option => ({
      name: detailLabels[section][option],
      appearance: { ...appearance, portrait: { ...(appearance.portrait ?? previousDetails ?? defaultPortrait), [section]: option } },
    }));
  }
  return mascotOptions[section].map(option => ({
    name: creatorLabels[option], appearance: { ...appearance, [section]: option },
  }));
}

export function CreatorGallery({ section, appearance, previousDetails, pick }: GalleryProps & { section: GallerySection }) {
  const grid = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<number>();
  const looks = section === 'looks';
  const choices = tilesFor(section, appearance, previousDetails);
  const selected = choices.findIndex(item => sameArt(appearance, item.appearance));
  useLayoutEffect(() => {
    const target = grid.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (target && grid.current) reveal(grid.current, target);
  }, [section, selected]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!grid.current) return;
    const tiles = grid.current.querySelectorAll('button');
    const firstOtherRow = Array.from(tiles).findIndex(tile => tile.offsetTop !== tiles[0].offsetTop);
    const columns = firstOtherRow > 0 ? firstOtherRow : tiles.length;
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns } as Record<string, number>)[event.key];
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tiles.length - 1 : step ? index + step : undefined;
    if (next === undefined) return;
    event.preventDefault();
    const tile = tiles[next];
    if (!tile) return;
    tile.focus({ preventScroll: true });
    reveal(grid.current, tile);
  }

  return <div ref={grid} role="group" aria-label={looks ? 'Starting looks' : titleOf(section) + ' choices'}
    className="mc-gallery" data-gallery={section} data-art={appearance.portrait || isDetail(section) ? 'portrait' : 'classic'}
    data-detail={isDetail(section) || undefined} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined);
    }}>
    {choices.map((item, index) => <button key={item.name} className="mc-tile" type="button"
      title={item.name} aria-pressed={index === selected} tabIndex={index === (focused ?? Math.max(0, selected)) ? 0 : -1}
      onFocus={() => setFocused(index)}
      onKeyDown={event => navigate(event, index)} onClick={() => {
        const patch = section === 'looks' ? item.appearance : isDetail(section) ?
          { portrait: item.appearance.portrait } : { [section]: item.appearance[section] };
        pick(patch, item.name + (looks ? ' look applied.' : ' selected.'));
      }}>
      <span className="mc-sample"><Sample appearance={item.appearance}/></span>
      <span className="mc-tile-name">{item.name}</span>
      {index === selected && <span className="mc-tick"><Check size={14}/></span>}
    </button>)}
  </div>;
}

export function CreatorPalettes({ appearance, pick }: GalleryProps) {
  return <div className="mc-palettes" role="group" aria-label="Color palettes">
    <strong>Colors only</strong>
    <div className="mc-palette-list">
      {creatorLooks.map(({ name, appearance: colors }) => {
        const selected = samePalette(appearance, colors);
        return <button type="button" className="mc-palette" key={name} title={name} aria-label={name + ' palette'}
          aria-pressed={selected} onClick={() => pick(paletteOf(colors), name + ' colors applied. Features unchanged.')}>
          <span aria-hidden="true" style={{ background: 'linear-gradient(125deg,' + colors.fur + ' 33%,' + colors.markings + ' 33% 66%,' + colors.clothing + ' 66%)' }}/>
          {selected && <span className="mc-tick"><Check size={12}/></span>}
        </button>;
      })}
    </div>
  </div>;
}
