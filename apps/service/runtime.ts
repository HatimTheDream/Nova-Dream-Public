import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync, lstatSync, openSync, fsyncSync, closeSync, renameSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { dirname, join, resolve, isAbsolute, delimiter } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import {feedRuntimeFingerprint,type FeedRuntimeFiles} from './feed-runtime-files.js';
import { Fault, Store } from './store.js';
import { Gateway } from './gateway.js';
import { BrowserNetwork } from './browser-network.js';
import { withWorkerPlugin } from './worker-runtime-config.js';
import { withModulePlugin } from './module-runtime-config.js';
import { withSourcePlugin } from './source-runtime-config.js';
import { withAccountPlugin } from './account-runtime-config.js';
import { withDirectAgentPlugin, prepareDirectWorkspace, prepareGroupWorkspace, qualifyDirectRuntimeConfiguration } from './direct-agent-runtime-config.js';
import { assertGroupConfiguration } from './group-runtime-policy.js';
import { directPluginFiles } from './direct-agent-runtime-files.js';
import { directConfigurationHash, assertDirectConfiguration, directPluginId } from './direct-agent-runtime-policy.js';
import type { DirectRuntimeIdentity } from './direct-agent-owner.js';
import { chatGptProfileIdSchema } from '../../packages/domain/chatgpt-accounts.js';
import { qualifyNativeUpdateStartup } from './update-native-startup.js';
import type { RuntimeStatus } from '../../packages/domain/runtime.js';
import type { ChatGptSignInMethod } from '../../packages/domain/sign-in.js';
export type { RuntimeStatus } from '../../packages/domain/runtime.js';

