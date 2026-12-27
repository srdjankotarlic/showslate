'use strict';
// Run with: electron test/rehearsal-renderer.test.js <Demo> <new evidence dir> [cycles]
// SHOWSLATE_TEST_APP_ROOT may point at the packaged app.asar. Set REHEARSE_FOLLOW=1
// to build and exercise the Follow demo and REHEARSE_BURST=1 to suppress IPC after TAKE.
// Both windows are hidden and muted. No real display, network control or input device.
// A local test server delivers the packaged assets using ShowSlate byte ranges.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const [demo, destination, count='3'] = process.argv.slice(2);
const cycles = Number(count);
if (!demo || !destination || !Number.isInteger(cycles) || cycles < 0) throw Error('Expected Demo directory, evidence directory and nonnegative whole cycles');
const root = path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT || path.join(__dirname,'..'));
const { MediaLibrary } = require(path.join(root,'src/media-library/library.js'));
const { parseByteRange } = require(path.join(root,'src/media-library/range.js'));
const pkg = require(path.join(root,'src/show-storage/package.js'));
const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-proba čćšđž-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');
fs.mkdirSync(destination,{recursive:true});
const evidence = (filename, value) => fs.writeFileSync(path.join(destination,filename),value);
const mediaDirectory = path.join(profile,'media');
const library = new MediaLibrary({mediaDirectory});
const results = { cycles, app:require(path.join(root,'package.json')).version, asar:root.endsWith('.asar')?pkg.sha256(require('original-fs').readFileSync(root)):null, electron:process.versions.electron, start:new Date().toISOString(), checks:[], errors:[], ipc:[] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function log(id, ok, value) {
  results.checks.push({id,ok:!!ok,value});
  console.log((ok?'PASS ':'FAIL ')+id+' '+JSON.stringify(value));
  evidence('rehearsal.json',JSON.stringify(results,null,2));
}
const server = http.createServer((req,res) => {
  if (!req.url.startsWith('/media/')) return res.writeHead(404).end();
  const item = library.inspect(req.url.slice(7));
  if (!item.ok || item.storage!=='managed') return res.writeHead(404).end();
  const range = parseByteRange(req.headers.range,item.bytes);
  if (range?.invalid) return res.writeHead(416).end();
  res.setHeader('Accept-Ranges','bytes'); res.setHeader('Access-Control-Allow-Origin','null');
  res.setHeader('Content-Length',range?.length || item.bytes);
  res.setHeader('Content-Type',item.mime);
  if (range) res.setHeader('Content-Range','bytes '+range.start+'-'+range.end+'/'+range.size);
  res.writeHead(range?206:200);
  const stream = fs.createReadStream(item.path,range ? {start:range.start,end:range.end} : {});
  stream.on('error',()=>res.destroy()); res.on('close',()=>stream.destroy()); stream.pipe(res);
});
let ctl,pg,base,tracking=false,passed=false;
const call=(window,fn,...args)=>window.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const control=(fn,...args)=>call(ctl,fn,...args);
const output=(fn,...args)=>call(pg,fn,...args);
const empty=()=>({});
for(const channel of ['control-status','close-output','set-output-configs','ctl-on-top','fit-window','show-document-clear-path','live-input-unsubscribe','output-rendered']) ipcMain.on(channel,empty);
for(const [channel,callback] of Object.entries({
  displays:()=>[], 'output-open':()=>false, 'output-configs':()=>[], 'network-info':()=>({port:server.address().port,running:false}),
  'build-info':()=>({version:results.app,commit:'rehearsal',isPackaged:false}),
  'show-document-status':()=>({ok:true,path:''}), 'recording-settings':()=>({directory:'',includeAudio:false}),
  'show-storage-status':()=>({ok:true,autosaveEnabled:true,recoveryAvailable:false,currentAvailable:false}),
  'show-storage-save':()=>({ok:true}),'show-storage-load-current':()=>({ok:false}),
  'show-preflight-inspect':()=>({overall:'ok',checks:[],counts:{ok:0,warning:0,blocking:0}}),
  'identify-displays':()=>0,qr:()=>'', 'share-info':empty,'live-input-statuses':()=>[],
  'live-input-configure':()=>({ok:true}),'live-input-devices':()=>({cameras:[],microphones:[]}),
  'live-input-permissions':()=>({camera:'denied',microphone:'denied',screen:'denied'})
})) ipcMain.handle(channel,callback);
ipcMain.on('state',(event,state)=>{
  if (event.sender !== ctl?.webContents || !pg || pg.isDestroyed()) return;
  const layer = state.scenes.find(s=>s.id===state.activeSceneId)?.layers.find(l=>l.slideList);
  if (tracking && layer) results.ipc.push({at:Date.now(),index:layer.slideList.index,anchor:layer.slideList.anchor});
  pg.webContents.send('state',{...state,_mediaBase:base,_outputRoute:{role:'audience',liveAudio:false,outputCanvas:{width:1920,height:1080,fit:'contain'}}});
});
async function open(file,width,height) {
  const win=new BrowserWindow({show:false,frame:false,useContentSize:true,width,height,webPreferences:{offscreen:file==='output'&&process.env.REHEARSE_OFFSCREEN!=='0',preload:path.join(root,'preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message',(details)=>{if (details.level==='error') results.errors.push([file,details.message.slice(0,300)]);});
  win.webContents.on('render-process-gone',(_,details)=>{ if(!passed) results.errors.push([file,details.reason]); });
  await win.loadFile(path.join(root,file+'.html'));
  return win;
}
async function prepare() {
  session.defaultSession.setPermissionRequestHandler((_,__,done)=>done(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port;
  pg=await open('output',1280,720);
  ctl=await open('controller',1440,900);
  for(let i=0;i<100 && !await control(()=>showAutosaveReady);i++)await sleep(50);
  log('HIDDEN_MUTED',await control(()=>showAutosaveReady)&&[pg,ctl].every(win=>!win.isVisible()&&win.webContents.isAudioMuted()),await output(()=>[innerWidth,innerHeight,devicePixelRatio]));
  const names=['01-smptebars.png','02-testsrc2.mp4','03-rgbtestsrc.png','04-testsrc.mp4','05-smptehdbars.png'];
  const data=names.map(name=>({name,src:pathToFileURL(path.resolve(demo,name)).href,bytes:fs.statSync(path.join(demo,name)).size}));
  const doc = await control(async (data,base)=>{
    window.alert=()=>{}; ctlMediaBase=base;
    const entries=await Promise.all(data.map(({name,src,bytes})=>new Promise((resolve,reject)=>{
      const video=name.endsWith('.mp4'),el=document.createElement(video?'video':'img');
      el.onerror=()=>reject(Error('Cannot decode '+name));
      el.addEventListener(video?'loadedmetadata':'load',()=>{
        const sourceDuration=video?el.duration:0;
        resolve({type:video?'video':'image',bytes,name,src:'media://'+name,mime:video?'video/mp4':'image/png',storage:'managed',portable:true,sourceDuration,sourceWidth:video?el.videoWidth:el.naturalWidth,sourceHeight:video?el.videoHeight:el.naturalHeight,seconds:sourceDuration||3});
        if(video){el.removeAttribute('src');el.load();}
      },{once:true});
      if(video){el.muted=true;el.preload='metadata';}
      el.src=src;
    })));
    function list(id,name,items,repeat=true,defaultSeconds=3){
      const layer={id,name,slideList:{items,repeat,defaultSeconds},fit:'contain',audioEnabled:true,volume:1,muted:true,audioMonitoring:'off',videoAudioConfigured:true};
      ShowSlateSequence.start(layer,0,false);return layer;
    }
    const bg=id=>({id:id+'-fill',name:'Podloga',type:'color',color:'#0b1423',fillType:'linear',color2:'#172d41',gradientAngle:112});
    const strap=(id,text,extra={})=>({id,type:'text',name:text,text,x:4,y:85,w:44,h:8,fontSize:3.2,textAlign:'left',textPadding:2,color:'#ffffff',bg:'#112438',...extra});
    const mark=id=>({id:id+'-mark',type:'color',name:'Znak',color:'#47debf',x:2.9,y:85,w:1.1,h:8});
    const still=(id,item)=>({id,type:'image',name:item.name,src:item.src,fit:'contain',sourceWidth:item.sourceWidth,sourceHeight:item.sourceHeight});
    const scenes=[
      {id:'waiting',name:'Waiting',layers:[bg('waiting'),list('demo-list','Demo • 19 s',entries),mark('waiting'),strap('standby','USKORO   /   Proba programa')]},
      {id:'countdown',name:'Countdown',layers:[bg('countdown'),{id:'timer',name:'60 s',type:'timer',x:14,y:21,w:72,h:58},strap('countdown-note','DO POČETKA',{x:20,w:60,y:12,textAlign:'center',bg:'transparent',color:'#47debf'})]},
      {id:'intro',name:'Intro',layers:[list('intro-once','Intro • 4 s',[entries[1]],false)]},
      {id:'talk',name:'Talk',layers:[still('talk-bars',entries[4]),mark('talk'),strap('guest','Đorđe Živić   /   Režija')]},
      {id:'sponsor',name:'Sponsor',layers:[list('sponsor-stills','Tri slike • 15 s',entries.filter(t=>t.type==='image').map(t=>({...t,seconds:5})),true,5)]},
      {id:'break',name:'Break',layers:[list('break-loop','Dva klipa • 10 s',[entries[1],entries[3]])]},
      {id:'end',name:'End',layers:[bg('end'),strap('thanks','Hvala na pažnji',{x:10,y:37,w:80,h:26,fontSize:10,textAlign:'center',bg:'transparent'}),{id:'underline',name:'Linija',type:'color',color:'#47debf',x:42,y:66,w:16,h:1}]},
      {id:'backup',name:'Backup',layers:[still('backup-bars',entries[0])]}
    ];
    const items=PTSC.normalizeModel({},scenes,'waiting').items;
    const sequence=[0,1,2,3,4,3,5,6];
    const durations=[600,60,4,600,45,600,120,30];
    const doc=collectShowDocument();
    Object.assign(doc.show,{id:'studio-rehearsal',name:'Studijska proba',details:{venue:'Studio 01'},selectedCue:-1,liveCue:-1,
      rundown:sequence.map((i,k)=>({id:'stage-'+k,name:scenes[i].name+(k===5?' • Povratak':''),durationMs:durations[k]*1000,contentItemId:items[i].id,autoTakeContentOnGo:true,status:'pending',lowerThirdAuto:false})),
      timer:{mode:'countdown',durationMs:60000,remainingMs:60000,elapsedMs:0,wasRunning:false},
      screenContent:{scenes,items,activeSceneId:'waiting',selectedContentItemId:items[0].id,liveContentItemId:'',canvas:{width:1920,height:1080,fps:30},liveInputs:[],text:'',textOnly:false,transparent:false},
      outputs:{configs:[],canvasAspect:'16:9',sceneFadeMs:0,primaryLiveAudio:false}, 
      preferences:{...doc.show.preferences,studioDirect:false,autoNext:false,soundZero:false,flashZero:false,chimes:false,showNowNext:false,goAutoStart:true}
    });
    return doc;
  },data,base);
  const entries=doc.show.screenContent.scenes[0].layers[1].slideList.items;
  log('SOURCE_ORDER_DURATION',entries.map(e=>e.seconds).join(',')==='3,4,3,6,3',entries.map(e=>[e.name,e.sourceWidth,e.sourceHeight,e.seconds]));
  const packagePath=path.join(destination,'Studijska proba.showslate-show');
  await pkg.exportShowPackage({destination:packagePath,mediaDirectory:path.resolve(demo),document:doc});
  const clean=await pkg.importShowPackage({packagePath,mediaDirectory});
  const imported=clean.document.show.screenContent.scenes[0].layers[1].slideList.items;
  log('PACKAGE_CLEAN_IMPORT',clean.assets===5&&imported.every(i=>fs.readFileSync(library.resolve(i.src)).equals(fs.readFileSync(path.join(demo,i.name)))),[clean.assets,clean.document.show.rundown.length,clean.document.show.screenContent.scenes.length]);
  const loaded=await control(doc=>{
    const ok=applyShowDocument(doc,{source:'show-document',announce:false});
    setConferenceLiveMode(true);selectLayer('demo-list');slideDeckRefresh();
    return {ok,scene:S.activeSceneId,selected:selectedLayer()?.id,running:S.running,armed:S.studioDirect,outputs:outputOpen};
  },clean.document);
  log('RESTORE_SAFE',loaded.ok&&loaded.scene==='waiting'&&loaded.selected==='demo-list'&&!loaded.running&&!loaded.armed&&!loaded.outputs,loaded);
  return doc;
}
async function direct(){
  const status=await control(()=>{
    S.studioDirect=false;takePreview('cut');
    const pending=layerProgramInfo(selectedLayer()).key;
    S.studioDirect=true;takePreview('cut');
    const first=findProgramLayer(selectedLayer());
    const start=first.slideList.anchor;
    S.remMs=12000;send(true,{only:PROGRAM_TIMER_KEYS});
    const after=findProgramLayer(selectedLayer());
    S.studioDirect=false;
    return {pending,start,after:after.slideList.anchor,playing:after.slideList.playing};
  });
  log('UNCHANGED_LIST_SHOWN_LIVE',status.pending==='live',status.pending);
  log('DIRECT_TIMER_PRESERVES_PLAYBACK',status.playing&&status.start===status.after,status);
}

app.whenReady().then(async ()=>{
  const original=await prepare();
  await direct();
  if(cycles)await exercise();else if(process.env.REHEARSE_TRANSPORT)await transport();
  if(process.env.REHEARSE_BURST)await burst();
  if(process.env.REHEARSE_FOLLOW)await followDemo(original);
  if(process.env.REHEARSE_TOUR)await tour();
  log('RENDERERS_CLEAN',results.errors.length===0,results.errors);
  passed=results.checks.every(r=>r.ok);
}).catch(error=>{console.error(error.stack||error);log('FATAL',false,String(error));}).finally(()=>{
  results.end=new Date().toISOString();evidence('rehearsal.json',JSON.stringify(results,null,2));
  for(const win of [pg,ctl]) if(win&&!win.isDestroyed())win.destroy();
  server.close(); server.closeAllConnections();
  try{fs.rmSync(profile,{force:true,recursive:true,maxRetries:2});}catch(_){}
  app.exit(passed?0:1);
});

async function exercise(){
  await pg.webContents.capturePage(); await sleep(100);
  const sources=await control(()=>selectedLayer().slideList.items.map(t=>t.src.slice(8)));
  await output((sources)=>{
    const nowMs=()=>performance.timeOrigin+performance.now();
    const report=window.report={nodes:[],raf:0,maxVideos:0,maxGap:0,gaps:[],badAudio:false};
    let last=0,active=null,source='';
    const frame=(now)=>{
      if(report.done)return;
      if(last){report.maxGap=Math.max(report.maxGap,now-last);report.gaps.push(now-last);}
      report.raf++;last=now;
      const container=document.getElementById('sceneRoot');
      const media=container.querySelector('.scene-frame:last-child [data-layer-id="demo-list"] :is(img,video)');
      report.maxVideos=Math.max(report.maxVideos,container.querySelectorAll('video').length);
      if(media?.src && (media!==active||media.src!==source)){
        active=media;source=media.src;
        const row={index:sources.indexOf(media.src.split('/').pop()),inserted:nowMs(),video:media.tagName==='VIDEO',ready:0,callbacks:0};
        report.nodes.push(row);
        if(row.video){
          let previous;
          const frameReady=(t,meta)=>{
            if(!media.isConnected||report.done||media!==active)return;
            row.ready ||= nowMs();
            row.callbacks++;
            row.firstTime ??= meta.mediaTime;
            row.lastTime=meta.mediaTime;row.maxTime=Math.max(row.maxTime||0,meta.mediaTime);
            row.presented=meta.presentedFrames;
            if(previous)row.maxVideoGap=Math.max(row.maxVideoGap||0,t-previous);
            previous=t;
            media.requestVideoFrameCallback(frameReady);
          };
          media.requestVideoFrameCallback(frameReady);
        }
      }
      if(active&&report.nodes.length){
        const row=report.nodes.at(-1);
        if(!row.video&&active.complete&&active.naturalWidth)row.ready ||= nowMs();
        if(row.video){
          const q=active.getVideoPlaybackQuality();
          row.decoded=q.totalVideoFrames;row.dropped=q.droppedVideoFrames;
          if(!active.muted)report.badAudio=true;
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },sources);
  tracking=true;
  const start=await control(()=>{
    S.studioDirect=false;selectLayer('demo-list');takePreview('cut');slideDeckRefresh();
    return findProgramLayer(selectedLayer()).slideList.anchor;
  });

  const boundaries=Array.from({length:cycles},(_,i)=>[3000,7000,10000,16000,19000].map(offset=>i*19000+offset)).flat();
  const metrics=()=>app.getAppMetrics().map(m=>({role:m.type,rssKiB:m.memory.workingSetSize,privateKiB:m.memory.privateBytes,cpu:m.cpu.percentCPU}));
  const captures=[],resources=[{t:Date.now()-start,metrics:metrics()}];
  await sleep(180); await pg.webContents.capturePage(); await sleep(510);
  const frame=await pg.webContents.capturePage();
  evidence('pgm-01.png',frame.toPNG());
  results.raster=frame.getSize();
  const testRow=frame.toBitmap().subarray(results.raster.width*4*300,results.raster.width*4*301);
  log('FIRST_SLIDE_PIXELS',testRow.some((v,i)=>i%4!==3&&v>160),results.raster);
  for(let n=0;n<boundaries.length;n++){
    const at=boundaries[n];
    if(n%5===0)resources.push({t:Date.now()-start,metrics:metrics()});
    await sleep(Math.max(0,start+at-80-Date.now()));
    const samples=[];
    while(Date.now()<start+at+240){
      const stamp=Date.now()-start;
      const scan=await pg.webContents.capturePage({x:100,y:275,width:1080,height:8});
      const pixels=scan.toBitmap();
      let low=255,high=0;
      for(let i=0;i<pixels.length;i+=16){
        low=Math.min(low,pixels[i],pixels[i+1],pixels[i+2]);
        high=Math.max(high,pixels[i],pixels[i+1],pixels[i+2]);
      }
      samples.push({t:stamp,ms:Date.now()-start-stamp,low,high});
      if(high<55&&!fs.existsSync(path.join(destination,'dark-strip.png'))) evidence('dark-strip.png',scan.toPNG());
      await sleep(5);
    }
    captures.push({at,samples});
    if(n===0)evidence('pgm-02.png',(await pg.webContents.capturePage()).toPNG());
    if(n%5===4){
      const partial=await output(()=>({nodes:report.nodes.length,callbacks:report.nodes.reduce((s,n)=>s+n.callbacks,0)}));
      console.log('CYCLE '+(n+1)/5+' '+JSON.stringify(partial));
      evidence('timing-progress.json',JSON.stringify({start,resources,partial,ipc:results.ipc,captures}));
    }
  }
  tracking=false;
  const trace=await output(()=>{
    report.done=true;
    report.gaps.sort((a,b)=>a-b);
    report.rafP95=report.gaps[Math.floor(report.gaps.length*.95)];
    report.rafP99=report.gaps[Math.floor(report.gaps.length*.99)];
    delete report.gaps; return report;
  });
  const steps=trace.nodes.filter(n=>n.inserted>=start);
  if(steps[0]?.index!==0 && trace.nodes[0]?.index===0)steps.unshift(trace.nodes[0]);
  const visible=steps.map((s,i)=>({index:s.index,t:s.ready-start,late:s.ready-start-(boundaries[i-1]||0)}));
  const data={start,actualMs:Date.now()-start,raster:results.raster,trace,visible,captures,resources};
  evidence('timing.json',JSON.stringify(data,null,2));
  const videos=steps.filter(n=>n.video);
  const scans=captures.flatMap(x=>x.samples);
  const dark=scans.filter(s=>s.high<55);
  const late=visible.slice(1).map(v=>v.late).sort((a,b)=>a-b);
  log('PGM_ORDER',steps.length===boundaries.length+1&&steps.every((n,i)=>n.index===i%5&&n.ready>0),{changes:steps.length-1,expected:boundaries.length,order:steps.slice(0,12).map(n=>n.index+1)});
  log('PGM_TIMING_250MS',late.length===boundaries.length&&late.every(t=>Math.abs(t)<250),{min:late[0],max:late.at(-1),p95:late[Math.floor(late.length*.95)],last:visible.at(-1)?.late});
  log('PGM_MOTION',videos.length===cycles*2&&videos.every(n=>n.callbacks>10&&n.maxTime>n.firstTime+2),{videos:videos.length,callbacks:videos.reduce((s,n)=>s+n.callbacks,0),decoded:videos.reduce((s,n)=>s+n.decoded,0),dropped:videos.reduce((s,n)=>s+n.dropped,0),maxGap:Math.max(...videos.map(n=>n.maxVideoGap||0))});
  log('PGM_NO_WRAP_BEFORE_CUT',videos.every(n=>n.lastTime>=n.maxTime-.001),videos.map(n=>[n.maxTime,n.lastTime]));
  log('PGM_NO_DARK_FLASH',scans.length>=boundaries.length&&dark.length===0,{samples:scans.length,dark:dark.length,first:dark[0]});
  log('PGM_MUTED_BOUNDED',!trace.badAudio&&trace.maxVideos<=2,{maxVideos:trace.maxVideos,badAudio:trace.badAudio,raf:trace.raf,p95:trace.rafP95,p99:trace.rafP99,max:trace.maxGap});
  await transport();
}

async function transport(){
  const click=action=>control(action=>{
    slideDeckRefresh();
    const button=document.querySelector('#slideTransport [data-slide="'+action+'"]');
    if(!button||button.disabled)throw new Error('Cannot execute '+action);
    button.click();
    const {index,playing,anchor,position}=findProgramLayer(selectedLayer()).slideList;
    return {index,playing,anchor,position};
  },action);
  const frame=()=>output(()=>{
    const live=activeScene(), video=document.querySelector('#sceneRoot .scene-frame:last-child video');
    return {scene:live?.id,index:live?.layers.find(l=>l.slideList)?.slideList.index,
      time:video?.currentTime,paused:video?.paused,width:video?.videoWidth,muted:video?.muted,black:document.getElementById('blackout').classList.contains('on')};
  });
  const take=await control(()=>{
    selectLiveModeClip('waiting','demo-list',{previewOnly:true});
    S.studioDirect=false;liveModePreferences.transition='cut';takeLiveModeScene();takeLiveModeClip();
    const l=findProgramLayer(selectedLayer());return {playing:l?.slideList.playing,index:l?.slideList.index};
  });
  log('TAKE_CLIP_FROM_START',take.playing&&take.index===0,take);
  await click('next');await sleep(640);
  const pause=await click('pause');await sleep(150);const held=await frame();await sleep(400);const still=await frame();
  log('PAUSE_FRAME_HOLD',pause.index===1&&!pause.playing&&held.paused&&held.time>.2&&held.time===still.time&&held.width===1280&&held.muted,{pause,held,still});
  const advance=await click('next');await sleep(140);const image=await frame();
  const previous=await click('prev');await sleep(200);const reset=await frame();
  log('PAUSED_NEXT_PREV',!advance.playing&&!previous.playing&&image.index===2&&reset.index===1&&reset.paused&&reset.time<.08,{advance,image,previous,reset});
  const resume=await click('play');await sleep(450);const repeat=await control(()=>{
    const button=document.querySelector('#slideTransport [data-slide="play"]');
    const disabled=button.disabled;
    button.click();
    const {anchor,playing}=findProgramLayer(selectedLayer()).slideList;
    return {disabled,anchor,playing};
  });await sleep(330);const motion=await frame();
  log('PLAY_IDEMPOTENT',repeat.disabled&&repeat.playing&&resume.anchor===repeat.anchor&&motion.index===1&&motion.time>.45&&!motion.paused,{resume,repeat,motion});
  const stop=await click('stop');await sleep(180);const first=await frame();
  log('STOP_RETURNS_FIRST',!stop.playing&&stop.index===0&&first.index===0&&first.time===undefined,{stop,first});
  const restart=await click('restart');
  const edit=await control(()=>{
    const layer=selectedLayer();const initial=findProgramLayer(layer).slideList.items.map(t=>t.name);
    layer.slideList.items.reverse();sceneDirty();
    const pending=layerProgramInfo(selectedLayer()).key;
    const onAir=findProgramLayer(selectedLayer()).slideList;
    const safe=onAir.items.every((t,i)=>t.name===initial[i]);
    selectedLayer().slideList.items.reverse();sceneDirty();
    return {pending,safe,playing:onAir.playing,anchor:onAir.anchor};
  });
  log('PREVIEW_EDIT_PGM_SAFE',edit.pending==='changed'&&edit.safe&&edit.playing&&edit.anchor===restart.anchor,edit);
  await control(()=>{setProgramBlackout(true);takeLiveModeScene('backup');});
  await sleep(240);const black=await frame();
  await control(()=>setProgramBlackout(false));await sleep(200);const backup=await frame();
  log('BLACK_BACKUP_RETURN',black.black&&black.scene==='backup'&&!backup.black&&backup.scene==='backup',{black,backup});
  const scenes=['waiting','countdown','intro','talk','sponsor','talk','break','end'],actual=[],seen=[];
  for(let i=0;i<scenes.length;i++){
    await control(i=>{goLiveWithCue(i,{autostart:true});},i);await sleep(260);
    const outputFrame=await frame();actual.push(outputFrame.scene);
    const before=await pg.webContents.capturePage();
    await sleep(90);
    const scene=await output(()=>{
      const root=document.querySelector('#sceneRoot .scene-frame:last-child');
      const layers=Array.from(root.querySelectorAll('[data-layer-id]'),l=>l.dataset.layerId);
      const expect=activeScene().layers.filter(l=>l.visible!==false&&l.type!=='timer').map(l=>l.id);
      return {id:activeScene().id,expect,layers,timer:document.getElementById('timer').textContent,caption:root.textContent,media:[...root.querySelectorAll('img,video')].map(m=>m.naturalWidth||m.videoWidth)};
    });
    const after=await pg.webContents.capturePage();
    seen.push({...scene,first:pkg.sha256(before.toBitmap()),second:pkg.sha256(after.toBitmap())});
    if([1,3,7].includes(i))evidence('pgm-'+scenes[i]+'.png',after.toPNG());
  }
  log('GO_EIGHT_LINKED_CUES',scenes.join()===actual.join(),actual);
  log('GO_RENDERED_LAYERS',seen.every((s,i)=>s.id===scenes[i]&&s.layers.join()===s.expect.join()&&s.media.every(size=>size>0)),seen.map(({first,second,...s})=>s));
  // Intro and Break use the same opening clip. Talk is the same still on both visits.
  log('GO_PROGRAM_PIXELS_CHANGE',seen.every((s,i)=>i===0||s.second!==seen[i-1].second)&&seen[3].second===seen[5].second&&seen[2].first!==seen[2].second&&seen[6].first!==seen[6].second,seen.map(s=>[s.id,s.first.slice(0,8),s.second.slice(0,8)]));
  await control(()=>{
    selectLiveModeScene('intro');takeLiveModeScene();
    const v=activeScene(programState).layers[0];
    if(!v.slideList.playing)throw Error('Intro did not start');
  });
  await sleep(4230);const last=await frame();await sleep(260);const again=await frame();
  log('NATURAL_VIDEO_END_HOLD',last.paused&&last.time>=3.95&&last.time===again.time,{last,again});
  await control(()=>{
    selectLiveModeScene('intro');const layer=currentScene().layers[0];
    layer.slideList.items[0].seconds=10;takeLiveModeScene();
  });
  const phases=[];
  for(let i=0;i<5;i++){await sleep(2020);phases.push(await frame());}
  log('VIDEO_REPEAT_4_4_2',phases[4].paused&&Math.abs(phases[4].time-2)<.055&&phases.every((v,i)=>Math.abs(v.time-(i%2?0:2))<.45),phases);
  await control(()=>{
    selectLiveModeScene('break');const layer=currentScene().layers[0];
    layer.slideList.items=[{...layer.slideList.items[1],seconds:2.5}];layer.slideList.repeat=false;takeLiveModeScene();
  });
  await sleep(2740);const trim=await frame();
  log('VIDEO_TRIM_2_5_HOLD',trim.paused&&Math.abs(trim.time-2.5)<.055,trim);
  await control(()=>{
    selectLiveModeScene('waiting');
    const layer=currentScene().layers.find(l=>l.slideList);
    const second=cloneState(layer);
    second.id='second-clock';second.w=30;second.h=30;
    second.slideList.items=second.slideList.items.map(t=>({...t,seconds:.5}));
    currentScene().layers.push(second);takeLiveModeScene();
  });
  await sleep(1260);
  const dual=await output(()=>activeScene().layers.filter(l=>l.slideList).map(l=>[l.id,l.slideList.index,l.slideList.playing]));
  log('INDEPENDENT_LISTS',dual.length===2&&dual[0][1]===0&&dual[1][1]===2&&dual.every(t=>t[2]),dual);
  await control(()=>{takeLiveModeScene('backup');showAutosaveReady=false;clearTimeout(showAutosaveTimer);clearScheduledLowerThirdAuto();});
}



// Stress independent output timing and rapid decoder reuse. Withhold all
// post-TAKE state packets to model a stalled controller, then restore the link.
async function burst(){
  const route=ipcMain.listeners('state')[0];
  const config=await control(()=>{
    selectLiveModeScene('waiting');selectLayer('demo-list');S.studioDirect=false;
    const layer=selectedLayer();
    const source=layer.slideList.items;
    layer.slideList.items=[0,1,3,3,2,4].map(i=>({...source[i],seconds:.5}));
    layer.slideList.repeat=true;takePreview('cut');
    return {anchor:findProgramLayer(layer).slideList.anchor,items:layer.slideList.items.map(t=>t.src.slice(8))};
  });
  await sleep(110);
  ipcMain.removeListener('state',route);
  const results=[];
  const times=Array.from({length:103},(_,n)=>config.anchor+n*500+270);
  try{
    for(const t of times){
      await sleep(Math.max(1,t-performance.timeOrigin-performance.now()));
      const sample=await output(()=>{
        const clock=performance.timeOrigin+performance.now();
        const layer=document.querySelector('#sceneRoot .scene-frame:last-child [data-layer-id="demo-list"]');
        const media=layer?.querySelector('img,video');
        const list=activeScene().layers.find(l=>l.id==='demo-list')?.slideList;
        return {clock,index:list?.index,src:media?.src.split('/').pop(),width:media?.naturalWidth||media?.videoWidth,
          playing:media?.paused===false,time:media?.currentTime,retained:layer?.__slideBuffer?.tagName,visible:layer?.children.length};
      });
      const idx=results.length%config.items.length;
      const elapsed=(sample.clock-config.anchor-results.length*500)/1000;
      const isVideo=config.items[idx].endsWith('.mp4');
      const valid=sample.index===idx&&sample.src===config.items[idx]&&sample.width===1280;
      const sync=!isVideo||sample.playing&&Math.abs(sample.time-elapsed)<.15;
      results.push({idx,elapsed,valid,sync,...sample});
    }
  }finally{ipcMain.on('state',route);}
  evidence('burst.json',JSON.stringify({config,results},null,2));
  log('STALLED_CONTROLLER_102_CUTS',results.every(r=>r.valid),{count:results.length-1,bad:results.filter(r=>!r.valid).slice(0,4)});
  log('VIDEO_VIDEO_REPEAT_RESTART',results.every(r=>r.sync),{samples:results.filter(r=>r.playing).length,bad:results.filter(r=>!r.sync).slice(0,4)});
  await control(()=>{takeLiveModeScene('backup');});
  await sleep(300);
  const released=await output(()=>({scene:activeScene().id,videos:document.querySelectorAll('#sceneRoot video').length,lists:document.querySelectorAll('#sceneRoot [data-slideshow]').length}));
  log('RETURN_TO_BACKUP',released.scene==='backup'&&released.videos===0&&released.lists===0,released);
}

// A portable operator exercise. Two unrelated list scenes occupy only the
// upper deck row so the second row remains a three-item follow loop.
async function followDemo(original) {
  const doc=await control(doc=>{
    const entries=doc.show.screenContent.scenes[0].layers[1].slideList.items;
    const panels=[entries[0],entries[1],entries[3]].map((media,i)=>{
      const key=['A','B','C'][i],id='auto-'+key;
      const clip={
        id:'clip-'+key,type:media.type,src:media.src,mime:media.mime,name:key+' • '+media.name,
        sourceWidth:media.sourceWidth,sourceHeight:media.sourceHeight,sourceDuration:media.sourceDuration,
        sourceStorage:'managed',sourcePortable:true,sourceBytes:media.bytes,fit:'contain',visible:true,
        liveFollow:{action:'next',seconds:3,wrap:true,loops:1},muted:true,videoAudioConfigured:true,
        playbackState:'paused',playbackPosition:0,playbackUpdatedAt:0,playbackRate:1,restartOnTake:true,
        loop:false,endBehavior:'hold',audioEnabled:true,audioMonitoring:'off'
      };
      return {id,name:key+'  /  Auto Follow',layers:[clip,
        {id:'banner-'+key,type:'text',name:'Stalni potpis',text:'AUTO FOLLOW    /    3 s',bg:'#102539',color:'#62e2ca',
          x:4,y:84,w:29,h:9,fontSize:3,textAlign:'center',fontWeight:700}]};
    });
    const listScene=manual=>{
      const layer=cloneState(doc.show.screenContent.scenes[0].layers[1]);
      const id=manual?'manual':'fade';
      layer.id=id+'-list';
      layer.name=manual?'Ručno • tri slike':'Automatski • Fade 350 ms';
      Object.assign(layer.slideList,{mode:manual?'manual':'auto',transition:manual?'cut':'fade',transitionMs:manual?0:350,
        items:manual?entries.filter(i=>i.type==='image'):entries,hideAtEnd:false,shuffle:false,repeat:true});
      ShowSlateSequence.start(layer,0,false);
      return {id,name:manual?'E  /  Manual':'D  /  Fade 350 ms',layers:[layer]};
    };
    const scenes=[...panels,listScene(false),listScene(true)];
    const items=PTSC.normalizeModel({},scenes,scenes[0].id).items;
    Object.assign(doc.show,{id:'studio-follow-practice',name:'Auto Follow i Slideshow',selectedCue:-1,liveCue:-1,rundown:[],
      screenContent:{...doc.show.screenContent,scenes,items,activeSceneId:scenes[0].id,selectedContentItemId:items[0].id,liveContentItemId:''}});
    return doc;
  },original);
  const packagePath=path.join(destination,'Auto Follow i Slideshow.showslate-show');
  await pkg.exportShowPackage({destination:packagePath,mediaDirectory:path.resolve(demo),document:doc});
  const clean=await pkg.importShowPackage({packagePath,mediaDirectory});
  const loaded=await control(input=>{
    const ok=applyShowDocument(input,{source:'show-document',announce:false});
    setConferenceLiveMode(true);liveModePreferences.triggerMode='preview';liveModePreferences.transition='cut';
    selectLiveModeClip('auto-A','clip-A',{previewOnly:true});
    const saved=collectShowDocument().show.screenContent.scenes;
    const rule=saved.slice(0,3).every(s=>s.layers[0].liveFollow?.seconds===3&&s.layers[0].liveFollow.action==='next'&&s.layers[0].liveFollow.wrap&&s.layers[0].liveFollow.loops===1);
    return {ok,rule,fade:saved[3].layers[0].slideList.transitionMs,manual:saved[4].layers[0].slideList.mode,armed:!$('followPanic').hidden};
  },clean.document);
  log('FOLLOW_PACKAGE_RESTORED',clean.assets===5&&loaded.ok&&loaded.rule&&!loaded.armed&&loaded.fade===350&&loaded.manual==='manual',loaded);
  await sleep(380);
  await control(()=>$('liveModeTakeScene').click());
  const sequence=[];
  for(let i=0;i<4;i++){
    await sleep(i===0?520:3000);
    const state=await output(()=>{
      const frame=document.querySelector('#sceneRoot .scene-frame:last-child');
      const media=frame.querySelector('img,video');
      return {ids:[...frame.querySelectorAll('[data-layer-id]')].map(item=>item.dataset.layerId),
        width:media?.naturalWidth||media?.videoWidth,playing:media?.tagName==='VIDEO'&&!media.paused,muted:media?.muted!==false};
    });
    sequence.push(state);
    if(i===1)evidence('program-follow-b.png',(await pg.webContents.capturePage()).toPNG());
  }
  await control(()=>$('followPanic').click());
  log('FOLLOW_PACKAGE_A_B_C_A',sequence.every((s,i)=>s.ids.join()==='clip-'+'ABCA'[i]+',banner-A'&&s.width===1280&&s.muted&&s.playing===(i===1||i===2)),sequence);
  await control(()=>{selectLiveModeClip('fade','fade-list',{previewOnly:true});$('liveModeTakeScene').click();});
  await sleep(3150);
  const fade=await output(()=>{
    const el=document.querySelector('#sceneRoot [data-slide-effect]');
    return {type:el?.dataset.slideEffect,ms:el?.style.getPropertyValue('--slide-ms'),layers:el?.children.length};
  });
  await sleep(400);
  const settled=await output(()=>!document.querySelector('#sceneRoot [data-slide-outgoing]')&&document.querySelector('#sceneRoot video')?.videoWidth===1280);
  log('FOLLOW_PACKAGE_FADE',fade.type==='fade'&&fade.ms==='350ms'&&fade.layers===2&&settled,{fade,settled});
  await control(()=>{selectLiveModeClip('manual','manual-list',{previewOnly:true});$('liveModeTakeScene').click();slideDeckRefresh();});
  await sleep(3340);
  const before=await output(()=>activeScene().layers[0].slideList.index);
  await control(()=>document.querySelector('#slideTransport [data-slide="next"]').click());
  await sleep(250);
  const after=await output(()=>activeScene().layers[0].slideList.index);
  log('FOLLOW_PACKAGE_MANUAL_WAIT_NEXT',before===0&&after===1,{before,after});
}

// Full opt-in demonstration, including embedded package and operator override.
async function tour(){
  ipcMain.handle('show-package-import',async(event,payload)=>{
    if(payload.testPath!==':studio-demo:')throw Error('Unexpected package');
    return pkg.importShowPackage({packagePath:path.join(root,'src','live-mode','demo.showslate-show'),mediaDirectory});
  });
  ctl.setContentSize(1600,900);
  await ctl.loadFile(path.join(root,'controller.html'),{query:{studioDemo:'1'}});
  const status=()=>control(()=>{
    const live=activeScene(ensureProgramState());
    const layer=live?.layers?.find(l=>l.slideList||l.id.startsWith('clip-'));
    return {tour:$('studioTour')?.textContent||'',layer:layer?.id,position:layer?.slideList?.index,
      name:$('liveModeCueLive').textContent,next:$('liveModeCueNext').textContent,clock:$('liveCueTime').textContent,
      mode:conferenceLiveMode,media:[...document.querySelectorAll('#pgScene img,#pgScene video')].some(m=>m.naturalWidth||m.videoWidth)};
  });
  const wait=async(fn,ms=6000)=>{
    const end=Date.now()+ms;
    while(Date.now()<end){const state=await status();if(fn(state))return state;await sleep(120);}
    throw Error('Tour timeout '+JSON.stringify(await status()));
  };
  const picture=async name=>{await sleep(300);evidence(name+'.png',(await ctl.webContents.capturePage()).toPNG());};
  const a=await wait(s=>s.tour.includes('Follow')&&s.layer==='clip-A'&&s.media);
  log('TOUR_BOOT_FROM_BUNDLED_SHOW',a.mode&&a.name.includes('01-')&&a.next.includes('02-')&&a.clock==='AUTO',a);
  const b=await wait(s=>s.layer==='clip-B'&&s.media);
  await picture('demo-auto');
  const c=await wait(s=>s.layer==='clip-C'&&s.media);
  const again=await wait(s=>s.layer==='clip-A');
  log('TOUR_FOLLOW_CYCLE',b.next.includes('04-')&&c.next.includes('01-')&&again.next.includes('02-'),[b,c,again]);
  const fade=await wait(s=>s.layer==='fade-list'&&s.media);
  const second=await wait(s=>s.position===1&&s.media);
  await picture('demo-fade');
  const fifth=await wait(s=>s.position===4&&s.media,18000);
  log('TOUR_FIVE_ITEMS',fade.name.includes('01-')&&second.name.includes('02-')&&fifth.name.includes('05-')&&fifth.next.includes('01-'),[fade,second,fifth]);
  const manual=await wait(s=>s.layer==='manual-list'&&s.position===0);
  const page=await wait(s=>s.layer==='manual-list'&&s.position===1);
  await picture('demo-manual');
  const third=await wait(s=>s.layer==='manual-list'&&s.position===2);
  log('TOUR_MANUAL_NEXT',manual.clock==='MAN'&&page.name.includes('03-')&&third.name.includes('05-'),[manual,page,third]);
  await wait(s=>s.layer==='clip-A');
  await control(()=>$('studioTour').click());
  await sleep(3400);
  const hold=await status();
  log('TOUR_STOP_STAYS_ON_CURRENT_CLIP',hold.layer==='clip-A'&&hold.tour.includes('Ponovi'),hold);
  await control(()=>$('studioTour').click());await sleep(400);
  const replay=await status();
  log('TOUR_REPLAY',replay.layer==='clip-A'&&replay.tour.includes('Follow'),replay);
}
