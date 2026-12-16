import { z } from 'zod';
import { hostJobId, hostScheduleChange, scheduleReview, type HostScheduleList, type HostScheduleResult, type HostRun } from '../../packages/domain/host-schedules.js';
import type { AssistantTransport } from './gateway.js';
import { Fault, Store } from './store.js';
import { digest, jobPage, jobResult, ownerOf, publicRuns, reviewOf, scheduler, summarize, timeChange, type NativeJob, type ScheduleRead } from './host-schedule-protocol.js';

export interface ScheduleManager extends AssistantTransport {start():void;stop():Promise<void>}
type Source={ epoch:string; host:string; generation:string; version?:string; url:string };
type Link={ owner:string; agentId?:string; requestId:string };
type Intent={ requestId:string; before:string; owner:string; confirmed:boolean };
type Verify=()=>void;
const changed=()=>new Fault(409,'schedule_changed','This schedule or connection changed. Refresh and review the original job.');
const unavailable=()=>new Fault(503,'schedules_unavailable','Could not verify OpenClaw schedules. Check the connected host and refresh.');
const blocked=()=>new Fault(403,'schedule_access','This device cannot make that schedule change.');
const unsupported=()=>new Fault(409,'schedule_guard','A separate OpenClaw schedule connection with permission to update this job is required.');
const linkKey=(s:Source,id:string)=>'schedules:link:'+digest(s.host,id);
const intentKey=(s:Source,id:string)=>'schedules:intent:'+digest(s.epoch,s.generation,id);
const testedRevisions=new Set(['2026.8.1','2026.9.8']);
const historyQuery=z.object({host:scheduleReview,jobId:hostJobId,review:scheduleReview}).strict();

/** One schedule owner. Native inventory never enters the Nova execution queue. */
export class HostSchedules {
  private changing=false;
  private closed=false;
  private manager?:ScheduleManager;
  constructor(private store:Store, private gateway:AssistantTransport, private factory?:()=>ScheduleManager) {}

  private source(verify:Verify):Source {
    verify();
    const g=this.gateway.status();
    const configuration=this.store.internalGatewayConfigurationRevision();
    if(this.closed || this.store.recoveryEffectsPaused || this.store.updateMaintenanceHeld || g.state!=='ready'
      || !g.generation || !g.url || !configuration) throw unavailable();
    if(!g.grantedScopes.includes('operator.read')) throw blocked();
    const {epoch}=this.store,version=this.gateway.serviceInfo?.().version;
    return {epoch,generation:g.generation,version,url:g.url,host:digest(epoch,g.generation,g.url,configuration,version)};
  }
  private check(s:Source,verify:Verify) {
    if(this.source(verify).host!==s.host)throw changed();
  }
  private async read<T>(s:Source,verify:Verify,method:ScheduleRead,params:unknown,parse:(raw:unknown)=>T):Promise<T> {
    this.check(s,verify);
    if(!this.gateway.status().methods.includes(method))throw unavailable();
    let result:T;
    try { result=parse(await this.gateway.request<unknown>(method,params)); }
    catch { throw unavailable(); }
    this.check(s,verify);
    return result;
  }
  private capable(s:Source) {
    const g=this.gateway.status();
    return !!this.factory && g.protocol===4 && testedRevisions.has(s.version??'') && g.methods.includes('cron.get');
  }
  private linked(s:Source,job:NativeJob) {
    const saved=this.store.internalRead<Link>(linkKey(s,job.id));
    const agent=saved?.agentId && saved.owner===ownerOf(job) ? this.store.readEntity('agent',saved.agentId) : undefined;
    return {review:reviewOf(s.host,job,saved?.requestId),agentId:agent && !agent.value.archived ? agent.id : undefined};
  }
  private pending(s:Source,job:NativeJob) {
    const last=this.store.internalRead<Intent>(intentKey(s,job.id));
    return !!last && !last.confirmed && last.owner===ownerOf(job) && last.before===job.configRevision;
  }
  private async active(s:Source,verify:Verify) {
    return this.read(s,verify,'cron.status',{},raw=>scheduler.parse(raw).enabled);
  }
  private async job(s:Source,verify:Verify,id:string,review?:string) {
    const job=await this.read(s,verify,'cron.get',{id},raw=>jobResult.parse(raw));
    if(job.id!==id || review && this.linked(s,job).review!==review) throw changed();
    return job;
  }

