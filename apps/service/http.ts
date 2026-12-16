import { replyCursor } from './assistant-reply.js';
import { ServiceDrain, ServiceDrainPendingError } from './service-drain.js';
import {createFeedSemanticService} from './feed-semantic-service.js';
import {isFeedSemanticPassivePost,feedSemanticPhoneRouteAllowed} from './feed-semantic-http.js';
import { SetupRequests } from './setup-requests.js';
import { ConversationCleanup } from './conversation-cleanup.js';
import { DirectAgentOwner } from './direct-agent-owner.js';
import { SpeechGatewayControl } from './speech-control.js';
import { SpeechPlayback } from './read-aloud.js';
import { TeamWorkService } from './team-work.js';
import { HomeWeatherService } from './home-weather.js';
import {IdeaPursuits} from './idea-pursuits.js';
import { HomeLibrary } from './home-library.js';
import { ProfileStudio } from './profile-studio.js';
import { ProfileWeek, profileReadQuery } from './profile-week.js';
import { ProfileWeekNotes } from './profile-week-note.js';
import { AssistantGroups, groupReadQuery } from './assistant-groups.js';
import { AssistantGroupPreparations, groupPreparationQuery } from './assistant-group-turns.js';
import { AssistantGroupExecutions, groupExecutionQuery } from './assistant-group-execution.js';
import { GroupExecutionOwner } from './group-execution-owner.js';
import { HomeFeed } from './home-feed.js';
import { NewsFeed } from './news-feed.js';
import { HostBrowser } from './host-browser.js';
import { browserInputSchema } from '../../packages/domain/host-browser.js';
import { GitHubConnection } from './github.js';
import { WorkRepositories } from './work-repositories.js';
import { githubName } from '../../packages/domain/work-repositories.js';
import type { RecoveryHost } from './workspace-host.js';
import { FrontendDelivery, frontendHtml, type FrontendDeliveryOptions, type FrontendIdentity } from './frontend-delivery.js';
import { UploadTransfers } from './upload-transfers.js';
import { AssistantObservations } from './assistant-observations.js';
import { WorkspaceBackups } from './workspace-backups.js';
import { importMaxBytes } from '../../packages/domain/workspace-import.js';
import { ManagedNativeBackup, type NativeBackup } from './native-backup.js';
import { ModuleActions } from './module-actions.js';
import { SourceReader } from './source-reader.js';
import { CompanionDownloads } from './companion-downloads.js';
import { Companions } from './companions.js';
import { ContactDirectory } from './contact-directory.js';
import { AddressBooks } from './address-books.js';
import { ContactCrm } from './contact-crm.js';
import { uploadContactPhoto } from './contact-photo.js';
import { SubtaskSuggestions } from './subtask-suggestions.js';
import { WorkspaceKeys, type KeyProtector } from './workspace-keys.js';
import { authorizePrivateWeb, validatePrivateWeb, type PrivateWebOptions } from './private-web.js';
import { PhoneAccess } from './phone-access.js';
import { PhoneHost } from './phone-host.js';
import { phoneRouteAllowed } from './phone-policy.js';
import type { PhoneTransport } from './phone-transport.js';
import { AssistantQuestions } from './questions.js';
import { AssistantApprovals } from './approvals.js';
import { SessionSettingsControl, type AccessTransport } from './full-access.js';
import { DictationService } from './dictation.js';
import { CalendarWriteService } from './calendar-write.js';
import { CalendarGroups } from './calendar-groups.js';
import {MailFiles} from './mail-files.js';
import { MailDeliveryService } from './mail-delivery.js';
import { ReplyLinks } from './reply-links.js';
import { MailTriageService } from './mail-triage.js';
import { MailService } from './mail.js';
import { MailImages, type EmailImageLoader } from './mail-images.js';
import { MailContacts } from './mail-contacts.js';
import { MailIndexService } from './mail-index.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { ZodError } from 'zod';
import { Fault, Store } from './store.js';
import { imagePreviewType } from './image-preview.js';
import { Gateway, type AssistantTransport } from './gateway.js';
import { AssistantService } from './assistant.js';
import { AssignmentService } from './assignments.js';
import { WorkSourceService } from './work-sources.js';
import { AgentRoutines } from './agent-routines.js';
import { AgentActivity } from './agent-activity.js';
import { HubMeetings } from './hub-meetings.js';
import { ContentWorkspace } from './content-workspace.js';
import { exportContentPackage } from './content-package.js';
import { AgentHub } from './agent-hub.js';
import { readTeamRoles, saveTeamRoles } from './team-roles.js';
import { AgentSkills } from './agent-skills.js';
import { SkillWorkshop } from './skill-workshop.js';
import { SkillManagement, type SkillManagementTransport } from './skill-management.js';
import { HostSchedules, type ScheduleManager } from './host-schedules.js';
import { connectionSchema, assistantRequestSchema } from '../../packages/domain/assistant.js';
import { z } from 'zod';
import { ManagedRuntime } from './runtime.js';
import { agentServiceInfo } from '../../packages/domain/agent-service.js';
import { SoftwareUpdates, updateHeartbeatBlockers } from './software-updates.js';
import { UpdateHostClient, type UpdateHostView } from './update-host-client.js';
import { updateMaintenanceBlockers } from './update-maintenance.js';
import { NativeUpdateLease } from './update-native-idle.js';
import { ChatGptSignIn } from './sign-in.js';
import { ChatGptAccount } from './chatgpt-account.js';
import { ChatGptAccountControl } from './account-control.js';
import { AssistantUsage } from './usage.js';
import { VoiceSetup } from './voice.js';
import { VoiceCalls } from './voice-calls.js';
import { Accounts } from './accounts.js';
import { WorkspaceRecovery } from './workspace-recovery.js';
import { withRetainedNative } from './retained-native.js';
import { recoveryResumeSchema } from '../../packages/domain/workspace-backup.js';
import { CalendarService } from './calendar.js';
import { ProviderError, type Providers } from './providers.js';

const LIMIT = 12 * 1024 * 1024;
async function body(request: IncomingMessage, maximumBytes = LIMIT, source: AsyncIterable<Buffer> = request): Promise<any> {
  if (request.headers['content-type'] !== 'application/json') throw new Fault(415, 'content_type', 'Use JSON for this operation.');
  let size = 0; const chunks: Buffer[] = [];
  for await (const part of source) { size += part.length; if (size > maximumBytes) throw new Fault(413, 'too_large', 'This request is too large.'); chunks.push(part); }
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw new Fault(400, 'invalid_json', 'The request was incomplete.'); }
}
const tokenFrom = (request: IncomingMessage, name: string) => request.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith(`${name}=`))?.slice(name.length + 1);
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json; charset=utf-8' };

const recoveredLocalRoutes = new Set([
  '/api/transfers/start', '/api/transfers/piece', '/api/home/ideas/receipt',
  '/api/session', '/api/commands', '/api/attachments', '/api/contacts/photo',
  '/api/profile/quests', '/api/profile/studio', '/api/profile/week/note', '/api/content/workspace', '/api/content/workspace/receipt', '/api/content/library/receipt', '/api/content/from-output', '/api/content/from-assignment',
  '/api/tasks/order', '/api/tasks/focus', '/api/tasks/history', '/api/tasks/reminders/action',
  '/api/records/history', '/api/records/follow-up', '/api/contacts/read', '/api/contacts/merge', '/api/contacts/restore',
  '/api/contacts/crm', '/api/contacts/activity', '/api/contacts/organization', '/api/agents/hub/layout', '/api/home/library', '/api/home/context', '/api/home/feed/open',
  '/api/calendar/local', '/api/storage/protect',
  '/api/storage/backups/create', '/api/storage/backups/upload', '/api/storage/backups/remove',
  '/api/storage/backups/inspect', '/api/storage/backups/restore', '/api/storage/backups/open',
  '/api/storage/backups/activate', '/api/storage/backups/return',
  '/api/storage/recovery/resume',
  '/api/assistant/retained/export',
  '/api/assistant/browse',
]);

// These existing operations only end work or reduce access. A stale window
// must still be able to stop an ongoing call/run before reloading.
const staleClientCleanup = new Set([
  '/api/tasks/suggestions/stop', '/api/assignments/stop', '/api/accounts/cancel',
  '/api/accounts/disconnect', '/api/phone/revoke', '/api/assistant/dictation/end',
  '/api/assistant/voice/end', '/api/assistant/sign-in/cancel', '/api/assistant/cancel',
]);
const updateSettlingRoutes = new Set([...staleClientCleanup, '/api/software-update/receipt', '/api/software-update/cancel', '/api/software-update/install', '/api/session', '/api/assistant/dictation/caption', '/api/assistant/dictation/audio', '/workspace/observation', '/workspace/research-progress']);

