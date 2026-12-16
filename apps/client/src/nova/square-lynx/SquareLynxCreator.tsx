import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createMascotAppearance, editableMascotAppearance, mascotOptions, resolveMascotAppearance, defaultPortrait, type CharacterAppearance, type PortraitChoice, type PortraitDetails } from '../../../../../packages/domain/mascot-appearance';
import { readLocal, saveLocal } from '../../api';
import { Check, RefreshCw } from '../../icons';
import { MascotSvg } from './MascotSvg';
import { SquareLynx } from './SquareLynx';
import { CreatorGallery, CreatorPalettes, CreatorTabs, type CreatorSection } from './CreatorGallery';
import { dark } from './portrait-ink';
import type { MascotExpression } from './mascot-art';
import { creatorDetails, detailLabels, creatorChoices, creatorColors, creatorLabels as labels, creatorPresets, normalizeCreatorLocks, shuffleCreatorAppearance, type CreatorChoice, type CreatorColor, type CreatorLocks } from './creator-state';
import { creatorColorPosition } from './creator-position';
import './mascot-creator.css';

type AppearanceValue = Record<string, unknown> | null;
export interface SquareLynxCreatorProps {
 value: AppearanceValue;
 change: (value: AppearanceValue) => void;
 name: string;
 /** The actual saved record, independent of a recovered or unsaved parent draft. */
 savedValue?: AppearanceValue;
 onSaveLook?: (appearance: AppearanceValue) => void | Promise<void>;
 onCancelLook?: () => void;
 saveDisabled?: boolean;
 saving?: boolean;
 saveLabel?: string;
 /** New agents can also continue with the default look without a saved record. */
 draftOnly?: boolean;
 /** Device-local shuffle preferences, scoped by workspace and record by the owner. */
 preferenceKey?: string;
}
type Expression = MascotExpression;
type Tint = 'hairColor' | 'accessoryColor';
type ColorTarget = CreatorColor | Tint;
const isTint = (key: ColorTarget): key is Tint => key === 'hairColor' || key === 'accessoryColor';
type History = { past: AppearanceValue[]; future: AppearanceValue[] };
const rowColors: Record<CreatorChoice, readonly CreatorColor[]> = { face:['fur','eyes'], pattern:['markings'], outfit:['clothing','accent'], glasses:['glassesColor'] };
const equal=(a: unknown,b: unknown)=>JSON.stringify(a)===JSON.stringify(b);
const copy=(value: AppearanceValue): AppearanceValue=>value===null?null:JSON.parse(JSON.stringify(value)) as Record<string,unknown>;
const recipe=(a: CharacterAppearance): AppearanceValue=>({...createMascotAppearance(a)});
const hex=/^#[0-9a-f]{6}$/i;
// Keep partial text out of both the parent form and appearance history.
function ExactColor({ color, label, apply }: { color: string; label: string; apply: (next: string) => void }) {
  const [text, setText] = useState(color);
  const description = useId();
  const next = '#' + text.trim().replace(/^#/, '').toLowerCase();
  const valid = hex.test(next);
  return <div className="mc-exact-color">
    <input type="text" spellCheck={false} autoComplete="off" aria-label={label + ' hex color'}
      maxLength={16} value={text} aria-invalid={!valid} aria-describedby={valid ? undefined : description}
      onFocus={event => event.target.select()} onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
        if (valid) apply(next);
      }}/>
    <button type="button" aria-label={'Apply ' + label + ' hex color'} title="Apply color"
      disabled={!valid} onClick={() => apply(next)}><Check size={18}/></button>
    {!valid && <span id={description}>Use six hex digits, like #20665d.</span>}
  </div>;
}

