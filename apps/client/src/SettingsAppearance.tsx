import { useSyncExternalStore } from 'react';
import type { AppIconChoice, Layout } from '../../../packages/domain/contracts';
import { NovaAppMark } from './AppIcon';
import { ArrowRight, MessageSquare, Moon, Sun, VolumeOff, VolumeUp } from './icons';
import { feedback } from './interaction-feedback';
import { textSizeChoices, typographyStore } from './typography';

type Shortcut = 'theme' | 'message' | 'sound';

/** These values describe applied choices. Unsaved previews stay in Appearance. */
export function SettingsAppearance({ theme, appIcon, open, remember }: {
  remember: (target: Shortcut, node: HTMLButtonElement | null) => void;
  theme: Layout['theme']; appIcon: AppIconChoice; open: (target: Shortcut) => void;
}) {
  const type = useSyncExternalStore(typographyStore.subscribe, typographyStore.getSnapshot, typographyStore.getSnapshot);
  const sound = useSyncExternalStore(feedback.subscribe, feedback.read, feedback.read).sound;
  const size = textSizeChoices.find(choice => choice.value === type.messageTextSize)?.label;
  return <div className="settings-shortcuts">
    <div className="appearance-scene" aria-hidden="true">
      <div className="appearance-sun"/>
      <span className="appearance-sheet">
        <span className="appearance-sample-icons"><i/><i/><i/></span>
        <span className="appearance-sample-ink"><i/><i/></span>
        <NovaAppMark choice={appIcon} width="68" height="68"/>
        <span className="appearance-sample-type">Aa</span>
      </span>
    </div>
    <div className="settings-applied">
      <h3>Current Settings</h3>
      <button type="button" ref={node => remember('theme', node)} onClick={() => open('theme')}>
        {theme === 'dark' ? <Moon size={18}/> : <Sun size={18}/>}
        Theme <span>{theme === 'system' ? 'Follow Device' : theme === 'dark' ? 'Dark' : 'Light'}</span><ArrowRight size={14}/>
      </button>
      <button type="button" ref={node => remember('message', node)} onClick={() => open('message')}>
        <MessageSquare size={18}/> Chat Text <span>{size}</span><ArrowRight size={14}/>
      </button>
      <button type="button" ref={node => remember('sound', node)} onClick={() => open('sound')}>
        {sound ? <VolumeUp size={18}/> : <VolumeOff size={18}/>}
        Task Sound <span>{sound ? 'On' : 'Off'}</span><ArrowRight size={14}/>
      </button>
    </div>
  </div>;
}
