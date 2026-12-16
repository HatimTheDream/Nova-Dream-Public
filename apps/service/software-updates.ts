import { z } from 'zod';
import { activityGroups, connectionSignals, type UpdateActivity } from '../../packages/domain/update-readiness.js';
import type { AssistantConnection } from '../../packages/domain/assistant.js';
import type { AgentServiceInfo } from '../../packages/domain/agent-service.js';
import { readUpdateReceipt, updateInstallRequestSchema, type SoftwareUpdateStatus } from '../../packages/domain/software-update.js';
import { Fault } from './store.js';
import { UpdateHostClient, UpdateHostRejected, type UpdateHeartbeat, type UpdateHostView } from './update-host-client.js';

export interface UpdateWorkspace {
  epoch(): string;
  connection?(): AssistantConnection;
  installed(): { novaVersion: string; candidateId: string; agent: AgentServiceInfo };
  hold(jobId: string | null): void;
  heldFor(): string | null;
  blockers(): { code: string; message: string }[];
  native?: {
    acquire(jobId:string):Promise<{code:string;message:string}[]>;
    release(jobId:string):Promise<{code:string;message:string}[]>;
    snapshot(jobId:string|null):{nativeSuspended:boolean};
    pendingJobIds():string[];
  };
}
const installInput = updateInstallRequestSchema;
const cancelInput = z.object({epoch:z.string().uuid(),jobId:z.string().uuid()}).strict();
const checkInput = z.object({epoch:z.string().uuid()}).strict();

/** Preserve structural exclusion before any caller bounds the busy-work list. */
export function updateHeartbeatBlockers(blockers: UpdateHeartbeat['blockers']) {
  const structural = (code: string) => ['workspace_switch', 'recovery'].includes(code);
  return [...blockers.filter(item => structural(item.code)), ...blockers.filter(item => !structural(item.code))].slice(0, 30);
}

/** App-side status bridge. The durable job and installer live outside the app
 * and workspace so replacing either cannot lose the original update attempt. */
export class SoftwareUpdates {
  private view?: UpdateHostView;
  private unavailable = false;
  private timer?: ReturnType<typeof setTimeout>;
  private reading?: Promise<void>;
  private closed = false;
  private activity?: UpdateActivity & { epoch:string; candidateId:string };
  constructor(private readonly workspace: UpdateWorkspace, private readonly host?: Pick<UpdateHostClient, 'call'>, private readonly now = Date.now) {}

  private observe(beat: UpdateHeartbeat, observedAt: number) {
    this.activity = { observedAt, candidateId:beat.candidateId, epoch:beat.epoch, groups:activityGroups(beat.blockers.map(b => b.code)) };
  }

