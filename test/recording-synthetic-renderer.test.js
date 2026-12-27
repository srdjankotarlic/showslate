'use strict';

// Offline integration probe. A synthetic canvas replaces the native window
// acquisition, and an isolated analyser supplies a calibration click. No
// desktop/camera/mic, physical display or speaker route is ever selected.
const {app,BrowserWindow,ipcMain,nativeImage} = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const root = process.env.SHOWSLATE_TEST_APP_ROOT || path.join(__dirname,'..');
const base = process.env.SHOWSLATE_RECORDING_DIR || path.join(__dirname,'../artifacts/recording-tests');
fs.mkdirSync(base,{recursive:true});
const evidence = fs.mkdtempSync(path.join(base,'run-'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'showslate-rec-'));
app.setPath('userData',profile);
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const main = read('main.js');
const controller = read('controller.html');
const recording = require(path.join(root,'src/recording/model.js'));
const vlc = process.env.SHOWSLATE_VLC || path.join(process.env.ProgramFiles || '', 'VideoLAN','VLC','vlc.exe');
const logs = [];
const writes = [];
let settingsChecks;
let controlWin;
function slice(source,start,end){
  const from=source.indexOf(start),to=source.indexOf(end,from);
  assert.ok(from>=0&&to>from,'Missing source section '+start);
  return source.slice(from,to);
}
function save(){
  fs.writeFileSync(path.join(evidence,'recording.json'),JSON.stringify({
    electron:process.versions.electron,chromium:process.versions.chrome,platform:process.platform,
    source:'Synthetic canvas + Web Audio analyser; hardware capture replaced',
    chain:'ShowSlate recording controller / MediaRecorder / preload IPC / main writer',
    vlc:fs.existsSync(vlc),settingsChecks,runs:logs
  },null,2));
}
function installWriter(){
  // Exercise production settings, chunk ordering, disk writes, .part rename and
  // abort handling directly from main.js without launching any output window.
  const sandbox = {
    app,process,fs,path,crypto,recording,controlWin,Buffer,ArrayBuffer,
    recordingSession:null,lastRecordingPath:'',recordingOutput:null,
    ipcMain:{handle(name,handler){
      ipcMain.handle(name,async(event,payload)=>{
        if(name==='recording-save-settings'||name==='recording-prepare'){
          assert.equal(path.resolve(payload.settings.directory),path.resolve(evidence));
        }
        const response=await handler(event,payload);
        if(name==='recording-write-chunk')writes.push({sequence:response.sequence,bytes:response.bytes,ok:response.ok});
        return response;
      });
    }},
    async createRecordingOutput({width,height}){
      return {rec:{win:{getMediaSourceId:()=> 'offline-canvas', getContentSize:()=>[width,height]}},
        readiness:{ready:true,media:{total:1,ready:1}}};
    }
  };
  vm.runInNewContext([
    slice(main,'function recordingSettingsFile()', 'function dispatchRecordingState('),
    slice(main,'function closeRecordingWriter(', 'function hasActiveOutputWindows('),
    slice(main,"ipcMain.handle('recording-settings'", "ipcMain.handle('recording-choose-directory'"),
    slice(main,"ipcMain.handle('recording-prepare'", "ipcMain.handle('live-input-desktop-sources'")
  ].join('\n'),sandbox,{filename:'main.js:offline-recording'});
  sandbox.saveRecordingSettings({directory:evidence});
}
const invoke = (fn,...args) => controlWin.webContents.executeJavaScript(
  '('+fn.toString()+')(...'+JSON.stringify(args)+')',true);
