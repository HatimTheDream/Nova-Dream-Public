import { SetupJourneyJournal, captureSetupPosition, restoreSetupPosition, type SetupPosition } from './setup-journey';
import { SavedDraftArticle } from './SavedDraftArticle';
import { captureLayoutReset, undoLayoutReset, type LayoutResetUndo } from './layout-reset';
import { assistantSpace, spaceDraftId } from '../../../packages/domain/assistant-space';
import type { TaskChatSource, TaskInsertion } from './task-chat';
import { useTaskReward } from './useTaskReward';
import { TaskFeedback } from './TaskFeedback';
import { FeedbackSession } from './FeedbackSession';
import { motionPreference } from './interaction-feedback';
import { useTaskActions } from './useTaskActions';
import { keepInboxTarget } from './inbox-target';
import type { MailContactSource } from '../../../packages/domain/mail-contact';
import { SearchWorkspace, useGlobalSearch } from './SearchWorkspace';
import { matchesSearchReturn, searchReturn, sameSearchTarget, type SearchTarget, type SearchReturn, type SearchQueryRequest, type SearchOrigin } from './search-workspace';
import { admitRecordTarget, recordIndexKey, readRecordIndex } from './record-target-navigation';
import { mayLeaveRecordDrafts } from './record-draft-navigation';
import { mayLeaveAgentDrafts } from './agent-workspace-navigation';
import { readNavigationLocal } from './navigation-storage';
import { admitInboxSearch, type InboxSearchRequest } from './search-query-navigation';
import { restoredWorkRoute } from './connected-work-route';
import { LibraryWorkRoutes } from './LibraryWorkNavigation';
import { TeamChartNavigation, useTeamChartNavigation } from './TeamChartNavigation';
import type { LibraryWorkOrigin } from './library-work-draft';
import { admitLibraryTarget, libraryView, libraryViewKey, defaultLibraryView, type LibraryTarget } from './home-library-navigation';
import { reminderItems, type WorkspaceReminder } from './reminder-items';
import { matchingReminderReturn, preparedReminderReturnMatches, readReminderView, reminderSourceNotice, reminderViewKey, retainReminderReturn, type PreparedReminderReturn, type ReminderActionController, type ReminderReturn } from './reminder-workspace';
import { keepCalendarTarget } from './calendar-target';
import { calendarWindowIdentity } from './calendar-window';
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { lazy } from './preload-lazy';
import { visited, warmFrequentView } from './workspace-warmup';
import { prepareInitialViews } from './prepared-views';
import { inboxLoadingPercent } from './inbox-startup-progress';
import { Bell, Bot, CalendarDays, Check, CheckSquare2, ChevronDown, CircleHelp, CloudOff, ContentIcon, FileText, Home as HomeIcon, Inbox, Menu, MessageSquare, MoreHorizontal, Moon, Plus, Search, Sun, Users, UserRound, type Icon as AppIcon } from './shell-icons';
import { defaultLayout, emptyDraft, moduleIds, type Command, type Entity, type Layout, type ModuleId, type Snapshot, type Task } from '../../../packages/domain/contracts';
import { ApiError, commit, readLocal, saveLocal } from './api';
import { retainedWindowId, useRetained, useWorkspace } from './useWorkspace';
import { useReorder } from './useReorder';
import { SectionMark, SectionSwitcher } from './SectionSwitcher';
import { NavigationRail } from './NavigationRail';
import { BottomNavigation } from './BottomNavigation';
import { mayLeaveAssistantDraft } from './assistant-draft-navigation';
import { mayLeaveHomeDraft } from './home-draft-navigation';
import { mayLeaveSettingsDraft } from './settings-draft-navigation';
import type { GeneralSettingsSaveContext } from './GeneralSettings';
import type { SharedGeneralSettings } from './general-settings-state';
import { applyHomeHandoff, homeHandoffProject, prepareWorkHandoff, type HandoffDraftJournal } from './home-assistant-handoff';
import type { HomeAssistantHandoff, HomeReference } from '../../../packages/domain/home-library';
import { homeFeedOpenSchema, type HomeFeedOpenRequest, type HomeDestinationLink } from '../../../packages/domain/home-feed';
const HomeDestination = lazy(() => import('./HomeDestination').then(module => ({ default: module.HomeDestination })));
import { dismissFrontendNoticeFromKeyboard, refreshFrontend } from './frontend-update';
const Home = lazy(() => import('./Home').then(module => ({ default: module.Home })));
const ProjectEditor = lazy(() => import('./ProjectEditor').then(module => ({ default: module.ProjectEditor })));
const Assistant = lazy(() => import('./Assistant').then(module => ({ default: module.Assistant })));
import type { SettingsTab, SettingsDraftSummary } from './SettingsPage';
const SettingsPage = lazy(() => import('./SettingsPage').then(module => ({ default: module.SettingsPage })));
const GeneralSettings = lazy(() => import('./GeneralSettings').then(module => ({ default: module.GeneralSettings })));
const PhonePairingScreen = lazy(() => import('./Phone').then(module => ({ default: module.PhonePairingScreen })));
import { VoiceController } from './voice-controller';
const VoicePanel = lazy(() => import('./VoicePanel').then(module => ({ default: module.VoicePanel })));
import { useAssistant } from './useAssistant';
import { AssistantPeople, assistantLead, mainChatTarget } from './assistant-people';
const Tasks = lazy(() => import('./Tasks').then(module => ({ default: module.Tasks })));
const Reminders = lazy(() => import('./Reminders').then(module => ({ default: module.Reminders })));
import { useReminders } from './useReminders';
import { TaskWorkspace, useTaskWorkspace } from './TaskWorkspace';
import { resumableNewTask } from './task-editor-navigation';
import { Conflict, Dialog, Empty } from './ui';
import { RenderingFallback } from './RenderingFallback';
import { StartupScreen } from './StartupScreen';
import { NovaAppMark, useAppIcon } from './AppIcon';
import { readCachedAppIcon, startupAppIcon, type StartupIconJournal } from './app-icon';

import { ModuleLoading } from './ModuleLoading';

declare const __E3_VERSION__: string;
const Calendar = lazy(() => import('./OriginalCalendar'));
const MailInbox = lazy(() => import('./OriginalInbox'));
const Contacts = lazy(() => import('./Contacts'));
const RecordsPage = lazy(() => import('./RecordsPage'));
import type { RecordTarget } from './RecordsPage';
const DirectAgentChooser = lazy(() => import('./DirectAgentChat').then(module => ({ default: module.DirectAgentChooser })));
import { DirectChatNavigation, directChatStorage, mayLeaveDirectChat, type DirectChatTarget } from './direct-agent-chat';
import type { BrowseTarget } from '../../../packages/domain/search';
import type { RecordOrigin, ContentOutputSource } from '../../../packages/domain/workspace-records';
type Route = ModuleId | 'settings';
const modules: Record<ModuleId, { label: string; icon: AppIcon; color: string }> = {
  home: { label: 'Home', icon: HomeIcon, color: 'gold' }, assistant: { label: 'Assistant', icon: MessageSquare, color: 'violet' }, tasks: { label: 'Tasks', icon: CheckSquare2, color: 'green' }, calendar: { label: 'Calendar', icon: CalendarDays, color: 'sky' }, inbox: { label: 'Inbox', icon: Inbox, color: 'peach' }, contacts: { label: 'Contacts', icon: Users, color: 'violet' }, agents: { label: 'Agents', icon: Bot, color: 'sky' }, content: { label: 'Content', icon: ContentIcon, color: 'peach' }, profile: { label: 'Profile', icon: UserRound, color: 'green' },
};


function AppUpdate({ initial = false }: { initial?: boolean }) {
  const desktop = !!(window as Window & { novaDesktop?: unknown }).novaDesktop;
  return <div className={initial ? undefined : 'connection-banner app-update'} role="status"><span><strong>An app update is ready.</strong> {desktop ? 'Keep your writing, then close this desktop window and open Nova Dream again.' : 'Keep any unsaved writing before reloading. Saved work and retained drafts remain available.'}</span>{!desktop && <button onClick={() => location.reload()}>Reload app</button>}</div>;
}

function FrontendUpdate({ onLater }: { onLater: () => void }) {
  return <div className="connection-banner app-update" role="status" onKeyDown={event => dismissFrontendNoticeFromKeyboard(event, onLater)}><span><strong>An update is ready.</strong> Refresh when you are ready. Keep any unsaved writing first; saved work and retained drafts remain available.</span><button onClick={onLater} aria-keyshortcuts="Escape">Later</button><button onClick={() => refreshFrontend()}>Refresh</button></div>;
}

