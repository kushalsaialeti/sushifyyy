const assert=require('node:assert/strict'),Module=require('node:module'),load=Module._load;
const slots=[],pending=[],timers=new Map(),files=new Map();let cursor=0,now=100000,tid=0,starts=0,used=0,uid=0;const plays=new Map(),errors=[];
Date.now=()=>now;
const depsEqual=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
const react={
 useRef(value){const i=cursor++;return slots[i]??= {current:value}},
 useState(value){const i=cursor++;if(!(i in slots))slots[i]=value;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]},
 useCallback(fn,deps){const i=cursor++;if(!depsEqual(slots[i]?.deps,deps))slots[i]={fn,deps};return slots[i].fn},
 useEffect(fn,deps){const i=cursor++;if(!depsEqual(slots[i]?.deps,deps)){const old=slots[i];slots[i]={deps};pending.push(()=>{old?.cleanup?.();slots[i].cleanup=fn()})}}
};
const status={playing:false,isBuffering:false,didJustFinish:false,duration:300,currentTime:0};
const player={pause(){status.playing=false},replace(){},play(){status.playing=true},async seekTo(t){status.currentTime=t},get currentTime(){return status.currentTime}};
class CatalogError extends Error{constructor(message,status){super(message);this.status=status}}
const api={CatalogError,guestToken:async()=> 'a'.repeat(64),newPlayId:()=>String(++uid),catalogCall:async p=>{
 if(!plays.has(p.playId)){if(starts>=3)throw new CatalogError('Sign in with Google',403);starts++;plays.set(p.playId,0)}
 const before=plays.get(p.playId);used+=Math.max(0,p.listened-before);plays.set(p.playId,Math.max(before,p.listened));if(used>=12)throw new CatalogError('Sign in with Google',403);
 return {url:'audio',playId:p.playId,secondsLeft:12-used,startsLeft:3-starts}
}};
Module._load=function(name,...args){if(name==='react')return react;if(name==='react-native')return {AppState:{addEventListener:()=>({remove(){}})}};if(name==='expo-audio')return {useAudioPlayer:()=>player,useAudioPlayerStatus:()=>({...status})};if(name==='expo-secure-store')return {getItemAsync:async k=>files.get(k),setItemAsync:async(k,v)=>{files.set(k,v)},deleteItemAsync:async k=>files.delete(k)};if(name==='@/services/songCatalog')return api;return load.call(this,name,...args)};
const interval=global.setInterval,clear=global.clearInterval;
global.setInterval=(fn)=>{timers.set(++tid,fn);return tid};global.clearInterval=id=>timers.delete(id);
const {useCatalogPlayer}=require('../src/hooks/useCatalogPlayer.ts');let hook;
let local;
function render(){cursor=0;hook=useCatalogPlayer(undefined,m=>errors.push(m),local);while(pending.length)pending.shift()()}
async function tick(seconds){for(let i=0;i<seconds;i++){now+=1000;for(const fn of [...timers.values()])fn();await new Promise(setImmediate);render()}}
(async()=>{render();await hook.start({id:'one'});render();assert.equal(starts,1);await tick(3);await hook.toggle();render();await tick(3);assert.equal(used,3);await hook.toggle();render();assert.equal(starts,1);await tick(3);assert(used>=3&&used<=6);await hook.seek(200);render();assert.equal(starts,1);await tick(8);assert.equal(status.playing,false);assert(errors.some(e=>e.includes('Sign in')));assert(starts===1);console.log('PASS native adapter playback, pause excludes time, resume retains play, seek retains play, and actual-time trial cutoff');
  let source, requests=0;
  player.replace=uri=>{source=uri};
  api.catalogCall=async()=>{requests++;throw Error('Network disabled')};
  local={owner:'cached-listener',only:true,uri:id=>id==='saved'?'file:///song.flac':undefined};
  render();render();
  await hook.start({id:'saved'});render();
  assert.equal(source,'file:///song.flac');assert(status.playing);
  await tick(20);await hook.toggle();render();assert(!status.playing);
  await hook.seek(80);await hook.toggle();render();assert(status.playing);assert.equal(status.currentTime,80);
  hook.stop('unrelated');assert(status.playing);
  hook.stop('saved');render();assert(!status.playing);assert.equal(hook.song,undefined);
  await hook.start({id:'missing'});render();assert(!status.playing);
  await hook.start({id:'saved'});render();local=undefined;render();render();
  assert.equal(source,null);assert(!status.playing);assert.equal(requests,0);
  console.log('PASS cached listener playback, pause, seek, missing file, deletion and sign-out with zero network calls');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{global.setInterval=interval;global.clearInterval=clear});
