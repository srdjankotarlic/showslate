'use strict';

// Run with electron test/auto-follow-renderer.test.js [evidence directory].
// Both renderers are hidden, isolated from local shows and unable to select
// displays, acquire audio/video devices or open an external control server.
const {app, BrowserWindow, ipcMain, session} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-follow-'));
const root = path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT || path.join(__dirname,'..'));
const target = path.resolve(process.argv[2]||path.join(__dirname,'../artifacts/generated/follow'));
fs.mkdirSync(target,{recursive:true});
app.setPath('userData',profile);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
const checks=[],errors=[],states=[];
const build={version:require(path.join(root,'package.json')).version,asar:root.endsWith('.asar')?require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(root)).digest('hex'):null};
let pg,desk,success=false;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const noOp=()=>{};
const call=(window,fn,...args)=>window.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const control=(fn,...args)=>call(desk,fn,...args);
const output=(fn,...args)=>call(pg,fn,...args);
function check(id,ok,detail){
  checks.push({id,ok:!!ok,detail});
  console.log((ok?'PASS ':'FAIL ')+id+' '+JSON.stringify(detail));
  fs.writeFileSync(path.join(target,'follow.json'),JSON.stringify({build,checks,states,errors},null,2));
}
for(const channel of ['control-status','close-output','set-output-configs','ctl-on-top','fit-window','show-document-clear-path','live-input-unsubscribe','output-rendered'])ipcMain.on(channel,noOp);
for(const [channel,callback] of Object.entries({
  displays:()=>[], 'output-open':()=>false,'output-configs':()=>[], 'network-info':()=>({running:false}),
  'build-info':()=>({version:'test',commit:'follow',isPackaged:false}),
  'show-document-status':()=>({ok:true,path:''}),'recording-settings':()=>({directory:'',includeAudio:false}),
  'show-storage-status':()=>({ok:true,autosaveEnabled:true,recoveryAvailable:false,currentAvailable:false}),
  'show-storage-save':()=>({ok:true}),'show-storage-load-current':()=>({ok:false}),
  'show-preflight-inspect':()=>({overall:'ok',checks:[],counts:{ok:0,warning:0,blocking:0}}),
  'identify-displays':()=>0,qr:()=>'', 'share-info':()=>({}),'live-input-statuses':()=>[],
  'live-input-configure':()=>({ok:true}),'live-input-devices':()=>({cameras:[],microphones:[]}),
  'live-input-permissions':()=>({camera:'denied',microphone:'denied',screen:'denied'})
})) ipcMain.handle(channel,callback);
ipcMain.on('state',(event,state)=>{
  if(event.sender!==desk?.webContents||!pg||pg.isDestroyed())return;
  const scene=state.scenes.find(s=>s.id===state.activeSceneId);
  states.push({time:Date.now(),scene:scene?.id,ids:scene?.layers.filter(l=>l.visible!==false).map(l=>l.id),black:!!state.blackout});
  pg.webContents.send('state',{...state,_outputRoute:{role:'audience',liveAudio:false,outputCanvas:{width:1920,height:1080,fit:'contain'}}});
});
async function open(file,width,height){
  const win=new BrowserWindow({show:false,frame:false,useContentSize:true,width,height,
    webPreferences:{offscreen:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(root,'preload.js')}});
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message',event=>{if(event.level==='error')errors.push([file,event.message.slice(0,300)]);});
  await win.loadFile(path.join(root,file+'.html'));
  return win;
}
const capture=async(win,name)=>fs.writeFileSync(path.join(target,name+'.png'),(await win.webContents.capturePage()).toPNG());
const read=()=>output(()=>{
  const host=document.querySelector('#sceneRoot .scene-frame:last-child');
  const ids=Array.from(host?.querySelectorAll('[data-layer-id]')||[],el=>el.dataset.layerId);
  return {ids,text:host?.textContent||'',black:document.getElementById('blackout').classList.contains('on'),
    color:host?.querySelector('[data-layer-id] .scene-layer-content')?.style.background,
    decoded:host?.querySelector('video')?.videoWidth,fade:S.sceneFadeMs};
});
async function setup(){
  session.defaultSession.setPermissionRequestHandler((_,__,done)=>done(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  pg=await open('output',960,540); desk=await open('controller',1440,900);
  for(let i=0;i<100&&!await control(()=>showAutosaveReady);i++)await sleep(50);
  const loaded=await control(()=>showAutosaveReady&&!!document.getElementById('liveModeFollow'));
  check('FOLLOW_INIT',loaded&&[pg,desk].every(w=>!w.isVisible()&&w.webContents.isAudioMuted()),loaded);
  if(!loaded)throw Error('Follow control unavailable');
  const fixtures=['opaque-h264.mp4','opaque-static.jpg','alpha-static.png'].map(name=>pathToFileURL(path.join(__dirname,'fixtures/lower-third',name)).href);
  await control(async files=>{
    window.alert=()=>{};
    window.fixtureVideo=files[0];
    window.fixtureImages=files.slice(1);
    window.videoLength=await new Promise((resolve,reject)=>{
      const video=document.createElement('video');video.muted=true;video.preload='metadata';
      video.onloadedmetadata=()=>resolve(video.duration);video.onerror=()=>reject(Error('Cannot read test video'));video.src=files[0];
    });
    window.installFollowFixture=(selected='a')=>{
      const caption=id=>({id:'title-'+id,type:'text',name:'Title '+id,text:'Title '+id,x:5,y:5,w:30,h:12,fontSize:5});
      const scene=(id,color)=>({id,name:id.toUpperCase(),layers:color?[{id:'fill-'+id,type:'color',name:'Panel '+id,color},caption(id)]:[caption(id)]});
      setConferenceLiveMode(false);
      S.studioDirect=false; S.sceneFadeMs=0; S.blackout=false; S.running=false; S.liveInputs=[];
      S.scenes=[scene('a','#12508e'),scene('gap'),scene('b','#229050'),scene('c','#bd7130')]; S.activeSceneId='a';
      S.canvas={width:1920,height:1080,fps:30};selectedLayerId='fill-a';
      contentItems=[];ensureScenes();programState=outputSnapshot(S); normalizeContentWorkflow({items:[]});
      liveModePreferences=PTLIVE.normalizePreferences({triggerMode:'preview',transition:'cut'});
      monitorSceneKeys={pv:'',pg:''};stageKeys={pv:'',pg:''};lastKey='';
      renderScenesUI();setConferenceLiveMode(true);takeLiveModeScene('a');
      selectLiveModeClip(selected,'fill-'+selected,{previewOnly:true});
    };
    window.configureFollow=(action,seconds,wrap=false,loops=1)=>{
      $('liveModeFollow').click();
      if(!$('followEditor').open)throw Error('Follow dialog did not open');
      const set=(id,v)=>{const el=$(id);el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
      if($('followScope'))set('followScope','clip');
      set('followAction',action);set('followDuration',seconds);
      if($('followLoops'))set('followLoops',loops);
      if($('followWrap').checked!==wrap)$('followWrap').click();
      $('followSave').click();
      if($('followEditor').open)throw Error('Follow dialog not saved');
    };
    installFollowFixture();
  },fixtures);
}
async function transportCases(){
  const markers=await control(async()=>{
    installFollowFixture();
    const layer=selectedLayer();
    Object.assign(layer,{type:'video',src:fixtureVideo,sourceDuration:videoLength,muted:true,videoAudioConfigured:true,
      playbackState:'paused',playbackPosition:.15,restartOnTake:true,inPoint:0,outPoint:0});
    sceneDirty();renderInspector();setVideoTransportTarget('preview');
    const field=$('inspVideoIn');
    const invalid=['1:99','1:-2','1e-2','0x0','00:00:60','1.2:03','0: 0.1','-0','-1:60.2'].map(value=>Number.isNaN(parseMediaSeconds(value)));
    const outside=['in','out'].map(kind=>!applyVideoMarker(kind,'1.25',kind==='in'?field:$('inspVideoOut')));
    const valid=applyVideoMarker('in','0,125',field)&&applyVideoMarker('out','00:00.800',$('inspVideoOut'));
    const range=[selectedLayer().inPoint,selectedLayer().outPoint];
    const invalidCross=!applyVideoMarker('in','.85',field)&&selectedLayer().inPoint===.125;
    $('inspVideoClearRange').click();
    const cleared=selectedLayer().inPoint===0&&selectedLayer().outPoint===0&&field.checkValidity();
    const pg=activeScene(programState).layers[0];
    Object.assign(pg,{type:'video',src:fixtureVideo,slideList:{items:[{type:'video',src:fixtureVideo,seconds:1}]}});
    renderInspector();setVideoTransportTarget('program');updateVideoTransportUI(Date.now(),true);
    return {invalid,outside,valid,range,invalidCross,cleared,target:videoTransportTarget,
      disabled:$('inspVideoTargetProgram').disabled&&$('inspVideoTargetBoth').disabled};
  });
  check('TRANSPORT_STRICT_TIMECODE_AND_DURATION',markers.invalid.every(Boolean)&&markers.outside.every(Boolean)&&markers.valid&&markers.range.join()==='0.125,0.8'&&markers.invalidCross,markers);
  check('TRANSPORT_CLEAR_RANGE_ALSO_CLEARS_ERRORS',markers.cleared,markers);
  check('TRANSPORT_DISABLED_FOR_PROGRAM_LIST',markers.disabled&&markers.target==='preview',markers);
  const startVideo=async()=>control(()=>{
    installFollowFixture();const layer=selectedLayer();
    Object.assign(layer,{type:'video',src:fixtureVideo,sourceDuration:videoLength,muted:true,videoAudioConfigured:true,
      playbackState:'paused',restartOnTake:true,endBehavior:'loop',loop:true});
    sceneDirty();configureFollow('next',0);$('liveModeTakeClip').click();
    setVideoTransportTarget('program');updateLiveModeTransportUI(Date.now(),true);
  });
  await startVideo();
  await sleep(120);
  const gain=await control(()=>{
    const live=findProgramLayer(selectedLayer());
    const change=(id,value,event='change')=>{const el=$(id);el.value=value;el.dispatchEvent(new Event(event,{bubbles:true}));};
    change('inspVideoVolume',37,'input');
    const independent=live.volume===.37&&selectedLayer().volume!==.37;
    $('inspVideoMuted').click();
    const unmuted=live.muted===false;
    $('inspVideoMuted').click();
    const muted=live.muted&&programAudioRecordForLayer(live)?.programGain.gain.value===0;
    change('inspVideoRate','0.5');
    return {independent,unmuted,muted,rate:live.playbackRate};
  });
  check('TRANSPORT_PROGRAM_GAIN_AND_MUTE',gain.independent&&gain.unmuted&&gain.muted,gain);
  await sleep(1080);const slowed=await read();
  await sleep(1100);const arrived=await read();
  check('FOLLOW_RATE_CHANGE_RETIMES_END',gain.rate===.5&&slowed.ids[0]==='fill-a'&&arrived.ids[0]==='fill-b',{slowed,arrived});
  await startVideo();
  await sleep(130);
  await control(()=>applyVideoMarker('out','.45',$('inspVideoOut')));
  await sleep(530);const trimmed=await read();
  check('FOLLOW_OUT_MARKER_RETIMES_END',trimmed.ids[0]==='fill-b',trimmed);
  await startVideo();
  const cancel=await control(()=>{
    const live=findProgramLayer(selectedLayer());
    $('followPanic').click();
    return {behavior:live.endBehavior,hidden:$('followPanic').hidden};
  });
  check('FOLLOW_CANCEL_RESTORES_CLIP_LOOP',cancel.hidden&&cancel.behavior==='loop',cancel);
  await startVideo();
  const stop=await control(()=>{
    $('liveModePause').click();
    const layer=findProgramLayer(selectedLayer());
    const paused=layer.playbackState==='paused';
    $('liveModePlay').click();const playing=layer.playbackState==='playing';
    $('liveModeRestart').click();const restarted=layer.playbackPosition===0;
    $('liveModeStop').click();const stopped=layer.playbackState==='stopped'&&layer.playbackPosition===0;
    return {paused,playing,restarted,stopped,disabled:$('followPanic').hidden};
  });
  await sleep(1200);const parked=await read();
  check('FOLLOW_REAL_TRANSPORT_STOP_CANCELS',Object.values(stop).every(Boolean)&&parked.ids[0]==='fill-a',{stop,parked});
  const safety=await control(()=>{
    installFollowFixture();
    Object.assign(selectedLayer(),{type:'video',src:fixtureVideo,sourceDuration:videoLength,muted:false,
      videoAudioConfigured:true,audioEnabled:true,volume:.3,playbackState:'playing',restartOnTake:true});
    sceneDirty();setProgramAudioRoute('primary');$('liveModeTakeClip').click();
    const live=findProgramLayer(selectedLayer()),record=programAudioRecordForLayer(live);
    const level=()=>Number(record.programGain.gain.value.toFixed(2));
    const before=level();
    // All three commands happen in one event turn. Audio must not depend
    // on a later animation frame from a minimized controller.
    setProgramAudioRoute('off');const off=level();
    setProgramAudioRoute('primary');const restored=level();
    $('liveModeHideClip').click();
    const result={before,off,restored,released:!programAudioRecordForLayer(live),
      stopped:record.element.paused&&record.element.getAttribute('src')===null};
    setProgramAudioRoute('off');
    return result;
  });
  check('TRANSPORT_AUDIO_ROUTE_INSTANT_SILENCE',safety.before===.3&&safety.off===0&&safety.restored===.3,safety);
  check('TRANSPORT_HIDE_INSTANT_DECODER_RELEASE',safety.released&&safety.stopped,safety);
  await control(()=>installFollowFixture());
}
async function main(){
  await setup();
  await transportCases();
  await control(()=>$('liveModeFollow').click());
  await sleep(200);
  await desk.webContents.capturePage();
  desk.setContentSize(1420,880);
  await sleep(420);
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('No follow dialog repaint')),3500);
    desk.webContents.once('paint',()=>{clearTimeout(timeout);resolve();});
    desk.webContents.invalidate();
  });
  await sleep(120);
  await capture(desk,'editor');
  const editor=await control(()=>{
    const dialog=$('followEditor'),rect=dialog.getBoundingClientRect();
    const choices=[...$('followAction').options].map(o=>o.value);
    const onscreen=rect.left>=0&&rect.top>=0&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1;
    dialog.close();
    return {choices,onscreen,visible:rect.width>50&&rect.height>50};
  });
  check('FOLLOW_EDITOR_ACTIONS',editor.onscreen&&editor.visible&&['off','next','prev','random','first','last','stop'].every(a=>editor.choices.includes(a)),editor);
  await sleep(80);
  const persisted=await control(()=>{
    configureFollow('next',.7);
    const doc=collectShowDocument();
    return doc.show.screenContent.scenes.find(s=>s.id==='a').layers[0].liveFollow;
  });
  check('FOLLOW_SAVE_SHOW',persisted?.action==='next'&&persisted?.seconds===.7,persisted);
  await sleep(940);
  const parked=await read();
  check('FOLLOW_NEVER_ARM_ON_EDIT',parked.ids.join()==='fill-a,title-a',parked);
  await control(()=>{
    $('liveModeTakeClip').click();setProgramBlackout(true);
    selectLiveModeClip('c','title-c',{previewOnly:true});
    S.scenes.find(s=>s.id==='b').layers[0].color='#ff00ff';
    sceneDirty();
  });
  await sleep(220);const early=await read();
  await sleep(700);const next=await read();
  const preview=await control(()=>[S.activeSceneId,selectedLayerId]);
  check('FOLLOW_NEXT_SKIPS_EMPTY_ROW',early.ids.join()==='fill-a,title-a'&&next.ids.join()==='fill-b,title-a',{early,next});
  check('FOLLOW_BLACKOUT_SELECTION',next.black&&preview.join()==='c,title-c',preview);
  check('FOLLOW_SNAPSHOT_ISOLATES_EDITS',next.color?.includes('34, 144, 80'),next.color);
  await control(()=>setProgramBlackout(false));await sleep(200);await capture(pg,'next');
  for(const [src,action,wrap,expect] of [
    ['c','prev',false,['b']],['a','prev',true,['c']],['c','next',true,['a']],
    ['b','first',false,['a']],['a','last',false,['c']],['a','random',false,['b','c']],
    ['b','stop',false,[]]
  ]){
    await control((src,action,wrap)=>{
      installFollowFixture(src);configureFollow(action,.35,wrap);$('liveModeTakeClip').click();
    },src,action,wrap);
    await sleep(630);const actual=await read();
    const ids=actual.ids;
    const took=expect.length?ids.length===2&&expect.some(id=>ids[0]==='fill-'+id):ids.length===1;
    check('FOLLOW_'+action.toUpperCase()+'_'+src.toUpperCase()+(wrap?'_WRAP':''),took&&ids.at(-1)==='title-a',actual);
  }
  await control(()=>{
    installFollowFixture();configureFollow('next',.48);$('liveModeTakeScene').click();
    selectLiveModeClip('c','title-c',{previewOnly:true});
  });
  await sleep(720);const byScene=await read();
  check('FOLLOW_SCENE_TAKE',byScene.ids.join()==='fill-b,title-a',byScene);
  await control(()=>{
    installFollowFixture();configureFollow('next',.48);$('liveModeTakeClip').click();
    selectLiveModeClip('c','fill-c',{previewOnly:true});$('liveModeTakeClip').click();
  });
  await sleep(740);const replaced=await read();
  check('FOLLOW_MANUAL_REPLACE_CANCELS',replaced.ids.join()==='fill-c,title-a',replaced);
  await control(()=>{
    installFollowFixture();configureFollow('next',.55);$('liveModeTakeClip').click();$('followPanic').click();
  });
  await sleep(820);const panic=await read();
  check('FOLLOW_PANIC_CANCELS',panic.ids.join()==='fill-a,title-a',panic);
  const duration=await control(()=>{
    installFollowFixture();
    Object.assign(selectedLayer(),{type:'video',src:fixtureVideo,sourceDuration:videoLength,muted:true,videoAudioConfigured:true,playbackState:'paused',restartOnTake:true});
    sceneDirty();configureFollow('next',0);$('liveModeTakeClip').click();
    return videoLength;
  });
  await sleep(Math.min(240,duration*400));const playing=await read();
  await sleep(duration*1000+140);const ended=await read();
  check('FOLLOW_NATURAL_VIDEO',playing.ids[0]==='fill-a'&&playing.decoded>0&&ended.ids.join()==='fill-b,title-a',{duration,playing,ended});
  await control(()=>{
    installFollowFixture();const layer=selectedLayer();
    layer.slideList={repeat:true,items:fixtureImages.map(src=>({type:'image',src,seconds:.4}))};
    ShowSlateSequence.start(layer,Date.now(),false);
    sceneDirty();configureFollow('next',0);$('liveModeTakeClip').click();
  });
  await sleep(520);const inList=await read();
  await sleep(560);const outList=await read();
  check('FOLLOW_NATURAL_LIST',inList.ids[0]==='fill-a'&&outList.ids.join()==='fill-b,title-a',{inList,outList});
  await control(()=>{
    installFollowFixture();const layer=selectedLayer();
    layer.slideList={repeat:true,mode:'manual',items:fixtureImages.map(src=>({type:'image',src,seconds:.2}))};
    ShowSlateSequence.start(layer,Date.now(),false);
    sceneDirty();configureFollow('next',0);$('liveModeTakeClip').click();
  });
  await sleep(850);
  const manual=await read();
  check('FOLLOW_IGNORES_MANUAL_LIST_AUTO_DURATION',manual.ids[0]==='fill-a',manual);
  await control(()=>{
    installFollowFixture();configureFollow('next',.4,false,2);$('liveModeTakeClip').click();
  });
  await sleep(550);const loopOne=await read();
  await sleep(550);const loopTwo=await read();
  check('FOLLOW_TWO_LOOPS',loopOne.ids[0]==='fill-a'&&loopTwo.ids[0]==='fill-b',{loopOne,loopTwo});
  await control(()=>{
    installFollowFixture();liveModePreferences.transition='fade';S.sceneFadeMs=180;
    configureFollow('next',.6);$('liveModeTakeClip').click();
  });
  await sleep(1050);
  const faded=await read();
  check('FOLLOW_DECK_FADE',faded.ids.join()==='fill-b,title-a'&&faded.fade===180,faded);
  await control(()=>{
    installFollowFixture();configureFollow('next',.4);$('liveModeTakeClip').click();
    $('liveModeHideClip').click();
  });
  await sleep(700);
  const hidden=await read();
  check('FOLLOW_HIDE_CANCELS',hidden.ids.join()==='title-a',hidden);
  const validation=await control(()=>{
    installFollowFixture();$('liveModeFollow').click();
    const set=(id,value)=>{const el=$(id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};
    set('followAction','jump');set('followTarget','c');
    const invalid=['','0.01','-1','86401','1:20','NaN'].map(t=>{set('followDuration',t);return $('followSave').disabled;});
    set('followDuration','0,4');$('followSave').click();
    const saved=selectedLayer()?.liveFollow;
    $('liveModeTakeClip').click();
    return {invalid,saved};
  });
  await sleep(740);
  const jumped=await read();
  check('FOLLOW_VALIDATE_SECONDS',validation.invalid.every(Boolean)&&validation.saved?.seconds===.4,validation);
  check('FOLLOW_JUMP',jumped.ids.join()==='fill-c,title-a',jumped);
  const scoped=await control(()=>{
    installFollowFixture();$('liveModeFollow').click();
    const set=(id,value)=>{const el=$(id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};
    set('followAction','next');set('followScope','row');set('followDuration','.45');$('followWrap').click();$('followSave').click();
    const rows=S.scenes.flatMap(s=>s.layers).filter(l=>l.liveFollow).map(l=>l.id);
    $('liveModeTakeClip').click();return rows;
  });
  await sleep(1150);const third=await read();
  await sleep(420);const wrapped=await read();
  check('FOLLOW_WHOLE_ROW_CHAIN',scoped.join()==='fill-a,fill-b,fill-c'&&third.ids[0]==='fill-c'&&wrapped.ids[0]==='fill-a',{scoped,third,wrapped});
  await control(()=>{
    installFollowFixture();const layer=selectedLayer();
    layer.slideList={repeat:true,items:fixtureImages.map(src=>({type:'image',src,seconds:.4}))};
    ShowSlateSequence.start(layer,Date.now(),false);sceneDirty();configureFollow('next',0);
    $('liveModeTakeClip').click();slideDeckRefresh();
    document.querySelector('#slideTransport [data-slide="pause"]').click();
  });
  await sleep(1060);const frozen=await read();
  await control(()=>document.querySelector('#slideTransport [data-slide="play"]').click());
  await sleep(1040);const continued=await read();
  check('FOLLOW_PAUSE_RESUME',frozen.ids[0]==='fill-a'&&continued.ids[0]==='fill-b',{frozen,continued});
  await control(()=>{
    installFollowFixture();configureFollow('next',.45);$('liveModeTakeClip').click();
    const doc=collectShowDocument();doc.show.id='second-show';
    applyShowDocument(doc,{source:'show-document',announce:false});
  });
  await sleep(800);
  const afterLoad=await control(()=>({id:showMeta.id,stopped:$('followPanic').hidden,layer:activeScene(programState).layers[0]?.id}));
  check('FOLLOW_PROJECT_CHANGE_CANCELS',afterLoad.id==='second-show'&&afterLoad.stopped&&afterLoad.layer==='fill-a',afterLoad);
  await control(()=>{showAutosaveReady=false;clearTimeout(showAutosaveTimer);clearScheduledLowerThirdAuto();});
  check('FOLLOW_CONSOLE_CLEAN',!errors.length,errors);
}
mainAfterReady();
function mainAfterReady(){
  const timeout=setTimeout(()=>{console.error('Follow renderer timed out');app.exit(1);},60000);
  app.whenReady().then(main).then(()=>{success=checks.every(c=>c.ok);}).catch(error=>{
    console.error(error.stack||error);check('FOLLOW_FATAL',false,String(error));
  }).finally(()=>{
    clearTimeout(timeout);
    for(const w of [pg,desk])if(w&&!w.isDestroyed())w.destroy();
    try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:2});}catch(_){}
    app.exit(success?0:1);
  });
}