export function App() {
  const workspace = useWorkspace();
  const [startupComplete, setStartupComplete] = useState(false);
  const [handoff, setHandoff] = useState<'loading' | 'finishing' | 'leaving'>('loading');
  const [preparation, setPreparation] = useState<number>();
  const [startupError, setStartupError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setStartupComplete(false); setHandoff('loading'); setStartupError('');
    if (!workspace.snapshot || workspace.access?.requiresPairing) { setPreparation(undefined); return; }
    let active = true, first = 0, second = 0;
    const snapshot = workspace.snapshot;
    const restricted = !workspace.online || workspace.access?.recoveryLocal || workspace.access?.recovery;
    const parts = { modules: 0, inbox: 0, views: 0 };
    const report = () => { if (active) setPreparation(Math.min(99, Math.floor(10 + parts.modules * 15 + parts.inbox * 60 + parts.views * 15))); };
    report();
    if (restricted) { setPreparation(100); setHandoff('finishing'); return; }
    const initial = new AbortController();
    const network = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    void (async () => {
      // Open the daily workspace without evaluating every editor and tool.
      // Inbox preparation below still completes before the handoff.
      await Promise.all([Home.preload(), Tasks.preload(), MailInbox.preload()]);
      if (!active) return;
      parts.modules = 1; report();
      await Promise.all([
        import('./OriginalInbox').then(module => active ? module.prepareInboxStartup(snapshot, progress => {
          parts.inbox = inboxLoadingPercent(progress) / 100;
          report();
        }) : undefined),
        prepareInitialViews(snapshot, initial.signal, network?.saveData).then(() => { parts.views = 1; report(); }),
      ]);
      if (!active) return;
      setPreparation(100);
      warmFrequentView(snapshot, {
        assistant: Assistant, settings: SettingsPage, calendar: Calendar, contacts: Contacts,
        content: RecordsPage, profile: RecordsPage, agents: RecordsPage
      }, network?.saveData);
      first = requestAnimationFrame(() => { second = requestAnimationFrame(() => { if (active) setHandoff('finishing'); }); });
    })().catch(() => {
      initial.abort();
      if (active) setStartupError('A few things could not get ready. Reload the app to try again. Your saved work and kept writing remain available.');
    });
    return () => { active = false; initial.abort(); cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [workspace.snapshot?.epoch, workspace.snapshot?.deviceId, workspace.access?.requiresPairing, attempt]);
  // The handoff runs in sequence so the finish is unmissable: the bar eases
  // to 100 and holds long enough to register, then the startup screen
  // crossfades over the mounted workspace instead of vanishing mid-frame.
  // With reduced motion there is no sweep or fade, but the completed bar
  // still holds briefly before the instant swap.
  useEffect(() => {
    if (handoff === 'loading' || startupComplete) return;
    const reduceMotion = motionPreference().matches;
    if (handoff === 'finishing') {
      const timer = setTimeout(() => {
        if (reduceMotion) setStartupComplete(true);
        else setHandoff('leaving');
      }, reduceMotion ? 500 : 950);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => setStartupComplete(true), 420);
    return () => clearTimeout(timer);
  }, [handoff, startupComplete]);
  if (workspace.access?.requiresPairing) return <Suspense fallback={<ModuleLoading module="Phone pairing"/>}><PhonePairingScreen paired={workspace.reconnect} access={workspace.access}/></Suspense>;
  if (!workspace.snapshot && workspace.updateRequired) return <main className="startup"><AppUpdate initial/></main>;
  if (!workspace.snapshot || !startupComplete) {
    // Browsers retain failed native imports for this document; a new preparation
    // attempt alone cannot recover a restored module download.
    const screen = <StartupScreen appIcon={startupAppIcon(workspace.snapshot, workspace.snapshot ? readLocal<StartupIconJournal>(`e3:journal:${workspace.snapshot.deviceId}:layout:${retainedWindowId}`) : undefined, readCachedAppIcon())} timingKey={workspace.snapshot ? `nova:startup-timings:v2:${__E3_VERSION__}:${workspace.snapshot.epoch}:${workspace.snapshot.deviceId}` : undefined} rememberTiming={workspace.online && !workspace.access?.recovery && !workspace.access?.recoveryLocal} complete={preparation === 100} preparation={preparation} phase={workspace.startupPhase} download={workspace.download} error={startupError || workspace.error} reconnectLabel={startupError ? 'Reload app' : 'Reconnect'} reconnect={() => { if (startupError) location.reload(); else if (workspace.snapshot) setAttempt(value => value + 1); else void workspace.reconnect(); }} leaving={handoff === 'leaving'}/>;
    if (handoff === 'leaving' && workspace.snapshot) {
      return <div className="startup-handoff">
        <Workspace key={`${workspace.snapshot.epoch}:${workspace.snapshot.deviceId}`} {...workspace} snapshot={workspace.snapshot}/>
        {screen}
      </div>;
    }
    return screen;
  }
  // Keep the same parent and key as the fade above. A second mount can lose
  // an early click or detach a pending revision from its original result.
  return <div><Workspace key={`${workspace.snapshot.epoch}:${workspace.snapshot.deviceId}`} {...workspace} snapshot={workspace.snapshot}/></div>;
}
export function Workspace({ snapshot, online, error, refresh, reconnect, access, updateRequired, frontendUpdate, dismissFrontendUpdate }: ReturnType<typeof useWorkspace> & { snapshot: Snapshot }) {
  const taskWorkspace = useTaskWorkspace(snapshot);
  const search = useGlobalSearch(snapshot);
  const [setupJournal] = useState(() => new SetupJourneyJournal({ getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) }, { epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId }));
  const [setupJourney, setSetupJourney] = useState(setupJournal.value), [setupError, setSetupError] = useState(setupJournal.error);
  const setupPosition = useRef<SetupPosition | undefined>(undefined), setupWritingFocus = useRef<HTMLElement | null>(null);
  const [route, setRoute] = useState<Route>(() => taskWorkspace.state?.active ? taskWorkspace.state.origin.route : search.view?.open ? search.view.origin.route : setupJournal.value ? 'settings' : restoredWorkRoute(snapshot, retainedWindowId) ?? 'home');
  useEffect(() => { visited(snapshot, route); }, [route, snapshot.deviceId, snapshot.epoch]);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(() => setupJournal.value?.section ?? 'index');
  const catalogVisible = online && !access?.recovery && !access?.recoveryLocal && !search.shown &&
    (route === 'assistant' || route === 'settings' && settingsTab === 'assistant' && access?.surface !== 'phone');
  const assistant = useAssistant(snapshot, route === 'assistant', setupJournal.value?.selection, catalogVisible);
  const setupCurrentRoute = useRef(route); setupCurrentRoute.current = route;
  const directScope = { epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId };
  const [directNavigation] = useState(() => new DirectChatNavigation(directChatStorage, `e3:direct-chat-view:${snapshot.epoch}:${snapshot.deviceId}:${retainedWindowId}`, directScope));
  const [directTarget, setDirectTarget] = useState<DirectChatTarget | undefined>(() => directNavigation.value);
  const [directError, setDirectError] = useState(directNavigation.error);
  const [leadRequest, setLeadRequest] = useState<string>();
  const directCurrent = useRef({ snapshot, route, selectedId: assistant.selectedId, space: assistant.space }); directCurrent.current = { snapshot, route, selectedId: assistant.selectedId, space: assistant.space };
  const directFocus = useRef<HTMLElement | null>(null);
  const [voice] = useState(() => new VoiceController(snapshot.deviceId));
  const hasCall = useSyncExternalStore(voice.subscribe, () => voice.getSnapshot().phase !== 'idle', () => false);
  useEffect(() => { const release = () => voice.dispose(); window.addEventListener('pagehide', release); return () => { window.removeEventListener('pagehide', release); release(); }; }, [voice]);
  const connectionOrigin = setupJourney?.origin;
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraftSummary>();
  const [recordTarget, setRecordTarget] = useState<RecordTarget | null>(null);
  const openEmail = async (source: MailContactSource) => { const identity = await calendarWindowIdentity(); keepInboxTarget(snapshot.deviceId, identity.id, { epoch: snapshot.epoch, source: { provider: source.provider, accountId: source.accountId, threadId: source.threadId }, messageId: source.messageId }); open('inbox'); };
  const [sourceRequest, setSourceRequest] = useState<{ target: BrowseTarget; nonce: string } | null>(null);
  const homeDestinationKey = `e3:home-destination:${snapshot.epoch}:${snapshot.deviceId}:${retainedWindowId}`;
  const [homeDestination, setHomeDestination] = useState<HomeFeedOpenRequest | undefined>(() => {
    const kept = homeFeedOpenSchema.safeParse(readLocal(homeDestinationKey)); return kept.success ? kept.data : undefined;
  });
  const [homeNavigationError, setHomeNavigationError] = useState('');
  const [switching, setSwitching] = useState(false);
  const [navMenu, setNavMenu] = useState<ModuleId | null>(null);
  const navigationKey = `e3:navigation-visible:${snapshot.deviceId}`;
  const [navigationVisible, setNavigationVisible] = useState(() => readLocal<boolean>(navigationKey) ?? !matchMedia('(max-width: 650px)').matches);
  const navigationToggle = useRef<HTMLButtonElement>(null);
  const closeNavigation = () => { setNavigationVisible(false); saveLocal(navigationKey, false); setNavMenu(null); navigationToggle.current?.focus(); };
  const toggleNavigation = () => { setNavigationVisible(!navigationVisible); saveLocal(navigationKey, !navigationVisible); setNavMenu(null); navigationToggle.current?.focus(); };
  const [searchQuery, setSearchQuery] = useState<{ destination: 'assistant' | 'inbox'; request: SearchQueryRequest | InboxSearchRequest }>();
  const [searchPreview, setSearchPreview] = useState<{ id: string; nonce: string; epoch: string; revision: number; standalone?: boolean }>();
  const [libraryTarget, setLibraryTarget] = useState<LibraryTarget>();
  const [searchMountedRoutes, setSearchMountedRoutes] = useState<Route[]>([]);
  const searchTrigger = useRef<HTMLButtonElement>(null), searchOriginFocus = useRef<HTMLElement | null>(null);
  const searchActions = useRef<{ open(target: SearchTarget, token: string): void; close(token: string): void; query(destination: 'assistant' | 'inbox', token: string, captured?: string): void; back(reference: SearchReturn): boolean } | undefined>(undefined);
  const searchRouteGeneration = useRef(0);
  useEffect(() => () => { searchActions.current = undefined; }, []);
  const [reminderError, setReminderError] = useState('');
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [reminderActions] = useState(() => new Map<string, ReminderActionController>());
  const reminderNavigation = useRef(0), reminderRetry = useRef<(() => void) | undefined>(undefined), preparedReminderReturn = useRef<PreparedReminderReturn | undefined>(undefined);
  useEffect(() => () => { reminderNavigation.current++; }, []);
  const [showProject, setShowProject] = useState<string>();

  const [previewRequest, setPreviewRequest] = useState<{ id: string; nonce: string } | null>(null);
  const [routineTarget, setRoutineTarget] = useState<{ id: string; nonce: string } | null>(null);
  const taskActions = useTaskActions(snapshot, refresh);
  const taskCredit = useTaskReward(snapshot, taskActions);
  const [undoLayout, setUndoLayout] = useState<LayoutResetUndo | null>(null);
  const layout = useRetained('layout', 'layout', defaultLayout, snapshot.layout, snapshot, refresh);
  const draft = useRetained('draft', `draft:${snapshot.deviceId}`, emptyDraft, snapshot.drafts.find(d => d.id === `draft:${snapshot.deviceId}`), snapshot, refresh);
  const currentLayout = layout.value;
  const appIcon = useAppIcon(currentLayout.appIcon ?? snapshot.layout.value.appIcon);
  const nav = useReorder(currentLayout.nav, order => layout.change(value => ({ ...value, nav: order })), 'navigation', { motion: true, touchHold: true });
  const dock = useReorder(currentLayout.nav, order => layout.change(value => ({ ...value, nav: order })), 'bottom-navigation', { motion: true, touchHold: true, hold: true, axis: 'horizontal' });
  useEffect(() => { if (nav.dragging) setNavMenu(null); }, [nav.dragging]);
  const canOpen = (next: Route, retry: () => void) => { const allowed = next === route || (mayLeaveAssistantDraft() && mayLeaveDirectChat() && mayLeaveRecordDrafts() && mayLeaveAgentDrafts() && mayLeaveHomeDraft() && (route !== 'settings' || mayLeaveSettingsDraft(retry))); if (!allowed && search.shown) search.setShown(false); return allowed; };
  const applyRoute = (next: Route) => { searchRouteGeneration.current++; search.setShown(false); reminderNavigation.current++; preparedReminderReturn.current = undefined; reminderRetry.current = undefined; setRoute(next); setNavMenu(null); };
  const open = (next: Route): boolean => {
    if (search.navigation.view?.open && !mayLeaveRecordDrafts()) { search.setNotice('Keep the current writing before navigating.'); search.setShown(false); return false; }
    if (!canOpen(next, () => open(next))) return false;
    if (next !== 'settings' && setupJournal.value) {
      if (!setupJournal.keep(undefined)) { setSetupError(setupJournal.error); return false; }
      setSetupJourney(undefined);
    }
    setSetupError(''); applyRoute(next); return true;
  };
  const chartNavigation = useTeamChartNavigation(route === 'agents', () => {
    if (route !== 'assistant' || !open('agents')) return false;
    setRecordTarget(null);
    return true;
  }, () => open('assistant'));
  const openSettings = (tab: SettingsTab = 'index', origin: ModuleId | null = null): boolean => {
    if (setupCurrentRoute.current !== route) return false;
    if (!canOpen('settings', () => openSettings(tab, origin))) return false;
    const from = route === 'settings' ? setupJournal.value?.origin : origin ?? route;
    if (from) {
      const target = route === 'settings' && setupJournal.value ? { ...setupJournal.value, section: tab }
        : { format: 1 as const, scope: setupJournal.scope, origin: from, section: tab, token: crypto.randomUUID(),
          ...(from === 'assistant' ? { selection: { id: assistant.selectedId, space: assistant.space } } : {}) };
      if (!setupJournal.keep(target)) { setSetupError(setupJournal.error); return false; }
      if (route !== 'settings') {
        const root = document.querySelector<HTMLElement>('.global-search-origin:not([hidden])');
        setupPosition.current = captureSetupPosition(root, setupWritingFocus.current && root?.contains(setupWritingFocus.current) ? setupWritingFocus.current : document.activeElement instanceof HTMLElement ? document.activeElement : null);
      }
      setSetupJourney(target);
    }
    setSetupError(''); applyRoute('settings'); setSettingsTab(tab); return true;
  };
  const selectSettings = (tab: SettingsTab) => {
    if (setupCurrentRoute.current !== 'settings') return;
    if (setupJournal.value && !setupJournal.keep({ ...setupJournal.value, section: tab })) { setSetupError(setupJournal.error); return; }
    setSetupJourney(setupJournal.value); setSetupError(''); setSettingsTab(tab);
  };
  const returnFromSettings = () => {
    if (setupCurrentRoute.current !== 'settings') return false;
    const target = setupJournal.value;
    if (!target || !setupJournal.matchesSelection(assistant.selectedId, assistant.space)) { setSetupError('The original conversation selection has changed. Its writing and setup return are kept.'); return false; }
    const position = setupPosition.current;
    if (!open(target.origin)) return false;
    requestAnimationFrame(() => {
      if (position) restoreSetupPosition(position);
      else document.querySelector<HTMLElement>('.global-search-origin:not([hidden]) textarea, .global-search-origin:not([hidden]) h1')?.focus({ preventScroll: true });
    });
    return true;
  };
  const exactDirect = (token: string) => directCurrent.current.route === 'assistant' && directNavigation.exact(token)
    && directCurrent.current.snapshot.epoch === directScope.epoch && directCurrent.current.snapshot.deviceId === directScope.deviceId
    && (!directNavigation.value?.conversationId || directCurrent.current.selectedId === directNavigation.value.conversationId);
  const retainDirect = () => mayLeaveAssistantDraft() && mayLeaveDirectChat() && mayLeaveRecordDrafts() && mayLeaveAgentDrafts() && mayLeaveHomeDraft();
  const openAgentChat = (agentId: string, revision: number, origin: 'agents' | 'assistant' = 'agents') => {
    if (directCurrent.current.route !== origin) return false;
    const agent = directCurrent.current.snapshot.records?.agent.find(row => row.id === agentId && row.revision === revision && !row.value.archived);
    if (!agent || !canOpen('assistant', () => openAgentChat(agentId, revision, origin))) return false;
    if (assistantLead(directCurrent.current.snapshot)?.id === agentId) {
      const previous = directNavigation.value;
      const selected = mainChatTarget(assistant.conversations, assistant.selectedId, previous?.previousSelection.id);
      if (previous) {
        const view = directNavigation.prepare(undefined, retainDirect, previous.token);
        if (!view || !assistant.selectRetained(selected, 'chat', view)) {
          setDirectError(directNavigation.error || 'Keep the current draft before opening your Assistant.');
          return false;
        }
      } else if (!retainDirect() || !assistant.select(selected, 'chat')) return false;
      setDirectError(''); setDirectTarget(undefined); setSourceRequest(null); setPreviewRequest(null);
      setSearchQuery(undefined); setSearchPreview(undefined);
      setLeadRequest(crypto.randomUUID());
      applyRoute('assistant');
      return true;
    }
    const target: DirectChatTarget = { format: 1, scope: directScope, recipient: { agentId, agentRevision: revision }, token: crypto.randomUUID(), origin,
      previousSelection: { space: directCurrent.current.space, id: directCurrent.current.selectedId } };
    if (!directNavigation.set(target, retainDirect)) { setDirectError(directNavigation.error); return false; }
    directFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDirectError(''); setDirectTarget(target); applyRoute('assistant'); return true;
  };
  const openDirect = (id: string, token: string) => {
    const target = directNavigation.value, conversation = assistant.conversations.find(row => row.id === id);
    if (!target || !exactDirect(token) || conversation?.directAgent?.recipient.agentId !== target.recipient.agentId) return false;
    const view = directNavigation.prepare({ ...target, conversationId: id }, retainDirect, token);
    if (!view || !assistant.selectDirect(id, view)) { setDirectError(directNavigation.error || 'The previous chat selection and writing are kept. Restore browser storage and try opening the saved chat again.'); return false; }
    setDirectTarget(directNavigation.value); setDirectError(''); return true;
  };
  const closeDirect = (token: string) => {
    const target = directNavigation.value;
    if (!target || !exactDirect(token) || !canOpen(target.origin, () => closeDirect(token))) return false;
    if (target.origin === 'assistant') {
      const view = directNavigation.prepare(undefined, retainDirect, token);
      if (!view || !assistant.selectRetained(target.previousSelection.id, target.previousSelection.space, view)) {
        setDirectError(directNavigation.error || 'The original Assistant conversation is unavailable or its selection cannot be kept. This direct chat remains open.'); return false;
      }
    } else if (!directNavigation.set(undefined, retainDirect, token)) { setDirectError(directNavigation.error); return false; }
    setDirectTarget(undefined); setDirectError(''); applyRoute(target.origin);
    requestAnimationFrame(() => {
      const original = directFocus.current;
      if (original?.isConnected) original.focus();
      else if (target.origin === 'agents') {
        const id = target.recipient.agentId;
        (document.getElementById(`direct-chat-hub-${id}`) ?? document.getElementById(`direct-chat-team-${id}`))?.focus();
      } else {
        document.querySelector<HTMLButtonElement>('.assistant-workspace .recipient-open')?.focus({ preventScroll: true });
      }
    });
    return true;
  };
  const openContent = (id: string) => { if (!open('content')) return; setRecordTarget({ kind: 'content', id, nonce: crypto.randomUUID() }); };
  const assignFromChat = (conversationId: string, brief?: string) => {
    const current = directCurrent.current;
    const chat = assistant.conversations.find(row => row.id === conversationId);
    const recipient = chat?.directAgent?.recipient;
    if (!recipient || chat.archived || chat.deleted || !chat.nativeId || chat.nativeRestorePending || chat.state !== 'ready'
      || (brief !== undefined && (!brief.trim() || brief.length > 20_000))
      || current.route !== 'assistant' || current.selectedId !== conversationId
      || current.snapshot.epoch !== snapshot.epoch || current.snapshot.deviceId !== snapshot.deviceId
      || !current.snapshot.records?.agent.some(row => row.id === recipient.agentId && row.revision === recipient.agentRevision && !row.value.archived)) return false;
    if (!open('agents')) return false;
    setRecordTarget({ kind: 'assignment', id: 'assignment:' + crypto.randomUUID(), nonce: crypto.randomUUID(),
      fromChat: { ...recipient, conversationId, epoch: snapshot.epoch, deviceId: snapshot.deviceId, brief } });
    return true;
  };
  const fromChat = recordTarget?.fromChat;
  const openLibraryAssignment = (id: string, attemptId?: string) => {
    if (route === 'agents' && (!mayLeaveRecordDrafts() || !mayLeaveAgentDrafts())) {
      setHomeNavigationError('Your current writing could not be kept. Restore browser storage before changing assignments.');
      return false;
    }
    if (!open('agents')) return false;
    setRecordTarget({ kind: 'assignment', id, attemptId, nonce: crypto.randomUUID() });
    return true;
  };
  const returnToWorkLibrary = (origin: LibraryWorkOrigin) => {
    if (!canOpen('home', () => returnToWorkLibrary(origin))) return false;
    const target: LibraryTarget = { ...searchScope, nonce: crypto.randomUUID(), restore: origin.view, restoreScrollTop: origin.scrollTop };
    const issue = keepLibraryTarget(target);
    if (issue || !saveLocal('e3:home-view:' + snapshot.deviceId, 'library')) {
      setHomeNavigationError(issue || 'The Library view could not be kept. Your assignment is still open.');
      return false;
    }
    if (!open('home')) return false;
    setLibraryTarget(target);
    return true;
  };
  const openContentSource = (source: ContentOutputSource) => { if (!open('assistant')) return; setSourceRequest({ target: { epoch: snapshot.epoch, conversationId: source.conversationId, nativeId: source.nativeId, messageId: source.messageId, messageHash: source.messageHash, role: 'assistant' }, nonce: crypto.randomUUID() }); };
  const keepHomeDestination = (input?: HomeFeedOpenRequest) => {
    if (!saveLocal(homeDestinationKey, input ?? null)) { setHomeNavigationError('Browser storage is full. Free storage before replacing this saved source reference.'); return false; }
    setHomeNavigationError(''); setHomeDestination(input); return true;
  };
  const openHomeResource = (reference: HomeReference) => { keepHomeDestination({ epoch: snapshot.epoch, reference }); };
  const openHomeDestinationLink = (link: HomeDestinationLink) => {
    if (!mayLeaveAssistantDraft()) return;
    if (link.kind === 'project') setShowProject(link.id);
    else if (link.kind === 'task') {
      const item = snapshot.tasks.find(task => task.id === link.id);
      if (!item) { setHomeNavigationError('This Task is unavailable. Its source reference is kept.'); return; }
      if (!open('tasks')) return; editTask(item);
    } else if (link.kind === 'conversation') {
      if (!assistant.select(link.id) || !open('assistant')) return; setSourceRequest(null); setPreviewRequest(null);
    } else if (link.kind === 'content') {
      if (!open('content')) return; setRecordTarget({ kind: 'content', id: link.id, nonce: crypto.randomUUID() });
    } else if (link.kind === 'assignment') {
      if (!open('agents')) return; setRecordTarget({ kind: 'assignment', id: link.id, attemptId: link.attemptId, nonce: crypto.randomUUID() });
    } else {
      const indexKey = `e3:agent-routines:${snapshot.deviceId}:${snapshot.epoch}:${retainedWindowId}`;
      const viewKey = `e3:agent-view:${snapshot.deviceId}:${retainedWindowId}`;
      if (!saveLocal(indexKey, { ...(readLocal<Record<string, unknown>>(indexKey) ?? { drafts: [] }), selected: link.id }) || !saveLocal(viewKey, { view: 'routines' })) { setHomeNavigationError('Free browser storage before opening this routine. Its occurrence reference is kept.'); return; }
      if (!open('agents')) return;
    }
    keepHomeDestination(undefined);
  };
  const acceptHomeHandoff = async (incoming: HomeAssistantHandoff) => {
    if (route !== 'home' || !mayLeaveHomeDraft() || !mayLeaveAssistantDraft()) throw new Error('Keep the current Assistant writing before opening this source.');
    const value = homeHandoffProject(incoming, snapshot);
    const handoff = { id: value.handoffId ?? value.sourceCaptureId ?? crypto.randomUUID(), epoch: snapshot.epoch, deviceId: snapshot.deviceId, value };
    if (value.space === 'chat') {
      if (draft.conflict || draft.epoch !== snapshot.epoch) throw new Error('Review the kept Chat draft in Assistant before adding this source.');
      if (!draft.change(current => applyHomeHandoff(current, handoff))) throw new Error('Browser storage is full. Keep this window open and retry; the original source and your writing are kept.');
    } else {
      const id = spaceDraftId(snapshot.deviceId, 'work'), key = `e3:journal:${snapshot.deviceId}:${id}:${retainedWindowId}`;
      const next = prepareWorkHandoff(readLocal<HandoffDraftJournal>(key), snapshot.drafts.find(item => item.id === id), snapshot.draftRemovals?.find(item => item.draftId === id)?.revision ?? 0, handoff);
      if (!saveLocal(key, next)) throw new Error('Browser storage is full. This source has not replaced your Work draft. Free storage and retry.');
    }
    if (!assistant.select(null, value.space) || !open('assistant')) throw new Error('The source context is kept in your Assistant draft. Open Assistant to continue.');
    setPreviewRequest(null); setSourceRequest(null);
  };
  const saveGeneralSettings = async (patch: Partial<SharedGeneralSettings>, expected: GeneralSettingsSaveContext) => {
    if (layout.pending) { await layout.flush(); return false; }
    if (expected.epoch !== snapshot.epoch || layout.epoch !== expected.epoch || layout.conflict || expected.revision !== snapshot.layout.revision || layout.revision !== expected.revision) return false;
    for (const field of Object.keys(patch) as (keyof SharedGeneralSettings)[]) {
      if (snapshot.layout.value[field] !== expected.values[field] || currentLayout[field] !== expected.values[field]) return false;
    }
    if (!layout.change(current => ({ ...current, ...patch }))) return false;
    const result = await layout.flush();
    return !!result && Object.entries(patch).every(([field, value]) => result.value[field as keyof Layout] === value);
  };
  useEffect(() => { const media = matchMedia('(prefers-color-scheme: dark)'); const apply = () => { document.documentElement.dataset.theme = currentLayout.theme === 'system' ? media.matches ? 'dark' : 'light' : currentLayout.theme; }; apply(); media.addEventListener('change', apply); return () => media.removeEventListener('change', apply); }, [currentLayout.theme]);
  const [chatTask, setChatTask] = useState<TaskChatSource>();
  const [taskInsertion, setTaskInsertion] = useState<TaskInsertion>();
  useEffect(() => { if (!chatTask) setTaskInsertion(undefined); }, [chatTask]);
  const arrivingTask = useRef<TaskChatSource | undefined>(undefined);
  const askNova = (source: TaskChatSource) => {
    if (route !== 'tasks' || searchVisible || taskWorkspace.state?.active || setupJournal.value ||
        source.epoch !== snapshot.epoch || source.deviceId !== snapshot.deviceId) return;
    if (directTarget && !directTarget.conversationId) {
      setDirectError('Finish choosing an agent in Assistant before asking about a task.');
      return;
    }
    if (!canOpen('assistant', () => {}) || !assistant.select(null, 'chat')) {
      setDirectError('Keep the current writing in Assistant before asking about a task.');
      return;
    }
    setDirectError('');
    arrivingTask.current = source;
    setTaskInsertion(undefined);
    setChatTask(source);
    setPreviewRequest(null);
    setSourceRequest(null);
    setSearchQuery(undefined);
    setSearchPreview(undefined);
    applyRoute('assistant');
  };
  const editTask = (next: Entity<Task>) => mayLeaveHomeDraft() && taskWorkspace.open(next, { route, label: route === 'settings' ? 'Settings' : modules[route].label });
  const reminderScope = { epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId };
  const currentReminderView = () => readReminderView(readLocal(reminderViewKey(reminderScope)), reminderScope);
  const prepareReminderReturn = (origin: ReminderReturn, retry: () => void) => {
    preparedReminderReturn.current = undefined; reminderRetry.current = retry;
    if (!canOpen(origin.from, retry)) return false;
    try { preparedReminderReturn.current = retainReminderReturn(origin, reminderScope, reminderNavigation.current, { read: readLocal, write: saveLocal }); return true; }
    catch (error) { setReminderError(error instanceof Error ? error.message : 'Keep this editor open until the return view can be saved.'); return false; }
  };
  const returnToReminders = (origin: ReminderReturn): boolean => {
    if (!preparedReminderReturnMatches(preparedReminderReturn.current, origin, reminderScope, reminderNavigation.current)) { setReminderError('The return changed. Use the original editor’s Back To Reminders action again.'); return false; }
    reminderRetry.current = undefined; setReminderError(''); applyRoute(origin.from); setRemindersOpen(true); return true;
  };
  const openReminder = async (item: WorkspaceReminder, origin?: ReminderReturn): Promise<boolean> => {
    preparedReminderReturn.current = undefined; reminderRetry.current = undefined;
    const token = ++reminderNavigation.current, next = 'eventId' in item ? 'calendar' : 'tasks';
    try {
      const notice = reminderSourceNotice(snapshot, item); if (notice) throw Error(notice);
      if (origin && !matchingReminderReturn(origin, reminderScope, currentReminderView())) throw Error('Keep the Reminders view before opening its original.');
      if (!canOpen(next, () => { void openReminder(item, origin); })) return false;
      if ('eventId' in item) {
        const { id } = await calendarWindowIdentity();
        if (token !== reminderNavigation.current || origin && !matchingReminderReturn(origin, reminderScope, currentReminderView())) return false;
        keepCalendarTarget(snapshot.deviceId, id, item.eventId, item.originalDate, origin);
      } else {
        const task = snapshot.tasks.find(task => task.id === item.taskId);
        if (!task || !taskWorkspace.open(task, origin ? { route: origin.from, label: 'Reminders', reminders: true, reminderReturn: origin } : { route, label: route === 'settings' ? 'Settings' : modules[route].label })) return false;
      }
      applyRoute(next); setReminderError(''); setRemindersOpen(false); return true;
    } catch (error) { setReminderError(error instanceof Error ? error.message : 'This original could not be opened. The reminder is kept.'); return false; }
  };
  const calendarReminderReturn = currentReminderView().original;
  const notifications = useReminders(snapshot, online && !access?.recovery && !access?.recoveryLocal, refresh, openReminder, appIcon);
  const reminderCount = reminderItems(snapshot).filter(r => ['ready', 'missed', 'unavailable'].includes(r.state)).length;
  const newTask = (defaults?: Partial<Task>) => {
    const frame = taskWorkspace.controller.frame, retained = frame && taskWorkspace.controller.resolve(frame.taskId);
    const legacy = readLocal<Entity<Task>>(`e3:active-task:${snapshot.deviceId}`) ?? readLocal<Entity<Task>>(`e3:kept-task:${snapshot.deviceId}`);
    const kept = resumableNewTask(retained, snapshot, { read: readLocal }) ?? resumableNewTask(legacy, snapshot, { read: readLocal });
    editTask(!defaults && kept ? kept : { id: `task:${crypto.randomUUID()}`, revision: 0, deviceId: snapshot.deviceId, updatedAt: new Date().toISOString(), value: { title: '', notes: '', status: 'open', planned: '', due: '', timezone: snapshot.layout.value.timezone, ...defaults } });
  };
  const changeTaskStatus = (item: Entity<Task>, status: Task['status']) => { void taskActions.run([{ task: item, value: { ...item.value, status } }], status === 'done' ? 'Task completed' : 'Task updated'); };
  const searchScope = search.navigation.scope;
  const keepLibraryTarget = (target: LibraryTarget, library?: typeof search.library) =>
    admitLibraryTarget(searchScope, library ?? { epoch: snapshot.epoch, items: [], collections: [] }, target, { read: readNavigationLocal, write: saveLocal });
  const searchVisible = search.shown && !taskWorkspace.state?.active;
  const renderRoute = (page: Route) => route === page && !searchVisible || route === 'settings' && setupJourney?.origin === page || !!search.view?.open && searchMountedRoutes.includes(page);
  const coverWithSearch = () => { if (!searchVisible) setSearchMountedRoutes(current => [...new Set([...current, route])]); search.setShown(true); };
  const exactSearch = (token: string) => !!searchActions.current && search.navigation.view?.open && search.navigation.view.token === token;
  const retainSearchOwners = () => {
    if (mayLeaveAssistantDraft() && mayLeaveDirectChat() && mayLeaveRecordDrafts() && mayLeaveAgentDrafts() && mayLeaveHomeDraft()) return true;
    search.setNotice('Your current writing could not be kept yet. Finish any upload or free browser storage before leaving.'); search.setShown(false); return false;
  };
  const beginSearch = () => {
    if (!retainSearchOwners()) return;
    const origin: SearchOrigin = { route, label: route === 'settings' ? 'Settings' : modules[route].label, ...(route === 'settings' ? { settingsTab } : {}) };
    const kind = route === 'contacts' ? 'contact' : route === 'content' ? 'content' : route === 'agents' ? (readLocal<{ view: string }>(`e3:agent-view:${snapshot.deviceId}:${retainedWindowId}`)?.view === 'assignment' ? 'assignment' : 'agent') : undefined;
    if (kind) {
      const raw = readNavigationLocal(recordIndexKey(snapshot.deviceId, kind, retainedWindowId)), index = readRecordIndex(raw);
      if (raw !== undefined && !index) { search.setNotice('The original selection could not be read. Keep this window open; its data is preserved.'); return; }
      origin.record = { kind, selected: index?.selected ?? null, editing: index?.editing };
    }
    if (route === 'home') {
      const raw = readNavigationLocal(libraryViewKey(searchScope)), view = raw === undefined ? defaultLibraryView() : libraryView(raw);
      if (!view) { search.setNotice('The original Library view could not be read. Its data is preserved.'); return; }
      origin.library = view;
    }
    searchOriginFocus.current = document.activeElement as HTMLElement | null;
    if (search.begin(origin)) { searchRouteGeneration.current++; if (!searchVisible) setSearchMountedRoutes(current => [...new Set([...current, route])]); }
  };
  const sourceCurrent = (target: SearchTarget) => search.rows.find(row => sameSearchTarget(row.target, target));
  const selectedSearchTarget = (target: SearchTarget) => !!search.navigation.view?.selected && sameSearchTarget(search.navigation.view.selected, target);
  const searchRoute = (target: SearchTarget): Route => target.kind === 'task' ? 'tasks' : ['draft', 'local-draft'].includes(target.kind) ? 'assistant'
    : target.kind === 'contact' ? 'contacts' : target.kind === 'content' ? 'content' : target.kind === 'profile' ? 'profile'
    : ['agent', 'assignment'].includes(target.kind) ? 'agents' : ['collection', 'note', 'link'].includes(target.kind) ? 'home' : route;
  const openSearchTarget = (target: SearchTarget, token: string) => {
    if (!exactSearch(token) || !selectedSearchTarget(target) || !sourceCurrent(target) || !search.retain() || !retainSearchOwners()) return;
    const next = searchRoute(target), retry = () => searchActions.current?.open(target, token);
    if (!canOpen(next, retry)) { search.setShown(false); return; }
    if (!exactSearch(token) || !selectedSearchTarget(target) || !sourceCurrent(target)) { search.setNotice('This source changed while you were navigating. Review it in Search.'); return; }
    if (target.kind === 'task') {
      const task = snapshot.tasks.find(item => item.id === target.id && item.revision === target.revision);
      if (!task || !taskWorkspace.open(task, { route: search.navigation.view!.origin.route, label: 'Search', searchReturn: searchReturn(search.navigation.view!) })) { search.setNotice('The Task could not open. Your Search and original editor are kept.'); return; }
    } else if (['contact', 'content', 'agent', 'assignment', 'profile'].includes(target.kind)) {
      const request: RecordTarget = { kind: target.kind as RecordTarget['kind'], id: target.id, nonce: crypto.randomUUID(), admitted: { ...searchScope, revision: target.revision } };
      const problem = admitRecordTarget(snapshot, retainedWindowId, request, { read: readNavigationLocal, write: saveLocal });
      if (problem) { search.setNotice(problem); return; } setRecordTarget(request);
    } else if (['collection', 'note', 'link'].includes(target.kind)) {
      if (!search.library || search.libraryStatus !== 'ready') { search.setNotice('Refresh Library before opening this exact source.'); return; }
      const request: LibraryTarget = { ...searchScope, nonce: crypto.randomUUID(), target };
      const problem = keepLibraryTarget(request, search.library);
      if (problem) { search.setNotice(problem); return; } setLibraryTarget(request);
    } else if (target.kind === 'project') setShowProject(target.id);
    else if (target.kind === 'draft') setSearchPreview({ id: target.id, revision: target.revision, nonce: crypto.randomUUID(), epoch: snapshot.epoch, standalone: !searchMountedRoutes.includes('assistant') });
    else if (target.kind === 'local-draft' && route !== 'assistant' && !searchMountedRoutes.includes('assistant')) { search.setNotice('That current Assistant editor is no longer open. Its original journal remains kept.'); return; }
    applyRoute(next); search.setNotice('');
  };
  const prepareSearchReturn = (reference: SearchReturn, retry: () => void) => {
    if (!matchesSearchReturn(search.navigation.view, reference, searchScope) || !retainSearchOwners()) return false;
    const origin = search.navigation.view!.origin.route;
    if (!canOpen(origin, retry)) { search.setShown(false); return false; }
    const kept = search.navigation.prepareReturn(reference); search.changed(); return kept;
  };
  const returnSearch = (reference: SearchReturn) => {
    if (!prepareSearchReturn(reference, () => searchActions.current?.back(reference))) return false;
    coverWithSearch(); search.setNotice(''); return true;
  };
  const closeSearch = (token: string) => {
    if (!exactSearch(token) || !retainSearchOwners()) return;
    const origin = search.navigation.view!.origin;
    if (!canOpen(origin.route, () => searchActions.current?.close(token))) { search.setShown(false); return; }
    if (!exactSearch(token)) return;
    let preparedRecord: RecordTarget | undefined, preparedLibrary: LibraryTarget | undefined;
    if (origin.record) {
      const request: RecordTarget = { kind: origin.record.kind, id: origin.record.selected ?? '', nonce: crypto.randomUUID(), admitted: { ...searchScope, revision: 0, restore: origin.record } };
      const problem = admitRecordTarget(snapshot, retainedWindowId, request, { read: readNavigationLocal, write: saveLocal });
      if (problem) { search.setNotice(problem); return; } preparedRecord = request;
    }
    if (origin.library) {
      const request: LibraryTarget = { ...searchScope, nonce: crypto.randomUUID(), restore: origin.library };
      const problem = keepLibraryTarget(request, search.library);
      if (problem) { search.setNotice(problem); return; } preparedLibrary = request;
    }
    if (!search.close()) return;
    if (preparedRecord) setRecordTarget(preparedRecord);
    setLibraryTarget(preparedLibrary);
    setSearchMountedRoutes([]); applyRoute(origin.route); if (origin.settingsTab) setSettingsTab(origin.settingsTab as SettingsTab);
    requestAnimationFrame(() => (searchOriginFocus.current?.isConnected && searchOriginFocus.current.getClientRects().length ? searchOriginFocus.current : searchTrigger.current)?.focus());
  };
  const queryFromSearch = async (destination: 'assistant' | 'inbox', token: string, captured = search.navigation.view?.query) => {
    if (captured !== search.navigation.view?.query) return;
    if (!exactSearch(token) || !search.retain() || !retainSearchOwners()) return;
    const retry = () => searchActions.current?.query(destination, token, captured);
    if (!canOpen(destination, retry)) { search.setShown(false); return; }
    const generation = searchRouteGeneration.current;
    const identity = destination === 'inbox' ? await calendarWindowIdentity() : undefined;
    if (!exactSearch(token) || generation !== searchRouteGeneration.current || captured !== search.navigation.view?.query || !retainSearchOwners() || !canOpen(destination, retry)) return;
    const query: SearchQueryRequest | InboxSearchRequest = { ...searchReturn(search.navigation.view!), nonce: crypto.randomUUID(), query: captured!, ...(identity ? { inboxWindowId: identity.id } : {}) };
    if (!saveLocal(`e3:search-query:${snapshot.epoch}:${snapshot.deviceId}:${retainedWindowId}:${destination}`, query)) { search.setNotice('The query could not be kept. Your current account and writing remain open.'); return; }
    if (identity) { const problem = admitInboxSearch(searchScope, query as InboxSearchRequest, { read: readNavigationLocal, write: saveLocal }); if (problem) { search.setNotice(problem); return; } }
    setSearchQuery({ destination, request: query }); if (destination === 'assistant') setSearchPreview(undefined); applyRoute(destination);
  };
  searchActions.current = { open: openSearchTarget, close: closeSearch, query: queryFromSearch, back: returnSearch };
  const latestBeginSearch = useRef(beginSearch); latestBeginSearch.current = beginSearch;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k'
        || document.querySelector('dialog[open], [role="menu"]') || (event.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"]')) return;
      event.preventDefault(); latestBeginSearch.current();
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  const savedSearchDraft = searchPreview?.epoch === snapshot.epoch ? snapshot.drafts.find(item => item.id === searchPreview.id && item.revision === searchPreview.revision && !snapshot.draftRemovals?.some(row => row.draftId === item.id && row.revision >= item.revision)) : undefined;
  const focusNavigation = (id?: Route) => {
    const rail = document.querySelector('#main-navigation:not([hidden])');
    const label = id && (id === 'settings' ? 'Settings' : modules[id].label);
    const target = rail?.querySelector<HTMLButtonElement>(label ? `button[aria-label="${label}"]` : 'button[aria-current="page"]');
    (target ?? navigationToggle.current)?.focus();
  };
  const destinations = currentLayout.nav.map(id => ({ id, label: modules[id].label, icon: modules[id].icon }));
  const openDestination = (next: ModuleId | 'settings') => next === 'settings' ? openSettings() : open(next);
  const title = searchVisible ? 'Search' : route === 'settings' ? 'Settings' : modules[route].label;
  return <div className={`app-shell${taskWorkspace.state?.active ? ' task-details-open' : ''}`}><header className="topbar"><div className="topbar-leading">
      <button type="button" className="skip-to-section" onClick={() => document.getElementById('nova-workspace')?.focus({ preventScroll: true })}>Skip To {title}</button>
      <button className="brand" aria-label="Nova Dream Home" onClick={() => open('home')}><NovaAppMark choice={appIcon}/></button><button ref={navigationToggle} className="icon-button navigation-toggle" aria-label={navigationVisible ? "Hide main navigation" : "Show main navigation"} title={navigationVisible ? "Hide main navigation" : "Show main navigation"} aria-expanded={navigationVisible} aria-controls="main-navigation" onClick={toggleNavigation}><Menu size={20}/></button><div className="breadcrumb">
      <button className="section-switch" aria-label={title + ' · Switch Section'} aria-haspopup="dialog" aria-expanded={switching} onClick={() => setSwitching(true)}>
        <SectionMark/><strong>{title}</strong><ChevronDown size={16}/>
      </button>
    </div></div><div className="topbar-actions"><button className="icon-button reminder-bell" aria-label={`Reminders${reminderCount ? ` · ${reminderCount} waiting` : ''}`} title="Reminders" onClick={() => setRemindersOpen(true)}><Bell size={20}/>{reminderCount > 0 && <span className="reminder-dot"/>}</button><button ref={searchTrigger} className={`icon-button${searchVisible ? ' active' : ''}`} aria-label="Search saved work" aria-pressed={searchVisible} title="Search saved work (Ctrl or Command K)" onClick={beginSearch}><Search size={20}/></button><button className="icon-button" aria-label="Toggle color theme" title="Toggle color theme" onClick={() => layout.change(value => ({ ...value, theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }))}>{document.documentElement.dataset.theme === 'dark' ? <Sun size={20}/> : <Moon size={20}/>}</button></div></header>
    <NavigationRail modules={modules} nav={nav} current={searchVisible ? null : route}
      visible={navigationVisible} close={closeNavigation} open={openDestination}
      menu={navMenu} setMenu={setNavMenu} updateAvailable={!!snapshot.softwareUpdate}/>
    <AssistantPeople.Provider value={snapshot}>
    <TeamChartNavigation.Provider value={{ ...chartNavigation, addProjectTask: projectId => { if (mayLeaveAssistantDraft()) newTask({ projectId }); }, openTask: item => { if (mayLeaveAssistantDraft()) editTask(item); }, evidence: { memory: assistant.memory, conversations: assistant.conversations, operations: assistant.operations } }}>
    <LibraryWorkRoutes.Provider value={{ openWork: openLibraryAssignment, openDraft: openLibraryAssignment, openLibrary: returnToWorkLibrary }}><div className="workspace" id="nova-workspace" role="region" aria-label={title} tabIndex={-1} data-route={searchVisible ? 'search' : route}>
      {!searchVisible && search.view?.open && !taskWorkspace.state?.active && <div className="global-search-return"><span>Search is kept</span><button onClick={() => returnSearch(searchReturn(search.view!))}>Back To Search</button></div>}
      {!searchVisible && (search.notice || search.error) && <div className="notice warning" role="alert">{search.notice || search.error}</div>}
      {access?.recoveryLocal && <div className="notice" role="status">Recovered workspace · Local editing is enabled. Accounts, Assistant and routines remain paused until their recovery is verified.</div>}{access?.recovery && <div className="notice" role="status">Recovered workspace · Review only. Changes, notifications and connected services are paused. Your original workspace is separate.</div>}{updateRequired ? <AppUpdate/> : frontendUpdate && <FrontendUpdate onLater={dismissFrontendUpdate}/>}{!online && !updateRequired && <div className="connection-banner" role="status"><CloudOff size={18}/><span>{error}</span><button onClick={() => void reconnect()}>Reconnect</button></div>}
      {layout.conflict && <Conflict name="Layout" message={layout.conflict.message} current={layout.conflict.current ? JSON.stringify(layout.conflict.current.value, null, 2) : undefined} reapply={layout.reapply} discard={layout.discard}/>}
      {layout.dirty && !layout.conflict && <div className="layout-status" role="status">{layout.status}<button className="text-button" onClick={() => void layout.flush()}>Retry</button></div>}
      <FeedbackSession deviceId={snapshot.deviceId} voice={voice}/>
      <TaskFeedback actions={taskActions} credit={taskCredit}/>
      {setupError && <div className="notice warning" role="alert">{setupError}</div>}
      {renderRoute('home') && <div className="global-search-origin" hidden={searchVisible || route !== 'home'}><RenderingFallback fallback={<main className="page-scroll"><Empty title="Home could not load" action={<button onClick={() => location.reload()}>Reload Home</button>}>Your kept writing and original saves remain on this device.</Empty></main>}><Suspense fallback={<ModuleLoading module="Home"/>}><Home active={!searchVisible && route === 'home'} openLibraryAssignment={openLibraryAssignment} taskActions={taskActions} libraryTarget={libraryTarget} clearLibraryTarget={() => setLibraryTarget(undefined)} onAssistantHandoff={acceptHomeHandoff} openResource={openHomeResource} snapshot={snapshot} open={open} openDraft={id => { const item = snapshot.drafts.find(draft => draft.id === id); if (!item || !mayLeaveAssistantDraft()) return; assistant.select(item.deviceId === snapshot.deviceId ? item.value.conversationId ?? null : null, assistantSpace(item.value)); if (open('assistant')) setPreviewRequest({ id: item.id, nonce: crypto.randomUUID() }); }} editTask={editTask}/></Suspense></RenderingFallback></div>}
      {directError && <div className="notice" role="alert">{directError}<button onClick={() => setDirectError('')}>Dismiss</button></div>}
      {route === 'agents' && !searchVisible && fromChat && fromChat.epoch === snapshot.epoch && fromChat.deviceId === snapshot.deviceId && fromChat.conversationId === assistant.selectedId &&
        <div className="connection-banner"><span>{fromChat.brief ? 'Only your chosen text was included.' : 'Chat messages and drafts stay separate.'}</span>
          <button onClick={() => {
            const current = directCurrent.current;
            if (current.route === 'agents' && current.selectedId === fromChat.conversationId && current.snapshot.epoch === fromChat.epoch && current.snapshot.deviceId === fromChat.deviceId && open('assistant')) setRecordTarget(null);
          }}>Back to Chat</button>
        </div>}
      {route === 'assistant' && directTarget && !directTarget.conversationId && <Suspense fallback={<ModuleLoading module="Assistant"/>}><DirectAgentChooser key={directTarget.token} target={directTarget} snapshot={snapshot} controller={assistant} current={() => exactDirect(directTarget.token)} open={conversation => openDirect(conversation.id, directTarget.token)} close={() => { closeDirect(directTarget.token); }}/></Suspense>}
      {renderRoute('assistant') && <div className="global-search-origin" hidden={searchVisible || route !== 'assistant'} inert={searchVisible || route !== 'assistant'} onFocusCapture={event => { const node = event.target; if (node instanceof HTMLElement && ['TEXTAREA', 'INPUT'].includes(node.tagName)) setupWritingFocus.current = node; }}><Suspense fallback={<ModuleLoading module="Assistant"/>}>{searchPreview?.standalone ? <main className="page-scroll search-saved-draft" aria-label="Saved Assistant Draft">{savedSearchDraft ? <SavedDraftArticle draft={savedSearchDraft}/> : <Empty title="This saved draft changed or is unavailable.">Its exact Search reference is kept.</Empty>}<p className="metadata">This is the host-saved original. Opening the Assistant workspace keeps its current conversation and draft separately.</p><button onClick={() => { if (retainSearchOwners()) setSearchPreview(undefined); }}>Open Assistant Workspace</button></main> : <Assistant leadRequest={leadRequest} handledLead={token => setLeadRequest(value => value === token ? undefined : value)} taskSource={chatTask} taskInsertion={taskInsertion} setTaskInsertion={setTaskInsertion} taskLinkError={setDirectError} claimTask={source => {
          if (arrivingTask.current !== source) return false;
          arrivingTask.current = undefined;
          return true;
        }} clearTaskSource={source => setChatTask(current => current === source ? undefined : current)}
        openSourceTask={task => mayLeaveAssistantDraft() && editTask(task)} assignFromChat={assignFromChat} openAgentChat={(id, revision) => openAgentChat(id, revision, 'assistant')} directBack={directTarget?.conversationId === assistant.selectedId ? () => closeDirect(directTarget.token) : undefined} onSearchDraft={search.publishDraft} searchPreview={searchPreview} searchRequest={searchQuery?.destination === 'assistant' ? searchQuery.request : undefined} onOpenApp={destination => destination.module === 'settings' ? openSettings(destination.settingsTab ?? 'index', 'assistant') : open(destination.module)} appIcon={appIcon} contentActions={{ snapshot, refresh, openContent }} sourceRequest={sourceRequest} controller={assistant} voice={voice} key={previewRequest?.nonce ?? "working"} initialPreview={previewRequest && ![spaceDraftId(snapshot.deviceId, 'chat'), spaceDraftId(snapshot.deviceId, 'work')].includes(previewRequest.id) ? snapshot.drafts.find(item => item.id === previewRequest.id) : undefined} snapshot={snapshot} legacyJournal={draft} refreshWorkspace={refresh} openSettings={tab => openSettings(tab ?? 'assistant', 'assistant')} newProject={() => setShowProject('new')} editProject={id => setShowProject(id)}/>}</Suspense></div>}
      {renderRoute('calendar') && <div className="global-search-origin" hidden={searchVisible || route !== 'calendar'}><RenderingFallback fallback={<main className="page-scroll"><Empty title="Calendar could not load" action={<button onClick={() => location.reload()}>Reload Calendar</button>}>Your saved events and kept writing remain available on this device.</Empty></main>}><Suspense fallback={<ModuleLoading module="Calendar"/>}><Calendar reminderReturn={calendarReminderReturn?.kind === 'calendar' ? calendarReminderReturn : undefined} canReturnToReminders={prepareReminderReturn} returnToReminders={returnToReminders} refresh={refresh} editRoutine={id => { setRoutineTarget({ id, nonce: crypto.randomUUID() }); open('tasks'); }} snapshot={snapshot} online={online} editTask={editTask} openSettings={() => openSettings('accounts', 'calendar')} openInbox={() => open('inbox')} openContent={openContent}/></Suspense></RenderingFallback></div>}
      {renderRoute('inbox') && <div className="global-search-origin" hidden={searchVisible || route !== 'inbox'}><RenderingFallback fallback={<main className="page-scroll"><Empty title="Inbox could not load" action={<button onClick={() => location.reload()}>Reload Inbox</button>}>Your kept writing remains on this device.</Empty></main>}><Suspense fallback={<ModuleLoading module="Inbox"/>}><MailInbox searchRequest={searchQuery?.destination === 'inbox' ? searchQuery.request as InboxSearchRequest : undefined} prepare={online && !access?.recoveryLocal && !access?.recovery} refresh={refresh} openContact={id => { setRecordTarget({ kind: 'contact', id, nonce: crypto.randomUUID() }); open('contacts'); }} snapshot={snapshot} openSettings={() => openSettings('accounts', 'inbox')} openCalendar={() => open('calendar')}/></Suspense></RenderingFallback></div>}
      {renderRoute('tasks') && <div className="global-search-origin" hidden={searchVisible || route !== 'tasks'}><Suspense fallback={<ModuleLoading module="Tasks"/>}><Tasks askNova={askNova} openCalendar={() => open('calendar')} routineTarget={routineTarget} clearRoutineTarget={() => setRoutineTarget(null)} snapshot={snapshot} newTask={newTask} editTask={editTask} changeStatus={changeTaskStatus} actions={taskActions} refresh={refresh}/></Suspense></div>}
      {renderRoute('settings') && <div className="global-search-origin" hidden={searchVisible || route !== 'settings'}><Suspense fallback={<ModuleLoading module="Settings"/>}><SettingsPage key={`${snapshot.epoch}:${snapshot.deviceId}`} appIcon={appIcon} selected={settingsTab} select={selectSettings} draft={settingsDraft} catalog={assistant} snapshot={snapshot} online={online} access={access} openAssistant={() => { if (connectionOrigin === 'assistant') returnFromSettings(); else open('assistant'); }} returnTo={connectionOrigin ? { label: modules[connectionOrigin].label, open: returnFromSettings } : undefined} general={<>{layout.pending && <div className="notice warning" role="status"><span>The original layout save is awaiting confirmation.</span><button disabled={layout.saving} onClick={() => void layout.flush()}>Reconcile Save</button></div>}<GeneralSettings reveal={() => setSettingsTab('general')} onDraftState={setSettingsDraft} currentLayout={currentLayout} appIcon={appIcon} snapshot={snapshot} online={online} pending={layout.saving || !!layout.pending} status={layout.status} error={layout.conflict?.message} saveShared={saveGeneralSettings} resetNavigation={() => { setUndoLayout(captureLayoutReset(currentLayout, 'navigation')); layout.change(value => ({ ...value, nav: [...moduleIds] })); }} hasUndoReset={!!undoLayout} undoReset={() => { if (!undoLayout) return; layout.change(value => undoLayoutReset(value, undoLayout)); setUndoLayout(null); }}/></>}/></Suspense></div>}
      {(['contacts', 'content', 'agents', 'profile'] as const).map(page => renderRoute(page) && <div key={page} className="global-search-origin" hidden={searchVisible || route !== page}><RenderingFallback fallback={<main className="page-scroll"><Empty title="This module could not load" action={<button onClick={() => location.reload()}>Reload workspace</button>}>Your saved records and kept writing remain available.</Empty></main>}><Suspense fallback={<ModuleLoading module={modules[page].label}/>}>{page === 'contacts' ? <Contacts openSettings={() => openSettings('accounts', 'contacts')} key={`${snapshot.epoch}:${snapshot.deviceId}`} snapshot={snapshot} refresh={refresh} editTask={editTask} target={recordTarget} openEmail={openEmail} openCalendar={() => open('calendar')}/> : <RecordsPage announced={taskCredit.announced} openAgentChat={(id, revision) => openAgentChat(id, revision)} openAssistantSettings={() => openSettings('assistant', page)} openWork={id=>{assistant.select(id,'work');open('assistant');}} openEmail={openEmail} outputs={assistant.outputs} openContent={openContent} openSource={openContentSource} page={page} snapshot={snapshot} refresh={refresh} editTask={editTask} target={recordTarget}/>}</Suspense></RenderingFallback></div>)}
      {hasCall && !searchVisible && route !== 'assistant' &&
      <Suspense fallback={<button className="voice-floating" onClick={() => void voice.end()}>End Voice Call</button>}>
        <VoicePanel conversations={assistant.conversations} epoch={snapshot.epoch} appIcon={appIcon} floating controller={voice} openConversation={id => assistant.select(id) && open('assistant')}/>
      </Suspense>}
      {searchVisible && <SearchWorkspace search={search} snapshot={snapshot} open={target => openSearchTarget(target, search.view!.token)} close={() => closeSearch(search.view!.token)} queryIn={destination => queryFromSearch(destination, search.view!.token)}/>}
    </div></LibraryWorkRoutes.Provider>
    </TeamChartNavigation.Provider>
    </AssistantPeople.Provider>
    <BottomNavigation reorder={dock} items={destinations} route={searchVisible ? null : route}
      open={openDestination} updateAvailable={!!snapshot.softwareUpdate} returnToWideNavigation={focusNavigation}/>
    <span className="sr-only" role="status">{nav.announcement}</span>
    <span className="sr-only" role="status">{dock.announcement}</span>
    {switching && <SectionSwitcher items={destinations} current={searchVisible ? null : route}
      open={openDestination} close={() => setSwitching(false)} move={nav.move}
      announcement={nav.announcement} updateAvailable={!!snapshot.softwareUpdate}/>}

    {homeNavigationError && !homeDestination && <Dialog title="Open Saved Source" close={() => setHomeNavigationError('')}><p role="alert">{homeNavigationError}</p></Dialog>}
    {homeDestination && <RenderingFallback fallback={<Dialog title="Saved Source" close={() => { keepHomeDestination(undefined); }}><Empty title="Source Could Not Load"><span role="alert">This preview could not load. Your saved source has not been changed.</span></Empty>{homeNavigationError && <p role="alert">{homeNavigationError}</p>}</Dialog>}><Suspense fallback={<Dialog title="Saved Source" close={() => { keepHomeDestination(undefined); }}><p role="status">Opening Saved Source…</p>{homeNavigationError && <p role="alert">{homeNavigationError}</p>}</Dialog>}><HomeDestination input={homeDestination} navigationError={homeNavigationError} discuss={acceptHomeHandoff} close={() => { keepHomeDestination(undefined); }} open={openHomeDestinationLink}/></Suspense></RenderingFallback>}
    {reminderError && <Dialog title="Reminder Original" close={() => { reminderRetry.current = undefined; setReminderError(''); }}><p role="alert">{reminderError}</p>{reminderRetry.current && <button onClick={() => reminderRetry.current?.()}>Back To Reminders</button>}</Dialog>}
    {remindersOpen && <RenderingFallback fallback={<Dialog title="Reminders" close={() => setRemindersOpen(false)}><p role="alert">Couldn’t load reminders. Close and try again.</p></Dialog>}>
      <Suspense fallback={<Dialog title="Reminders" close={() => setRemindersOpen(false)}><ModuleLoading module="Reminders"/></Dialog>}>
        <Reminders snapshot={snapshot} notifications={notifications} refresh={refresh} close={() => setRemindersOpen(false)} openReminder={openReminder} originRoute={route} actions={reminderActions}/>
      </Suspense>
    </RenderingFallback>}
    <TaskWorkspace workspace={taskWorkspace} snapshot={snapshot} refresh={refresh}
      canClose={(origin, retry) => origin.searchReturn ? prepareSearchReturn(origin.searchReturn, retry) : !origin.reminderReturn || prepareReminderReturn(origin.reminderReturn, retry)}
      closed={origin => { if (origin.searchReturn) { if (matchesSearchReturn(search.navigation.view, origin.searchReturn, searchScope)) coverWithSearch(); } else if (origin.reminderReturn) returnToReminders(origin.reminderReturn); else if (open(origin.route) && origin.reminders) setRemindersOpen(true); }}
      openOrigin={(origin: RecordOrigin) => { setRecordTarget({ kind: origin.kind, id: origin.id, nonce: crypto.randomUUID() }); open(origin.kind === 'contact' ? 'contacts' : origin.kind === 'content' ? 'content' : 'agents'); }}/>

    {showProject && <Suspense fallback={null}><ProjectEditor key={showProject} space={assistant.space} snapshot={snapshot} projectId={showProject === 'new' ? undefined : showProject} refresh={refresh} close={() => setShowProject(undefined)} saved={() => setShowProject(undefined)}/></Suspense>}

  </div>;
}
