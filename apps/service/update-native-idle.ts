import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AssistantTransport } from './gateway.js';
import type { ManagedRuntime } from './runtime.js';
import { Store } from './store.js';

type Identity = NonNullable<ReturnType<ManagedRuntime['updateIdentity']>>;
type Transport = Pick<AssistantTransport,'status'|'request'|'serviceInfo'|'subscribe'> & {start():void;stop():Promise<void>};
export type NativeUpdateBlocker = {code:string;message:string};
const id=z.string().min(1).max(128).regex(/^\S+$/);
const identity=z.object({epoch:z.uuid(),pid:z.number().int().positive(),url:z.string(),generation:z.string().min(1),startedAt:z.number().int().positive(),version:z.enum(['2026.9.2','2026.9.6','2026.9.8'])}).strict();
const savedSchema=z.object({jobId:z.uuid(),requestId:z.uuid(),identity,processInstanceId:id,state:z.enum(['preparing','held','releasing','released']),suspensionId:id.optional(),expiresAtMs:z.number().int().nonnegative().optional()}).strict();
type Saved=z.infer<typeof savedSchema>;
const key=(jobId:string)=>'update:native-lease:'+jobId;
const methods=['system.info','gateway.suspend.prepare','gateway.suspend.status','gateway.suspend.resume'];
const readyResult=z.object({status:z.literal('ready'),suspensionId:id,expiresAtMs:z.number().int().nonnegative(),activeCount:z.literal(0),blockers:z.array(z.unknown()).length(0)}).strict();
// The pinned GatewaySuspendStatusReadyResultSchema carries status and
// expiry only. It supplements the version-specific prepare and custody checks.
const readyStatus=readyResult.pick({status:true,expiresAtMs:true}).strict();
const busyResult=z.object({status:z.literal('busy'),reason:z.enum(['active-work','gateway-draining']),activeCount:z.number().int().nonnegative(),retryAfterMs:z.number().int().nonnegative(),blockers:z.array(z.object({kind:id,count:z.number().int().nonnegative(),message:z.string()}).passthrough())}).strict();
// OpenClaw 2026.9.6/2026.9.8 gateway-active-work/lifecycle-write-custody includes these
// outstanding writes in totalActive. Ready therefore requires no custody facts.
const writeCustody=z.array(z.object({phase:z.enum(['backup','migration','session-mutation','terminal-persistence']),count:z.number().int().positive().safe()}).strict()).max(4)
  .refine(facts=>new Set(facts.map(fact=>fact.phase)).size===facts.length);
const readyWithCustody=readyResult.extend({writeCustody:writeCustody.length(0)});
const busyWithCustody=busyResult.extend({writeCustody}).refine(result=>result.writeCustody.reduce((total,fact)=>total+fact.count,0)<=result.activeCount);
const custodyVersions=new Set(['2026.9.6','2026.9.8']);
const unknown=():NativeUpdateBlocker[]=>[{code:'native_unknown',message:'Assistant update readiness could not be verified. Its existing work is kept.'}];
const checking=():NativeUpdateBlocker[]=>[{code:'native_readiness',message:'Checking Assistant access after the update. Your saved work is kept.'}];
const same=(a:Identity,b:Identity|undefined)=>!!b&&Object.keys(a).every(k=>a[k as keyof Identity]===b[k as keyof Identity]);

/** Uses the reviewed OpenClaw versions' cooperative suspension contract.
 * prepare(false, preserve) checks the process-wide inventory atomically with
 * native admission. Busy never drains/interrupts work. Stable request IDs recover
 * lost replies; only our saved suspension ID can be resumed. Source contract:
 * openclaw@2026.9.2 docs/gateway/external-apps.md and suspend coordinator.
 */