  async list(verify:Verify,owner:boolean,agentId?:string):Promise<HostScheduleList> {
    const s=this.source(verify),enabled=await this.active(s,verify);
    const jobs=new Map<string,NativeJob>();
    let offset=0,total:number|undefined;
    for(;;){
      const page=await this.read(s,verify,'cron.list',{includeDisabled:true,includeDeliveryPreviews:false,limit:100,offset,sortBy:'name',sortDir:'asc'},raw=>jobPage.parse(raw));
      if(page.offset!=null && page.offset!==offset || total!=null && total!==page.total)throw changed();
      total=page.total;
      for(const job of page.jobs){
        if(jobs.has(job.id))throw changed();
        jobs.set(job.id,job);
      }
      const next=offset+page.jobs.length;
      if(next>1000 || (total!=null && (total<next || page.hasMore!=null && page.hasMore!==(next<total))))throw changed();
      const more=page.hasMore??(total==null ? page.nextOffset!=null : next<total);
      if(!more)break;
      if(next<=offset || next>=1000 || page.nextOffset!=null && page.nextOffset!==next)throw changed();
      offset=next;
    }
    this.check(s,verify);
    const methods=this.gateway.status().methods;
    const editable=owner && methods.includes('cron.get');
    const agents=editable && !agentId ? this.store.listEntities('agent').filter(a=>!a.value.archived)
      .map(a=>({id:a.id,revision:a.revision,name:a.value.name})):[];
    return {epoch:s.epoch,host:s.host,enabled,editable,history:methods.includes('cron.get') && methods.includes('cron.runs'),agents,
      jobs:[...jobs.values()].flatMap(job=>{
        const link=this.linked(s,job);
        if((!owner && !link.agentId) || (agentId && agentId!==link.agentId))return [];
        const row=summarize(job,link.review,enabled,owner && this.capable(s),link.agentId,this.pending(s,job));
        if(!owner)delete row.nativeAgent;
        return [row];
      })};
  }

  async history(raw:unknown,verify:Verify,owner:boolean):Promise<HostRun[]> {
    const q=historyQuery.parse(raw),s=this.source(verify);
    if(s.host!==q.host)throw changed();
    const authorize=async()=>{
      const job=await this.job(s,verify,q.jobId,q.review);
      if(!owner && !this.linked(s,job).agentId)throw blocked();
    };
    await authorize();
    const history=await this.read(s,verify,'cron.runs',{scope:'job',id:q.jobId,limit:8,sortDir:'desc'},r=>publicRuns(q.jobId,r));
    await authorize();
    return history;
  }

  private async open(s:Source,verify:Verify) {
    this.check(s,verify);
    if(!this.capable(s))throw unsupported();
    const manager=this.manager=this.factory!();
    await new Promise<void>((resolve,reject)=>{
      let off:()=>void=()=>{};
      const timeout=setTimeout(()=>finish(false),7500);
      const finish=(ready:boolean)=>{clearTimeout(timeout);off();if(ready)resolve();else reject(unsupported());};
      const check=()=>{
        const state=manager.status().state;
        if(state!=='connecting' && state!=='unconfigured')finish(state==='ready');
      };
      try{off=manager.subscribe(check);manager.start();check();}catch{finish(false);}
    });
    this.confirmManager(s,manager,verify);
    return manager;
  }
  private confirmManager(s:Source,manager:ScheduleManager,verify:Verify){
    this.check(s,verify);
    const control=manager.status();
    if(this.manager!==manager||control.state!=='ready'||control.url!==s.url||control.generation!==s.generation
      || control.protocol!==4 || manager.serviceInfo?.().version!==s.version || !control.methods.includes('cron.update')
      || !control.grantedScopes.includes('operator.admin'))throw unsupported();
  }