function Icon({ kind }: {kind:'undo'|'redo'|'lock'|'unlock'|'shuffle'|'previous'|'next'|'close'}) {
 return <svg className="mc-icon" viewBox="0 0 24 24" aria-hidden="true">
 {kind==='undo'&&<path d="M8 5 3 10l5 5M3 10h10a7 7 0 0 1 7 7"/>}
 {kind==='redo'&&<path d="m16 5 5 5-5 5m5-5H11a7 7 0 0 0-7 7"/>}
 {(kind==='lock'||kind==='unlock')&&<><rect x="5" y="10" width="14" height="11" rx="3"/><path d={kind==='lock'?'M8 10V7a4 4 0 0 1 8 0v3m-4 5v2':'M8 10V7a4 4 0 0 1 7.5-2m-3.5 10v2'}/></>}
 {kind==='shuffle'&&<path d="m17 3 4 4-4 4m4-4h-3c-6 0-6 10-12 10H3m14-4 4 4-4 4m4-4h-3c-6 0-6-10-12-10H3"/>}
 {kind==='previous'&&<path d="m14 6-6 6 6 6"/>}{kind==='next'&&<path d="m10 6 6 6-6 6"/>}{kind==='close'&&<path d="m6 6 12 12M18 6 6 18"/>}
 </svg>;
}
/** Only deliberate appearance edits reach the containing retained record draft. */
export function SquareLynxCreator({value,change,name,savedValue=null,onSaveLook,onCancelLook,saveDisabled=false,saving=false,draftOnly=false,saveLabel='Save Look',preferenceKey}:SquareLynxCreatorProps) {
 const id=useId();
 const host=useRef<HTMLElement>(null), panel=useRef<HTMLDivElement>(null);
 const triggers=useRef<Partial<Record<ColorTarget,HTMLButtonElement>>>({});
 const [expression,setExpression]=useState<Expression>('idle');
 const [section,setSection]=useState<CreatorSection>('looks');
 const [detail,setDetail]=useState<PortraitChoice>('ears');
 const [replay,setReplay]=useState(0);
 // This reversible comparison is confined to the current editor session.
 const [priorDetails,setPriorDetails]=useState<PortraitDetails | undefined>(undefined);
 const [preview,setPreview]=useState<'saved'|'editing'>('editing');
 const [locks,setLocks]=useState<CreatorLocks>(()=>normalizeCreatorLocks(preferenceKey?readLocal(preferenceKey):null));
 const [activeColor,setActiveColor]=useState<ColorTarget|null>(null);
 const [position,setPosition]=useState<CSSProperties>({left:8,top:8});
 const [announcement,announce]=useState('');
 const [history,setHistory]=useState<History>({past:[],future:[]});
 const historyRef=useRef(history), valueRef=useRef(value), emittedKey=useRef<string|undefined>(undefined);
 valueRef.current=value;
 const valueKey=JSON.stringify(value), previousKey=useRef(valueKey);
 const colorBefore=useRef<{value:AppearanceValue}|null>(null);
 const appearance=editableMascotAppearance(value);
 const shown=preview==='saved'?editableMascotAppearance(savedValue):appearance;
 const previewValue=preview==='saved'?savedValue:value;
 const legacy=resolveMascotAppearance(previewValue).status==='unsupported';
 const resolution=resolveMascotAppearance(value);
 const updateHistory=(next:History)=>{historyRef.current=next;setHistory(next);};
 useEffect(()=>{if(previousKey.current===valueKey)return;previousKey.current=valueKey;if(emittedKey.current!==valueKey){colorBefore.current=null;setPriorDetails(undefined);updateHistory({past:[],future:[]});}emittedKey.current=undefined;},[valueKey]);
 useEffect(()=>{setPriorDetails(undefined);setLocks(normalizeCreatorLocks(preferenceKey?readLocal(preferenceKey):null));},[preferenceKey]);
 const emit=(next:AppearanceValue)=>{emittedKey.current=JSON.stringify(next);valueRef.current=next;change(next);setPreview('editing');};
 const remember=(prior:AppearanceValue)=>updateHistory({past:[...historyRef.current.past,copy(prior)].slice(-60),future:[]});
 const finishColor=()=>{const before=colorBefore.current;colorBefore.current=null;if(before&&!equal(before.value,valueRef.current))remember(before.value);};
 const commit=(next:AppearanceValue,message:string)=>{finishColor();if(!equal(next,valueRef.current)){remember(valueRef.current);emit(next);}else setPreview('editing');announce(message);};
 const pick=(patch:Partial<CharacterAppearance>,message:string)=>commit(recipe({...editableMascotAppearance(valueRef.current),...patch}),message);
 const closeColor=(focus=true)=>{finishColor();setActiveColor(null);if(focus&&activeColor)triggers.current[activeColor]?.focus();};
 const undo=()=>{finishColor();const {past,future}=historyRef.current;if(!past.length)return;updateHistory({past:past.slice(0,-1),future:[...future,copy(valueRef.current)]});emit(copy(past[past.length-1]));announce('Change undone.');};
 const redo=()=>{finishColor();const {past,future}=historyRef.current;if(!future.length)return;updateHistory({past:[...past,copy(valueRef.current)].slice(-60),future:future.slice(0,-1)});emit(copy(future[future.length-1]));announce('Change redone.');};
 const toggleLock=(key:keyof CreatorLocks)=>{const next={...locks,[key]:!locks[key]};setLocks(next);if(preferenceKey)saveLocal(preferenceKey,next);announce(`${labels[key]} ${next[key]?'locked':'unlocked'} for Shuffle.`);};
 const lockButton=(key:keyof CreatorLocks,color=false)=><button type="button" className={`mc-lock${color?' mc-color-lock':''}`} aria-pressed={locks[key]} aria-label={`${locks[key]?'Unlock':'Lock'} ${labels[key]} ${color?'Color':'Style'} For Shuffle`} title={`${locks[key]?'Unlock':'Lock'} ${labels[key]} For Shuffle`} onClick={()=>toggleLock(key)}><Icon kind={locks[key]?'lock':'unlock'}/></button>;
 const cycle=(key:CreatorChoice,direction:number)=>{closeColor(false);const choices:readonly string[]=mascotOptions[key];const index=(choices.indexOf(appearance[key])+direction+choices.length)%choices.length;pick({[key]:choices[index]} as Partial<CharacterAppearance>,choices[index]==='none'?'No Glasses.':`${labels[key]} ${key==='glasses'?index:index+1}: ${labels[choices[index]]}.`);};
 const colorAt = (key: ColorTarget) => key === 'hairColor' ? appearance.portrait?.hairColor ?? dark(appearance.markings,.2) :
   key === 'accessoryColor' ? appearance.portrait?.accessoryColor ?? appearance.accent : appearance[key];
 const colorPatch = (key: ColorTarget, color: string): Partial<CharacterAppearance> => isTint(key) ?
   { portrait: { ...(editableMascotAppearance(valueRef.current).portrait ?? defaultPortrait), [key]: color } } : { [key]: color };
 const tint = detail === 'hair' && appearance.portrait && appearance.portrait.hair !== 'natural' ? 'hairColor' :
   detail === 'accessory' && appearance.portrait && appearance.portrait.accessory !== 'none' ? 'accessoryColor' : null;
 const switchArtwork = (usePortrait: boolean) => {
   closeColor(false);
   if (usePortrait === Boolean(appearance.portrait)) { setPreview('editing'); return; }
   if (!usePortrait) setPriorDetails(appearance.portrait);
   pick({portrait: usePortrait ? priorDetails ?? {...defaultPortrait} : undefined},
     usePortrait ? 'Portrait artwork.' : 'Classic artwork. Only Portrait saves the extra details.');
 };
 const updateColor=(key:ColorTarget,color:string)=>{if(!hex.test(color))return;if(!colorBefore.current)colorBefore.current={value:copy(valueRef.current)};emit(recipe({...editableMascotAppearance(valueRef.current),...colorPatch(key,color.toLowerCase())}));};
 useLayoutEffect(()=>{
  if(!activeColor)return;
  const viewport=window.visualViewport;
  const place=()=>{const target=triggers.current[activeColor]?.getBoundingClientRect(), popup=panel.current?.getBoundingClientRect();if(!target||!popup)return;
   const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
   const bounds={left,top,right:left+(viewport?.width??window.innerWidth),bottom:top+(viewport?.height??window.innerHeight)};
   const next=creatorColorPosition(target,popup,bounds,host.current?.closest('.dialog,.workspace')?.getBoundingClientRect());
   if(next)setPosition(next);else closeColor(false);
  };
  place();const observer=new ResizeObserver(place);if(host.current)observer.observe(host.current);window.addEventListener('resize',place);window.addEventListener('scroll',place,true);
  viewport?.addEventListener('resize',place);viewport?.addEventListener('scroll',place);
  const selected=panel.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')??panel.current?.querySelector<HTMLButtonElement>('[data-color-preset]');selected?.focus();
  return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);viewport?.removeEventListener('resize',place);viewport?.removeEventListener('scroll',place);};
 },[activeColor]);
 useEffect(()=>{if(!activeColor)return;const outside=(event:PointerEvent)=>{const target=event.target as Node;if(!panel.current?.contains(target)&&!triggers.current[activeColor]?.contains(target))closeColor(false);};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[activeColor]);
 const allLocked=[...creatorChoices,...creatorColors,...(appearance.portrait ? creatorDetails : [])].every(key=>locks[key]);
 const presetIndex = activeColor ? creatorPresets.findIndex(([,code]) => code === colorAt(activeColor)) : -1;
 const switchSection=(next:CreatorSection)=>{closeColor(false);setSection(next);};
 const pose = !shown.portrait && (expression==='wink'||expression==='celebrate') ? 'idle' : expression;
 const portrait=legacy?<SquareLynx appearance={previewValue} accessibility={{mode:'decorative'}} size="creator"/>:<MascotSvg appearance={shown} expression={pose}/>;
 const description = legacy ? 'Saved character' :
   [shown.portrait ? 'Portrait' : 'Classic artwork', labels[shown.face], labels[shown.pattern], labels[shown.outfit],
    labels[shown.glasses], ...creatorDetails.map(key => shown.portrait && detailLabels[key][shown.portrait[key]])]
   .filter(Boolean).join(', ');
 const stageColors={'--mc-ink':shown.markings,'--mc-fur':shown.fur} as CSSProperties;
 return <section ref={host} className="mascot-creator" aria-label={`${name||'Your'} Appearance`}>
  <div className="mc-layout">
   <div className="mc-preview">
    <div className="mc-stage" style={stageColors}>
     <div key={[shown.face,shown.pattern,shown.outfit,shown.glasses,...creatorDetails.map(key=>shown.portrait?.[key]),pose,replay].join('-')} className="mc-avatar mc-main-preview" role="img" aria-label={`${preview==='saved'?(draftOnly?'Default':'Saved'):'Editing'} ${name||'Your'} Mascot, ${pose}. ${description}`}>
      {portrait}
     </div>
     <div className="mc-mini">
      <SquareLynx appearance={previewValue} expression={pose} size="icon" accessibility={{mode:'decorative'}}/>
      <span><strong>{name || 'New character'}</strong><small>Hub size</small></span>
     </div>
    </div>
    <div className="mc-preview-controls">
     <div className="mc-preview-switch" role="group" aria-label="Appearance Preview">{(['saved','editing'] as const).map(item=><button type="button" key={item} aria-pressed={preview===item} onClick={()=>{closeColor(false);setPreview(item);}}>{item==='saved'?(draftOnly?'Default':'Saved'):'Editing'}</button>)}</div>
     <label><span className="mc-sr-only">Preview</span><select aria-label="Preview Expression" value={pose} disabled={legacy} onChange={event=>setExpression(event.target.value as Expression)}>{(shown.portrait ? ['idle','listening','speaking','wink','celebrate'] : ['idle','listening','speaking']).map(item=><option key={item} value={item}>{item[0].toUpperCase()+item.slice(1)}</option>)}</select></label>
     {shown.portrait && !legacy && <button type="button" className="mc-replay" aria-label="Replay Expression" title="Replay Expression" onClick={()=>setReplay(count=>count+1)}><RefreshCw size={17}/></button>}
    </div>
   </div>
   <div className="mc-choices">
    <CreatorTabs id={id} active={section} select={switchSection}/>
    <div role="tabpanel" hidden={section!=='looks'} id={id+'-panel-looks'} aria-labelledby={id+'-tab-looks'}>
     {section==='looks'&&<>
      <div className="mc-art-choice">
       <strong>Artwork</strong>
       <div className="mc-preview-switch" role="group" aria-label="Artwork">
        <button type="button" aria-pressed={!!appearance.portrait} onClick={()=>switchArtwork(true)}>Portrait</button>
        <button type="button" aria-pressed={!appearance.portrait} onClick={()=>switchArtwork(false)}>Classic</button>
       </div>
      </div>
      <CreatorGallery section="looks" appearance={appearance} pick={pick}/>
      <CreatorPalettes appearance={appearance} pick={pick}/>
     </>}
    </div>
    <div role="tabpanel" hidden={section!=='details'} id={id+'-panel-details'} aria-labelledby={id+'-tab-details'}>
     {section==='details' && <>
      <div className="mc-detail-switch" role="group" aria-label="Portrait Features">
       {creatorDetails.map(key => <button key={key} type="button" aria-pressed={key===detail}
        onClick={()=>{closeColor(false);setDetail(key);}}>{labels[key]}</button>)}
      </div>
      <CreatorGallery key={detail} section={detail} appearance={appearance} previousDetails={priorDetails} pick={pick}/>
      {appearance.portrait ? <div className="mc-detail-tools">
       <strong>{detailLabels[detail][appearance.portrait[detail]]}</strong>
       {lockButton(detail)}
       {tint && <>
        <button type="button" className="mc-color-trigger"
         ref={node => { if (node) triggers.current[tint] = node; else delete triggers.current[tint]; }}
         aria-label={labels[tint]+' Color'} aria-expanded={activeColor===tint} aria-haspopup="dialog"
         onClick={()=>{finishColor();setActiveColor(activeColor===tint?null:tint);}}>
         <span className="mc-chip" style={{backgroundColor:colorAt(tint)}} aria-hidden="true"/>
         <span>Color</span>
        </button>
        {appearance.portrait[tint]!==null && <button type="button" onClick={()=>{
         closeColor(false);
         pick({portrait:{...appearance.portrait!,[tint]:null}},'Default color restored.');
        }}>{tint==='hairColor'?'Use Markings':'Use Accent'}</button>}
       </>}
      </div> : <p className="mc-save-note">Choosing a detail switches to Portrait artwork.</p>}
     </>}
    </div>
    {creatorChoices.map(key=>{
     const colors = key === 'glasses' && appearance.glasses === 'none' ? [] : rowColors[key];
     const options: readonly string[] = mascotOptions[key];
     return <div key={key} role="tabpanel" hidden={section !== key} id={id+'-panel-'+key} aria-labelledby={id+'-tab-'+key}>
      {section === key && <CreatorGallery section={key} appearance={appearance} pick={pick}/>}
      <div className="mc-choice-block" role="group" aria-label={labels[key]}>
        <div className="mc-cycle">
          <label className="mc-choice-current">
            <span className="mc-sr-only">{labels[key]} Style</span>
            <select aria-label={`${labels[key]} Style`} value={appearance[key]} onChange={event => {
              const next = event.target.value;
              if (!options.includes(next)) return;
              closeColor(false);
              pick({[key]:next} as Partial<CharacterAppearance>, `${labels[key]}: ${labels[next]}.`);
            }}>
              {options.map(option => <option key={option} value={option}>{labels[option]}</option>)}
            </select>
          </label>
          <span className="mc-choice-number" aria-hidden="true">{options.indexOf(appearance[key]) + 1}/{options.length}</span>
          <div className="mc-arrows">
            <button type="button" aria-label={`Previous ${labels[key]}`} onClick={() => cycle(key,-1)}><Icon kind="previous"/></button>
            <button type="button" aria-label={`Next ${labels[key]}`} onClick={() => cycle(key,1)}><Icon kind="next"/></button>
          </div>
        </div>
        {lockButton(key)}
        {colors.length > 0 && <div className="mc-row-colors" role="group" aria-label={`${labels[key]} Colors`}>
          {colors.map(color => <span className="mc-color-pair" key={color}>
            <button type="button" className="mc-color-trigger"
              ref={node => { if (node) triggers.current[color] = node; else delete triggers.current[color]; }}
              aria-label={`${labels[color]} Color`} aria-expanded={activeColor === color} aria-haspopup="dialog"
              onClick={() => { finishColor(); setActiveColor(activeColor === color ? null : color); }}>
              <span className="mc-chip" style={{backgroundColor:appearance[color]}} aria-hidden="true"/>
              <span>{labels[color]}</span>
            </button>
            {lockButton(color,true)}
          </span>)}
        </div>}
      </div>
     </div>;
    })}
   </div>
  </div>
  {value&&resolution.status!=='ready'&&<p className="mc-save-note">Your saved avatar stays unchanged until you edit and save.</p>}
  {!appearance.portrait && priorDetails && <p className="mc-save-note">Classic saves without the extra details. Choose Portrait to keep them.</p>}
  <div className="mc-footer">
   <div className="mc-tools"><button type="button" aria-label="Undo Appearance Change" title="Undo" disabled={!history.past.length&&!colorBefore.current} onClick={undo}><Icon kind="undo"/></button><button type="button" aria-label="Redo Appearance Change" title="Redo" disabled={!history.future.length} onClick={redo}><Icon kind="redo"/></button><button type="button" aria-label="Shuffle Appearance" title="Shuffle" disabled={allLocked} onClick={()=>{closeColor(false);commit(recipe(shuffleCreatorAppearance(appearance,locks)),'A new look. Locked styles and colors are unchanged.');}}><Icon kind="shuffle"/><span>Shuffle</span></button></div>
   <div className="mc-save-actions"><button type="button" disabled={saving||equal(value,savedValue)} onClick={()=>{closeColor(false);setPriorDetails(undefined);if(onCancelLook)onCancelLook();else commit(copy(savedValue),'Appearance edits cancelled.');setPreview('editing');}}>Reset look</button>{onSaveLook?<button type="button" className="primary" disabled={saveDisabled||saving||(!draftOnly&&equal(value,savedValue))} onClick={()=>{finishColor();void onSaveLook(copy(valueRef.current));}}>{saving?'Saving…':saveLabel}</button>:<span className="metadata">Save Changes To Apply</span>}</div>
  </div>
  {activeColor&&<div ref={panel} className="mc-color-panel" style={position} role="dialog" aria-label={`${labels[activeColor]} Color`} onKeyDown={event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeColor();return;}
   if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
   const tiles=Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('[data-color-preset]')??[]);const index=tiles.indexOf(document.activeElement as HTMLButtonElement);if(index<0)return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tiles.length-1:(index+({ArrowLeft:-1,ArrowRight:1,ArrowUp:-6,ArrowDown:6}[event.key]??0)+tiles.length)%tiles.length;tiles[next]?.focus();
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeColor(false);
  }}>
    <div className="mc-color-heading">
      <strong>{labels[activeColor]} Color</strong>
      <button type="button" aria-label="Close Color Picker" onClick={()=>closeColor()}><Icon kind="close"/></button>
    </div>
    <div className="mc-preset-grid" role="group" aria-label="Neutrals And Hue Tones">
      {creatorPresets.map(([label,color],index) => <button type="button" key={color} data-color-preset={color}
        tabIndex={index === Math.max(0, presetIndex) ? 0 : -1}
        aria-label={`${label} ${color}`} aria-pressed={colorAt(activeColor) === color}
        onClick={() => { pick(colorPatch(activeColor,color), `${labels[activeColor]} Color: ${label}.`); closeColor(); }}>
        <span style={{backgroundColor:color}} aria-hidden="true">{colorAt(activeColor) === color ? <Check size={18}/> : null}</span>
      </button>)}
    </div>
    <div className="mc-custom-color">
      <label>Custom<input type="color" aria-label={`Custom ${labels[activeColor]} Color`} value={colorAt(activeColor)}
        onChange={event => updateColor(activeColor,event.target.value)} onBlur={finishColor}/></label>
      <ExactColor key={activeColor + colorAt(activeColor)} label={labels[activeColor]} color={colorAt(activeColor)}
        apply={color => { pick(colorPatch(activeColor,color), labels[activeColor] + ' color ' + color + '.'); closeColor(); }}/>
    </div>
  </div>}
  <p className="mc-sr-only" aria-live="polite" aria-atomic="true">{announcement}</p>
 </section>;
}