export class NativeUpdateLease {
  private transport?:Transport;
  private sequence:Promise<unknown>=Promise.resolve();
  private verified?:(Saved & {observedAt:number});
  private observation=0;
  private statusPrompt?:number;
  private unsubscribe?:()=>void;
  private startupCheck?:{key:string;blockers:NativeUpdateBlocker[]};
  private closed=false;
  constructor(private store:Store,private runtime:Pick<ManagedRuntime,'updateIdentity'|'updateStartupBlockers'>,private factory:()=>Transport,private now=Date.now,
    private assistant?:Pick<AssistantTransport,'status'|'models'|'serviceInfo'>){}
  private serial<T>(run:()=>Promise<T>):Promise<T>{const result=this.sequence.then(run,run);this.sequence=result.catch(()=>{});return result;}
  private read(jobId:string){const raw=this.store.internalRead(key(jobId));return raw===undefined?undefined:savedSchema.parse(raw);}
  private save(value:Saved){return this.store.internalWrite(key(value.jobId),value);}
  pendingJobIds(){
    const ids=new Set<string>();
    for(const raw of this.store.internalList('update:native-lease:')){const value=savedSchema.parse(raw);ids.add(value.jobId);if(ids.size>1000)throw Error('Update receipt inventory needs review.');}
    // Read the exact current key rather than accidentally treating preserved
    // predecessor receipts as current holds.
    return [...ids].filter(jobId=>{const saved=this.read(jobId);if(!saved)throw Error('Current update receipt is missing.');return saved.state!=='released';});
  }
  private controlReady(transport:Transport,owned:Identity){
    const state=transport.status(),info=transport.serviceInfo?.();
    return !this.closed&&this.transport===transport&&state.state==='ready'&&state.url===owned.url&&state.generation===owned.generation
      &&state.grantedScopes.includes('operator.admin')&&state.grantedScopes.includes('operator.read')
      &&methods.every(m=>state.methods.includes(m))&&info?.id==='openclaw'&&info.state==='ready'&&info.version===owned.version;
  }
  private async connection(owned:Identity){
    if(this.closed)return;
    if(this.transport&&(!['unconfigured','connecting','ready'].includes(this.transport.status().state)||this.transport.status().generation&&this.transport.status().generation!==owned.generation)){this.unsubscribe?.();await this.transport.stop();this.transport=undefined;}
    if(!this.transport){
      this.transport=this.factory();
      this.startupCheck=undefined;
      this.unsubscribe=this.transport.subscribe(event=>{
        if(!['e3.connected','e3.disconnected','e3.connection-stopped','e3.history-gap','gateway.suspension'].includes(event.event))return;
        // A reconnect can keep the same URL and generation. Invalidate both
        // in-flight observations and cached startup qualification.
        this.verified=undefined;
        this.startupCheck=undefined;
        this.observation++;
        this.statusPrompt=event.event==='gateway.suspension'&&(event.payload as {phase?:unknown}|undefined)?.phase==='suspended'
          ?this.observation:undefined;
      });
      this.transport.start();
    }
    if(this.controlReady(this.transport,owned))return this.transport;
  }
  private async readyAfterResume(owned:Identity){
    if(!this.assistant||this.closed||!this.store.updateMaintenanceHeld)return false;
    const matches=()=>{
      const connection=this.assistant!.status(),agent=this.assistant!.serviceInfo?.();
      return !this.closed&&this.store.updateMaintenanceHeld&&same(owned,this.runtime.updateIdentity())&&connection.state==='ready'
        &&connection.url===owned.url&&connection.generation===owned.generation&&connection.grantedScopes.includes('operator.read')
        &&connection.grantedScopes.includes('operator.write')&&agent?.id==='openclaw'&&agent.state==='ready'&&agent.version===owned.version;
    };
    if(!matches())return false;
    // models.list is rejected while OpenClaw is suspended. Probe it only after
    // confirmed resume, on the normal authenticated Assistant connection.
    try{await this.assistant.models();}catch{return false;}
    return matches()&&this.assistant.status().modelAuthReady;
  }
  snapshot(jobId:string|null){
    const value=this.verified;
    if(!value || value.jobId!==jobId)return {nativeSuspended:false};
    const now=this.now();
    // A silent scope/version change or a reversed clock can make a retained
    // event stream look fresh. Require a new acquisition after either.
    if(value.state!=='held'||!value.suspensionId||!value.expiresAtMs||
        !Number.isFinite(now)||now<value.observedAt||value.expiresAtMs-now<=15000||
        !this.store.updateMaintenanceHeld||!same(value.identity,this.runtime.updateIdentity())||
        !this.transport||!this.controlReady(this.transport,value.identity)||value!==this.verified){
      this.verified=undefined;
      this.startupCheck=undefined;
      return {nativeSuspended:false};
    }
    return {nativeSuspended:true,expiresAtMs:value.expiresAtMs};
  }
  acquire(jobId:string):Promise<NativeUpdateBlocker[]>{return this.serial(()=>this.prepare(jobId));}
  private async prepare(jobId:string):Promise<NativeUpdateBlocker[]>{
    this.verified=undefined;
    try{
      z.uuid().parse(jobId);
      if(this.closed||!this.store.updateMaintenanceHeld)return unknown();
      const owned=this.runtime.updateIdentity();if(!owned)return unknown();
      const transport=await this.connection(owned);if(!transport)return unknown();
      const current=()=>this.store.updateMaintenanceHeld&&same(owned,this.runtime.updateIdentity())&&this.controlReady(transport,owned);
      if(!current())return unknown();
      const before=this.observation, started=this.now();
      let saved=this.read(jobId);
      if(saved&&!same(saved.identity,owned)){
        // A new owned child cannot inherit its predecessor's process-local lease.
        // Preserve the old receipt; never send its resume to the successor.
        if(saved.identity.pid===owned.pid&&saved.identity.startedAt===owned.startedAt)return unknown();
        this.store.internalWrite(key(jobId)+':previous:'+saved.requestId,saved);saved=undefined;
      }
      if(!saved||saved.state==='released'){
        const info=z.object({pid:z.number().int().positive(),processInstanceId:id}).passthrough().parse(await transport.request('system.info',{}));
        if(info.pid!==owned.pid||before!==this.observation||!current())return unknown();
        saved=this.save({jobId,requestId:randomUUID(),identity:owned,processInstanceId:info.processInstanceId,state:'preparing'});
      }
      const result=await transport.request<Record<string,unknown>>('gateway.suspend.prepare',{requestId:saved.requestId,terminalPolicy:'preserve',drain:false});
      if(!same(owned,this.runtime.updateIdentity()))return unknown();
      if(result.status==='busy'){
        const busy=(custodyVersions.has(owned.version)?busyWithCustody:busyResult).parse(result);
        if(before!==this.observation||!current())return unknown();
        this.save({...saved,state:'released',suspensionId:undefined,expiresAtMs:undefined});
        return [{code:'native_busy',message:busy.blockers.some(b=>b.kind==='terminal-session')?'Close the Assistant’s open terminals before updating.':'Waiting for the Assistant’s current work and saved results to finish.'}];
      }
      const ready=(custodyVersions.has(owned.version)?readyWithCustody:readyResult).parse(result);
      const observed=this.observation;
      if(observed!==before&&saved.suspensionId&&saved.suspensionId!==ready.suspensionId)return unknown();
      // A late reply can still identify our suspension for recovery. Saving
      // the original receipt and reporting readiness are separate decisions.
      saved=this.save({...saved,state:'held',suspensionId:ready.suspensionId,expiresAtMs:ready.expiresAtMs});
      const fresh=()=>{const now=this.now(),left=ready.expiresAtMs-now;return now>=started&&left>15000&&left<=125000&&current()&&observed===this.observation;};
      if(!fresh())return unknown();
      if(observed!==before){
        // A single suspended notification can race its own reply. It is only
        // a prompt to read this lease, never authority or a source of IDs.
        if(observed!==before+1||this.statusPrompt!==observed)return unknown();
        const status=readyStatus.parse(await transport.request('gateway.suspend.status',{suspensionId:ready.suspensionId}));
        if(status.expiresAtMs!==ready.expiresAtMs||!fresh())return unknown();
      }
      const checkKey=JSON.stringify([owned,ready.suspensionId]);
      if(this.startupCheck?.key!==checkKey){
        const blockers=this.runtime.updateStartupBlockers();
        if(!fresh())return unknown();
        this.startupCheck={key:checkKey,blockers};
      }
      if(this.startupCheck.blockers.length)return this.startupCheck.blockers;
      this.verified={...saved,observedAt:this.now()};
      return this.snapshot(jobId).nativeSuspended?[]:unknown();
    }catch{return unknown();}
  }
  release(jobId:string):Promise<NativeUpdateBlocker[]>{return this.serial(async()=>{
    this.verified=undefined;
    try{
      z.uuid().parse(jobId);let saved=this.read(jobId);if(!saved||saved.state==='released')return [];
      const owned=this.runtime.updateIdentity();if(!owned)return unknown();
      if(!same(saved.identity,owned)){
        if(saved.identity.pid===owned.pid&&saved.identity.startedAt===owned.startedAt)return unknown();
        this.store.internalWrite(key(jobId)+':previous:'+saved.requestId,saved);
        // Never resume a successor with its predecessor's lease. The durable
        // old receipt still keeps admission held until the new child is ready.
        if(!await this.readyAfterResume(owned))return checking();
        this.save({...saved,state:'released'});return [];
      }
      const transport=await this.connection(owned);if(!transport)return unknown();
      if(!saved.suspensionId){
        // Recover an ambiguous prepare using its original identity; do not guess
        // an ID, release another controller, or silently abandon a held engine.
        const blockers=await this.prepare(jobId);saved=this.read(jobId);
        if(saved?.state==='released')return [];
        if(!saved?.suspensionId)return blockers.length?blockers:unknown();
      }
      saved=this.save({...saved,state:'releasing'});
      const result=await transport.request('gateway.suspend.resume',{suspensionId:saved.suspensionId});
      z.object({ok:z.literal(true),status:z.literal('running'),resumed:z.boolean()}).strict().parse(result);
      if(!same(owned,this.runtime.updateIdentity()))return unknown();
      // Keep "releasing" durable across app restart and failed catalog reads.
      // The root result authorizes resume, not invented model authentication.
      if(!await this.readyAfterResume(owned))return checking();
      this.save({...saved,state:'released'});return [];
    }catch{return unknown();}
  });}
  async close(){this.closed=true;this.verified=undefined;await this.sequence;this.unsubscribe?.();await this.transport?.stop();}
}
