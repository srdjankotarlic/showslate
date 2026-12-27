'use strict';

const assert = require('node:assert/strict');
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT || path.join(__dirname, '..'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'showslate-output-lifecycle-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
ipcMain.handle('live-input-subscribe', () => ({ ok: true }));
ipcMain.on('live-input-unsubscribe', () => {});
ipcMain.on('output-rendered', () => {});
let win;
let checks = 0;
const failures = [];
function check(name, condition, detail) {
  checks++;
  if (!condition) failures.push(name + ': ' + JSON.stringify(detail));
  console.log(name + '=' + !!condition);
}
function finish(code, error) {
  if (error) console.error(error.stack || error);
  if (win && !win.isDestroyed()) win.destroy();
  require('./cleanup-profile.js')(profile);
  app.exit(code);
}
const deadline = setTimeout(() => finish(1, new Error('Hidden output lifecycle test timed out.')), 20000);

app.whenReady().then(async () => {
  win = new BrowserWindow({ show: false, width: 800, height: 600,
    webPreferences: { preload: path.join(root, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.webContents.setAudioMuted(true);
  await win.loadFile(path.join(root, 'output.html'));
  await win.webContents.executeJavaScript(`
    window.__state = {
      activeSceneId:'scene', activeCompositionId:'composition-main', sceneFadeMs:0,
      canvas:{width:1920,height:1080,fps:30},
      scenes:[{id:'scene',layers:[{id:'sound',type:'audio',inputId:'sound',audioEnabled:true,muted:false,volume:.6}]}],
      mode:'countdown',running:false,durationMs:600000,remMs:600000,elapsedMs:0,
      bgColor:'#172030',fgColor:'#ffffff',cues:[],currentCue:-1,
      _outputRoute:{role:'audience',liveAudio:true,outputCanvas:{width:1920,height:1080,fit:'contain'},projection:{
        canvasWidth:1920,canvasHeight:1080,surfaces:[{
          id:'surface',canvasWidth:1920,canvasHeight:1080,
          input:{x:0,y:0,width:1920,height:1080},output:{x:0,y:0,width:100,height:100}
        }]
      }}
    };
    applyState(__state); renderScene(); renderMappedSurfaces();
  `);
  const audio = await win.webContents.executeJavaScript(`(() => {
    const canonical=document.getElementById('sceneRoot').querySelector('audio');
    const mapped=document.getElementById('mappingSurfaceHost').querySelector('audio');
    const initial={canonicalMuted:canonical.muted,mappedMuted:mapped.muted};
    __state.scenes[0].layers[0].volume=.2;
    applyState(__state);
    const fader={canonical:canonical.volume,mappedMuted:mapped.muted};
    __state._outputRoute.liveAudio=false;
    applyState(__state);
    return {initial,fader,canonicalMuted:canonical.muted,mappedMuted:mapped.muted};
  })()`);
  check('OUTPUT_MAPPING_AUDIO_UPDATES_CANONICAL_ONLY_OK', audio.initial.canonicalMuted === false && audio.initial.mappedMuted && audio.fader.canonical === .2 && audio.fader.mappedMuted, audio);
  check('OUTPUT_MAPPING_ROUTE_MUTE_APPLIES_IMMEDIATELY_OK', audio.canonicalMuted && audio.mappedMuted, audio);

  const geometry = await win.webContents.executeJavaScript(`(() => {
    const host=document.getElementById('mappingSurfaceHost');
    const before=host.firstElementChild.getBoundingClientRect().width;
    __state._outputRoute.outputCanvas={width:1000,height:1000,fit:'contain'};
    applyState(__state);renderScene();renderMappedSurfaces();
    const rect=host.firstElementChild.getBoundingClientRect();
    return {before,width:rect.width,height:rect.height,expected:Math.min(innerWidth,innerHeight)};
  })()`);
  check('OUTPUT_MAPPING_CANVAS_CHANGE_REBUILDS_GEOMETRY_OK', Math.abs(geometry.width-geometry.expected)<1 && Math.abs(geometry.height-geometry.expected)<1 && geometry.width!==geometry.before, geometry);

  const fading = await win.webContents.executeJavaScript(`(() => {
    __state._outputRoute.liveAudio=true;
    __state.sceneFadeMs=120;
    __state.scenes[0].layers[0].name='Changed visual';
    applyState(__state);renderScene();renderMappedSurfaces();
    const frames=[...document.getElementById('sceneRoot').children];
    window.__retiredFrame=frames[0];
    return {frames:frames.length,retiredMuted:frames[0].querySelector('audio').muted,currentMuted:frames.at(-1).querySelector('audio').muted};
  })()`);
  check('OUTPUT_SCENE_FADE_HAS_ONLY_CURRENT_AUDIO_OK', fading.frames===2 && fading.retiredMuted && !fading.currentMuted, fading);
  await new Promise(resolve => setTimeout(resolve, 320));
  const settled = await win.webContents.executeJavaScript(`(() => {
    renderMappedSurfaces();
    const canonical=document.getElementById('sceneRoot');
    const mapped=document.getElementById('mappingSurfaceHost');
    return {canonicalFrames:canonical.querySelectorAll('.scene-frame').length,mappedFrames:mapped.querySelectorAll('.scene-frame').length,
      canonicalOpacity:canonical.lastElementChild.style.opacity,mappedOpacity:mapped.querySelector('.scene-frame:last-child').style.opacity,
      retiredConnected:__retiredFrame.isConnected,retiredPaused:__retiredFrame.querySelector('audio').paused};
  })()`);
  check('OUTPUT_MAPPED_SCENE_FADE_REACHES_VISIBLE_FRAME_OK', settled.canonicalOpacity==='1' && settled.mappedOpacity==='1' && settled.canonicalFrames===1 && settled.mappedFrames===1 && !settled.retiredConnected && settled.retiredPaused, settled);

  const background = await win.webContents.executeJavaScript(`(() => {
    __state.transparent=true;
    applyState(__state);renderScene();renderMappedSurfaces();
    const clip=document.getElementById('mappingSurfaceHost').querySelector('.mapped-surface-clip');
    return {background:clip.style.background};
  })()`);
  check('OUTPUT_MAPPING_TRANSPARENCY_UPDATE_OK', background.background==='transparent', background);

  const placeholder = await win.webContents.executeJavaScript(`(() => {
    __state.sceneFadeMs=0;
    __state.scenes[0].layers=[{id:'camera',type:'capture',inputId:'camera',visible:true}];
    applyState(__state);renderScene();renderMappedSurfaces();
    const source=document.getElementById('programContent'),host=document.getElementById('mappingSurfaceHost');
    const before=host.querySelectorAll('.live-input-placeholder').length;
    source.querySelector('video').dispatchEvent(new Event('playing'));
    for(const clone of host.querySelectorAll('.mapped-program-clone'))syncMappedDynamic(source,clone);
    return {before,source:source.querySelectorAll('.live-input-placeholder').length,mapped:host.querySelectorAll('.live-input-placeholder').length};
  })()`);
  check('OUTPUT_MAPPED_LIVE_PLACEHOLDER_CLEARS_WITH_SOURCE_OK', placeholder.before===1 && placeholder.source===0 && placeholder.mapped===0, placeholder);

  const cleanup = await win.webContents.executeJavaScript(`(() => {
    __state.scenes[0].layers=[{id:'clip',type:'video',src:'data:video/mp4;base64,',playbackState:'paused',visible:true}];
    applyState(__state);renderScene();renderMappedSurfaces();
    const retired=document.getElementById('sceneRoot').querySelector('video');
    const attached=typeof retired.__showSlateTransportCleanup==='function';
    __state.scenes[0].layers=[];
    applyState(__state);renderScene();renderMappedSurfaces();
    return {attached,detached:!retired.isConnected,transportReleased:!retired.__showSlateTransportCleanup,src:retired.getAttribute('src')};
  })()`);
  check('OUTPUT_RETIRED_MEDIA_RELEASES_TRANSPORT_AND_SOURCE_OK', cleanup.attached && cleanup.detached && cleanup.transportReleased && cleanup.src===null, cleanup);

  const fixture = 'data:video/mp4;base64,' + fs.readFileSync(path.join(__dirname,'fixtures/lower-third/opaque-h264.mp4')).toString('base64');
  await win.webContents.executeJavaScript(`(async()=>{
    __state.sceneFadeMs=0;
    __state.scenes[0].layers=[{id:'continuous-video',type:'video',src:${JSON.stringify(fixture)},playbackState:'playing',playbackPosition:0,playbackUpdatedAt:0,muted:true,videoAudioConfigured:true}];
    applyState(__state);renderScene();
    window.__continuousVideo=document.querySelector('#sceneRoot video');
    await __continuousVideo.play();
  })()`);
  await new Promise(resolve=>setTimeout(resolve,220));
  const continuity = await win.webContents.executeJavaScript(`(()=>{
    const before=__continuousVideo.currentTime;
    __state.scenes[0].layers.push({id:'caption',type:'text',text:'New caption'});
    applyState(__state);renderScene();
    const after=document.querySelector('#sceneRoot video');
    return {same:after===__continuousVideo,before,after:after.currentTime,released:!__continuousVideo.__showSlateTransportCleanup};
  })()`);
  check('OUTPUT_CAPTION_EDIT_PRESERVES_PLAYING_DECODER_OK',continuity.same&&continuity.before>.1&&Math.abs(continuity.after-continuity.before)<.08,continuity);

  const changedSource=await win.webContents.executeJavaScript(`(()=>{
    __state.scenes[0].layers[0].src='data:video/webm;base64,';
    applyState(__state);renderScene();
    return {changed:document.querySelector('#sceneRoot video')!==__continuousVideo,released:!__continuousVideo.__showSlateTransportCleanup,src:__continuousVideo.getAttribute('src')};
  })()`);
  check('OUTPUT_CHANGED_VIDEO_SOURCE_RELEASES_OLD_DECODER_OK',changedSource.changed&&changedSource.released&&changedSource.src===null,changedSource);

  await win.webContents.executeJavaScript(`(() => {
    __state.sceneFadeMs=500;
    __state.scenes[0].layers=[{id:'color',type:'color',color:'#f00'}];
    applyState(__state);renderScene();renderMappedSurfaces();
    window.__rapidRetired=document.getElementById('sceneRoot').lastElementChild;
    __state.scenes[0].layers=[{id:'color',type:'color',color:'#0f0'}];
    applyState(__state);renderScene();renderMappedSurfaces();
  })()`);
  await new Promise(resolve => setTimeout(resolve, 100));
  const rapid = await win.webContents.executeJavaScript(`({connected:__rapidRetired.isConnected,retiredOpacity:__rapidRetired.style.opacity,currentOpacity:document.getElementById('sceneRoot').lastElementChild.style.opacity})`);
  check('OUTPUT_RAPID_TAKE_CANNOT_REVIVE_RETIRED_FRAME_OK', rapid.connected && rapid.retiredOpacity==='0' && rapid.currentOpacity==='1', rapid);
  await win.webContents.executeJavaScript(`(() => {
    __state.sceneFadeMs=0;__state.message={text:'WRAP UP',flash:false};
    __state.scenes[0].layers=[{id:'slide',type:'color',color:'#123'}];
    applyState(__state);
  })()`);
  await new Promise(resolve => setTimeout(resolve, 150));
  const slideMessage = await win.webContents.executeJavaScript(`getComputedStyle(document.getElementById('msg')).display`);
  await win.webContents.executeJavaScript(`(() => {
    __state.scenes[0].layers=[{id:'slide',type:'color',color:'#123'},{id:'clock',type:'timer'}];
    applyState(__state);
  })()`);
  await new Promise(resolve => setTimeout(resolve, 150));
  const timerMessage = await win.webContents.executeJavaScript(`getComputedStyle(document.getElementById('msg')).display`);
  check('OUTPUT_AUDIENCE_HIDES_PRESENTER_MESSAGE_OVER_CONTENT_OK', slideMessage === 'none' && timerMessage === 'block', { slideMessage, timerMessage });
  // Deliver a single IPC snapshot, then deliberately leave the controller idle.
  const still = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname,'fixtures/lower-third/alpha-static.png')).toString('base64');
  const automatic = await win.webContents.executeJavaScript(`(async()=>{
    const image={type:'image',src:${JSON.stringify(still)},seconds:.4};
    const video={type:'video',src:${JSON.stringify(fixture)},seconds:1.25,sourceDuration:1};
    const at=performance.timeOrigin+performance.now();
    const layer={id:'mix',...image,visible:true,muted:true,videoAudioConfigured:true,
      playbackState:'playing',playbackPosition:0,playbackUpdatedAt:at,
      slideList:{index:0,items:[image,video],position:0,anchor:at,playing:true,repeat:false}};
    __state.sceneFadeMs=800;
    __state._outputRoute={role:'audience',liveAudio:false};
    __state.scenes[0].layers=[layer,{id:'caption',type:'text',text:'Čačak'}];
    applyState(__state);renderScene();
    const frame=document.getElementById('sceneRoot').lastElementChild;
    const caption=frame.querySelector('.scene-text');
    const inspect=()=>frame.querySelector('[data-layer-id="mix"] video');
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    await wait(700);
    const running=inspect();
    const decoded=!!running&&running.readyState>=2&&!running.paused&&running.currentTime>.05;
    await wait(1250);
    const held=inspect();
    return {decoded,kept:caption.isConnected,stopped:held?.paused,position:held?.currentTime,
      muted:held?.muted,index:layer.slideList.index,ended:layer.slideList.ended};
  })()`);
  check('OUTPUT_PLAYLIST_ADVANCES_WITHOUT_CONTROLLER_AND_PRESERVES_CAPTION_OK',automatic.decoded&&automatic.kept&&automatic.index===1,automatic);
  check('OUTPUT_PLAYLIST_1_25S_VIDEO_HOLDS_AT_ACTUAL_CUT_OK',automatic.stopped&&automatic.muted&&automatic.ended&&Math.abs(automatic.position-.249)<.01,automatic);

  const replacement=await win.webContents.executeJavaScript(`(()=>{
    __state.sceneFadeMs=0;
    __state._outputRoute={role:'audience',liveAudio:true};
    const layer={id:'cut',type:'video',src:${JSON.stringify(fixture)},playbackState:'paused',playbackPosition:0,muted:false,volume:0};
    __state.scenes[0].layers=[layer];
    applyState(__state);renderScene();
    const old=document.querySelector('#sceneRoot video');
    const before=old.muted;
    layer.src='data:video/webm;base64,';
    layer.playbackState='playing';
    applyState(__state);
    const after=old.muted,paused=old.paused;
    renderScene();
    const old2=document.querySelector('#sceneRoot video');
    layer.type='image';layer.src=${JSON.stringify(still)};
    applyState(__state);
    const toImage=old2.muted;
    renderScene();
    return {before,after,paused,toImage};
  })()`);
  check('OUTPUT_OLD_VIDEO_SILENCED_BEFORE_NEXT_RENDER_OK',!replacement.before&&replacement.after&&replacement.paused&&replacement.toImage,replacement);
  const standby=await win.webContents.executeJavaScript(`(async()=>{
    const image={type:'image',src:${JSON.stringify(still)},seconds:10};
    const video={type:'video',src:${JSON.stringify(fixture)},seconds:1,sourceDuration:1};
    const layer={id:'safety',slideList:{items:[image,video],repeat:true},muted:true};
    ShowSlateSequence.start(layer);
    __state.scenes[0].layers=[layer];
    applyState(__state);renderScene();
    const box=document.querySelector('#sceneRoot [data-layer-id=safety]');
    const next=box.__slideBuffer;
    if(next&&next.readyState<2)await Promise.race([
      new Promise(r=>next.addEventListener('loadeddata',r,{once:true})),
      new Promise(r=>setTimeout(r,1500))
    ]);
    const ready=next?.readyState>=2&&next.paused&&next.muted&&!next.isConnected;
    __state.scenes[0].layers=[];
    applyState(__state);renderScene();
    return {ready,released:!box.__slideBuffer&&!next?.getAttribute('src'),idle:outputSlideTimer===null};
  })()`);
  check('OUTPUT_STANDBY_DECODER_MUTED_READY_AND_RELEASED_ON_DISMISS_OK',standby.ready&&standby.released&&standby.idle,standby);

  const stalled=await win.webContents.executeJavaScript(`(async()=>{
    const image={type:'image',src:${JSON.stringify(still)},seconds:.3};
    const broken={type:'video',src:'data:video/mp4;base64,AAAA',seconds:.5,sourceDuration:.5};
    const layer={id:'protect',slideList:{items:[image,broken,image],repeat:false},muted:true};
    ShowSlateSequence.start(layer);
    __state.scenes[0].layers=[layer];
    applyState(__state);renderScene();
    const frame=document.querySelector('#sceneRoot img');
    await new Promise(r=>setTimeout(r,500));
    const kept=frame.isConnected&&frame.naturalWidth>0&&layer.slideList.index===1;
    await new Promise(r=>setTimeout(r,450));
    return {kept,recovered:layer.slideList.index===2&&frame.isConnected};
  })()`);
  check('OUTPUT_UNDECODABLE_ITEM_KEEPS_PREVIOUS_FRAME_AND_LIST_ADVANCES_OK',stalled.kept&&stalled.recovered,stalled);

  const secondStill='data:image/jpeg;base64,'+fs.readFileSync(path.join(__dirname,'fixtures/lower-third/opaque-static.jpg')).toString('base64');
  const transitions=await win.webContents.executeJavaScript(`(async()=>{
    const image={type:'image',src:${JSON.stringify(still)},seconds:.1};
    const next={...image,src:${JSON.stringify(secondStill)}};
    const results={};
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    for(const transition of ['cut','fade','slide','swipe']){
      const layer={id:'effect-'+transition,slideList:{items:[image,next],repeat:true,mode:'manual',transition,transitionMs:300}};
      ShowSlateSequence.start(layer);
      __state.scenes[0].layers=[layer];
      applyState(__state);renderScene();
      const box=document.querySelector('#sceneRoot [data-slideshow]');
      const content=box.firstElementChild;
      await box.__slideBuffer.decode();
      await wait(120);
      const manual=layer.slideList.index===0&&outputSlideTimer===null;
      ShowSlateSequence.command(layer,'next');
      applyState(__state);renderScene();
      const entering=content.firstElementChild,leaving=content.querySelector('[data-slide-outgoing]');
      const visual=getComputedStyle(entering);
      const name=visual.animationName,ms=visual.animationDuration;
      for(const animation of content.getAnimations({subtree:true})){
        animation.pause();animation.currentTime=150;
      }
      const sample=transition==='fade'?Number(visual.opacity):transition==='slide'?
        new DOMMatrixReadOnly(visual.transform).m41/box.offsetWidth:transition==='swipe'?visual.clipPath:null;
      results[transition]={manual,old:!!leaving,src:entering.getAttribute('src')===next.src,name,ms,sample};
      await box.__slideBuffer.decode();
      ShowSlateSequence.command(layer,'prev');
      applyState(__state);renderScene();
      results[transition].rapid=content.firstElementChild.getAttribute('src')===image.src&&content.children.length<=2;
      if(transition==='swipe'){
        await wait(370);
        results[transition].settled=content.children.length===1&&!box.__slideTransition;
      }
    }
    return results;
  })()`);
  const good=t=>t.manual&&t.src&&t.rapid;
  const animated=(t,name)=>good(t)&&t.old&&t.name===name&&t.ms==='0.3s';
  check('OUTPUT_MANUAL_CUT_IS_IMMEDIATE_OK',good(transitions.cut)&&!transitions.cut.old&&transitions.cut.name==='none',transitions);
  check('OUTPUT_MANUAL_FADE_HALF_OPACITY_OK',animated(transitions.fade,'slideFadeIn')&&Math.abs(transitions.fade.sample-.5)<.02,transitions);
  check('OUTPUT_MANUAL_SLIDE_HALF_TRANSLATION_OK',animated(transitions.slide,'slideMoveIn')&&Math.abs(transitions.slide.sample-.5)<.02,transitions);
  check('OUTPUT_MANUAL_SWIPE_HALF_CLIP_AND_RAPID_PREV_CLEANUP_OK',animated(transitions.swipe,'slideWipeIn')&&transitions.swipe.sample.includes('50%')&&transitions.swipe.settled,transitions);

  const hidden=await win.webContents.executeJavaScript(`(async()=>{
    const video={type:'video',src:${JSON.stringify(fixture)},seconds:.4,sourceDuration:1};
    const layer={id:'end',volume:0,muted:false,videoAudioConfigured:true,slideList:{items:[video],repeat:false,hideAtEnd:true}};
    ShowSlateSequence.start(layer);
    __state.scenes[0].layers=[layer,{id:'untouched',type:'text',text:'Speaker'}];
    applyState(__state);renderScene();
    const box=document.querySelector('#sceneRoot [data-slideshow]');
    const media=box.querySelector('video');
    await new Promise(r=>setTimeout(r,600));
    const result={ended:layer.slideList.ended,hidden:getComputedStyle(box).display==='none',
      silent:media.paused&&media.muted,caption:document.querySelector('#sceneRoot .scene-text').textContent};
    ShowSlateSequence.command(layer,'restart');
    applyState(__state);renderScene();
    result.recovered=getComputedStyle(box).display!=='none'&&!media.paused&&!layer.slideList.ended;
    return result;
  })()`);
  check('OUTPUT_HIDE_AT_END_SILENCES_VIDEO_KEEPS_OTHER_LAYERS_AND_RESTARTS_OK',hidden.ended&&hidden.hidden&&hidden.silent&&hidden.caption==='Speaker'&&hidden.recovered,hidden);

  const timer=await win.webContents.executeJavaScript(`(async()=>{
    const raf=window.requestAnimationFrame;
    window.requestAnimationFrame=()=>0;
    __state.scenes[0].layers=[{id:'timer',type:'timer'}];
    Object.assign(__state,{mode:'countdown',running:true,durationMs:2000,endAt:Date.now()+1800,showProgress:false});
    applyState(__state);renderFrame();
    const before=document.getElementById('timer').textContent;
    await new Promise(r=>setTimeout(r,1150));
    const after=document.getElementById('timer').textContent;
    __state.running=false;applyState(__state);
    window.requestAnimationFrame=raf;
    return {before,after};
  })()`);
  check('OUTPUT_COUNTDOWN_KEEPS_TIME_DURING_ANIMATION_FRAME_STALL_OK',timer.before==='0:02'&&timer.after==='0:01',timer);
  const pending=await win.webContents.executeJavaScript(`(async()=>{
    const raf=window.requestAnimationFrame,cancel=window.cancelAnimationFrame;
    const queued=new Map();
    let n=0;
    window.requestAnimationFrame=fn=>{queued.set(++n,fn);return n;};
    window.cancelAnimationFrame=id=>queued.delete(id);
    __state.sceneFadeMs=120;
    for(let i=1;i<=8;i++){
      __state._dispatch={revision:i,role:'audience',routeId:'primary'};
      __state.scenes[0].layers=[{id:'switch',type:'color',color:i%2?'#fff':'#111'}];
      applyState(__state);renderFrame();
    }
    await new Promise(r=>setTimeout(r,110));
    window.requestAnimationFrame=raf;
    window.cancelAnimationFrame=cancel;
    return {count:queued.size,ack:lastAckRevision};
  })()`);
  check('OUTPUT_STALLED_RAF_KEEPS_ONLY_LATEST_ACK_AND_NO_FADE_CALLBACKS_OK',pending.count===1&&pending.ack===0,pending);
  check('OUTPUT_LIFECYCLE_TEST_WINDOW_HIDDEN_OK', !win.isVisible());
  await win.webContents.executeJavaScript('liveInputConsumer.dispose()');
  assert.equal(failures.length, 0, failures.join('\n'));
  console.log('OUTPUT_LIFECYCLE_RENDERER_TESTS_OK count=' + checks);
  clearTimeout(deadline);
  finish(0);
}).catch(error => finish(1, error));
