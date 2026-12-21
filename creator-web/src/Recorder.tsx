import { useEffect, useMemo, useRef, useState } from 'react';
import { draft, join, limit, mix, rate, wav, type Project } from './audio';

const empty = (): Project => ({ name: 'Untitled take', voice: new Float32Array(), backing: new Float32Array(), gain: 1, level: 0.5, offset: 0 });
const time = (s: number) => String(Math.floor(s/60)).padStart(2,'0') + ':' + (s%60).toFixed(1).padStart(4,'0');
type Props = { owner: string; features: Record<string,boolean>; onMix: (file: File) => void };

export function Recorder({ owner, features, onMix }: Props) {
  const [project, setProject] = useState(empty);
  const [previous, setPrevious] = useState<Project>();
  const [mode, setMode] = useState<'idle'|'busy'|'recording'|'paused'>('idle');
  const [message, setMessage] = useState('');
  const [cursor, setCursor] = useState(0);
  const [selection, setSelection] = useState([0,0]);
  const elapsedRef = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const [dirty, setDirty] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const mounted = useRef(true);
  const idle = mode === 'idle';
  const effective = useMemo(() => features.karaoke ? project : { ...project, backing: new Float32Array() }, [features.karaoke,project]);
  const samples = useMemo(() => mix(effective),[effective]);
  const duration = samples.length / rate;
  const size = project.voice.length;
  const [from,to] = selection;
  const file = useMemo(() => new File([wav(samples)],(project.name.trim() || 'Mix') + '.wav',{type:'audio/wav'}),[project.name,samples]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const rec = recorder.current;
      if (rec) { rec.onstop = null; rec.stream.getTracks().forEach(track => track.stop()); }
    };
  }, []);
  useEffect(() => {
    if (!dirty && idle) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty,idle]);
  useEffect(() => {
    if (mode !== 'recording') return;
    const start = performance.now() - elapsedRef.current * 1000;
    const timer = setInterval(() => {
      const seconds = (performance.now() - start) / 1000;
      elapsedRef.current = seconds; setElapsed(seconds);
      if (seconds >= (limit-size)/rate - 0.25 && recorder.current?.state === 'recording') recorder.current.stop();
    },100);
    return () => clearInterval(timer);
  }, [mode,size]); // elapsed is sampled when starting or resuming
  useEffect(() => {
    const node = audio.current!;
    if (!samples.length) { node.removeAttribute('src'); node.load(); return; }
    const url = URL.createObjectURL(file);
    node.src = url;
    return () => { node.pause(); URL.revokeObjectURL(url); };
  }, [file,samples]);
  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext('2d')!;
    const width = el.width, height = el.height;
    ctx.clearRect(0,0,width,height);
    ctx.fillStyle = getComputedStyle(el).getPropertyValue('--red').trim();
    for (let i=0; i<width; i+=3) {
      let peak = 0;
      for (let j=Math.floor(i*samples.length/width); j<(i+3)*samples.length/width && j<samples.length; j++) peak = Math.max(peak,Math.abs(samples[j]));
      const h = Math.max(1,peak*height);
      ctx.fillRect(i,(height-h)/2,2,h);
    }
  },[samples]);
  function update(p: Project, saved = false) {
    setPrevious(project); setProject(p); setDirty(!saved); setSelection([0,p.voice.length]); setCursor(0);
  }
  async function decode(blob: Blob, backing: boolean) {
    const context = new AudioContext({ sampleRate: rate });
    try {
      const decoded = await context.decodeAudioData(await blob.arrayBuffer());
      if (decoded.length > limit || decoded.sampleRate !== rate) throw Error('Choose a track up to nine minutes long.');
      const track = new Float32Array(decoded.length);
      for (let c=0; c<decoded.numberOfChannels; c++) {
        const channel = decoded.getChannelData(c);
        for (let i=0; i<channel.length; i++) track[i] += channel[i]/decoded.numberOfChannels;
      }
      if (mounted.current) update(backing ? { ...project, backing: track } : { ...project, voice: join(project.voice,track) });
    } finally { await context.close(); }
  }
  async function task(fn: () => Promise<void>) {
    setMode('busy'); setMessage('');
    try { await fn(); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to finish. Check storage and permissions.'); }
    finally { setMode('idle'); }
  }
  async function start() {
    audio.current?.pause(); setMode('busy'); setMessage(''); elapsedRef.current = 0; setElapsed(0);
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: !!features.noise, autoGainControl: false } });
      if (!mounted.current) { stream.getTracks().forEach(t => t.stop()); return; }
      const rec = new MediaRecorder(stream);
      const parts: Blob[] = [];
      recorder.current = rec;
      rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      rec.onstop = () => {
        rec.stream.getTracks().forEach(t => t.stop());
        recorder.current = null;
        void task(() => decode(new Blob(parts,{type:rec.mimeType}),false));
      };
      rec.start(1000); setMode('recording');
    } catch {
      stream?.getTracks().forEach(t => t.stop());
      setMode('idle'); setMessage('Allow microphone access in a supported browser on localhost or HTTPS.');
    }
  }
  const position = Math.min(size,Math.round(cursor*rate));
  function pick(backing: boolean) {
    return <label>{backing ? 'Backing track' : 'Append audio'}<input type="file" accept="audio/*" onChange={e => {
      const source = e.target.files?.[0]; e.target.value = '';
      if (source && source.size <= 50*1048576) void task(() => decode(source,backing));
      else if (source) setMessage('Select audio up to 50 MiB.');
    }}/></label>;
  }
  return <section className="panel stack">
    <div className="row between wrap"><h2>Recording desk</h2><strong className="clock">{time(idle ? cursor : elapsed)} / {time(duration)}</strong></div>
    <div className="wave"><canvas width="1080" height="160" ref={canvas} aria-label="Mix waveform" onClick={e => {
      if (duration) audio.current!.currentTime = e.nativeEvent.offsetX / e.currentTarget.clientWidth * duration;
    }}/><i style={{left: (duration ? cursor/duration*100 : 0)+'%'}} /></div>
    <audio controls ref={audio} onTimeUpdate={e => setCursor(e.currentTarget.currentTime)} />
    <div className="row wrap">
      {idle ? <button className="recordButton" disabled={size >= limit} onClick={start}>● {size ? 'Append take' : 'Record'}</button> :
        mode === 'busy' ? <span role="status">Working…</span> : <>
          <button onClick={() => {
            const rec = recorder.current!;
            if (mode === 'paused') { rec.resume(); setMode('recording'); }
            else { rec.pause(); setMode('paused'); }
          }}>{mode === 'paused' ? 'Resume' : 'Pause'}</button>
          <button className="primary" onClick={() => recorder.current?.stop()}>■ Stop and add take</button>
        </>}
      <button disabled={!idle || !previous} onClick={() => previous && update(previous)}>Undo / redo</button>
      <button disabled={!idle || !duration} onClick={() => { if (confirm('Clear the current mix?')) update(empty()); }}>Clear mix</button>
    </div>
    <fieldset className="stack" disabled={!idle}><legend>Voice selection · {time(from/rate)} – {time(to/rate)}</legend>
      <div className="row wrap">
        <button disabled={position >= to} onClick={() => setSelection([position,to])}>Set start here</button>
        <button disabled={position <= from} onClick={() => setSelection([from,position])}>Set end here</button>
        <button disabled={!size || from >= to} onClick={() => update({...project, voice:project.voice.slice(from,to)})}>Keep selection</button>
        <button disabled={!size || from >= to} onClick={() => update({...project, voice:join(project.voice.slice(0,from),project.voice.slice(to))})}>Cut selection</button>
      </div>
      <div className="dual">{pick(false)}{features.karaoke && pick(true)}</div>
      <div className="dual">{(['gain','level','offset'] as const).map(k => (k === 'gain' || features.karaoke) && <label key={k}>
        {{gain:'Voice volume',level:'Backing volume',offset:'Backing offset (seconds)'}[k]} · {project[k]}
        <input type="range" min={k==='offset' ? -10 : 0} max={k==='offset' ? 10 : 2} step=".05" value={project[k]}
          onChange={e => update({...project,[k]:Number(e.target.value)})}/></label>)}</div>
      {features.karaoke && !!project.backing.length && <button onClick={() => update({...project,backing:new Float32Array()})}>Remove backing</button>}
    </fieldset>
    <fieldset className="stack" disabled={!idle}><legend>Local draft · one per account in this browser</legend>
      <label>Track name<input value={project.name} maxLength={100} onChange={e => { setProject({...project,name:e.target.value}); setDirty(true); }}/></label>
      <div className="row wrap">
        <button disabled={!duration} onClick={() => void task(async () => {
          await draft(owner,'save',project); setDirty(false); setMessage('Saved in this browser.');
        })}>Save draft</button>
        <button onClick={() => void task(async () => {
          if (dirty && !confirm('Replace unsaved edits with the saved draft?')) return;
          const saved = await draft(owner,'load');
          if (saved) update(saved,true); else setMessage('No draft on this device.');
        })}>Open draft</button>
        <button onClick={() => { if (confirm('Delete your saved draft?')) void task(async () => { await draft(owner,'remove'); setDirty(!!duration); setMessage('Draft deleted.'); }); }}>Delete draft</button>
        {features.wav && <button disabled={!duration} onClick={() => {
          const a = document.createElement('a'); a.href=audio.current!.src; a.download=file.name; a.click();
        }}>Export WAV</button>}
        <button className="primary" disabled={!duration} onClick={() => onMix(file)}>Use mix for publishing →</button>
      </div>
    </fieldset>
    <p role="status">{message || 'Local mono mix · 44.1 kHz · 16-bit WAV · nine minutes per track'}</p>
  </section>;
}