type RuntimeConfiguration = { port: number; token: string; entry: string };
type FeedSpawnObservation=Readonly<{files:Readonly<FeedRuntimeFiles>;fingerprint:string;runtimeConfiguration:string}>;
const delay = (ms: number) => new Promise(r => setTimeout(r, ms));
// Chromium appends its own directory and SingletonSocket to TMPDIR. Recovered
// workspaces can exceed Linux's 108-byte Unix socket limit before that suffix.
export function needsShortRuntimeTemporaryDirectory(root:string,platform:NodeJS.Platform=process.platform){return platform==='linux'&&Buffer.byteLength(join(root,'tmp'))>60;}
/** Owns only Nova Dream's foreground Gateway process. Never uses service install/restart or --force. */
export class ManagedRuntime {
  private child?: ChildProcess;
  private childStartedAt?:number;
  private childVersion?: '2026.9.2' | '2026.9.6' | '2026.9.8';
  private childEntry?: string;
  private directPluginSha256?: string;
  // Per-request Feed identity is separate from candidate retained-startup
  // qualification. Only an actual owned spawn can establish this observation.
  #feedObservation?:Readonly<{id:string;child:ChildProcess;identity:string;runtimeConfiguration:string;gatewayRevision:number;files:Readonly<FeedRuntimeFiles>;fingerprint:string}>;
  #feedRevoked=false;
  #feedBeforeSpawn(entry:string,serviceDirectory:string,version:string):FeedSpawnObservation|undefined{
    this.#feedObservation=undefined;this.#feedRevoked=false;
    try{
      const files=Object.freeze({root:join(this.store.directory,'openclaw-runtime'),serviceDirectory,entry,epoch:this.store.epoch,version});
      const runtimeConfiguration=JSON.stringify(this.store.internalRead('runtime:configuration'));
      if(typeof runtimeConfiguration!=='string')throw Error('Feed runtime configuration is missing');
      return Object.freeze({files,fingerprint:feedRuntimeFingerprint(files),runtimeConfiguration});
    }catch{return undefined;}
  }
  #feedAfterReady(pending:FeedSpawnObservation|undefined,child:ChildProcess,generation:number){
    if(!pending||this.child!==child||generation!==this.generation||this.stopping)return;
    try{
      const identity=this.updateIdentity(),revision=this.store.internalGatewayConfigurationRevision();
      if(!identity||typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1||pending.runtimeConfiguration!==JSON.stringify(this.store.internalRead('runtime:configuration'))||
        pending.fingerprint!==feedRuntimeFingerprint(pending.files))return;
      const bound=Object.freeze({...pending,child,identity:JSON.stringify(identity),gatewayRevision:revision});
      const id=createHash('sha256').update(JSON.stringify({format:1,kind:'feed-owned-runtime',fingerprint:bound.fingerprint,identity,boundConfiguration:bound.runtimeConfiguration,gatewayRevision:revision})).digest('hex');
      this.#feedObservation=Object.freeze({...bound,id});
    }catch{/* Missing or changing files leave Feed native work unavailable. */}
  }
  /** Stable during the original worker's activity. No idle/database scan and no
   * caller-provided proof; observed drift permanently revokes this child. */
  feedQualification():{id:string;available:boolean}{
    const saved=this.#feedObservation;if(!saved)return {id:'feed-native-unavailable',available:false};
    if(!this.#feedRevoked)try{
      if(this.child!==saved.child||JSON.stringify(this.updateIdentity())!==saved.identity||
        JSON.stringify(this.store.internalRead('runtime:configuration'))!==saved.runtimeConfiguration||
        this.store.internalGatewayConfigurationRevision()!==saved.gatewayRevision||
        feedRuntimeFingerprint(saved.files)!==saved.fingerprint)this.#feedRevoked=true;
    }catch{this.#feedRevoked=true;}
    return {id:saved.id,available:!this.#feedRevoked};
  }
  private browserNetwork=new BrowserNetwork();
  private browserChange = 0;
  private shortTemporaryDirectory?:string;
  private launching?: Promise<RuntimeStatus>;
  private generation = 0;
  private stopping = false;
  private stopPromise?: Promise<void>;
  private current: RuntimeStatus = { state: 'stopped', phase: 'idle', message: 'Nova Dream can start its own isolated OpenClaw workspace.', platform: process.platform, managedServiceInstalled: false };
  constructor(private store: Store, private gateway: Pick<Gateway, 'configure' | 'status'>, private readinessTimeoutMs = 45000, private moduleBridge?:()=>{url:string;token:string}) {}
  private browserSetting() {
    return this.store.internalRead<{ epoch: string; enabled: boolean; requestId?: string }>('browser:setting');
  }
  async configureBrowser(enabled:boolean) {
    // Disable existing connections even if the configuration is missing or
    // fails validation. Do not grant network access before the atomic save.
    const change = ++this.browserChange, generation = this.generation;
    this.browserNetwork.enable(false);
    if(this.store.recoveryEffectsPaused)throw new Fault(409,'recovery_held','Host browsing is paused in this recovered copy.');
    const epoch = this.store.epoch, requested = this.browserSetting();
    const root=join(this.store.directory,'openclaw-runtime'),path=join(root,'openclaw.json');
    if(!existsSync(path)||lstatSync(path).isSymbolicLink())throw new Fault(409,'browser_runtime','Start the managed Assistant before enabling its browser.');
    const browser = await this.browserConfiguration();
    // HostBrowser keeps the pending opt-in disabled until this save succeeds.
    // Bind it to its original request, even if another choice is also disabled.
    const current = this.browserSetting();
    if (this.stopping || this.generation !== generation || this.browserChange !== change ||
        this.store.recoveryEffectsPaused || this.store.epoch !== epoch ||
        current?.requestId !== requested?.requestId || current?.enabled !== requested?.enabled ||
        current?.epoch !== requested?.epoch || (current && current.epoch !== epoch) ||
        lstatSync(path).isSymbolicLink())
      throw new Fault(409, 'browser_changed', 'Host browser access changed. Refresh before trying again.');
    const data=JSON.parse(readFileSync(path,'utf8'));
    const next={...data,browser,gateway:{...data.gateway,nodes:{...data.gateway?.nodes,browser:{mode:'off'}}},tools:{...data.tools,deny:[...new Set([...(data.tools?.deny??[]),'browser'])]}};
    const temp=path+'.browser-'+randomBytes(8).toString('hex'),fd=openSync(temp,'wx',0o600);try{writeFileSync(fd,JSON.stringify(next,null,2));fsyncSync(fd);}finally{closeSync(fd);}renameSync(temp,path);
    if(enabled)this.browserNetwork.enable(true);
  }
  private async browserConfiguration(){
    let port=this.store.internalRead<number>('browser:port');
    if(!port){const socket=createServer();await new Promise<void>((ok,no)=>{socket.once('error',no);socket.listen(0,'127.0.0.1',ok);});const address=socket.address();if(!address||typeof address==='string')throw Error('No browser port');port=address.port;await new Promise<void>(ok=>socket.close(()=>ok()));this.store.internalWrite('browser:port',port);}
    const proxy=await this.browserNetwork.start();
    // OpenClaw's hostname policy cannot enforce proxy egress. Delegate that
    // boundary to Nova's DNS-pinned public-only proxy, not to the remote page.
    return {enabled:true,defaultProfile:'nova-work',evaluateEnabled:false,ssrfPolicy:{dangerouslyAllowPrivateNetwork:true},extraArgs:[`--proxy-server=${proxy}`,'--proxy-bypass-list=<-loopback>','--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],profiles:{'nova-work':{cdpPort:port,headless:process.platform==='linux'}}};
  }
  status() {
    const config = this.store.internalRead<RuntimeConfiguration>('runtime:configuration');
    const connection = this.gateway.status();
    const owned = !!config && !!this.child?.pid && !this.child.killed && this.child.exitCode === null && this.child.signalCode === null && connection.url === `ws://127.0.0.1:${config.port}`;
    return { ...this.current, ...(this.current.startedAt ? { elapsedSeconds: Math.max(0, Math.floor(((this.current.readyAt ?? Date.now()) - this.current.startedAt) / 1000)) } : {}), canSignIn: owned && !this.stopping };
  }
  updateIdentity() {
    const config = this.store.internalRead<RuntimeConfiguration>('runtime:configuration');
    const selected = this.store.internalRead<{url:string;token:string}>('gateway:configuration'), connection = this.gateway.status();
    if (!config || !this.child?.pid || this.child.killed || this.child.exitCode !== null || this.child.signalCode !== null || this.stopping || this.current.state !== 'running' || !this.childStartedAt || connection.state !== 'ready' || !connection.generation || connection.url !== `ws://127.0.0.1:${config.port}` || selected?.url !== connection.url || selected.token !== config.token) return;
    try { if (!this.childVersion || this.childEntry !== realpathSync(this.entry()) || !this.child.spawnargs.includes(this.entry())) return; } catch { return; }
    return { epoch:this.store.epoch,pid:this.child.pid,url:connection.url,generation:connection.generation,startedAt:this.childStartedAt,version:this.childVersion };
  }
  directIdentity(): DirectRuntimeIdentity | undefined {
    const identity = this.updateIdentity();
    if (!identity || identity.version !== '2026.9.8' || !this.directPluginSha256) return;
    const root = join(this.store.directory, 'openclaw-runtime'), path = join(root, 'openclaw.json');
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) return;
    const configuration = JSON.parse(readFileSync(path, 'utf8'));
    const sourcePolicySha256 = directConfigurationHash(configuration);
    if (configuration.plugins?.entries?.[directPluginId]?.config?.policySha256 !== sourcePolicySha256) return;
    assertDirectConfiguration(configuration, sourcePolicySha256);
    qualifyDirectRuntimeConfiguration(configuration, root, import.meta.url.endsWith('.ts')
      ? resolve(dirname(fileURLToPath(import.meta.url)), '../../dist/service/apps/service') : dirname(fileURLToPath(import.meta.url)), identity.version);
    const here = dirname(fileURLToPath(import.meta.url));
    const serviceDirectory = import.meta.url.endsWith('.ts') ? resolve(here, '../../dist/service/apps/service') : here;
    const pluginSha256 = directPluginFiles(serviceDirectory);
    if (pluginSha256 !== this.directPluginSha256) return;
    return { ...identity, sourcePolicySha256, pluginSha256, configuration };
  }
  groupIdentity(): DirectRuntimeIdentity | undefined {
    const identity = this.directIdentity();
    if (!identity) return;
    assertGroupConfiguration(identity.configuration, identity.sourcePolicySha256);
    return identity;
  }
  updateStartupBlockers() {
    try { const entry=this.entry(), version=this.childVersion??JSON.parse(readFileSync(join(dirname(entry),'package.json'),'utf8')).version; const serviceDirectory=dirname(fileURLToPath(import.meta.url)); return qualifyNativeUpdateStartup(join(this.store.directory,'openclaw-runtime'),import.meta.url.endsWith('.ts')?resolve(serviceDirectory,'../../dist/service/apps/service'):serviceDirectory,undefined,version); }
    catch { return [{code:'native_startup_policy',message:'Automatic Assistant startup needs review before this host can update. Existing settings and work are kept.'}]; }
  }
  signInCommand(method: ChatGptSignInMethod = 'device-code', profileId = 'openai:edition3-voice'): { file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv } {
    chatGptProfileIdSchema.parse(profileId);
    const config = this.store.internalRead<RuntimeConfiguration>('runtime:configuration');
    if (this.stopping || !config || !this.child?.pid || this.child.killed || this.child.exitCode !== null || this.child.signalCode !== null || this.gateway.status().url !== `ws://127.0.0.1:${config.port}`) throw new Fault(409, 'local_runtime_required', 'Start the Assistant on this host before signing in here.');
    const { root, config: configPath } = this.paths();
    return { file: this.nodePath(), args: [this.entry(), '--profile', 'edition3', 'models', 'auth', 'login', '--agent', 'main', '--provider', 'openai', ...(method === 'browser' ? ['--method', 'oauth'] : ['--device-code']), '--profile-id', profileId], cwd: root, env: this.environment(config, root, configPath) };
  }
  accountCommand(): ReturnType<ManagedRuntime['signInCommand']> {
    const command = this.signInCommand(); // Same live, owned-host check; no sign-in is executed.
    // Bounded metadata probes must stay in the process owned by their timeout.
    return { ...command, env: { ...command.env, OPENCLAW_NO_RESPAWN: '1', NODE_DISABLE_COMPILE_CACHE: '1' }, args: [...command.args.slice(0, 3), 'models', 'auth', 'list', '--agent', 'main', '--provider', 'openai', '--json'] };
  }
  accountOrderCommand() {
    const command = this.accountCommand();
    return { ...command, args: [...command.args.slice(0, 3), 'models', 'auth', 'order', 'get', '--agent', 'main', '--provider', 'openai', '--json'] };
  }
  backupCommand(args: string[]): { file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv } | undefined {
    const config = this.store.internalRead<RuntimeConfiguration>('runtime:configuration') ?? (['restore', 'verify'].includes(args[0]) ? { port: 1, token: randomBytes(32).toString('hex'), entry: this.entry() } : undefined);
    if (!config) return undefined;
    const { root, config: configPath } = this.paths();
    return { file: this.nodePath(), args: [this.entry(), '--profile', 'edition3', 'backup', ...args], cwd: root, env: this.environment(config, root, configPath) };
  }
  private nodePath() {
    const node = process.env.E3_OPENCLAW_NODE ?? process.execPath;
    if (!isAbsolute(node) || !existsSync(node)) throw new Fault(503, 'openclaw_node', 'The managed Assistant runtime needs its configured Node installation.');
    return node;
  }
  private entry() {
    const candidates = [process.env.E3_OPENCLAW_ENTRY, '/opt/homebrew/lib/node_modules/openclaw/openclaw.mjs', '/usr/local/lib/node_modules/openclaw/openclaw.mjs', join(dirname(process.execPath), 'node_modules/openclaw/openclaw.mjs'), ...(process.env.APPDATA ? [join(process.env.APPDATA, 'npm/node_modules/openclaw/openclaw.mjs')] : [])].filter((p): p is string => !!p);
    const entry = candidates.find(p => existsSync(p) && p.endsWith('openclaw.mjs'));
    if (!entry) throw new Fault(503, 'openclaw_missing', 'Install OpenClaw on this host or connect a configured private Gateway.');
    const pkg = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8'));
    if (pkg.name !== 'openclaw' || !['2026.9.2', '2026.9.6', '2026.9.8'].includes(pkg.version)) throw new Fault(503, 'openclaw_version', 'This OpenClaw version has not been verified with Nova Dream. Check Software Update.');
    return resolve(entry);
  }
  private paths() {
    const root = join(this.store.directory, 'openclaw-runtime');
    const marker = join(root, 'edition3-runtime.identity');
    if (existsSync(root) && (!existsSync(marker) || readFileSync(marker, 'utf8') !== 'edition3-owned-gateway\n')) throw new Fault(409, 'runtime_identity', 'The selected runtime directory is not owned by Nova Dream.');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (!existsSync(marker)) writeFileSync(marker, 'edition3-owned-gateway\n', { mode: 0o600, flag: 'wx' });
    for (const directory of ['home', 'state', 'workspace', 'tmp']) mkdirSync(join(root, directory), { recursive: true, mode: 0o700 });
    return { root, config: join(root, 'openclaw.json') };
  }
  private environment(config: RuntimeConfiguration, root: string, configPath: string) {
    // Existing ChatGPT access is consumed only by OpenClaw's supported native login bridge.
    // No ambient provider key, channel token, runtime flag, or old OpenClaw profile is inherited.
    const env: NodeJS.ProcessEnv = Object.fromEntries(['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'SystemRoot', 'COMSPEC', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
    // Honor the host's explicit system trust-store opt-in without inheriting arbitrary Node or TLS overrides.
    if (process.env.NODE_USE_SYSTEM_CA === '1') env.NODE_USE_SYSTEM_CA = '1';
    env.PATH = `${dirname(this.nodePath())}${delimiter}${env.PATH ?? ''}`;
    const temporary=needsShortRuntimeTemporaryDirectory(root)?(this.shortTemporaryDirectory??=mkdtempSync('/tmp/nova-')):join(root,'tmp');
    return { ...env, OPENCLAW_HOME: join(root, 'home'), OPENCLAW_STATE_DIR: join(root, 'state'), OPENCLAW_CONFIG_PATH: configPath, OPENCLAW_WORKSPACE_DIR: join(root, 'workspace'), OPENCLAW_PROFILE: 'edition3', OPENCLAW_GATEWAY_PORT: String(config.port), OPENCLAW_GATEWAY_TOKEN: config.token, OPENCLAW_LOAD_SHELL_ENV: '0', OPENCLAW_EXEC_SHELL_SNAPSHOT: '0', OPENCLAW_NO_AUTO_UPDATE: '1', OPENCLAW_DISABLE_BONJOUR: '1', OPENCLAW_SKIP_CHANNELS: '1', TMPDIR: temporary, TEMP: temporary, TMP: temporary };
  }
  resume() {
    const owned = this.store.internalRead<RuntimeConfiguration>('runtime:configuration');
    const selected = this.store.internalRead<{ url: string; token: string }>('gateway:configuration');
    // The owned configuration comes from an explicit Start; the selected pair
    // is saved only after that runtime became healthy. Reuse that intent, but
    // never replace a later host or credential choice (including the same URL).
    if (!owned || !Number.isInteger(owned.port) || owned.port < 1 || owned.port > 65535 || !owned.token || selected?.url !== `ws://127.0.0.1:${owned.port}` || selected.token !== owned.token) return Promise.resolve(this.status());
    return this.start();
  }
  start() {
    if (this.stopping) return Promise.resolve(this.status());
    if (!this.launching) { const generation = ++this.generation; this.current = { ...this.current, state: 'starting', phase: 'preparing', startedAt: Date.now(), readyAt: undefined, message: 'Preparing this workspace’s Assistant…' }; this.launching = this.launch(generation).finally(() => { this.launching = undefined; }); }
    return this.launching;
  }
  private async launch(generation: number, allowMigrationRestart = true): Promise<RuntimeStatus> {
    const assertCurrent = () => { if (this.stopping || generation !== this.generation) throw new Fault(503, 'runtime_stopped', 'Assistant startup stopped with this workspace service.'); };
    try {
      assertCurrent();
      const selectedConnection = JSON.stringify(this.store.internalRead('gateway:configuration'));
      if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
        const config = this.store.internalRead<RuntimeConfiguration>('runtime:configuration');
        if (!config) throw new Fault(409, 'runtime_configuration_missing', 'The running workspace’s connection details are unavailable. Its process is kept.');
        const url = `ws://127.0.0.1:${config.port}`;
        if (this.gateway.status().state !== 'ready' || this.gateway.status().url !== url) {
          this.current = { ...this.current, phase: 'gateway', message: 'OpenClaw is running. Connecting this workspace…' };
          await this.gateway.configure(url, config.token);
        }
        assertCurrent();
        this.current = { ...this.current, state: 'running', phase: 'ready', readyAt: Date.now(), message: 'Nova Dream’s isolated OpenClaw runtime is running.' };
        return this.status();
      }
      const entry = this.entry(), { root, config: configPath } = this.paths();
      let config = this.store.internalRead<RuntimeConfiguration>('runtime:configuration');
      if (!config) {
        const socket = createServer(); await new Promise<void>((ok, fail) => { socket.once('error', fail); socket.listen(0, '127.0.0.1', ok); });
        const address = socket.address(); if (!address || typeof address === 'string') throw new Error('No local port');
        const port = address.port; await new Promise<void>(ok => socket.close(() => ok()));
        assertCurrent();
        config = { port, token: randomBytes(32).toString('hex'), entry }; this.store.internalWrite('runtime:configuration', config);
      }
      assertCurrent();
      const data = { gateway: { mode: 'local', port: config.port, bind: 'loopback', auth: { mode: 'token' }, tailscale: { mode: 'off' }, controlUi: { enabled: false } }, agents: { defaults: { workspace: join(root, 'workspace'), model: { primary: 'openai/gpt-5.6-sol' }, heartbeat: { every: '0m' } } }, models: { catalogRefresh: { enabled: false } }, plugins: { enabled: true, allow: ['openai', 'codex'], entries: { openai: { enabled: true }, codex: { enabled: true } } }, browser: { enabled: false }, cron: { enabled: false }, telemetry: { enabled: false }, update: { checkOnStart: false, auto: { enabled: false } }, env: { shellEnv: { enabled: false } }, logging: { file: join(root, 'gateway.log'), consoleLevel: 'error' } };
      if (!existsSync(configPath)) writeFileSync(configPath, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
      if (lstatSync(configPath).isSymbolicLink()) throw new Fault(409, 'runtime_config_identity', 'The owned runtime configuration must be a local regular file.');
      const serviceDirectory = dirname(fileURLToPath(import.meta.url));
      const bundlePath = import.meta.url.endsWith('.ts') ? resolve(serviceDirectory, '../../dist/service/apps/service/worker-plugin') : join(serviceDirectory, 'worker-plugin');
      const browserChange = this.browserChange, browserEpoch = this.store.epoch;
      this.browserNetwork.enable(false);
      const browser = await this.browserConfiguration();
      assertCurrent();
      if (lstatSync(configPath).isSymbolicLink()) throw new Fault(409, 'runtime_config_identity', 'The owned runtime configuration must be a local regular file.');
      const originalConfig = readFileSync(configPath, 'utf8');
      const parsedConfig = JSON.parse(originalConfig);
      parsedConfig.browser = browser;
      parsedConfig.tools={...parsedConfig.tools,deny:[...new Set([...(parsedConfig.tools?.deny??[]),'browser'])]};
      parsedConfig.gateway={...parsedConfig.gateway,nodes:{...parsedConfig.gateway?.nodes,browser:{mode:'off'}}};
      parsedConfig.plugins = { ...parsedConfig.plugins, allow:[...new Set([...(parsedConfig.plugins?.allow??[]),'browser'])], entries:{...parsedConfig.plugins?.entries,browser:{...parsedConfig.plugins?.entries?.browser,enabled:true}} };
      const stagedConfig = withAccountPlugin(withSourcePlugin(withWorkerPlugin(parsedConfig, this.store.epoch, bundlePath, join(root, 'assignment-receipts')), this.store.epoch, join(dirname(bundlePath), 'source-plugin'), join(root, 'source-cache')), this.store.epoch, join(dirname(bundlePath), 'account-plugin'), entry);
      const sessionBindings = this.store.internalList<import('../../packages/domain/assistant.js').Conversation>('assistant:conversation:').flatMap(conversation => conversation.nativeId && !conversation.deleted ? [{nativeKey:conversation.nativeKey,nativeId:conversation.nativeId}] : []);
      const moduleConfig = this.moduleBridge ? withModulePlugin(stagedConfig,this.store.epoch,join(dirname(bundlePath),'module-plugin'),{...this.moduleBridge(),sessionBindings}) : stagedConfig;
      const nativeVersion=JSON.parse(readFileSync(join(dirname(entry),'package.json'),'utf8')).version;
      const directSupported = this.moduleBridge && nativeVersion === '2026.9.8';
      const updatedConfig = JSON.stringify(directSupported ? withDirectAgentPlugin(moduleConfig, this.store.epoch, root,
        join(dirname(bundlePath), 'direct-agent-plugin'), this.moduleBridge!(), { group: true }) : moduleConfig, null, 2);
      if (directSupported) { prepareGroupWorkspace(root); prepareDirectWorkspace(root, moduleConfig); }
      this.directPluginSha256 = directSupported ? directPluginFiles(dirname(bundlePath)) : undefined;
      if (this.store.updateMaintenanceHeld) {
        const blockers=qualifyNativeUpdateStartup(root,dirname(bundlePath),JSON.parse(updatedConfig),JSON.parse(readFileSync(join(dirname(entry),'package.json'),'utf8')).version);
        if(blockers.length)throw new Fault(409,blockers[0].code,blockers[0].message);
      }
      if (JSON.stringify(JSON.parse(originalConfig)) !== JSON.stringify(JSON.parse(updatedConfig))) {
        // The old path and replacement are recorded in the same atomic config
        // write. A service crash cannot leave a forgotten duplicate plugin path.
        const temporary = `${configPath}.edition3-${randomBytes(8).toString('hex')}`;
        const fd = openSync(temporary, 'wx', 0o600);
        try { writeFileSync(fd, updatedConfig); fsyncSync(fd); } finally { closeSync(fd); }
        renameSync(temporary, configPath);
        if (process.platform !== 'win32') { const folder = openSync(root, 'r'); try { fsyncSync(folder); } finally { closeSync(folder); } }
      }
      // A more recent explicit choice owns the proxy. Otherwise restore only
      // the permission still saved for this workspace after startup preparation.
      if (this.store.epoch !== browserEpoch || this.store.recoveryEffectsPaused) {
        this.browserNetwork.enable(false);
      } else if (this.browserChange === browserChange) {
        const setting = this.browserSetting();
        this.browserNetwork.enable(setting?.enabled === true && setting.epoch === browserEpoch);
      }
      this.current = { ...this.current, state: 'starting', phase: 'process', message: 'Starting the isolated Nova Dream OpenClaw runtime…' };
      let log = '';
      const ownerEntry = join(serviceDirectory, import.meta.url.endsWith('.ts') ? 'runtime-child.ts' : 'runtime-child.js');
      // Keep the verified CLI in the IPC-owned process. Native respawning would
      // detach its lifetime from that descriptor. Supply its Windows stack flag
      // here; disable ambient compile-cache respawns in this managed launch only.
      const feedPending=this.#feedBeforeSpawn(entry,dirname(bundlePath),nativeVersion);
      const child = spawn(this.nodePath(), [...(process.platform === 'win32' ? ['--stack-size=8192'] : []), ownerEntry, entry, '--profile', 'edition3', 'gateway', 'run', '--port', String(config.port), '--bind', 'loopback', '--auth', 'token', '--tailscale', 'off'], { cwd: root, env: { ...this.environment(config, root, configPath), OPENCLAW_NO_RESPAWN: '1', NODE_DISABLE_COMPILE_CACHE: '1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true, shell: false });
      this.childEntry = realpathSync(entry); this.childVersion = nativeVersion;
      this.child = child;this.childStartedAt=Date.now();
      const append = (buffer: Buffer) => { log = (log + buffer.toString()).slice(-500000); };
      child.stdout?.on('data', append); child.stderr?.on('data', append);
      child.on('error', () => { if (this.child === child) this.current = { ...this.current, state: 'error', phase: 'failed', message: 'The isolated OpenClaw process could not start.' }; });
      child.on('exit', () => { writeFileSync(join(root, 'startup.log'), log.replaceAll(config!.token, '[redacted]'), { mode: 0o600 }); if (this.child === child) this.current = { ...this.current, state: 'stopped', phase: 'idle', message: 'The Nova Dream runtime stopped. Existing apps are separate.' }; });
      const deadline = Date.now() + this.readinessTimeoutMs;
      while (true) {
        assertCurrent();
        if (child.exitCode !== null || child.signalCode !== null) {
          // OpenClaw installs its pinned Codex plugin into this new profile on
          // first launch, then explicitly requires one convergence restart.
          if (allowMigrationRestart && log.includes('OpenClaw plugin migration inputs changed during startup convergence')) return this.launch(generation, false);
          throw new Fault(503, 'runtime_start', 'OpenClaw could not start this isolated runtime. Review its local setup.');
        }
        let healthy = false;
        try { healthy = (await fetch(`http://127.0.0.1:${config.port}/healthz`, { signal: AbortSignal.timeout(1000) })).ok; } catch { /* Retry observation, never another process launch. */ }
        assertCurrent();
        if (healthy) {
          this.current = { ...this.current, state: 'starting', phase: 'gateway', message: 'OpenClaw is running. Connecting this workspace…' };
          // A later explicit connection choice takes precedence over this
          // pending launch, including a credential change on the same host.
          if (JSON.stringify(this.store.internalRead('gateway:configuration')) === selectedConnection) {
            const connection = this.gateway.status(), url = `ws://127.0.0.1:${config.port}`;
            if (connection.state !== 'ready' || connection.url !== url) await this.gateway.configure(url, config.token);
          }
          assertCurrent(); this.current = { ...this.current, state: 'running', phase: 'ready', readyAt: Date.now(), message: 'Nova Dream’s isolated OpenClaw runtime is running.' };
          this.#feedAfterReady(feedPending,child,generation);return this.status();
        }
        const slow = Date.now() >= deadline;
        if (slow) this.current = { ...this.current, message: 'OpenClaw is taking longer to start. Still checking this workspace’s process…' };
        // The observation deadline is not a process failure. Keep one launch
        // pending until readiness, exit or explicit stop; never spawn a retry.
        await delay(slow ? 2000 : 300);
      }
    } catch (error) { if (this.stopping || generation !== this.generation) { this.current = { ...this.current, state: 'stopped', phase: 'idle', message: 'Assistant startup stopped with this workspace service.' }; return this.status(); } this.current = { ...this.current, state: error instanceof Fault && error.code === 'openclaw_missing' ? 'unavailable' : 'error', phase: 'failed', message: error instanceof Fault ? error.message : 'Isolated OpenClaw setup failed.' }; return this.status(); }
  }
  stop() {
    if (this.stopPromise) return this.stopPromise;
    this.stopping = true; ++this.generation;this.#feedRevoked=true;
    const child = this.child, launching = this.launching;
    this.current = { ...this.current, state: 'stopped', phase: 'stopping', message: 'Stopping this workspace’s Assistant runtime…' };
    this.stopPromise = (async () => {
      try {
        await this.browserNetwork.close();
        if (child && child.exitCode === null && child.signalCode === null) {
          const exited = new Promise<void>(ok => {
            const done = () => { clearTimeout(timer); child.off('exit', done); ok(); };
            const timer = setTimeout(done, 5000); child.once('exit', done);
          });
          child.kill('SIGTERM'); await exited;
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
            await new Promise<void>(ok => { if (child.exitCode !== null || child.signalCode !== null) ok(); else child.once('exit', () => ok()); });
          }
        }
        // A launch may be waiting for its port, readiness response or Gateway
        // configuration. Its generation fence prevents later spawn/restart/write.
        await launching;
      } finally {
        if(this.shortTemporaryDirectory){rmSync(this.shortTemporaryDirectory,{recursive:true,force:true});this.shortTemporaryDirectory=undefined;}
        this.child = undefined; this.stopping = false; this.stopPromise = undefined;
        this.current = { ...this.current, state: 'stopped', phase: 'idle', message: 'The Nova Dream runtime stopped. Existing apps are separate.' };
      }
    })();
    return this.stopPromise;
  }
}