  async change(device:string,raw:unknown,verify:Verify):Promise<HostScheduleResult>{
    const c=hostScheduleChange.parse(raw),s=this.source(verify);
    if(s.host!==c.host||s.epoch!==c.epoch)throw changed();
    const jobId=c.jobId;
    if(c.action==='link'){
      const job=await this.job(s,verify,jobId,c.review);
      this.check(s,verify);
      const receipt=this.store.admit(device,c,{type:'schedules.link',...c},()=>{
        if(this.linked(s,job).review!==c.review)throw changed();
        if(c.agent){
          const agent=this.store.readEntity('agent',c.agent.id);
          if(!agent||agent.value.archived||agent.revision!==c.agent.revision)throw changed();
        }
        const link:Link={owner:ownerOf(job),requestId:c.requestId,...(c.agent?{agentId:c.agent.id}:{})};
        this.store.internalWrite(linkKey(s,jobId),link);
        return {jobId};
      });
      return {jobId,status:receipt.fresh?'linked':'original'};
    }
    if(this.changing)throw new Fault(409,'schedule_busy','Finish checking the original schedule change first.');
    const prepare=(job:NativeJob)=>{
      const link=this.linked(s,job);
      if(c.review!==link.review || !job.configRevision || this.pending(s,job))throw changed();
      const row=summarize(job,link.review,true,this.capable(s),link.agentId);
      if(c.action==='switch'){
        if(!row.canSwitch || job.enabled===c.enabled)throw blocked();
        return {enabled:c.enabled};
      }
      if(!row.canRetime || row.time===c.time)throw blocked();
      return {schedule:timeChange(job,c.time)};
    };
    this.changing=true;
    try{
      return await this.store.trackUpdateEffect('schedule-control',async():Promise<HostScheduleResult>=>{
        if(!await this.active(s,verify))throw blocked();
        prepare(await this.job(s,verify,jobId,c.review));
        const manager=await this.open(s,verify);
        if(!await this.active(s,verify))throw blocked();
        const job=await this.job(s,verify,jobId,c.review);
        const patch=prepare(job),key=intentKey(s,jobId);
        this.confirmManager(s,manager,verify);
        const {value,fresh}=this.store.admit(device,c,{type:'schedules.change',...c},()=>{
          const intent:Intent={requestId:c.requestId,before:job.configRevision!,owner:ownerOf(job),confirmed:false};
          return this.store.internalWrite(key,intent);
        });
        if(!fresh)return {jobId,status:'original'};
        // The receipt precedes the only dispatch. Even after a disconnect, check the
        // original host by reading. The old revision stays blocked while uncertain.
        try{
          this.confirmManager(s,manager,verify);
          await manager.request('cron.update',{id:jobId,patch,expectedConfigRevision:value.before});
        }catch{ /* Never repeat a native edit to discover its outcome. */ }
        let after:NativeJob;
        try {after=await this.job(s,verify,jobId);}
        catch {verify();return {jobId,status:'uncertain'};}
        const matches=c.action==='switch' ? after.enabled===c.enabled :
          after.schedule.kind==='cron' && after.schedule.expr===patch.schedule?.expr &&
          after.schedule.tz===job.schedule.tz && after.schedule.staggerMs===job.schedule.staggerMs && after.enabled===job.enabled;
        if(!after.configRevision || after.configRevision===value.before || ownerOf(after)!==value.owner || !matches)
          return {jobId,status:'uncertain'};
        this.check(s,verify);
        if(this.store.internalRead<Intent>(key)?.requestId!==c.requestId)return {jobId,status:'uncertain'};
        this.store.internalWrite(key,{...value,confirmed:true});
        return {jobId,status:'confirmed'};
      });
    }finally{
      const manager=this.manager;this.manager=undefined;
      try{await manager?.stop();}finally{this.changing=false;}
    }
  }

  async close(){this.closed=true;const manager=this.manager;this.manager=undefined;await manager?.stop();}
}