export async function startServer(options: { directory: string; port: number; privateWeb?: PrivateWebOptions; recoveryPreview?: boolean; recoveryHost?: RecoveryHost; nativeBackup?: NativeBackup; emailImageLoader?: EmailImageLoader; keyProtector?: KeyProtector; phonePort?: number; phoneTransport?: PhoneTransport; clientDirectory?: string; frontendDelivery?: FrontendDeliveryOptions; development?: boolean; developmentOrigin?: string; version?: string; buildVersion?: string; schemaVersion?: number; candidateId?: string; updateSocket?: string; updateHostClient?: Pick<UpdateHostClient,'call'>; gateway?: AssistantTransport; providers?: Providers; weatherFetch?: typeof fetch; scheduleManagerFactory?: () => ScheduleManager; skillManagementFactory?: () => SkillManagementTransport; accessControlFactory?: () => AccessTransport; responseControlFactory?: () => AccessTransport; approvalReviewFactory?: () => AccessTransport; questionReviewFactory?: () => AccessTransport }) {
  if (options.privateWeb) validatePrivateWeb(options.privateWeb);
  if (options.candidateId !== undefined && !/^[a-f0-9]{64}$/.test(options.candidateId)) throw new Error('Use a verified candidate identity.');
  const frontend = options.frontendDelivery && !options.recoveryPreview ? new FrontendDelivery(options.frontendDelivery) : undefined;
  const processIdentity = randomUUID();
  if (options.developmentOrigin && (!options.development || !/^http:\/\/127\.0\.0\.1:[0-9]{4,5}$/.test(options.developmentOrigin) || Number(new URL(options.developmentOrigin).port) < 1024 || Number(new URL(options.developmentOrigin).port) > 65535)) throw new Error('Use an explicit loopback development origin.');
  const keys = new WorkspaceKeys(options.directory, options.keyProtector);
  const protectedKey = await keys.readProtected();
  let store: Store;
  try { store = new Store(options.directory, undefined, protectedKey, options.recoveryPreview); } finally { protectedKey?.fill(0); }
  const updateHost=options.updateHostClient ?? (options.updateSocket ? new UpdateHostClient(options.updateSocket) : undefined);
  let updateHold:string|null=null;
  if(updateHost){try{updateHold=(await updateHost.call<UpdateHostView>('status')).holdFor;store.setUpdateMaintenanceHeld(!!updateHold);}catch{store.setUpdateMaintenanceHeld(true);}}
  if (keys.status().provider === 'server-secret') {
    try { await keys.protect(key => store.matchesKey(key)); } catch { store.close(); throw new Error('The server credential could not protect this workspace. Saved data was kept; no listener or connected work was started.'); }
  }
  const github = new GitHubConnection(store);
  const workRepositories = new WorkRepositories(store, github);
  const accounts = new Accounts(store, options.providers, undefined, options.privateWeb?.origin);
  const homeWeather = new HomeWeatherService(store, options.weatherFetch);
  const homeLibrary = new HomeLibrary(store),ideaPursuits=new IdeaPursuits(store);
  const workSources = new WorkSourceService(store);
  const profileStudio = new ProfileStudio(store);
  const profileWeek = new ProfileWeek(store);
  const profileWeekNotes = new ProfileWeekNotes(store);
  const assistantGroups = new AssistantGroups(store);
  const assistantGroupPreparations = new AssistantGroupPreparations(store);
  const homeFeed = new HomeFeed(store);
  const newsFeed = new NewsFeed(store);
  const calendar = new CalendarService(store, accounts);
  const calendarWrites = new CalendarWriteService(store, accounts, calendar);
  const calendarGroups = new CalendarGroups(store, accounts, calendar, calendarWrites);
  const mail = new MailService(store, accounts);
  const mailImages = new MailImages(store, accounts, options.emailImageLoader);
  const mailContacts = new MailContacts(store, accounts);
  const mailDelivery = new MailDeliveryService(store, accounts, Date.now, (device, range) => calendar.state(device, range));
  const replyLinks = new ReplyLinks(store, mailDelivery);
  const mailIndex = new MailIndexService(store, accounts);
  const contactDirectory = new ContactDirectory(store, accounts, mailIndex, calendar);
  const contactCrm = new ContactCrm(store);
  const addressBooks = new AddressBooks(store, accounts);
  const mailTriage = new MailTriageService(store, accounts, Date.now, (target,unread) => mailIndex.providerChanged({epoch:store.epoch,accountId:target.accountId,generation:target.generation},target.threadId,unread));
  // Cookies share a host across ports. Keep each workspace's session independent,
  // while preserving its cookie name through restarts and local port changes.
  const cookieName = store.internalRead<string>('http:session-cookie') ?? store.internalWrite('http:session-cookie', `e3_session_${randomUUID().replaceAll('-', '')}`);
  const sessionToken = (request: IncomingMessage) => tokenFrom(request, cookieName) ?? tokenFrom(request, 'e3_session') ?? '';
  const phoneAccess = new PhoneAccess(store);
  const phoneCookie = '__Host-' + cookieName + '_phone';
  const webCookie = '__Host-' + cookieName + '_web';
  const reauthorize = new WeakMap<IncomingMessage, () => void>();
  const transfers = new UploadTransfers(options.directory, store.epoch);
  const bodySources = new WeakMap<IncomingMessage, AsyncIterable<Buffer>>();
  const gateway = options.gateway ?? new Gateway(store, options.version);
  const accessControl = new SessionSettingsControl(gateway, options.accessControlFactory ?? (gateway instanceof Gateway ? () => new Gateway(store, options.version, undefined, 'permission-control') : undefined));
  const responseControl = options.responseControlFactory || gateway instanceof Gateway ? new SessionSettingsControl(gateway, options.responseControlFactory ?? (() => new Gateway(store, options.version, undefined, 'response-control')), 'response') : undefined;
  const assistant = new AssistantService(store, gateway, undefined, accessControl, responseControl);
  const speechGateway = gateway instanceof Gateway ? new SpeechGatewayControl(gateway, () => new Gateway(store, options.version, undefined, 'speech-playback')) : undefined;
  const speechPlayback = new SpeechPlayback(speechGateway ?? gateway, () => store.epoch, Date.now, speechGateway ? () => speechGateway.prepare() : undefined);
  const assignments = new AssignmentService(store, gateway);
  const teamWork = new TeamWorkService(store,assistant);
  const approvals = new AssistantApprovals(store, gateway, () => [...assistant.conversations(), ...assignments.approvalTargets()], options.approvalReviewFactory ?? (gateway instanceof Gateway ? () => new Gateway(store, options.version, undefined, 'approval-review') : undefined));
  const questions = new AssistantQuestions(store, gateway, () => assistant.conversations(), id => assistant.history(id), options.questionReviewFactory ?? (gateway instanceof Gateway ? () => new Gateway(store, options.version, undefined, 'question-review') : undefined));
  assistant.setApprovalReview(async id => { await Promise.all([approvals.prepare(id), questions.prepare(id)]); });
  const subtaskSuggestions = new SubtaskSuggestions(store, gateway);
  const agentActivity = new AgentActivity(store, assignments);
  const hubMeetings = new HubMeetings(store, assignments, Date.now, agentActivity);
  agentActivity.attachMeetings(hubMeetings);
  const agentRoutines = new AgentRoutines(store, assignments, Date.now, id => agentActivity.canStartAutomatic(id));
  const hostSchedules = new HostSchedules(store, gateway, options.scheduleManagerFactory ?? (gateway instanceof Gateway ? () => new Gateway(store, options.version, undefined, 'schedule-control') : undefined));
  const agentHub = new AgentHub(store, assignments, Date.now, () => approvals.state().items, agentActivity);
  const contentWorkspace = new ContentWorkspace(store, assignments);
  const agentSkills = new AgentSkills(gateway);
  const skillWorkshop = new SkillWorkshop(store, gateway);
  const skillManagement = new SkillManagement(store, gateway, skillWorkshop, options.skillManagementFactory ?? (gateway instanceof Gateway ? () => new Gateway(store, options.version, undefined, 'skill-management') : undefined));
  const observations = new AssistantObservations(store, assistant);
  const companions = new Companions(store);
  const companionDownloads = new CompanionDownloads(process.env.E3_COMPANION_DOWNLOADS);
  const hostBrowser = new HostBrowser(store, gateway, gateway instanceof Gateway ? () => new Gateway(store, options.version, undefined, 'browser-control') : undefined, enabled => { if(!runtime) throw new Fault(409,'browser_runtime','Use the managed Assistant for host browsing.'); return runtime.configureBrowser(enabled); });
  const sourceReader = new SourceReader(store);
  const moduleActions = new ModuleActions({store,assistant,gateway,accounts,calendar,calendarWrites,crm:contactCrm,mail,mailDelivery,mailTriage,assignments,companions,hostBrowser,homeLibrary,homeFeed,agentActivity,hubMeetings,agentHub,agentRoutines,contentWorkspace}, sourceReader);
  const conversationCleanup = new ConversationCleanup(store, assistant);
  const moduleToken = randomBytes(32).toString('hex');
  const runtime = gateway instanceof Gateway ? new ManagedRuntime(store, gateway, 45000, () => ({url:ownOrigin+'/workspace',token:moduleToken})) : undefined;
  const directAgentOwner = runtime ? new DirectAgentOwner(store, gateway, () => runtime.directIdentity()) : undefined;
  if (directAgentOwner) assistant.setDirectAgentOwner(directAgentOwner);
  const assistantGroupExecutions = new AssistantGroupExecutions(store, gateway,
    new GroupExecutionOwner(store, gateway, () => runtime?.groupIdentity()));
  const backups = new WorkspaceBackups(store, options.version ?? 'development', options.nativeBackup ?? (runtime ? new ManagedNativeBackup(runtime) : undefined), () => assistant.captureSavedHistories());
  const recovery = new WorkspaceRecovery(store);
  const recoveryServices = new Map<string, { origin: string; close: (waitMs?: number) => Promise<void> }>();
  const recoveryPendingOwners = new Map<string, ServiceDrain>();
  const recoveryOpening = new Map<string, Promise<{ origin: string; close: (waitMs?: number) => Promise<void> }>>();
  const accountControl = new ChatGptAccountControl(gateway, gateway instanceof Gateway ? () => new Gateway(store, options.version, undefined, 'account-control') : undefined);
  const chatGptAccount = runtime ? new ChatGptAccount(runtime, undefined, Date.now, { store, gateway, control: accountControl, busy: () => assistant.operations().some(op => !['completed', 'failed', 'cancelled'].includes(op.state)) || store.internalList<{state:string}>('voice:attempt:').some(a => ['preparing','ready','connecting','active','ending','interrupted'].includes(a.state)) }) : undefined;
  if (chatGptAccount) assistant.setAccountRouter(async conversation => {
    const selected = await chatGptAccount.route({ preferredProfileId: conversation.preferredAccountId ?? undefined, model: conversation.model ?? undefined });
    return selected ? { profileId: selected.profileId, label: selected.label, reason: selected.reason, selectedAt: new Date(selected.checkedAt).toISOString() } : undefined;
  }, profileId => chatGptAccount.validatePreference(profileId));
  const signIn = runtime ? new ChatGptSignIn(store, runtime, undefined, chatGptAccount) : undefined;
  const setupRequests = new SetupRequests(store);
  const assistantUsage = new AssistantUsage(gateway);
  const voice = new VoiceSetup(gateway);
  const dictation = new DictationService(store, gateway);
  const calls = new VoiceCalls(store, gateway, assistant, voice);
  let mutationRequests=0;
  let feedSemantic:ReturnType<typeof createFeedSemanticService>|undefined;
  const nativeUpdateLease=runtime?new NativeUpdateLease(store,runtime,()=>new Gateway(store,options.version,undefined,'update-control'),Date.now,gateway):undefined;
  // Saved native admission may outlive a workspace process. Reconcile that
  // original lease before allowing the replacement process to dispatch work.
  if(updateHost&&nativeUpdateLease?.pendingJobIds().length)store.setUpdateMaintenanceHeld(true);
  const localUpdateBlockers=()=>{
    const extra={requests:mutationRequests+setupRequests.updateMaintenanceBusy,accounts:accounts.updateMaintenanceBusy,backups:backups.updateMaintenanceBusy,voice:calls.updateMaintenanceBusy,dictation:dictation.updateMaintenanceBusy,'sign-in':signIn?.updateMaintenanceBusy??0,github:github.updateMaintenanceBusy,repositories:workRepositories.updateMaintenanceBusy,skills:skillManagement.updateMaintenanceBusy,recovery:store.recoveryEffectsPaused||!!options.recoveryHost?.status().switching||recoveryOpening.size>0,...(feedSemantic?.controller.maintenanceBlockers()??{'feed-composition':1})};
    const labels:Record<string,string>={assistant:'Waiting for the current Assistant work.',teams:'Waiting for the team to finish.',voice:'Finish the current voice chat before updating.',dictation:'Finish dictation before updating.', 'sign-in':'Finish account sign-in before updating.',backups:'Waiting for backup or recovery to finish.',recovery:'Finish workspace recovery before updating.',requests:'Waiting for the current change to finish.','automatic-queue':'Pause automatic queue processing before updating.','automatic-research':'Pause scheduled research before updating.','agent-routines':'Pause Assistant routines before updating.','automatic-contacts':'Pause automatic contact sync before updating.','contact-write':'Waiting for contact changes to finish.'};
    const blockers=updateMaintenanceBlockers(store,extra).map(item=>({code:item.kind,message:labels[item.kind]??'Waiting for current work and saved changes to settle.'}));
    if(gateway.status().state!=='ready')blockers.push({code:'native_unknown',message:'Waiting for Assistant to reconnect.'});
    return updateHeartbeatBlockers(blockers);
  };
  const softwareUpdates=new SoftwareUpdates({
    connection:()=>gateway.status(),
    epoch:()=>store.epoch,
    installed:()=>({novaVersion:options.version??'development',candidateId:options.candidateId??'',agent:agentServiceInfo(gateway.serviceInfo?.())}),
    heldFor:()=>updateHold,
    hold:id=>{const wasHeld=store.updateMaintenanceHeld;updateHold=id;store.setUpdateMaintenanceHeld(!!id);if(wasHeld&&!id){homeLibrary.initializePreservation();if(!store.recoveryEffectsPaused)mailIndex.start();}},
    blockers:localUpdateBlockers,
    native:nativeUpdateLease,
  },updateHost);
  // A failed content preservation stays visible in Library; it never aborts unrelated startup.
  // Both maintenance and recovery holds are known here. GET handlers do not migrate data.
  homeLibrary.initializePreservation();
  if (gateway instanceof Gateway && !store.recoveryEffectsPaused) gateway.start();
  let ownOrigin = '', closing = false;
  const discoveryReads = new Set<() => void>();
  const requests = new Set<Promise<unknown>>();
  const commandBody = async (request: IncomingMessage, maximumBytes = LIMIT) => {
    const input = await body(request, maximumBytes, bodySources.get(request));
    if (closing) throw new Fault(503, 'service_closing', 'The workspace is restarting. Reconcile the original change when it is ready.');
    reauthorize.get(request)?.();
    const path=(request.url??'').split('?')[0];
    if(store.updateMaintenanceHeld&&!updateSettlingRoutes.has(path)&&!isFeedSemanticPassivePost(request.method??'',path))throw new Fault(409,'update_maintenance','Nova Dream is updating. Your writing is kept; retry after the update finishes.');
    return input;
  };
  const handle = async (request: IncomingMessage, response: ServerResponse, surface: 'desktop' | 'phone' | 'web' = 'desktop') => {
    let transferred: ReturnType<UploadTransfers['read']> | undefined;
    const json = (status: number, value: unknown) => {
      const text = JSON.stringify(value), headers: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
      // These reads reach this point only after their normal authentication.
      // Never answer a conditional request before the owner/session guards.
      if (status === 200 && request.method === 'GET' && ['/api/snapshot', '/api/assistant/state', '/api/assistant/outputs'].includes((request.url ?? '').split('?')[0])) {
        headers.ETag = `"e3-${createHash('sha256').update(store.epoch).update('\n').update(text).digest('hex')}"`;
        headers.Vary = 'Cookie';
        if (request.headers['if-none-match'] === headers.ETag) { response.writeHead(304, headers); response.end(); return; }
      }
      if (status === 200 && request.method === 'GET' && (request.url ?? '').split('?')[0] === '/api/snapshot') headers['X-Nova-Body-Bytes'] = String(Buffer.byteLength(text));
      response.writeHead(status, headers); response.end(text);
    };
    const sendPdfPage = async (pdf: Buffer, sha256: string, page: number) => {
      const abort = new AbortController(), disconnected = () => abort.abort();
      response.once('close', disconnected);
      try {
        if (response.destroyed) abort.abort();
        const result = await sourceReader.readBinaryPage(pdf, true, page, 'image', abort.signal);
        reauthorize.get(request)!();
        const image = result.image;
        if (!image) throw new Fault(400, 'source_unreadable', 'This PDF page could not be displayed.');
        const bytes = Buffer.from(image.data, 'base64');
        response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'", 'X-PDF-Page': result.page, 'X-PDF-Pages': result.pages, 'X-PDF-Page-Bytes': bytes.length, 'X-Source-SHA256': sha256 });
        return response.end(bytes);
      } finally { response.removeListener('close', disconnected); }
    };
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // GLB's embedded images are decoded from same-document Blob URLs. External
    // connection destinations remain disallowed.
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    try {
      if (closing) { response.setHeader('Connection', 'close'); throw new Fault(503, 'service_closing', 'The workspace is restarting. Saved work is kept.'); }
      const remote = surface === 'phone';
      const web = surface === 'web';
      if (web) authorizePrivateWeb(request, options.privateWeb!);
      const localSessionToken = () => web ? tokenFrom(request, webCookie) ?? '' : sessionToken(request);
      if (remote && (!phoneAccess.enabled || !phoneHost.origin || !request.headers['tailscale-user-login'])) throw new Fault(403, 'private_route_required', 'Use the paired phone address from your private Tailscale network.');
      const allowedOrigins = web ? [options.privateWeb!.origin] : remote ? [phoneHost.origin!] : [ownOrigin, ...(options.development ? [options.developmentOrigin ?? 'http://127.0.0.1:4384'] : [])];
      const hostOrigin = `${remote || web ? 'https' : 'http'}://${request.headers.host}`;
      if (!allowedOrigins.includes(hostOrigin)) throw new Fault(403, 'host_rejected', 'This service only accepts its local workspace address.');
      const url = new URL(request.url ?? '/', allowedOrigins[0]);
      // A provider returns by cross-site top-level navigation. The exact owner
      // proxy identity, HTTPS host and one-use PKCE state still gate this route.
      if (web && url.pathname === '/oauth/callback' && request.method === 'GET') return accounts.webCallback(request, response);
      const origin = request.headers.origin;
      if (origin && !allowedOrigins.includes(origin)) throw new Fault(403, 'origin_rejected', 'This origin is not allowed.');
      // An authenticated Vercel sign-in may return by cross-site document
      // navigation. Only the inert root document is allowed here; API reads,
      // writes, subresources and embedded frames retain their existing guards.
      const ownerLanding = web && options.privateWeb?.auth === 'vercel' && request.method === 'GET' && url.pathname === '/' && request.headers['sec-fetch-mode'] === 'navigate' && request.headers['sec-fetch-dest'] === 'document';
      if (request.headers['sec-fetch-site'] === 'cross-site' && !ownerLanding) throw new Fault(403, 'origin_rejected', 'Cross-site access is not allowed.');
      if (store.recoveryHeld && request.method === 'POST' && url.pathname !== '/api/session'&&!isFeedSemanticPassivePost(request.method,url.pathname)) throw new Fault(409, 'recovery_held', 'This is a recovered copy for review. Changes and connected services are paused; your current workspace is separate.');
      if (!store.recoveryHeld && store.recoveryEffectsPaused && request.method === 'POST' && !recoveredLocalRoutes.has(url.pathname)&&!isFeedSemanticPassivePost(request.method,url.pathname)) throw new Fault(409, 'recovery_connections_paused', 'Connected services and automated work remain paused in this recovered workspace. Local records can be edited.');
      if (['/workspace', '/workspace/observation', '/workspace/plan', '/workspace/policy', '/workspace/research-progress', '/workspace/direct/policy', '/workspace/direct/read'].includes(url.pathname) && request.method === 'POST' && !remote && !web) {
        const supplied=Buffer.from(request.headers.authorization??''),expected=Buffer.from('Bearer '+moduleToken);
        if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))throw new Fault(403,'workspace_tool_auth','Use the connected Assistant for workspace tools.');
        if (url.pathname === '/workspace/direct/policy' || url.pathname === '/workspace/direct/read') {
          if (!directAgentOwner) throw new Fault(409, 'direct_agent_runtime_unavailable', 'The original managed direct-agent owner is unavailable.');
          const input = await commandBody(request, 49152);
          const result = url.pathname.endsWith('/policy') ? await directAgentOwner.authorize(input) : await directAgentOwner.read(input);
          if (Buffer.byteLength(JSON.stringify(result)) > 1024 * 1024) throw new Fault(413, 'workspace_result_large', 'Narrow this original read.');
          return json(200, result);
        }
        if (url.pathname === '/workspace/plan') return json(200, assistant.plans.propose(await commandBody(request, 150000)));
        if (url.pathname === '/workspace/research-progress') {
          const body = await commandBody(request, 50000), controller = new AbortController();
          const disconnected = () => { if (!response.writableEnded) controller.abort(); };
          response.once('close', disconnected);
          if (request.aborted || response.destroyed) controller.abort();
          try { return json(200, await assistant.researchProgress.reportTool(body, controller.signal)); }
          finally { response.removeListener('close', disconnected); }
        }
        if (url.pathname === '/workspace/policy') return json(200, assistant.plans.toolPolicy(await commandBody(request, 4096)));
        if (url.pathname === '/workspace/observation') { await observations.accept(await commandBody(request, 13*1024*1024)); return json(200, { accepted: true }); }
        const result=await moduleActions.invoke(await commandBody(request,2*1024*1024));
        if(Buffer.byteLength(JSON.stringify(result))>512*1024)throw new Fault(413,'workspace_result_large','Narrow this request to one record or a smaller page.');
        return json(200,result);
      }
      if (url.pathname.startsWith('/api/')) {
        if (!['GET', 'POST'].includes(request.method ?? '')) throw new Fault(405, 'method', 'This method is not available.');
        if (url.pathname === '/api/health' && request.method === 'GET') {const selected=frontend?.selected();return json(200, { application: 'nova-dream-edition-3', apiVersion: 1, version: options.version, buildVersion: options.buildVersion, schemaVersion: options.schemaVersion, candidateId: options.candidateId, status: 'ready', ...(frontend?{processIdentity,serviceInputsSha256:options.frontendDelivery!.serviceInputsSha256,frontend:{...selected!.identity,...(selected!.error?{blocked:true}:{})}}:{}) });}
        if (request.method === 'POST' && request.headers['x-edition3-client'] !== '1') throw new Fault(403, 'client_required', 'Use the Nova Dream client for this operation.');
        // The native transport is independently signed and versioned. Host,
        // proxy, origin and recovery guards above still apply; device proof
        // grants no access to any other API or browser session.
        if (!remote && url.pathname === '/api/companions/transport' && request.method === 'POST') return json(200, companions.packet(await commandBody(request, 450000)));
        if (url.pathname === '/api/access/context' && request.method === 'GET') {
          let requiresPairing = false;
          if (remote) try { phoneAccess.authenticate(tokenFrom(request, phoneCookie) ?? ''); } catch { requiresPairing = true; }
          return json(200, { surface, requiresPairing, ...(remote && requiresPairing ? { pairingReason: phoneAccess.pairingReason(tokenFrom(request, phoneCookie) ?? '') } : {}), workspaceEpoch: remote ? undefined : store.epoch, recovery: store.recoveryHeld, recoveryLocal: store.recoveryEffectsPaused && !store.recoveryHeld });
        }
        if (remote && url.pathname === '/api/pair' && request.method === 'POST') {
          const paired = phoneAccess.pair(await commandBody(request, 2048), tokenFrom(request, phoneCookie));
          response.setHeader('Set-Cookie', `${phoneCookie}=${paired.token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`);
          return json(200, { deviceId: paired.deviceId, apiVersion: 1 });
        }
        if (url.pathname === '/api/session' && request.method === 'POST') {
          if (remote) return json(200, { deviceId: phoneAccess.authenticate(tokenFrom(request, phoneCookie) ?? ''), apiVersion: 1 });
          const existing = localSessionToken();
          const session = store.session(existing);
          // A valid legacy cookie adopts the new name without changing its device
          // or retained drafts. An invalid token is replaced by Store.session.
          const token = session.token ?? (!web && tokenFrom(request, cookieName) === undefined ? existing : undefined);
          if (token) response.setHeader('Set-Cookie', `${web ? webCookie : cookieName}=${token}; ${web ? 'Secure; ' : ''}HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`);
          return json(200, { deviceId: session.deviceId, apiVersion: 1 });
        }
        const authenticate = () => { if (web) authorizePrivateWeb(request, options.privateWeb!); return remote ? phoneAccess.authenticate(tokenFrom(request, phoneCookie) ?? '') : store.authenticate(localSessionToken()); };
        const device = authenticate();
        reauthorize.set(request, () => { if (authenticate() !== device) throw new Fault(401, 'session_changed', 'Reconnect to your workspace.'); });
        if (remote && !phoneRouteAllowed(url.pathname, request.method ?? '')&&!feedSemanticPhoneRouteAllowed(request.method??'',url.pathname)) throw new Fault(403, 'desktop_required', 'Manage host setup and connected devices in Settings on your computer.');
        if(url.pathname==='/api/software-update/acceptance'&&request.method==='GET'){
          if(surface!=='desktop'||store.recoveryEffectsPaused)throw new Fault(403,'local_only','Update acceptance is available only to the local host.');
          return json(200,{candidateId:options.candidateId,epoch:store.epoch,heldFor:updateHold,maintenanceHeld:store.updateMaintenanceHeld,blockers:localUpdateBlockers(),agent:agentServiceInfo(gateway.serviceInfo?.()),nativeSuspended:nativeUpdateLease?.snapshot(updateHold).nativeSuspended??false,resumeReadinessRequired:!!nativeUpdateLease});
        }
        if(url.pathname==='/api/software-update'&&request.method==='GET')return json(200,softwareUpdates.status(remote||store.recoveryEffectsPaused,true));
        if(url.pathname.startsWith('/api/software-update/')&&request.method==='POST'){
          if(remote||store.recoveryEffectsPaused)throw new Fault(403,'update_read_only','Manage software updates from the owner’s workspace.');
          // Existing candidate and epoch guards also apply to update commands.
          if(options.candidateId&&(request.headers['x-edition3-candidate']!==options.candidateId||request.headers['x-edition3-desktop']!==undefined&&request.headers['x-edition3-desktop']!==options.candidateId))throw new Fault(409,'client_update','Reload Nova Dream before managing updates.');
          const input=await commandBody(request,4096);
          if(url.pathname==='/api/software-update/check')return json(200,await softwareUpdates.check(input));
          if(url.pathname==='/api/software-update/receipt')return json(200,await softwareUpdates.receipt(input));
          if(url.pathname==='/api/software-update/install')return json(200,await softwareUpdates.install(input));
          if(url.pathname==='/api/software-update/cancel')return json(200,await softwareUpdates.cancel(input));
          throw new Fault(404,'not_found','This update action is unavailable.');
        }
        if (options.candidateId && (url.pathname === '/api/snapshot' || request.method === 'POST' && !staleClientCleanup.has(url.pathname)&&!isFeedSemanticPassivePost(request.method,url.pathname)) && (request.headers['x-edition3-candidate'] !== options.candidateId || request.headers['x-edition3-desktop'] !== undefined && request.headers['x-edition3-desktop'] !== options.candidateId)) {
          throw new Fault(409, 'client_update', 'This window needs the latest app. Keep your writing and reopen the app to continue saving.');
        }
        if(url.pathname==='/api/home/news/semantic'||url.pathname.startsWith('/api/home/news/semantic/')){
          if(!feedSemantic)throw new Fault(503,'feed_service_unavailable','Saved Feed requests are temporarily unavailable.');
          const result=await feedSemantic.http.handle(request,surface);
          if(!result)throw new Fault(404,'not_found','This Feed route is unavailable.');
          // Use the seam's original captured token, not a newly read cookie.
          result.authorize();return json(result.status,result.body);
        }
        if (url.pathname === '/api/home/weather' && request.method === 'GET') {
          if ([...url.searchParams.keys()].some(key => key !== 'widgetId') || url.searchParams.getAll('widgetId').length !== 1) throw new Fault(400, 'weather_query', 'Choose one saved Weather widget.');
          const result = await homeWeather.read(url.searchParams.get('widgetId')); reauthorize.get(request)?.(); return json(200, result);
        }
        if (url.pathname === '/api/home/weather/locations' && request.method === 'GET') {
          if ([...url.searchParams.keys()].some(key => key !== 'q') || url.searchParams.getAll('q').length !== 1) throw new Fault(400, 'weather_query', 'Enter one city or postal code.');
          const result = await homeWeather.search(url.searchParams.get('q')); reauthorize.get(request)?.(); return json(200, result);
        }
        const transferOwner = surface + ':' + device;
        if (url.pathname === '/api/companions/state' && request.method === 'GET') return json(200, { devices: companions.devices(), downloads: await companionDownloads.list(), protocol: 1 });
        if (url.pathname === '/api/companions/download' && request.method === 'GET') {
          const bytes = await companionDownloads.chunk(url.searchParams.get('name') ?? '', Number(url.searchParams.get('part') ?? -1));
          response.setHeader('Content-Type', 'application/octet-stream'); response.setHeader('Content-Length', bytes.length); response.end(bytes); return;
        }
        if (url.pathname === '/api/companions/challenge' && request.method === 'POST') return json(200, companions.challenge(device, await commandBody(request, 2048)));
        if (url.pathname === '/api/companions/link' && request.method === 'POST') return json(200, companions.link(device, await commandBody(request, 4096)));
        if (url.pathname === '/api/companions/revoke' && request.method === 'POST') return json(200, companions.revoke(device, await commandBody(request, 2048)));
        if (request.headers['x-edition3-transfer'] !== undefined) {
          if (request.method !== 'POST' || typeof request.headers['x-edition3-transfer'] !== 'string' || Number(request.headers['content-length'] ?? 0) !== 0 || request.headers['transfer-encoding'] || url.search) throw new Fault(400, 'transfer_request', 'Use the original upload request without an additional body.');
          transferred = transfers.read(transferOwner, request.headers['x-edition3-transfer'], url.pathname, String(request.headers['content-type']));
          bodySources.set(request, transferred.stream);
        }
        if (url.pathname === '/api/transfers/start' && request.method === 'POST') return json(200, await transfers.begin(transferOwner, await commandBody(request, 2048)));
        if (url.pathname === '/api/transfers/piece' && request.method === 'POST') return json(200, await transfers.piece(transferOwner, await commandBody(request, 1500000)));
        if (!remote && url.pathname === '/api/storage/backups' && request.method === 'GET') return json(200, { jobs: backups.list(device), host: options.recoveryHost?.status(), recovery: recovery.review() });
        if (!remote && url.pathname === '/api/storage/recovery/resume' && request.method === 'POST') {
          if (!options.recoveryHost) throw new Fault(409, 'recovery_host_required', 'Open this recovered workspace through the normal launcher first.');
          const input = recoveryResumeSchema.parse(await commandBody(request, 2048));
          if (input.epoch !== store.epoch) throw new Fault(409, 'epoch_changed', 'Refresh the recovery review.');
          let result: ReturnType<WorkspaceRecovery['resume']> | undefined;
          await options.recoveryHost.switchTo(store.directory, true, async () => {
            // This callback owns the host's switch reservation. Competing
            // transitions were refused before native/key verification began.
            result = await backups.whileIdle(async () => {
              await withRetainedNative(store, { status: 'not-configured', notes: [] });
              await keys.protect(key => store.matchesKey(key));
              if (closing) throw new Fault(409, 'recovery_switching', 'Wait for the workspace switch to finish.');
              reauthorize.get(request)?.();
              return recovery.resume(device, input);
            });
            return result.fresh;
          });
          return json(202, result!.value);
        }
        if (!remote && url.pathname === '/api/storage/imports' && request.method === 'GET') return json(200, { reviews: backups.imports(device) });
        if (!remote && url.pathname === '/api/storage/imports/review' && request.method === 'POST') return json(200, backups.reviewImport(device, await commandBody(request, importMaxBytes + 1024)));
        if (!remote && url.pathname === '/api/storage/imports/restore' && request.method === 'POST') return json(202, backups.restoreImport(device, await commandBody(request, 4096)));
        if (!remote && url.pathname === '/api/storage/imports/remove' && request.method === 'POST') return json(200, backups.removeImport(device, await commandBody(request, 4096)));
        const importDownload = /^\/api\/storage\/imports\/([a-f0-9-]{36})\/source$/.exec(url.pathname);
        if (!remote && importDownload && request.method === 'GET') {
          const bytes = Buffer.from(JSON.stringify(backups.importSource(device, importDownload[1]), null, 2));
          response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="preserved-workspace-source.json"', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' }); return response.end(bytes);
        }
        if (!remote && ['/api/storage/backups/activate', '/api/storage/backups/return'].includes(url.pathname) && request.method === 'POST') {
          if (!options.recoveryHost) throw new Fault(409, 'recovery_host_required', 'Open this workspace through its normal launcher before switching copies.');
          const returning = url.pathname.endsWith('/return');
          const input = assistantRequestSchema.extend({ recoveryId: z.string().uuid().optional() }).strict().parse(await commandBody(request, 2048));
          if (!returning && !input.recoveryId) throw new Fault(400, 'recovery_missing', 'Choose the verified recovery copy.');
          const directory = returning ? undefined : backups.recoveredDirectory(device, input.recoveryId!);
          await options.recoveryHost.switchTo(directory, false, async () => {
            reauthorize.get(request)?.();
            return store.admit(device, input, { ...input, type: returning ? 'recovery.return' : 'recovery.activate' }, () => ({ accepted: true })).fresh;
          });
          return json(202, { accepted: true, epoch: store.epoch });
        }
        if (!remote && url.pathname === '/api/storage/backups/create' && request.method === 'POST') return json(202, backups.create(device, await commandBody(request, 4096)));
        if (!remote && url.pathname === '/api/storage/backups/upload' && request.method === 'POST') {
          if (request.headers['content-type'] !== 'application/octet-stream') throw new Fault(415, 'backup_type', 'Select a backup file.');
          return json(200, await backups.upload(device, String(request.headers['x-edition3-epoch'] ?? ''), bodySources.get(request) ?? request, () => { if (closing) throw new Fault(503, 'service_closing', 'The workspace is restarting.'); reauthorize.get(request)?.(); }));
        }
        if (!remote && url.pathname === '/api/storage/backups/remove' && request.method === 'POST') return json(200, await backups.remove(device, await commandBody(request, 2048)));
        if (!remote && url.pathname === '/api/storage/backups/inspect' && request.method === 'POST') return json(202, backups.inspect(device, await commandBody(request, 4096)));
        if (!remote && url.pathname === '/api/storage/backups/restore' && request.method === 'POST') return json(202, backups.restore(device, await commandBody(request, 4096)));
        const backupDownload = /^\/api\/storage\/backups\/([a-f0-9-]{36})\/download$/.exec(url.pathname);
        if (!remote && backupDownload && request.method === 'GET') { const file = await backups.download(device, backupDownload[1]); response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${file.name}"`, 'Content-Length': file.bytes.length, 'Cache-Control': 'no-store' }); return response.end(file.bytes); }
        if (!remote && url.pathname === '/api/storage/backups/open' && request.method === 'POST') {
          if (web) throw new Fault(409, 'recovery_local_preview', 'Separate review windows are available through the host connection. Use the verified recovery switch to open a restored copy in this web workspace.');
          const input = assistantRequestSchema.extend({ recoveryId: z.string().uuid() }).strict().parse(await commandBody(request, 2048));
          if (recoveryPendingOwners.has(input.recoveryId)) throw new Fault(409, 'recovery_preview_closing', 'This recovery copy is still closing. Its saved data and original work remain owned.');
          const directory = backups.recoveredDirectory(device, input.recoveryId);
          store.admit(device, input, { ...input, type: 'recovery.open' }, () => ({ accepted: true }));
          if (!recoveryServices.has(input.recoveryId)) {
            if (!recoveryOpening.has(input.recoveryId)) {
              if (recoveryServices.size + recoveryOpening.size + recoveryPendingOwners.size >= 2) throw new Fault(409, 'recovery_preview_limit', 'Two recovery copies are already open. Restart this workspace to close their previews before opening another.');
              const opening = startServer({ directory, port: 0, keyProtector: options.keyProtector, recoveryPreview: true, version: options.version, buildVersion: options.buildVersion, schemaVersion: options.schemaVersion, candidateId: options.candidateId, clientDirectory: options.clientDirectory }).then(recovery => { recoveryServices.set(input.recoveryId, recovery); if (closing) throw new Fault(503, 'service_closing', 'The workspace is restarting.'); return recovery; }).catch(failure => { if (failure instanceof ServiceDrainPendingError) recoveryPendingOwners.set(input.recoveryId, failure.owner); throw failure; }).finally(() => recoveryOpening.delete(input.recoveryId));
              recoveryOpening.set(input.recoveryId, opening);
            }
            await recoveryOpening.get(input.recoveryId);
          }
          return json(200, { origin: recoveryServices.get(input.recoveryId)!.origin });
        }
        if (!remote && url.pathname === '/api/storage/state' && request.method === 'GET') return json(200, keys.status());
        if (!remote && url.pathname === '/api/storage/protect' && request.method === 'POST') {
          const input = assistantRequestSchema.strict().parse(await commandBody(request, 2048));
          store.admit(device, input, { type: 'storage.protect', ...input }, () => ({ accepted: true }));
          try { await keys.protect(key => store.matchesKey(key)); }
          catch { throw new Fault(503, 'os_key_unavailable', 'The operating system could not protect the workspace key. Existing saved data is kept. Unlock this computer and retry.'); }
          return json(200, keys.status());
        }
        if (!remote && url.pathname === '/api/phone/state' && request.method === 'GET') return json(200, phoneHost.state());
        if (!remote && url.pathname === '/api/phone/enable' && request.method === 'POST') { phoneAccess.setEnabled(device, await commandBody(request, 2048), true); return json(200, await phoneHost.reconcile(true)); }
        if (!remote && url.pathname === '/api/phone/disable' && request.method === 'POST') { phoneAccess.setEnabled(device, await commandBody(request, 2048), false); return json(200, await phoneHost.reconcile()); }
        if (!remote && url.pathname === '/api/phone/pairing' && request.method === 'POST') {
          if (!phoneHost.origin) throw new Fault(409, 'phone_route_unavailable', 'Connect the private phone route before creating a code.');
          return json(200, phoneAccess.startPairing(device, await commandBody(request, 2048)));
        }
        if (!remote && url.pathname === '/api/phone/revoke' && request.method === 'POST') return json(200, phoneAccess.revoke(device, await commandBody(request, 2048)).value);
        if (url.pathname === '/api/work/team' && request.method === 'GET') return json(200,teamWork.state(Object.fromEntries(url.searchParams)));
        if (url.pathname === '/api/work/team/handoff' && request.method === 'GET') return json(200,teamWork.handoff(url.searchParams.get('teamId'),{id:url.searchParams.get('id'),offset:Number(url.searchParams.get('offset')??0),limit:Number(url.searchParams.get('limit')??12000)}));
        if (url.pathname === '/api/work/team/start' && request.method === 'POST') return json(200,teamWork.create(device,await commandBody(request,32768)));
        if (url.pathname === '/api/work/team/control' && request.method === 'POST') return json(200,teamWork.control(device,await commandBody(request,2048)));
        if (url.pathname === '/api/work/browser' || url.pathname.startsWith('/api/work/browser/')) {
          const authorize = reauthorize.get(request)!;
          const respond = (value: unknown) => {
            // The device may have been revoked while the host was responding.
            authorize();
            return json(200, value);
          };
          if (url.pathname === '/api/work/browser' && request.method === 'GET')
            return respond(await hostBrowser.state(authorize));
          if (url.pathname === '/api/work/browser/configure' && request.method === 'POST') {
            const input = z.object({ ...assistantRequestSchema.shape, enabled: z.boolean() }).strict().parse(await commandBody(request, 2048));
            return respond(await hostBrowser.configure(device, input, authorize));
          }
          if (url.pathname === '/api/work/browser/observe' && request.method === 'GET') {
            const target = z.string().min(1).max(200).parse(url.searchParams.get('target'));
            return respond(await hostBrowser.observe(device, target, authorize));
          }
          if ((url.pathname === '/api/work/browser/action' || url.pathname === '/api/work/browser/result') && request.method === 'POST') {
            const input = z.object({ ...assistantRequestSchema.shape, input: browserInputSchema }).strict().parse(await commandBody(request, 32768));
            if (url.pathname === '/api/work/browser/result') return respond(hostBrowser.receipt(device, input));
            const admission = store.admit(device, input, { type: 'browser.action', ...input }, () => ({ accepted: true }));
            if (!admission.fresh) return respond(hostBrowser.receipt(device, input));
            return respond(await hostBrowser.act(device, input.requestId, input.input, authorize));
          }
        }
        if (url.pathname === '/api/work/github' && request.method === 'GET') return json(200, await github.state(device));
        if (url.pathname === '/api/work/github' && request.method === 'POST') return json(200, await github.action(device, await commandBody(request, 2048)));
        if (url.pathname === '/api/work/repositories' && request.method === 'GET') return json(200, await github.repositories(z.coerce.number().int().min(1).max(1000).parse(url.searchParams.get('page') ?? 1)));
        if (url.pathname === '/api/work/branches' && request.method === 'GET') return json(200, await github.branches(githubName.parse(url.searchParams.get('repository')), z.coerce.number().int().min(1).max(1000).parse(url.searchParams.get('page') ?? 1)));
        if (url.pathname === '/api/work/state' && request.method === 'GET') return json(200, workRepositories.state());
        if (url.pathname === '/api/work/checkout' && request.method === 'POST') return json(200, await workRepositories.checkout(device, await commandBody(request, 4096)));
        if (url.pathname === '/api/work/review' && request.method === 'GET') return json(200, await workRepositories.review(z.uuid().parse(url.searchParams.get('conversation'))));
        if (url.pathname === '/api/work/publish' && request.method === 'POST') return json(200, await workRepositories.publish(device, await commandBody(request, 16384)));
        if (url.pathname === '/api/work/reconcile' && request.method === 'POST') {
          const input = z.object({ ...assistantRequestSchema.shape, id:z.uuid() }).strict().parse(await commandBody(request, 2048));
          store.admit(device,input,{type:'work.reconcile',...input},()=>({accepted:true}));
          return json(200, await workRepositories.reconcile(device,input.id));
        }
        if (url.pathname === '/api/snapshot' && request.method === 'GET') {
          const connection = gateway.status();
          const update=softwareUpdates.status();
          return json(200, { ...store.snapshot(device), teamRoles: readTeamRoles(store), ...(update.availability==='available'&&update.release?{softwareUpdate:{candidateId:update.release.candidateId}}:{}), calendarReminders: calendar.reminders.state(), version: options.version, capabilities: { assistant: connection.state === 'ready' && connection.modelAuthReady && connection.grantedScopes.includes('operator.write'), voice: connection.state === 'ready' && connection.methods.includes('talk.client.create'), reason: connection.message } });
        }
        if (url.pathname === '/api/calendar/state' && request.method === 'GET') return json(200, calendar.state(device, { from: url.searchParams.get('from'), to: url.searchParams.get('to'), timezone: url.searchParams.get('timezone') }));
        if (url.pathname === '/api/calendar/sources' && request.method === 'POST') return json(202, calendar.discover(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/refresh' && request.method === 'POST') return json(202, calendar.refresh(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/selection' && request.method === 'POST') return json(200, calendar.select(device, await commandBody(request)));
        const localCalendarMatch = /^\/api\/calendar\/local\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (localCalendarMatch && request.method === 'GET') return json(200, calendar.readLocal(localCalendarMatch[1], url.searchParams.get('originalDate') ?? undefined));
        if (url.pathname === '/api/calendar/write/open' && request.method === 'POST') return json(200, await calendarWrites.open(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/write/prepare' && request.method === 'POST') return json(200, await calendarWrites.prepare(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/write/read' && request.method === 'POST') return json(200, await calendarWrites.read(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/write/confirm' && request.method === 'POST') return json(200, await calendarWrites.confirm(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/write/reconcile' && request.method === 'POST') return json(200, await calendarWrites.reconcile(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/groups/prepare' && request.method === 'POST') return json(200, await calendarGroups.prepare(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/groups/read' && request.method === 'POST') return json(200, calendarGroups.read(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/groups/reconcile' && request.method === 'POST') return json(200, await calendarGroups.reconcile(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/groups/action' && request.method === 'POST') return json(200, await calendarGroups.action(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/followups' && request.method === 'POST') return json(200, calendar.saveFollowup(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/local' && request.method === 'POST') return json(200, calendar.saveLocal(device, await commandBody(request)));
        if (url.pathname === '/api/tasks/suggestions' && request.method === 'POST') return json(202, subtaskSuggestions.start(device, await commandBody(request)));
        if (url.pathname === '/api/tasks/suggestions/stop' && request.method === 'POST') return json(200, await subtaskSuggestions.stop(device, await commandBody(request)));
        const suggestionMatch = /^\/api\/tasks\/suggestions\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (suggestionMatch && request.method === 'GET') return json(200, await subtaskSuggestions.check(suggestionMatch[1]));
        if (url.pathname === '/api/tasks/calendar-completion' && request.method === 'POST') return json(200, calendar.completeTaskEvent(device, await commandBody(request)));
        if (url.pathname === '/api/tasks/order' && request.method === 'POST') return json(200, store.orderTasks(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/reminders/action' && request.method === 'POST') return json(200, calendar.reminders.act(device, await commandBody(request)));
        if (url.pathname === '/api/calendar/reminders/delivery' && request.method === 'POST') return json(200, calendar.reminders.deliver(device, await commandBody(request)));
        if (url.pathname === '/api/tasks/reminders/action' && request.method === 'POST') return json(200, store.actOnReminder(device, await commandBody(request)));
        if (url.pathname === '/api/tasks/reminders/delivery' && request.method === 'POST') return json(200, store.deliverReminder(device, await commandBody(request)));
        if (url.pathname === '/api/tasks/focus' && request.method === 'POST') return json(200, store.focus(device, await commandBody(request)));
        if (url.pathname === '/api/tasks/history' && request.method === 'POST') return json(200, store.taskHistory(await commandBody(request)));
        if (url.pathname === '/api/commands' && request.method === 'POST') return json(200, store.mutate(device, await commandBody(request)));
        const workChangesMatch = /^\/api\/assistant\/work-changes\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (workChangesMatch && request.method === 'GET') return json(200, await assistant.workChanges(workChangesMatch[1]));
        const observationMatch = /^\/api\/assistant\/observation\/([a-f0-9-]{36})(?:\/([a-f0-9]{64}))?$/.exec(url.pathname);
        if (observationMatch && request.method === 'GET') {
          if (!observationMatch[2]) return json(200, observations.read(observationMatch[1]));
          const bytes = observations.image(observationMatch[1], observationMatch[2]);
          response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store', 'Content-Length': bytes.length }); return response.end(bytes);
        }
        if (url.pathname === '/api/assistant/app-action-ready' && request.method === 'POST') return json(200,moduleActions.appActionReady(device,await commandBody(request)));
        if (url.pathname === '/api/assistant/app-action' && request.method === 'POST') return json(200,moduleActions.acknowledgeAppAction(device,await commandBody(request)));
        if (url.pathname === '/api/assistant/module-actions' && request.method === 'POST') { const input=z.union([z.object({conversationId:z.uuid()}).strict(),z.object({assignmentId:z.uuid()}).strict()]).parse(await commandBody(request));return json(200,'assignmentId' in input?moduleActions.listAssignment(input.assignmentId):moduleActions.list(input.conversationId)); }
        if (url.pathname === '/api/assistant/module-action' && request.method === 'POST') return json(200,await moduleActions.decide(device,await commandBody(request)));
        if (url.pathname === '/api/contacts/read' && request.method === 'POST') return json(200, await contactDirectory.read(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/merge' && request.method === 'POST') return json(200, store.mergeContacts(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/restore' && request.method === 'POST') return json(200, store.restoreContact(device, await commandBody(request)));
        if (url.pathname === '/api/records/history' && request.method === 'POST') return json(200, store.recordHistory(await commandBody(request)));
        if (url.pathname === '/api/records/follow-up' && request.method === 'POST') return json(200, store.createRecordTask(device, await commandBody(request)));
        if (url.pathname === '/api/mail/contacts/prepare' && request.method === 'POST') return json(200, await mailContacts.prepare(device, await commandBody(request)));
        if (url.pathname === '/api/mail/contacts/link' && request.method === 'POST') return json(200, mailContacts.link(device, await commandBody(request)));
        if (url.pathname === '/api/agent-routines/schedules' && request.method === 'GET') {
          const query = z.object({ agentId: z.string().min(1).max(200).optional() }).strict().parse(Object.fromEntries(url.searchParams));
          const verify=reauthorize.get(request)!;
          const list=await hostSchedules.list(verify, !remote, query.agentId);
          verify();return json(200,list);
        }
        if (url.pathname === '/api/agent-routines/schedules/history' && request.method === 'GET') {
          const verify=reauthorize.get(request)!;
          const runs=await hostSchedules.history(Object.fromEntries(url.searchParams), verify, !remote);
          verify();return json(200,runs);
        }
        if (!remote && url.pathname === '/api/agent-routines/schedules' && request.method === 'POST') {
          const verify=reauthorize.get(request)!;
          const result=await hostSchedules.change(device, await commandBody(request,4096), verify);
          verify();return json(200,result);
        }
        if (url.pathname === '/api/agent-routines/state' && request.method === 'GET') {
          const query = z.object({ routineId: z.string().uuid().optional(), before: z.string().uuid().optional() }).strict().parse(Object.fromEntries(url.searchParams));
          return json(200, agentRoutines.state(query.routineId, query.before));
        }
        if (url.pathname === '/api/agent-skills/installed' && request.method === 'GET') {
          z.object({}).strict().parse(Object.fromEntries(url.searchParams));
          return json(200, await agentSkills.installed());
        }
        if (url.pathname === '/api/agent-skills/proposals' && request.method === 'GET') {
          z.object({}).strict().parse(Object.fromEntries(url.searchParams));
          return json(200, await skillWorkshop.list());
        }
        if (url.pathname === '/api/agent-skills/proposal' && request.method === 'GET') {
          const query = z.object({ proposalId: z.string().min(1).max(500) }).strict().parse(Object.fromEntries(url.searchParams));
          return json(200, await skillWorkshop.inspect(query.proposalId));
        }
        if (url.pathname === '/api/agent-skills/proposal-events' && request.method === 'GET') {
          const query = z.object({ proposalId: z.string().min(1).max(500), afterSequence: z.coerce.number().int().nonnegative().optional() }).strict().parse(Object.fromEntries(url.searchParams));
          return json(200, await skillWorkshop.events(query.proposalId, query.afterSequence));
        }
        if (url.pathname === '/api/agent-skills/reviews' && request.method === 'GET') {
          const query = z.object({ savedId: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().parse(Object.fromEntries(url.searchParams));
          return json(200, query.savedId ? skillWorkshop.saved(query.savedId) : skillWorkshop.savedList());
        }
        if (url.pathname === '/api/agent-skills/keep-review' && request.method === 'POST') return json(200, await skillWorkshop.keep(device, await commandBody(request)));
        if (url.pathname === '/api/agent-skills/management' && request.method === 'GET') {
          z.object({}).strict().parse(Object.fromEntries(url.searchParams)); return json(200, skillManagement.state(device));
        }
        if (url.pathname === '/api/agent-skills/management/access' && request.method === 'POST') return json(200, await skillManagement.access(device, await commandBody(request)));
        if (url.pathname === '/api/agent-skills/operation' && request.method === 'GET') {
          const query = z.object({ id: z.string().uuid() }).strict().parse(Object.fromEntries(url.searchParams)); return json(200, skillManagement.operation(query.id));
        }
        if (url.pathname === '/api/agent-skills/operation' && request.method === 'POST') return json(202, skillManagement.submit(device, await commandBody(request)));
        if (url.pathname === '/api/agent-skills/operation/check' && request.method === 'POST') {
          const cmd = z.object({ id: z.string().uuid() }).strict().parse(await commandBody(request)); return json(200, await skillManagement.check(cmd.id));
        }
        if (url.pathname === '/api/agent-skills/operation/resolve' && request.method === 'POST') return json(200, skillManagement.resolve(device, await commandBody(request)));
        if(url.pathname==='/api/home/ideas'&&request.method==='GET'){
          const id=url.searchParams.get('id'),kind=url.searchParams.get('kind'),after=url.searchParams.get('after')??'';
          if(kind==='entry')return json(200,ideaPursuits.entry(id??''));
          if(kind==='run')return json(200,ideaPursuits.run(id??'',url.searchParams.get('operation')??''));
          if(id)return json(200,kind==='entries'?ideaPursuits.entries(id,after):kind==='runs'?ideaPursuits.runs(id,after):ideaPursuits.detail(id));
          return json(200,ideaPursuits.list(after));
        }
        if(url.pathname==='/api/home/ideas'&&request.method==='POST')return json(200,ideaPursuits.command(device,await commandBody(request,500000)));
        if(url.pathname==='/api/home/ideas/receipt'&&request.method==='POST')return json(200,ideaPursuits.receipt(device,await commandBody(request,500000)));
        if (url.pathname === '/api/home/library' && request.method === 'GET') return json(200, homeLibrary.state(device));
        if (url.pathname === '/api/assignments/source-checks' && request.method === 'POST') return json(200, workSources.checks(await commandBody(request, 65536)));
        if (url.pathname === '/api/home/library/export' && request.method === 'GET') {
          const exported = homeLibrary.export(url.searchParams);
          response.setHeader('Content-Disposition', 'attachment; filename="nova-library.json"');
          return json(200, exported);
        }
        if (url.pathname === '/api/home/library' && request.method === 'POST') return json(200, homeLibrary.command(device, await commandBody(request, 500000)));
        if (url.pathname === '/api/home/context' && request.method === 'POST') return json(200, homeLibrary.capture(device, await commandBody(request, 20000)));
        if (url.pathname === '/api/home/feed' && request.method === 'GET') return json(200, homeFeed.state(device));
        if (url.pathname === '/api/home/feed/open' && request.method === 'POST') return json(200, homeFeed.destination(device, await commandBody(request, 4096)));
        if (url.pathname === '/api/home/news' && request.method === 'GET') return json(200, newsFeed.state({ following: url.searchParams.get('following') === '1' }));
        if (url.pathname === '/api/home/news' && request.method === 'POST') return json(200, newsFeed.command(device, await commandBody(request, 65536)));
        if (url.pathname === '/api/home/news/receipt' && request.method === 'POST') return json(200, newsFeed.receipt(device, await commandBody(request, 65536)));
        if (url.pathname === '/api/home/news/refresh' && request.method === 'POST') return json(200, await newsFeed.refresh(device, await commandBody(request, 4096)));
        if (url.pathname === '/api/home/news/refresh/receipt' && request.method === 'POST') return json(200, newsFeed.refreshReceipt(device, await commandBody(request, 4096)));
        if (url.pathname === '/api/agents/task-help/recent' && request.method === 'GET') return json(200,agentActivity.recentTaskHelp());
        if (url.pathname === '/api/agents/task-help' && request.method === 'GET') return json(200,agentActivity.taskHelp(Object.fromEntries(url.searchParams)));
        if (url.pathname === '/api/agents/task-help/decision' && request.method === 'POST') {
          const input=await commandBody(request,4096);
          reauthorize.get(request)!();
          return json(200,agentActivity.chooseAdvice(device,input));
        }
        if (url.pathname === '/api/agents/task-help' && request.method === 'POST') {
          const input=await commandBody(request,4096);
          reauthorize.get(request)!();
          return json(200,agentActivity.requestHelp(device,input));
        }
        if (url.pathname === '/api/agents/activity' && request.method === 'GET') return json(200, agentActivity.state());
        if (url.pathname === '/api/agents/activity' && request.method === 'POST') return json(200, agentActivity.command(device, await commandBody(request, 12000)));
        if (url.pathname === '/api/agents/meetings' && request.method === 'GET') {
          if ([...url.searchParams.keys()].some(key => key !== 'meetingId') || url.searchParams.getAll('meetingId').length > 1) throw new Fault(400, 'meeting_query', 'Choose one saved discussion.');
          const meetingId = url.searchParams.get('meetingId');
          return json(200, meetingId ? hubMeetings.detail(z.string().uuid().parse(meetingId)) : hubMeetings.state());
        }
        if (url.pathname === '/api/agents/meetings' && request.method === 'POST') return json(200, hubMeetings.command(device, await commandBody(request)));
        if (url.pathname === '/api/agents/hub/roles' && request.method === 'POST') {
          const input = await commandBody(request, 8192);
          reauthorize.get(request)?.();
          return json(200, saveTeamRoles(store, device, input));
        }
        if (url.pathname === '/api/agents/hub/layout' && request.method === 'POST') return json(200, agentHub.changeLayout(device, await commandBody(request)));
        if (url.pathname === '/api/agents/hub' && request.method === 'GET') {
          const query = z.object({ before: z.string().min(1).max(100).optional(), agentId: z.string().min(1).max(100).optional(), archived: z.enum(['true', 'false']).optional() }).strict().refine(q => !(q.before && q.agentId)).parse(Object.fromEntries(url.searchParams));
          return json(200, { ...agentHub.state(query.before, query.archived === 'true', query.agentId), teamRoles: readTeamRoles(store) });
        }
        if (url.pathname === '/api/agent-routines/save' && request.method === 'POST') return json(200, agentRoutines.save(device, await commandBody(request)));
        if (url.pathname === '/api/agent-routines/preview' && request.method === 'POST') return json(200, agentRoutines.preview(await commandBody(request)));
        if (url.pathname === '/api/assignments/state' && request.method === 'GET') {
          const query = z.object({ assignmentId: z.string().min(1).max(100).optional(), before: z.string().uuid().optional() }).strict().parse(Object.fromEntries(url.searchParams));
          return json(200, assignments.state(query.assignmentId, query.before));
        }
        if (url.pathname === '/api/assignments/approvals' && request.method === 'GET') { const ids = new Set(assignments.approvalTargets().map(target => target.id)); const state = approvals.state(); return json(200, { ...state, items: state.items.filter(item => ids.has(item.conversationId)) }); }
        if (url.pathname==='/api/assignments/connected-work-list' && request.method==='GET') return json(200,assignments.connectedWorkList());
        const connectedDetail = /^\/api\/assignments\/connected\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (connectedDetail && request.method==='GET') return json(200,assignments.connectedDetail(connectedDetail[1]));
        if (request.method==='POST' && url.pathname==='/api/assignments/connected/review') return json(202,assignments.startConnectedAction(device,'review',await commandBody(request)));
        if (request.method==='POST' && url.pathname==='/api/assignments/connected/revise') return json(202,assignments.startConnectedAction(device,'revise',await commandBody(request)));
        if (request.method==='POST' && url.pathname==='/api/assignments/connected/accept') return json(200,assignments.connectedDetail(assignments.connected.accept(device,await commandBody(request))));
        if (request.method==='POST' && url.pathname==='/api/assignments/connected/save') return json(200,assignments.connected.save(device,await commandBody(request)));
        if (url.pathname === '/api/assignments/start' && request.method === 'POST') return json(202, assignments.start(device, await commandBody(request)));
        if (url.pathname === '/api/assignments/stop' && request.method === 'POST') return json(200, assignments.stop(device, await commandBody(request)));
        if (url.pathname === '/api/assignments/acknowledge' && request.method === 'POST') return json(200, assignments.acknowledgeUnresolved(device, await commandBody(request)));
        const assignmentMatch = /^\/api\/assignments\/attempt\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (assignmentMatch && request.method === 'GET') return json(200, assignments.detail(assignmentMatch[1]));
        const assignmentCheck = /^\/api\/assignments\/check\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (assignmentCheck && request.method === 'GET') return json(200, await assignments.reconcile(assignmentCheck[1]));
        if (url.pathname === '/api/contacts/address-books' && request.method === 'POST') return json(200, addressBooks.state(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/address-browse' && request.method === 'POST') return json(200, await addressBooks.browse(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/address-import' && request.method === 'POST') return json(200, addressBooks.import(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/address-sync' && request.method === 'POST') return json(200, await addressBooks.sync(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/address-link' && request.method === 'POST') return json(200, addressBooks.changeLink(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/crm' && request.method === 'POST') return json(200, contactCrm.read(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/activity' && request.method === 'POST') return json(200, contactCrm.saveActivity(device, await commandBody(request)));
        if (url.pathname === '/api/contacts/organization' && request.method === 'POST') return json(200, contactCrm.saveOrganization(device, await commandBody(request)));
        if (url.pathname === '/api/content/from-output' && request.method === 'POST') return json(200, store.createContentFromOutput(device, await commandBody(request)));
        if (url.pathname === '/api/profile/progress' && request.method === 'GET') return json(200, store.profileProgress());
        if (url.pathname === '/api/profile/week' && request.method === 'GET') return json(200, profileWeek.state(profileReadQuery(url.searchParams)));
        if (url.pathname === '/api/profile/week/activity' && request.method === 'GET') return json(200, profileWeek.day(profileReadQuery(url.searchParams)));
        if (url.pathname === '/api/profile/week/history' && request.method === 'GET') return json(200, profileWeek.history(profileReadQuery(url.searchParams)));
        if (url.pathname === '/api/profile/week/note' && request.method === 'GET') return json(200, profileWeekNotes.state(profileReadQuery(url.searchParams)));
        if (url.pathname === '/api/profile/week/notes' && request.method === 'GET') return json(200, profileWeekNotes.index(profileReadQuery(url.searchParams)));
        if (url.pathname === '/api/profile/week/note' && request.method === 'POST') return json(200, profileWeekNotes.save(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/groups' && request.method === 'GET') return json(200, assistantGroups.read(device, groupReadQuery(url.searchParams)));
        if (url.pathname === '/api/assistant/groups' && request.method === 'POST') return json(200, assistantGroups.save(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/group-preparations' && request.method === 'GET') return json(200, assistantGroupPreparations.read(device, groupPreparationQuery(url.searchParams)));
        if (url.pathname === '/api/assistant/group-preparations' && request.method === 'POST') return json(200, assistantGroupPreparations.save(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/group-preparations/preview' && request.method === 'POST') return json(200, assistantGroupPreparations.preview(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/group-execution' && request.method === 'GET')
          return json(200, assistantGroupExecutions.readQuery(device, groupExecutionQuery(url.searchParams)));
        if (url.pathname === '/api/assistant/group-execution' && request.method === 'POST')
          return json(200, await assistantGroupExecutions.command(device, await commandBody(request), reauthorize.get(request)!));
        if (url.pathname === '/api/assistant/group-execution/observe' && request.method === 'POST')
          return json(200, await assistantGroupExecutions.observe(device, await commandBody(request), reauthorize.get(request)!));
        if (url.pathname === '/api/profile/studio' && request.method === 'GET') return json(200, profileStudio.state());
        if (url.pathname === '/api/profile/studio' && request.method === 'POST') return json(200, profileStudio.save(device, await commandBody(request)));
        if (url.pathname === '/api/profile/history' && request.method === 'GET') return json(200, store.profileHistory(z.string().min(1).max(200).optional().parse(url.searchParams.get('before') ?? undefined)));
        if (url.pathname === '/api/profile/quests' && request.method === 'POST') return json(200, store.saveQuest(device, await commandBody(request)));
        if (url.pathname === '/api/content/library' && request.method === 'GET') return json(200, contentWorkspace.library());
        if (url.pathname === '/api/content/library/receipt' && request.method === 'POST') return json(200, contentWorkspace.libraryReceipt(device, await commandBody(request)));
        if (url.pathname === '/api/content/workspace/receipt' && request.method === 'POST') return json(200, contentWorkspace.receipt(device, await commandBody(request)));
        if (url.pathname === '/api/content/workspace' && request.method === 'POST') return json(200, await contentWorkspace.command(device, await commandBody(request)));
        if (url.pathname === '/api/content/state' && request.method === 'GET') return json(200, contentWorkspace.state(z.string().min(1).max(100).parse(url.searchParams.get('id'))));
        if (url.pathname === '/api/content/result' && request.method === 'GET') return json(200, contentWorkspace.result(z.uuid().parse(url.searchParams.get('id'))));
        if (url.pathname === '/api/content/package' && request.method === 'GET') {
          const query=z.object({id:z.string().min(1).max(100),revision:z.coerce.number().int().positive()}).strict().parse(Object.fromEntries(url.searchParams));
          const file=exportContentPackage(store,query.id,query.revision);
          response.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,'Content-Length':file.bytes.length,'Cache-Control':'no-store'});return response.end(file.bytes);
        }
        if (url.pathname === '/api/content/from-assignment' && request.method === 'POST') return json(200, store.createContentFromAssignment(device, await commandBody(request)));
        if (['/api/attachments', '/api/contacts/photo'].includes(url.pathname) && request.method === 'POST') {
          const data = await commandBody(request);
          if (!data || ['requestId', 'epoch', 'name', 'base64'].some(key => typeof data[key] !== 'string')) throw new Fault(400, 'invalid_upload', 'The attachment upload was incomplete.');
          return json(200, url.pathname === '/api/contacts/photo' ? await uploadContactPhoto(store, device, data) : store.upload(device, data.requestId, data.epoch, data.name, data.base64));
        }
        const match = /^\/api\/attachments\/([a-z0-9-]{36})$/.exec(url.pathname);
        if (match && request.method === 'GET') {
          if (url.searchParams.has('pdfPage')) {
            workSources.assertFileAccess(match[1]);
            const query = z.object({ pdfPage: z.coerce.number().int().min(1).max(1000), sha256: z.string().regex(/^[a-f0-9]{64}$/), size: z.coerce.number().int().nonnegative() }).strict().parse(Object.fromEntries(url.searchParams));
            const file = store.blobMetadata(match[1]);
            if (query.sha256 !== file.sha256 || query.size !== file.size) throw new Fault(409, 'attachment_changed', 'The saved PDF version could not be verified.');
            if (!/\.pdf$/i.test(file.name)) throw new Fault(400, 'source_format', 'Choose a saved PDF.');
            const saved = store.download(file.id);
            return await sendPdfPage(saved.bytes, file.sha256, query.pdfPage);
          }
          const file = store.download(match[1]);
          const preview = url.searchParams.get('preview') === '1' ? imagePreviewType(file.bytes) : undefined;
          response.writeHead(200, { 'Content-Type': preview ?? 'application/octet-stream', 'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.metadata.name)}`, 'Content-Length': file.bytes.length, 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'" });
          return response.end(file.bytes);
        }
        if (url.pathname === '/api/accounts' && request.method === 'GET') { const state = accounts.state(device); return json(200, remote ? { ...state, clients: state.clients.map(({ provider, configured, revision }) => ({ provider, configured, revision })), attempts: [] } : state); }
        const configurationReceipt = /^\/api\/accounts\/configuration-receipts\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (configurationReceipt && request.method === 'GET') return json(200, accounts.configurationReceipt(device, configurationReceipt[1]));
        if (url.pathname === '/api/accounts/configure' && request.method === 'POST') return json(200, accounts.configure(device, await commandBody(request)));
        if (url.pathname === '/api/accounts/start' && request.method === 'POST') return json(202, await accounts.start(device, await commandBody(request)));
        if (url.pathname === '/api/accounts/cancel' && request.method === 'POST') return json(200, accounts.cancel(device, await commandBody(request)));
        if (url.pathname === '/api/accounts/disconnect' && request.method === 'POST') return json(200, accounts.disconnect(device, await commandBody(request)));
        if (url.pathname === '/api/mail/triage/prepare' && request.method === 'POST') return json(200, await mailTriage.prepare(device, await commandBody(request)));
        if (url.pathname === '/api/mail/triage/displayed' && request.method === 'POST') return json(200, await mailTriage.displayed(device, await commandBody(request)));
        if (url.pathname === '/api/mail/triage/read' && request.method === 'POST') return json(200, mailTriage.read(device, await commandBody(request)));
        if (url.pathname === '/api/mail/triage/confirm' && request.method === 'POST') return json(200, await mailTriage.confirm(device, await commandBody(request)));
        if (url.pathname === '/api/mail/triage/reconcile' && request.method === 'POST') return json(200, await mailTriage.reconcile(device, await commandBody(request)));
        if (url.pathname === '/api/mail/reply-links' && request.method === 'GET') return json(200, replyLinks.read(device));
        if (url.pathname === '/api/mail/reply-links' && request.method === 'POST') {
          const input = await commandBody(request, 8192);
          reauthorize.get(request)?.();
          return json(200, replyLinks.change(device, input));
        }
        if (url.pathname === '/api/mail/delivery/prepare' && request.method === 'POST') return json(200, await mailDelivery.prepare(device, await commandBody(request, 40 * 1024 * 1024)));
        if (url.pathname === '/api/mail/delivery/open' && request.method === 'POST') return json(200, await mailDelivery.openDraft(device, await commandBody(request)));
        if (url.pathname === '/api/mail/delivery/reconcile' && request.method === 'POST') return json(200, await mailDelivery.reconcile(device, await commandBody(request)));
        if (url.pathname === '/api/mail/delivery/read' && request.method === 'POST') return json(200, mailDelivery.read(device, await commandBody(request)));
        if (url.pathname === '/api/mail/files' && request.method === 'POST') return json(200, new MailFiles(store).upload(device, await commandBody(request, 15 * 1024 * 1024)));
        if (url.pathname === '/api/mail/files/read' && request.method === 'POST') return json(200, new MailFiles(store).read(device, await commandBody(request)));
        if (url.pathname === '/api/mail/delivery/file' && request.method === 'POST') return json(200, mailDelivery.readFile(device, await commandBody(request)));
        if (url.pathname === '/api/mail/delivery/confirm' && request.method === 'POST') return json(200, await mailDelivery.confirm(device, await commandBody(request)));
        if (url.pathname === '/api/mail/images' && request.method === 'POST') return json(200, await mailImages.read(device, await commandBody(request)));
        if (url.pathname === '/api/mail/read' && request.method === 'POST') {
          const input = await commandBody(request), result = await mail.read(device, input);
          mailImages.remember(device, (input as { epoch: string }).epoch, result);
          return json(200, result);
        }
        if (url.pathname === '/api/mail/index/read' && request.method === 'POST') return json(200, await mailIndex.read(device, await commandBody(request)));
        if (url.pathname === '/api/mail/index/command' && request.method === 'POST') return json(200, await mailIndex.command(device, await commandBody(request)));
        if (url.pathname === '/api/accounts/probe' && request.method === 'POST') return json(200, await accounts.probe(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/service' && request.method === 'GET') return json(200, agentServiceInfo(gateway.serviceInfo?.()));
        if (url.pathname === '/api/assistant/runtime' && request.method === 'GET') return json(200, runtime?.status() ?? { state: 'unavailable', message: 'This test transport has no managed runtime.' });
        if (url.pathname === '/api/assistant/voice/catalog' && request.method === 'GET') return json(200, await voice.read());
        const voiceMatch = /^\/api\/assistant\/voice\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (voiceMatch && request.method === 'GET') return json(200, calls.read(device, voiceMatch[1]));
        const voiceRecovery = /^\/api\/assistant\/voice\/recover\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (voiceRecovery && request.method === 'GET') return json(200, calls.recover(device, voiceRecovery[1]));
        if (url.pathname === '/api/assistant/dictation/offer' && request.method === 'POST') return json(200, await dictation.offer(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/dictation/caption' && request.method === 'POST') return json(200, dictation.caption(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/dictation/start' && request.method === 'POST') return json(202, dictation.start(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/dictation/audio' && request.method === 'POST') return json(200, await dictation.audio(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/dictation/end' && request.method === 'POST') return json(200, await dictation.end(device, await commandBody(request)));
        if (url.pathname.startsWith('/api/assistant/dictation/') && request.method === 'GET') return json(200, dictation.read(device, url.pathname.split('/').at(-1)!));
        if (url.pathname === '/api/assistant/voice/start' && request.method === 'POST') return json(202, calls.start(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/voice/offer' && request.method === 'POST') return json(200, await calls.offer(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/voice/pulse' && request.method === 'POST') return json(200, await calls.pulse(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/voice/finals' && request.method === 'POST') return json(200, await calls.finals(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/voice/consult' && request.method === 'POST') return json(200, await calls.consult(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/voice/end' && request.method === 'POST') return json(200, await calls.end(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/setup-request' && request.method === 'GET') return json(200, setupRequests.read(device, Object.fromEntries(url.searchParams)));
        if (url.pathname === '/api/assistant/setup-request/close' && request.method === 'POST') return json(200, setupRequests.closeRequest(device, await commandBody(request, 8192)));
        if (url.pathname === '/api/assistant/sign-in' && request.method === 'GET') return json(200, signIn?.status() ?? { state: 'idle', message: 'Connect this host’s managed runtime to sign in here.' });
        if (url.pathname === '/api/assistant/usage' && request.method === 'GET') return json(200, await assistantUsage.read());
        if (url.pathname === '/api/assistant/account' && request.method === 'GET') return json(200, await chatGptAccount?.read(url.searchParams.get('refresh') === '1') ?? { state: 'unavailable', emails: [], profileCount: 0, message: 'Check the saved account on the host running your Assistant.' });
        if (url.pathname === '/api/assistant/sign-in/start' && request.method === 'POST') {
          if (!signIn) throw new Fault(503, 'signin_unavailable', 'This host cannot start OpenClaw sign-in.');
          const input = await commandBody(request);
          if (web && input && typeof input === 'object' && 'method' in input && input.method === 'browser') throw new Fault(409, 'server_device_signin', 'Use a sign-in code on this server. Browser callback sign-in needs a separately prepared host connection.');
          return json(202, await signIn.start(device, input));
        }
        if (url.pathname === '/api/assistant/sign-in/cancel' && request.method === 'POST') {
          if (!signIn) throw new Fault(503, 'signin_unavailable', 'This host cannot manage OpenClaw sign-in.');
          return json(200, await signIn.cancel(device, await commandBody(request)));
        }
        if (url.pathname === '/api/assistant/runtime/start' && request.method === 'POST') {
          const input = assistantRequestSchema.strict().parse(await commandBody(request));
          if (input.epoch !== store.epoch) throw new Fault(409, 'epoch_changed', 'Review setup after workspace recovery.');
          if (!runtime) throw new Fault(503, 'runtime_unavailable', 'No managed runtime is available.');
          const setupRequest = setupRequests.start(device, 'runtime-start', input, async () => { const result = await runtime.start(); return { applied: result.state === 'running' }; });
          return json(202, { ...runtime.status(), setupRequest });
        }
        if (url.pathname === '/api/assistant/search' && request.method === 'POST') return json(200, await assistant.search(await commandBody(request)));
        if (url.pathname === '/api/assistant/browse' && request.method === 'POST') return json(200, await assistant.browse(await commandBody(request)));
        if (url.pathname === '/api/assistant/approval/resolve' && request.method === 'POST') return json(200, await approvals.resolve(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/approval/check' && request.method === 'POST') return json(200, await approvals.check(await commandBody(request)));
        if (url.pathname === '/api/assistant/question/resolve' && request.method === 'POST') return json(200, await questions.resolve(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/question/check' && request.method === 'POST') return json(200, await questions.check(await commandBody(request)));
        if (url.pathname === '/api/assistant/question/dismiss' && request.method === 'POST') return json(200, questions.dismiss(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation-cleanup' && request.method === 'GET') return json(200, url.searchParams.has('id') ? conversationCleanup.get(url.searchParams.get('id')!) : conversationCleanup.list(Number(url.searchParams.get('offset') ?? 0), Number(url.searchParams.get('limit') ?? 20)));
        if (url.pathname === '/api/assistant/conversation-cleanup/prepare' && request.method === 'POST') return json(200, conversationCleanup.prepare(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation-cleanup/decide' && request.method === 'POST') return json(200, await conversationCleanup.decide(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation-cleanup/permanent' && request.method === 'GET') return json(200, url.searchParams.has('id') ? conversationCleanup.permanent.get(url.searchParams.get('id')!) : conversationCleanup.listPermanent(Number(url.searchParams.get('offset') ?? 0), Number(url.searchParams.get('limit') ?? 20)));
        if (url.pathname === '/api/assistant/conversation-cleanup/permanent/prepare' && request.method === 'POST') return json(200, conversationCleanup.permanent.prepare(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation-cleanup/permanent/decide' && request.method === 'POST') {
          const input = await commandBody(request), authorize = reauthorize.get(request)!;
          const result = conversationCleanup.permanent.decide(device, input, () => {
            if (closing) throw new Fault(503, 'service_closing', 'Check the original result after the workspace restarts.');
            authorize();
          });
          return json(result.running ? 202 : 200, result);
        }
        if (url.pathname === '/api/assistant/reply' && request.method === 'GET') {
          const cursor = replyCursor(url.searchParams);
          const abort = new AbortController(), disconnected = () => abort.abort();
          const check = () => {
            reauthorize.get(request)!();
            if (closing || store.epoch !== cursor.epoch || response.destroyed)
              throw new Fault(409, 'reply_scope', 'Check the current conversation.');
          };
          response.once('close', disconnected);
          try {
            const update = await assistant.readReply(cursor, abort.signal, check);
            check();
            return json(200, update);
          } finally { response.removeListener('close', disconnected); }
        }
        if (url.pathname === '/api/assistant/state' && request.method === 'GET') {
          const current = observations.withHints(assistant.state(device)), ids = new Set(current.conversations.map(conversation => conversation.id)), state = approvals.state();
          // Assignments have their own review surface. Their IDs cannot be
          // selected as ordinary conversations by the Assistant sidebar.
          return json(200, { ...current, approvals: { ...state, items: state.items.filter(item => ids.has(item.conversationId)) }, questions: questions.state() });
        }
        const retainedTranscript = /^\/api\/assistant\/retained\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (retainedTranscript && request.method === 'GET') return json(200, assistant.retainedTranscriptReview(retainedTranscript[1]));
        if (url.pathname === '/api/assistant/retained/export' && request.method === 'POST') return json(200, assistant.exportRetainedTranscript(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/steer' && request.method === 'POST') return json(202, assistant.submit(device, await commandBody(request), true));
        if (url.pathname === '/api/assistant/queue' && request.method === 'POST') return json(200, assistant.enqueue(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/queue/edit' && request.method === 'POST') return json(200, assistant.editQueued(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/queue/order' && request.method === 'POST') return json(200, assistant.reorderQueue(device, await commandBody(request)));
        if (url.pathname.startsWith('/api/assistant/access/') && request.method === 'GET') return json(200, await assistant.readAccess(url.pathname.split('/').at(-1)!));
        if (url.pathname === '/api/assistant/queue/state' && request.method === 'POST') return json(200, assistant.setQueueState(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/queue/run' && request.method === 'POST') return json(200, assistant.runQueued(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/models' && request.method === 'GET') {
          const mode = url.searchParams.get('discovery');
          if (url.search && (url.searchParams.size !== 1 || (mode !== 'auto' && mode !== 'refresh')))
            throw new Fault(400, 'model_query', 'Use the connected Assistant catalog.');
          const epoch = store.epoch;
          const check = () => {
            // Check shutdown before touching the Store. Provider work may
            // settle after its original browser connection has closed.
            if (closing || response.destroyed) throw new Fault(503, 'model_closed', 'Return to the current workspace.');
            reauthorize.get(request)!();
            if (epoch !== store.epoch) throw new Fault(409, 'model_scope', 'Reconnect to the current workspace.');
          };
          if (!gateway.discoverModels) {
            if (mode !== null)
              throw new Fault(501, 'model_discovery', 'The connected Assistant only provides its prepared model list.');
            // A legacy transport has no authority callback. Its read may
            // still need the Store, so normal service drain must own it.
            const models = await gateway.models();
            check();
            return json(200, models);
          }
          if (discoveryReads.size >= 24)
            throw new Fault(429, 'model_busy', 'A catalog check is in progress.');
          let stop!: () => void;
          const stopped = new Promise<never>((_, reject) => {
            stop = () => reject(new Fault(503, 'model_closed', 'The catalog check ended.'));
          });
          discoveryReads.add(stop); response.once('close', stop);
          try {
            check();
            const models = await Promise.race([gateway.discoverModels(mode === 'auto' || mode === 'refresh' ? mode : 'prepared', check), stopped]);
            check();
            return json(200, models);
          } finally {
            discoveryReads.delete(stop); response.removeListener('close', stop);
          }
        }
        if (url.pathname === '/api/assistant/memory' && request.method === 'POST') return json(200, assistant.memory.change(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation/remove' && request.method === 'POST') return json(200, await assistant.removals.remove(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/message-pin' && request.method === 'POST') return json(200, assistant.pins.change(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/outputs' && request.method === 'GET') return json(200, assistant.outputs());
        if (url.pathname === '/api/assistant/outputs' && request.method === 'POST') return json(200, assistant.saveOutput(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/artifact/save' && request.method === 'POST') return json(200, await assistant.saveArtifact(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/artifact/read' && request.method === 'POST') {
          const pdfQuery = url.searchParams.has('pdfPage') ? z.object({ pdfPage: z.coerce.number().int().min(1).max(1000), sha256: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().parse(Object.fromEntries(url.searchParams)) : undefined;
          const file = await assistant.readArtifact(await commandBody(request));
          if (pdfQuery) {
            if (pdfQuery.sha256 && pdfQuery.sha256 !== file.sha256) throw new Fault(409, 'attachment_changed', 'The original PDF changed. Reopen it to view its current pages.');
            return await sendPdfPage(file.bytes, file.sha256, pdfQuery.pdfPage);
          }
          const preview = imagePreviewType(file.bytes);
          response.writeHead(200, { 'Content-Type': preview ?? 'application/octet-stream', 'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Content-Length': file.bytes.length, 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'", 'X-Artifact-SHA256': file.sha256 });
          return response.end(file.bytes);
        }
        if (url.pathname === '/api/assistant/connection' && request.method === 'POST') {
          const input = connectionSchema.parse(await commandBody(request));
          if (input.epoch !== store.epoch) throw new Fault(409, 'epoch_changed', 'Review this connection after recovery.');
          if (!(gateway instanceof Gateway)) throw new Fault(400, 'injected_gateway', 'This test transport cannot be configured.');
          const setupRequest = setupRequests.start(device, 'gateway-connect', input, async () => { await gateway.configure(input.url, input.token); return { applied: true }; });
          return json(202, { ...gateway.status(), setupRequest });
        }
        if (url.pathname === '/api/assistant/conversation/recover-settings' && request.method === 'POST') return json(200, await assistant.recoverSettings(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation/fork' && request.method === 'POST') return json(200, await assistant.fork(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/account/order' && request.method === 'POST') {
          if (!chatGptAccount) throw new Fault(503, 'account_unavailable', 'Account selection is unavailable on this host.');
          return json(200, await chatGptAccount.configureOrder(device, await commandBody(request)));
        }
        if (url.pathname === '/api/assistant/conversation/account' && request.method === 'POST') return json(200, await assistant.selectAccount(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation/resume' && request.method === 'POST') return json(200, await assistant.continuations.resume(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation/resume/check' && request.method === 'POST') return json(200, await assistant.continuations.recover(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversations' && request.method === 'POST') return json(200, await assistant.create(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/conversation/direct-connect' && request.method === 'POST') return json(200, await assistant.connectDirect(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/plan/approve' && request.method === 'POST') return json(200, assistant.plans.decide(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/plan/amend' && request.method === 'POST') return json(200, assistant.plans.decide(device, await commandBody(request), true));
        if (url.pathname === '/api/assistant/plan/hold' && request.method === 'POST') return json(200, assistant.plans.hold(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/plan/cancel' && request.method === 'POST') return json(200, assistant.plans.hold(device, await commandBody(request), true));
        if (url.pathname === '/api/assistant/submit' && request.method === 'POST') {
          if (gateway.status().state === 'unconfigured') throw new Fault(503, 'assistant_unverified', 'Assistant execution is not configured. The draft remains saved; nothing was dispatched.');
          return json(200, await assistant.submitRequest(device, await commandBody(request)));
        }
        if (url.pathname === '/api/assistant/conversation/edit' && request.method === 'POST') return json(200, await assistant.edit(device, await commandBody(request)));
        if (url.pathname === '/api/projects/organize' && request.method === 'POST') return json(200, store.organizeProject(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/draft/remove' && request.method === 'POST') return json(200, store.removeDraft(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/draft/organize' && request.method === 'POST') return json(200, store.organizeDraft(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/cancel' && request.method === 'POST') return json(200, await assistant.cancel(device, assistantRequestSchema.extend({ operationId: z.string().uuid() }).strict().parse(await commandBody(request))));
        const historyMatch = /^\/api\/assistant\/history\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (historyMatch && request.method === 'GET') {
          const offset = url.searchParams.has('offset') ? z.coerce.number().int().min(0).parse(url.searchParams.get('offset')) : undefined;
          const messageId = url.searchParams.get('messageId') ?? undefined;
          if (messageId && messageId.length > 1000) throw new Fault(400, 'message_identity', 'This message identity is invalid.');
          return json(200, await assistant.historyForReading(historyMatch[1], { offset, messageId, resume: url.searchParams.get('resume') === '1' }));
        }
        if (url.pathname === '/api/assistant/read-aloud/catalog' && request.method === 'GET') return json(200, await speechPlayback.catalog());
        if (url.pathname === '/api/assistant/read-aloud/speak' && request.method === 'POST') return json(200, await speechPlayback.speak(device, await commandBody(request)));
        if (url.pathname === '/api/assistant/goal' && request.method === 'POST') return json(200, await assistant.changeGoal(device, await commandBody(request)));
        const goalMatch = /^\/api\/assistant\/goal\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (goalMatch && request.method === 'GET') return json(200, await assistant.goal(goalMatch[1]));
        const reconcileMatch = /^\/api\/assistant\/reconcile\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (reconcileMatch && request.method === 'GET') return json(200, await assistant.reconcile(reconcileMatch[1]));
        throw new Fault(404, 'not_found', 'This operation is unavailable.');
      }
      if (request.method !== 'GET' || !options.clientDirectory) throw new Fault(404, 'not_found', 'Open the Nova Dream client.');
      const namespace = /^\/__(frontend|bundled)\/([a-f0-9]{64})\/(.*)$/.exec(url.pathname);
      if(url.pathname.startsWith('/__frontend/')||url.pathname.startsWith('/__bundled/')) {
        if(!namespace)throw new Fault(404,'not_found','This interface asset is unavailable.');
        if(namespace[1]==='frontend') {
          if(!frontend)throw new Fault(404,'not_found','This interface asset is unavailable.');
          const asset=decodeURIComponent(namespace[3]||'index.html');
          if(asset==='index.html'||extname(asset)==='.html')throw new Fault(404,'not_found','Open the workspace address.');
          let bytes:Buffer;try{bytes=frontend.read(namespace[2],asset);}catch{throw new Fault(404,'not_found','This interface asset is unavailable.');}
          const type=mime[extname(namespace[3]||'index.html')];if(!type)throw new Fault(404,'not_found','This interface asset is unavailable.');
          // Overlay HTML is served only by the ordinary app route, so an old
          // namespace cannot be used to create a stale application document.
          response.writeHead(200,{'Content-Type':type,'Cache-Control':'private, max-age=31536000, immutable'});response.end(bytes);return;
        }
        if(namespace[2]!==options.candidateId)throw new Fault(404,'not_found','This bundled interface is unavailable.');
      }
      const root = resolve(options.clientDirectory);
      const path = resolve(root, namespace ? decodeURIComponent(namespace[3]||'index.html') : `.${decodeURIComponent(url.pathname)}`);
      if (path !== root && !path.startsWith(root + sep)) throw new Fault(403, 'path_rejected', 'This path is not available.');
      let file = path;
      try { if (!(await stat(file)).isFile()) file = resolve(root, 'index.html'); } catch { if (extname(path)) throw new Fault(404, 'not_found', 'This file is unavailable.'); file = resolve(root, 'index.html'); }
      const contentType = mime[extname(file)];
      if (!contentType) throw new Fault(404, 'not_found', 'This file is unavailable.');
      let bytes:Buffer = await readFile(file);
      // The frozen HTML is a template: inject the serving candidate after its
      // hash is known, avoiding a circular build hash or a separate identity fetch.
      let content:Buffer|string=bytes;
      if(file===resolve(root,'index.html')&&options.candidateId) {
        let identity:FrontendIdentity={id:options.candidateId,version:options.version??'0.0.0',buildVersion:options.buildVersion??'0.0.0',source:'bundled'};
        const selected=!namespace?frontend?.selected():undefined;
        if(selected?.manifest){identity=selected.identity;try{bytes=frontend!.read(identity.id,'index.html');}catch{throw new Fault(503,'frontend_unavailable','The selected interface needs host review. Saved work is kept.');}}
        content=frontendHtml(bytes,options.candidateId,identity,`/__${identity.source==='frontend'?'frontend':'bundled'}/${identity.id}/`);
      }
      response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' }); response.end(content);
    } catch (error) {
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) { response.end(); return; }
      if (error instanceof Fault) return json(error.status, { code: error.code, message: error.message, current: error.current });
      if (error instanceof ProviderError) return json(error.code === 'throttled' ? 429 : error.code === 'permission' ? 403 : error.code === 'reconnect' ? 409 : error.code === 'not_found' ? 404 : 503, { code: `account_provider_${error.code}`, message: error.message, ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}) });
      if (error instanceof ZodError) return json(400, { code: 'validation', message: 'Some fields are invalid. Review your entry and try again.', fields: error.issues.map(i => i.path.join('.')) });
      json(500, { code: 'service_error', message: 'The workspace could not complete this operation. Your existing saved work is kept.' });
    } finally { await transferred?.discard(); }
  };
  const dispatch = (surface: 'desktop' | 'phone' | 'web') => (request: IncomingMessage, response: ServerResponse) => {
    const mutation=request.method==='POST'&&!((request.url??'').startsWith('/api/software-update'))&&!isFeedSemanticPassivePost(request.method,(request.url??'').split('?')[0]);
    if(mutation)++mutationRequests;
    const job = handle(request, response, surface); requests.add(job);
    void job.finally(() => {requests.delete(job);if(mutation)--mutationRequests;}).catch(() => { if (!response.destroyed) response.destroy(); });
  };
  const phoneHost = new PhoneHost(phoneAccess, dispatch('phone'), options.phonePort, options.phoneTransport);
  const server = createServer(dispatch('desktop'));
  const webServer = options.privateWeb ? createServer(dispatch('web')) : undefined;
  if (webServer) { webServer.requestTimeout = 15000; webServer.headersTimeout = 10000; }
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  let taskTimer: ReturnType<typeof setInterval> | undefined, crmTimer: ReturnType<typeof setInterval> | undefined;
  // This owner exists before either listener binds. The same-Store Feed
  // controller attaches before seal; startServer accepts no authority option.
  const drain = new ServiceDrain({
    stopAdmission() {
      closing = true;
      assistant.closeReplyReaders();
      for (const stop of discoveryReads) stop();
      softwareUpdates.close(); homeWeather.close(); newsFeed.close(); companions.close();
      if (taskTimer) clearInterval(taskTimer); if (crmTimer) clearInterval(crmTimer);
      agentRoutines.close(); agentActivity.close();
    },
    async closeListeners() {
      const httpClosed = server.listening ? new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept())) : Promise.resolve();
      const webClosed = webServer?.listening ? new Promise<void>((accept, reject) => webServer.close(error => error ? reject(error) : accept())) : Promise.resolve();
      const timer = setTimeout(() => { server.closeAllConnections(); webServer?.closeAllConnections(); }, 1000);
      try { await Promise.all([httpClosed, webClosed]); } finally { clearTimeout(timer); }
    },
    async settleDependents(waitMs) {
      // Opening requests keep their original promise and deposit any completed
      // or pending child owner before removing the opening-map entry.
      await Promise.allSettled([...requests]);
      await Promise.allSettled([...recoveryOpening.values()]);
      const children = [...recoveryServices.values(), ...recoveryPendingOwners.values()];
      const settled = await Promise.all(children.map(async child => {
        try { await child.close(waitMs); return true; }
        catch (failure) { if (failure instanceof ServiceDrainPendingError) return false; throw failure; }
      }));
      return { localSettled: settled.every(Boolean) };
    },
    async dispose() {
      // Failure or a pending child leaves this original owner reachable. Store
      // closure is a successful final step, never an unconditional finally.
      await backups.close();
      await teamWork.close(); await hostBrowser.close(); await workRepositories.close(); await github.close(); await hubMeetings.close(); await conversationCleanup.close(); await moduleActions.close(); await addressBooks.close(); await phoneHost.close(); await questions.close(); await approvals.close(); await accessControl.close(); await responseControl?.close(); await speechGateway?.close(); await skillManagement.close(); await hostSchedules.close(); await calendarGroups.close(); await Promise.all([calendarWrites.close(), mailTriage.close(), mailDelivery.close(), mailIndex.close(), calendar.close(), accounts.close()]); await dictation.close(); await calls.close(); await assistantGroupExecutions.close(); assistant.close(); await assignments.close(); await subtaskSuggestions.close();
      await nativeUpdateLease?.close(); await signIn?.close(); await setupRequests.close(); await chatGptAccount?.close(); await accountControl.close(); await runtime?.stop(); if (gateway instanceof Gateway) await gateway.stop();
      await transfers.close(); store.close();
    },
  });
  try {
  feedSemantic=createFeedSemanticService(store,newsFeed,gateway,chatGptAccount,phoneAccess,()=>({
    enabled:true,closing,ownOrigin,cookieName,candidateId:options.candidateId,
    ...(options.development?{developmentOrigin:options.developmentOrigin??'http://127.0.0.1:4384'}:{}),
    phoneOrigin:phoneHost.origin,privateWeb:options.privateWeb,
  }),runtime);
  drain.attachFeed(feedSemantic.controller);
  drain.seal();
  await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(options.port, '127.0.0.1', () => { server.off('error', reject); accept(); }); }).then(async () => { if (webServer) await new Promise<void>((accept, reject) => { webServer.once('error', reject); webServer.listen(options.privateWeb!.port, '127.0.0.1', () => { webServer.off('error', reject); accept(); }); }); });
  if (!store.recoveryEffectsPaused) { mailIndex.start(); addressBooks.start(); if(!store.updateMaintenanceHeld)contactCrm.tick();
    assignments.startPolling(); teamWork.start(); subtaskSuggestions.startPolling();
    agentRoutines.start(); hubMeetings.startPolling(); agentActivity.start(); }
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Unexpected listening address');
  ownOrigin = `http://127.0.0.1:${address.port}`;
  void softwareUpdates.start();
  // Resume only after the service owns its listening address. A competing
  // launch that failed to bind must not create another managed process.
  if (!store.recoveryEffectsPaused) { void runtime?.resume(); if (phoneAccess.enabled) void phoneHost.reconcile(); }
  taskTimer = setInterval(() => { if (store.recoveryEffectsPaused||store.updateMaintenanceHeld) return; try { store.tickTasks(); calendar.reminders.tick(); } catch { /* Persisted schedules remain retryable on the next tick or snapshot. */ } }, 1000); taskTimer.unref();
  crmTimer = setInterval(() => { if (store.recoveryEffectsPaused||store.updateMaintenanceHeld) return; try { contactCrm.tick(); } catch { /* Contact settings and existing Tasks remain available for retry. */ } }, 60000); crmTimer.unref();
  newsFeed.start();
  const close = (waitMs?: number) => drain.close(waitMs);

  return { origin: ownOrigin, privateWebOrigin: webServer?.address() && typeof webServer.address() === 'object' ? `http://127.0.0.1:${(webServer.address() as import('node:net').AddressInfo).port}` : undefined, conversationCleanup, moduleActions, phoneHost, phoneAccess, store, assistant, observations, approvals, questions, assignments, subtaskSuggestions, agentRoutines, hubMeetings, skillWorkshop, skillManagement, gateway, runtime, calls, accounts, calendar, calendarWrites, calendarGroups, mailIndex, mailDelivery, mailTriage, prepareWorkspaceSwitch: () => softwareUpdates.prepareWorkspaceSwitch(), refreshWorkspaceUpdates: () => softwareUpdates.refresh(), finishWorkspaceSwitch: () => softwareUpdates.finishWorkspaceSwitch(), drainStatus: () => drain.status(), close };
  } catch (failure) { return drain.failedStart(failure); }
}