async function boot(){
  controlWin=new BrowserWindow({show:false,webPreferences:{
    preload:path.join(root,'preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false
  }});
  controlWin.webContents.setAudioMuted(true);
  controlWin.webContents.session.setPermissionRequestHandler((_,__,callback)=>callback(false));
  installWriter();
  const markup = slice(controller,'<button id="btnRecordProgram"','</button>')+'</button>'+
    slice(controller,'<div class="tabpane" id="pane-record">','<div class="tabpane" id="pane-net">');
  await controlWin.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(markup));
  await invoke(async()=>{
    window.api=window.pt;
    window.ui=id=>document.getElementById(id);
    window.wait=delay=>new Promise(resolve=>setTimeout(resolve,delay));
    window.programAudioContext=new AudioContext({sinkId:{type:'none'},sampleRate:48000});
    await programAudioContext.resume();
    const analyser=programAudioContext.createAnalyser();
    window.programAudioNodes=new Map([['marker',{analyser}]]);
    window.source={id:'marker',type:'video',visible:true,muted:false,volume:1};
    window.ensureProgramState=()=>({layers:[source]});
    window.activeScene=s=>s;
    window.mediaProgramAudioEnabled=()=>true;
    window.resumeProgramAudioContext=()=>programAudioContext;
    window.syncProgramVideoAudio=()=>{};
    window.frame=document.createElement('canvas');
    Object.defineProperty(navigator,'mediaDevices',{value:Object.freeze({
      async getUserMedia(request){
        const target=request.video?.mandatory;
        if(request.audio!==false||target.chromeMediaSourceId!=='offline-canvas'||target.minWidth!==frame.width||
          target.minHeight!==frame.height)throw Error('Unexpected recording source');
        const stream=frame.captureStream(0);
        window.track=stream.getVideoTracks()[0];
        return stream;
      }
    })});
  });
  await controlWin.webContents.executeJavaScript(read('src/recording/controller.js'));
  await invoke(async()=>{
    for(let i=0;i<150&&!ui('recordingDirectory').value;i++)await wait(20);
    if(!ui('recordingDirectory').value)throw Error('Recording folder not initialized');
  });
}
async function record({format,width,height,audio,duration}){
  const ctx=programAudioContext;
  ui('recordingFilePrefix').value='ShowSlate QA '+format+(audio?' AV':' video');
  ui('recordingResolution').value='custom';ui('recordingWidth').value=width;ui('recordingHeight').value=height;
  ui('recordingFps').value='30';ui('recordingFormat').value=format;ui('recordingIncludeAudio').checked=audio;
  frame.width=width;frame.height=height;
  const g=frame.getContext('2d',{alpha:false});
  const impulses=[.75,1.75,2.75,3.75];
  let frames=0,lastRequest=0,maxRequestGap=0;
  function draw(t){
    const end=t>duration-.35;
    const flash=impulses.some(at=>t>=at&&t<at+.14);
    g.fillStyle='#111920';g.fillRect(0,0,width,height);
    g.fillStyle=flash?'#ffffff':'#17242f';g.fillRect(0,0,width*.18,height*.26);
    g.fillStyle=end?'#ef319d':'#36dcb2';g.fillRect(width*.8,0,width*.2,height*.26);
    g.fillStyle='#43dcba';g.fillRect(0,height*.9,width*t/duration,height*.1);
    g.font='600 '+Math.floor(height*.05)+'px Segoe UI';g.fillStyle='#aabbc8';
    g.fillText('ShowSlate   /   SYNC TEST     '+width+' × '+height+'    30 FPS',width*.06,height*.38);
    g.font='bold '+Math.floor(height*.13)+'px Consolas';g.fillStyle='#fff';
    g.fillText(t.toFixed(3)+' s    #'+String(frames).padStart(3,'0'),width*.055,height*.60);
    g.font='500 '+Math.floor(height*.045)+'px Segoe UI';g.fillStyle='#b9cad8';
    g.fillText(audio?'−30 dBFS    /    Second pulse muted':'Video only',width*.06,height*.76);
    frames++;
  }
  source.muted=false;draw(0);
  const started=await window.__ptStartProgramRecording();
  if(!started.ok)return {error:started.error};
  const start=performance.now();
  const osc=ctx.createOscillator(),gain=ctx.createGain();
  const epoch=ctx.currentTime;
  gain.gain.value=0;osc.frequency.value=997;
  osc.connect(gain);gain.connect(programAudioNodes.get('marker').analyser);
  for(const at of impulses){
    gain.gain.setValueAtTime(0,epoch+at);
    gain.gain.linearRampToValueAtTime(Math.pow(10,-30/20),epoch+at+.004);
    gain.gain.setValueAtTime(Math.pow(10,-30/20),epoch+at+.116);
    gain.gain.linearRampToValueAtTime(0,epoch+at+.12);
  }
  osc.start();
  let muted=false;
  for(let index=0;index<duration*30;index++){
    const delay=start+index*1000/30-performance.now();
    if(delay>0)await wait(delay);
    const time=(performance.now()-start)/1000;
    const nextMute=time>1.4&&time<2.1;
    if(nextMute!==muted){source.muted=muted=nextMute;window.__ptSyncRecordingAudioGraph();}
    draw(time);track.requestFrame();
    maxRequestGap=Math.max(maxRequestGap,time-lastRequest);lastRequest=time;
  }
  await wait(33);
  osc.stop();gain.disconnect();osc.disconnect();
  const result=await window.__ptStopProgramRecording();
  return {started,elapsedMs:Math.round(performance.now()-start),framesSent:frames-1,maxRequestGapMs:Math.round(maxRequestGap*1000),result,
    videoTrack:track.readyState,chip:ui('recordingStatusChip').dataset.state,sink:ctx.sinkId?.type};
}
async function replay(base64,mime){
  const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
  const v=document.createElement('video');
  v.muted=true;v.defaultMuted=true;v.volume=0;v.preload='auto';
  document.body.append(v);
  const url=URL.createObjectURL(new Blob([bytes],{type:mime.split(';')[0]}));
  const sample=document.createElement('canvas');sample.width=100;sample.height=60;
  const context=sample.getContext('2d',{willReadFrequently:true});
  const flashes=[];let bright=false;
  // requestVideoFrameCallback can be suspended in a hidden window. Read
  // decoded pixels and the player clock directly; this is a sampling estimate.
  function observe(){
    if(v.readyState<2)return;
    context.drawImage(v,0,0,100,60);
    const isWhite=context.getImageData(9,7,1,1).data[0]>195;
    if(isWhite&&!bright)flashes.push(Math.round(v.currentTime*1000));
    bright=isWhite;
  }
  const played=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Playback timeout')),10500);
    v.onended=()=>{clearTimeout(timer);resolve();};
    v.onerror=()=>{clearTimeout(timer);reject(new Error(v.error.message));};
  });
  v.src=url;
  const samples=setInterval(observe,12);
  try{await v.play();await played;}finally{clearInterval(samples);}
  context.drawImage(v,0,0,100,60);
  const finalPixel=[...context.getImageData(89,7,1,1).data];
  const quality=v.getVideoPlaybackQuality();
  const result={width:v.videoWidth,height:v.videoHeight,elapsedMs:Math.round(v.currentTime*1000),
    total:quality.totalVideoFrames,dropped:quality.droppedVideoFrames,flashes,finalPixel};
  v.removeAttribute('src');v.load();v.remove();URL.revokeObjectURL(url);
  try{
    const pcm=await new OfflineAudioContext(1,48000,48000).decodeAudioData(bytes.buffer);
    const samples=pcm.getChannelData(0);
    let peak=0,last=-48000;
    const pulses=[];
    for(let i=0;i<samples.length;i++){
      const level=Math.abs(samples[i]);if(level>peak)peak=level;
      if(level>.007){if(i-last>9600)pulses.push(Math.round(i*1000/pcm.sampleRate));last=i;}
    }
    result.audio={channels:pcm.numberOfChannels,rate:pcm.sampleRate,durationMs:Math.round(pcm.duration*1000),
      peakDbFS:Number((20*Math.log10(peak)).toFixed(2)),pulses};
  }catch(error){result.audioError=error.message;}
  return result;
}
function decodeVlc(file,index){
  if(!fs.existsSync(vlc))return null;
  const cwd=path.join(evidence,'vlc-'+index);
  fs.mkdirSync(cwd);
  const common=['--ignore-config','--no-one-instance','--intf=dummy','--no-media-library','--no-video-title-show',
    '--vout=dummy','--aout=dummy','--play-and-exit','--no-osd','--no-snapshot-preview','--avcodec-hw=none'];
  const result=spawnSync(vlc,[...common,'--no-audio','--video-filter=scene','--scene-format=png','--scene-width=200',
    '--scene-height=112','--scene-ratio=15','--scene-path='+cwd,file],
    {cwd,windowsHide:true,timeout:16000,encoding:'utf8'});
  const images=fs.readdirSync(cwd).filter(file=>file.endsWith('.png')).sort();
  let pixel=[];
  if(images.length){
    const frame=nativeImage.createFromPath(path.join(cwd,images.at(-1)));
    const {width,height}=frame.getSize(),offset=4*(Math.floor(height*.11)*width+Math.floor(width*.89));
    pixel=[...frame.toBitmap().subarray(offset,offset+4)];
  }
  return {exit:result.status,error:result.error?.message,warnings:result.stderr?.slice(-280),framesSampled:images.length,lastBgra:pixel};
}
function nearestMarkers(samples,expected){
  return expected.map(target=>{
    const candidates=samples.filter(value=>Math.abs(value-target)<300);
    return candidates.sort((a,b)=>Math.abs(a-target)-Math.abs(b-target))[0]??null;
  });
}
async function settingsProbe(){
  const previous=window.api;
  const set=(id,value)=>{ui(id).value=value;ui(id).dispatchEvent(new Event('change'));};
  const hint=()=>ui('recordingFormatHint');
  const result={};
  try{
    let delayed;
    window.api={...previous,recordingSaveSettings:settings=>new Promise(resolve=>{delayed=()=>resolve({ok:true,settings});})};
    set('recordingResolution','1080p');set('recordingFormat','webm-vp8');
    result.hdWarning=!hint().hidden&&hint().textContent.includes('Auto');
    for(let i=0;i<100&&!delayed;i++)await wait(20);
    document.documentElement.lang='sr';set('recordingFormat','webm-vp8');
    result.srWarning=hint().textContent.includes('kadrove');
    set('recordingFormat','auto');delayed();await wait(30);
    result.staleDiscarded=ui('recordingFormat').value==='auto'&&hint().hidden;
    window.api={...previous,recordingSaveSettings:async()=>({ok:false,error:'QA disk error'})};
    set('recordingFilePrefix','QA local');
    for(let i=0;i<100&&!ui('recordingStatusText').textContent.includes('QA disk error');i++)await wait(20);
    result.failedSaveVisible=ui('recordingStatusChip').dataset.state==='error'&&ui('recordingStatusText').textContent.includes('QA disk error');
    window.api=previous;set('recordingFormat','auto');
    for(let i=0;i<100&&ui('recordingStatusChip').dataset.state==='error';i++)await wait(20);
    result.retry=ui('recordingStatusChip').dataset.state==='idle';
    return result;
  }finally{window.api=previous;document.documentElement.lang='en';}
}
async function run(){
  console.log('Evidence',evidence);
  await boot();
  assert.deepEqual(nearestMarkers([1776,2772,3771],[750,1750,2750,3750]),[null,1776,2772,3771]);
  settingsChecks=await invoke(settingsProbe);
  console.log('SETTINGS',settingsChecks);save();
  const cases=[
    {format:'webm-vp8',width:1920,height:1080,duration:4.5,audio:true},
    {format:'auto',width:1920,height:1080,duration:4.5,audio:true},
    {format:'webm-vp9',width:1280,height:720,duration:4.5,audio:true},
    {format:'webm-vp8',width:640,height:360,duration:2.5,audio:false}
  ];
  for(const config of cases){
    const entry={config,checks:{}};
    logs.push(entry);writes.length=0;
    try{
      const rec=await invoke(record,config);
      if(rec.error||!rec.result?.ok)throw Error(rec.error||rec.result?.error||'Recorder did not finish');
      const {path:file,bytes,mimeType}=rec.result;
      Object.assign(entry,{file:path.basename(file),mimeType,bytes,elapsedMs:rec.elapsedMs,framesSent:rec.framesSent,
        reportedMs:rec.result.durationMs,track:rec.videoTrack,status:rec.chip,sink:rec.sink,writes:writes.slice()});
      const checks=entry.checks;
      checks.finalized=fs.statSync(file).size===bytes&&!fs.existsSync(file+'.part')&&rec.videoTrack==='ended'&&rec.chip==='complete';
      checks.growth=writes.length>1&&writes.every((w,i)=>w.sequence===i&&w.ok&&w.bytes>(writes[i-1]?.bytes||0));
      entry.player=await invoke(replay,fs.readFileSync(file).toString('base64'),mimeType);
      const {width,height,elapsedMs,total,flashes,finalPixel,audio}=entry.player;
      checks.decoded=width===config.width&&height===config.height&&total>=config.duration*25;
      checks.duration=Math.abs(elapsedMs-config.duration*1000)<240;
      checks.lastFrame=finalPixel[0]>170&&finalPixel[1]<100&&finalPixel[2]>100;
      const expected=config.audio?[750,1750,2750,3750]:[750,1750];
      const matched=nearestMarkers(flashes,expected);
      entry.missingVideoMarkersMs=expected.filter((_,i)=>matched[i]===null);
      entry.sourceAndPlayback={framesRequested:rec.framesSent,maxRequestGapMs:rec.maxRequestGapMs,
        playerFrames:total,playerDrops:entry.player.dropped,requestDelta:rec.framesSent-total};
      checks.markers=flashes.length===expected.length&&!entry.missingVideoMarkersMs.length;
      checks.audio=config.audio?!!audio&&Math.abs(audio.durationMs-config.duration*1000)<240&&audio.peakDbFS>-36&&audio.peakDbFS<-24:!audio;
      if(config.audio){
        checks.mute=!!audio&&audio.pulses.length===3&&audio.pulses.every((value,i)=>Math.abs(value-[750,2750,3750][i])<160);
        const sound=nearestMarkers(audio?.pulses||[],[750,2750,3750]);
        entry.audioMinusVideoMs=[0,2,3].map((index,i)=>matched[index]===null||sound[i]===null?null:sound[i]-matched[index]);
        checks.markerSync=!!audio&&audio.pulses.length===3&&entry.audioMinusVideoMs.every(ms=>ms!==null&&Math.abs(ms)<120);
      }
      entry.vlc=decodeVlc(file,logs.length);
      if(entry.vlc)checks.vlc=entry.vlc.exit===0&&entry.vlc.framesSampled>=Math.floor(config.duration);
    }catch(error){entry.error=error.stack;}
    console.log(JSON.stringify(entry));save();
  }
  const failed=logs.filter(row=>row.error||Object.values(row.checks).includes(false));
  assert.ok(Object.values(settingsChecks).every(Boolean),'Recording settings checks failed');
  if(failed.length)throw Error(failed.map(row=>row.config.format+' '+(row.error||Object.keys(row.checks).filter(key=>!row.checks[key]).join(','))).join(' / '));
  console.log('SYNTHETIC_RECORDING_OK count='+logs.reduce((sum,row)=>sum+Object.keys(row.checks).length,0));
}
const watchdog=setTimeout(()=>{save();console.error('Synthetic recording timeout');app.exit(2);},115000);
app.whenReady().then(run).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  clearTimeout(watchdog);
  if(controlWin&&!controlWin.isDestroyed())controlWin.destroy();
  try{fs.rmSync(profile,{recursive:true,force:true});}catch(_){}
  app.exit(process.exitCode||0);
});