  /** Only project the last acknowledged work sample. Never scan saved records
   * or contact the gateway from the update settings or the hot snapshot path. */
  private readiness(installed: SoftwareUpdateStatus['installed']) {
    const sample = this.activity, now = this.now();
    const connection = connectionSignals(installed.agent, this.workspace.connection?.());
    if (!sample || this.unavailable || this.closed || sample.candidateId !== installed.candidateId ||
      sample.epoch !== this.workspace.epoch() || !Number.isSafeInteger(now) || !Number.isSafeInteger(sample.observedAt)
      || sample.observedAt < 0 || now < sample.observedAt || now - sample.observedAt > 35_000) return { connection };
    const extra = this.view?.blocker ? activityGroups([this.view.blocker.code]) : [];
    return { connection, activity: { observedAt:sample.observedAt, groups:[...new Set([...sample.groups, ...extra])] } };
  }
  status(readOnly = false, includeReadiness = false): SoftwareUpdateStatus {
    const settling=!!this.workspace.heldFor()&&this.workspace.heldFor()!==this.view?.holdFor;
    const installation = !this.host ? {supported:false,reason:'Updates are managed by this host’s administrator.'}
      : this.unavailable ? {supported:false,reason:'The update service is unavailable. Try again shortly.'}
      : readOnly ? {supported:false,reason:'Manage software updates from the owner’s workspace.'}
      : settling ? {supported:false,reason:'Waiting for Assistant access to finish reconnecting.'}
      : this.view?.installation ?? {supported:false,reason:'Checking the host update service…'};
    const installed = this.workspace.installed();
    return { installed, ...(!readOnly && includeReadiness ? {readiness:this.readiness(installed)} : {}), availability:this.unavailable ? 'error' : this.view?.availability ?? (this.host ? 'checking' : 'unavailable'),
      ...(this.view?.checkedAt ? {checkedAt:this.view.checkedAt}:{}), ...(this.view?.release ? {release:this.view.release}:{}),
      ...(this.view?.agentUpdate ? {agentUpdate:this.view.agentUpdate}:{}),
      ...(this.unavailable ? {disconnected:true as const} : {}),
      ...(!readOnly && this.view?.receiptLookup === true ? {receiptLookup:true as const} : {}),
      ...(this.unavailable ? {error:'Could not reach the update service.'} : this.view?.error ? {error:this.view.error}:{}), installation,
      ...(this.view?.job ? {job:settling&&['completed','restored','failed','cancelled'].includes(this.view.job.state)
        ? {...this.view.job,state:'checking',message:'Checking Assistant access after the update.'}:this.view.job}:{}),
      ...(settling?{blocker:this.view?.blocker??{code:'native_readiness',message:'Checking Assistant access after the update. Your saved work is kept.'}}:this.view?.blocker?{blocker:this.view.blocker}:{}) };
  }
  async start() { if (!this.host || this.closed) return; await this.refresh(); this.schedule(); }
  private schedule() { if (this.closed || !this.host) return; clearTimeout(this.timer); this.timer=setTimeout(()=>void this.refresh().finally(()=>this.schedule()),this.view?.holdFor || this.workspace.heldFor() || this.view?.job && !['completed','restored','failed','cancelled'].includes(this.view.job.state) ? 2000:30000); this.timer.unref(); }
  private heartbeat(blockers=this.workspace.blockers()):UpdateHeartbeat {
    const heldFor=this.workspace.heldFor();
    return {candidateId:this.workspace.installed().candidateId,epoch:this.workspace.epoch(),heldFor,nativeSuspended:this.workspace.native?.snapshot(heldFor).nativeSuspended??false,blockers:updateHeartbeatBlockers(blockers)};
  }
  private async release(jobId:string) {
    if(!this.workspace.native)return [];
    try{return await this.workspace.native.release(jobId);}catch{return [{code:'native_unknown',message:'Waiting to reconnect and release the Assistant update hold.'}];}
  }
  refresh(): Promise<void> {
    if (this.closed || !this.host) return Promise.resolve();
    if (this.reading) return this.reading;
    this.reading=(async()=>{try {
      const observedAt=this.now(), beat=this.heartbeat();
      const view=await this.host!.call<UpdateHostView>('heartbeat',beat);
      if (this.closed) return;
      this.observe(beat, observedAt);
      this.view=view; this.unavailable=false;
      // A confirmed root release also reconciles our process-local native lease.
      // Preserve the local hold until an ambiguous resume has been resolved.
      const pending=new Set(this.workspace.native?.pendingJobIds()??[]);
      const previous=this.workspace.heldFor();if(previous)pending.add(previous);
      for(const id of pending)if(id!==view.holdFor){
        this.workspace.hold(id);
        const blockers=await this.release(id);if(this.closed)return;
        if(blockers.length){this.view={...view,blocker:blockers[0]};return;}
      }
      this.workspace.hold(view.holdFor);
      if(view.holdFor){
        let blockers=this.workspace.blockers();
        const waiting=view.job?.state==='waiting';
        // Release immediately when local work is busy and no native acquisition
        // has occurred. Existing work can then finish its next dispatch.
        if(waiting&&blockers.length&&!this.workspace.native?.pendingJobIds().includes(view.holdFor))this.workspace.hold(null);
        else if(!blockers.length){
          try{blockers=this.workspace.native?await this.workspace.native.acquire(view.holdFor):[{code:'native_unknown',message:'Assistant update readiness could not be verified.'}];}
          catch{blockers=[{code:'native_unknown',message:'Assistant update readiness could not be verified.'}];}
          if(this.closed)return;
          blockers.push(...this.workspace.blockers());
          if(this.workspace.epoch()!==beat.epoch||this.workspace.installed().candidateId!==beat.candidateId)blockers.push({code:'workspace_changed',message:'The workspace changed. Refresh Software Update.'});
        }
        if(waiting&&blockers.length&&this.workspace.heldFor()){
          const released=await this.release(view.holdFor);if(this.closed)return;
          if(!released.length)this.workspace.hold(null);else blockers.push(...released);
        }
        const heldAt = this.now(), heldBeat = this.heartbeat(blockers);
        const heldView = await this.host!.call<UpdateHostView>('heartbeat',heldBeat);
        if (!this.closed) { this.observe(heldBeat, heldAt); this.view = heldView; }
      }
    } catch { this.unavailable=true; /* A lost supervisor must never release an admitted maintenance hold. */ }
    })().finally(() => { this.reading = undefined; }); return this.reading;
  }
  /** The host records this structural blocker in the same turn that observes
   * its frontend lease. Drain older heartbeats first so they cannot erase it. */
  async prepareWorkspaceSwitch() {
    if (!this.host) return;
    await this.refresh();
    if (this.closed || this.unavailable) throw new Fault(409, 'recovery_update_busy', 'Wait for the update service to reconnect before switching workspaces.');
    let view: UpdateHostView;
    try {
      view = await this.host.call<UpdateHostView>('heartbeat', this.heartbeat([
        { code: 'workspace_switch', message: 'Waiting for the workspace switch to finish.' }, ...this.workspace.blockers(),
      ]));
    } catch {
      this.unavailable = true;
      throw new Fault(409, 'recovery_update_busy', 'The update service could not verify this workspace switch. Your selected workspace was kept.');
    }
    this.view = view;
    if (view.holdFor !== null || this.workspace.heldFor() || view.installation?.supported !== true
      || view.job && !['completed', 'restored', 'failed', 'cancelled'].includes(view.job.state)) {
      throw new Fault(409, 'recovery_update_busy', 'Finish the current interface or service update before switching workspaces.');
    }
  }
  async finishWorkspaceSwitch() {
    // A timer may already be observing the still-reserved switch. Wait for it,
    // then send a heartbeat captured after the reservation was released.
    await this.refresh();
    await this.refresh();
  }
  private guard(epoch:string) { if(this.closed)throw new Fault(503,'update_disconnected','Reconnect to the update service.'); if(epoch!==this.workspace.epoch())throw new Fault(409,'epoch_changed','Refresh Software Update after changing workspaces.'); if(!this.host)throw new Fault(409,'update_rejected','Updates are managed by this host’s administrator.'); }
  async check(value:unknown) { const input=checkInput.parse(value);this.guard(input.epoch); await this.host!.call('check'); await this.refresh(); return this.status(); }
  async receipt(value: unknown) {
    const input = installInput.parse(value);
    this.guard(input.epoch);
    // Do not send an installation or heartbeat as a side effect of this lookup.
    const raw = await this.host!.call<unknown>('receipt', input);
    this.guard(input.epoch);
    const receipt = readUpdateReceipt(raw, input);
    if (!receipt) throw new Fault(503, 'update_unconfirmed', 'The saved update request could not be verified.');
    return receipt;
  }
  async install(value:unknown) {
    const input = installInput.parse(value);
    this.guard(input.epoch);
    const selected = this.workspace.installed().candidateId;
    await this.refresh();
    this.guard(input.epoch);
    if (this.unavailable || !this.view || this.workspace.installed().candidateId !== selected) {
      throw new Fault(503, 'update_unconfirmed', 'Reconnect to check the saved update request before installing.');
    }
    if(this.workspace.heldFor()&&this.workspace.heldFor()!==this.view?.holdFor)throw new Fault(409,'update_unconfirmed','Wait for Assistant access to finish reconnecting before another update.');
    let acknowledged:UpdateHostView;
    try{acknowledged=await this.host!.call<UpdateHostView>('install',{...input,currentCandidateId:this.workspace.installed().candidateId});}catch(error){if(error instanceof UpdateHostRejected)throw new Fault(409,'update_rejected',error.message);throw error;}
    this.guard(input.epoch);
    await this.refresh(); this.schedule();
    this.guard(input.epoch);
    // The latest heartbeat may describe an entirely different request.
    const job = acknowledged?.job;
    if (!job || job.candidateId !== input.candidateId || job.releaseId !== input.releaseId ||
      !readUpdateReceipt({kind:'found', id:job.id, candidateId:job.candidateId, releaseId:job.releaseId, state:job.state, when:input.when}, input)) {
      throw new Fault(503, 'update_unconfirmed', 'The host did not confirm the saved update request.');
    }
    const current = this.status();
    return { ...current, job: current.job?.id === job.id && current.job.state === 'checking' && this.workspace.heldFor() ? current.job : job };
  }
  async cancel(value:unknown) {const input=cancelInput.parse(value);this.guard(input.epoch);await this.host!.call('cancel',input);await this.refresh();return this.status();}
  close() {this.closed=true;clearTimeout(this.timer);}
}
