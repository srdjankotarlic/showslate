'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = process.env.SHOWSLATE_TEST_APP_ROOT || path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'showslate-controller-reliability-'));
app.setPath('userData', profile);
let win;
let saveFailure = false;
let openedDocument;
let lastSaved;
const states = [];
const failures = [];
let checks = 0;
function check(name, condition, detail) {
  checks++;
  console.log(`${name}=${!!condition}${detail ? ' ' + JSON.stringify(detail) : ''}`);
  if (!condition) failures.push(name);
}
const evaluate = script => win.webContents.executeJavaScript(`(async()=>{${script}})()`);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
for (const channel of ['control-status', 'close-output', 'set-output-configs', 'ctl-on-top', 'fit-window', 'show-document-clear-path', 'live-input-unsubscribe']) ipcMain.on(channel, () => {});
ipcMain.on('state', (event, state) => states.push(state));
const handlers = {
  'displays': () => [],
  'output-open': () => false,
  'output-configs': () => [],
  'network-info': () => ({ running: false }),
  'build-info': () => ({ version: 'test', commit: 'controller-reliability', isPackaged: false }),
  'show-document-status': () => ({ ok: true, path: '' }),
  'recording-settings': () => ({ directory: '', includeAudio: false }),
  'show-storage-status': () => ({ ok: true, autosaveEnabled: true, recoveryAvailable: false, currentAvailable: false }),
  'show-storage-save': (event, payload) => {
    if (saveFailure) return { ok: false, error: 'simulated disk full' };
    lastSaved = payload.document;
    return { ok: true };
  },
  'show-storage-load-current': () => ({ ok: false }),
  'show-storage-recover': () => ({ ok: false }),
  'show-document-open': () => ({ ok: true, path: path.join(profile, 'Fixture.showslate'), document: openedDocument }),
  'show-document-clear-path': () => ({ ok: true }),
  'show-package-import': () => ({ ok: true, document: openedDocument, warnings: [] }),
  'show-preflight-inspect': () => ({ overall: 'warning', checks: [], counts: { ok: 0, warning: 1, blocking: 0 } }),
  'identify-displays': () => 0,
  'qr': () => '',
  'share-info': () => ({}),
  'live-input-statuses': () => [],
  'live-input-configure': () => ({ ok: true }),
  'live-input-subscribe': () => ({ ok: true }),
  'live-input-devices': () => ({ cameras: [], microphones: [] }),
  'live-input-permissions': () => ({ camera: 'not-determined', microphone: 'not-determined', screen: 'not-determined' })
};
for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);

app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: {
    preload: path.join(root, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
  } });
  win.webContents.setAudioMuted(true);
  await win.loadFile(path.join(root, 'controller.html'));
  for (let tries = 0; tries < 100 && !await evaluate('return showAutosaveReady===true;'); tries++) await pause(50);
  check('CONTROLLER_RELIABILITY_INITIALIZED_OK', await evaluate('return showAutosaveReady===true;'));
  if(process.env.SHOWSLATE_SLIDE_SHOTS){
    for(const [width,height] of [[1440,900],[1024,700],[900,600]]){
      win.setContentSize(width,height);
      await pause(300);
      fs.writeFileSync(path.join(process.env.SHOWSLATE_SLIDE_SHOTS,'studio-'+width+'.png'), (await win.webContents.capturePage()).toPNG());
    }
    win.setContentSize(1280,800);
  }
  const cueDuration = await evaluate(`
    const before=cues.length;
    $('cueDur').value='1::30';addCue();
    const rejected=cues.length===before&&!$('cueDur').validity.valid;
    $('cueDur').value='1:30';addCue();
    const added=cues.length===before+1&&cues.at(-1).durationMs===90000;
    $('cueDur').value='0:99';saveSelectedCueFromEditor();
    return {rejected,added,editRejected:cues.at(-1).durationMs===90000&&!$('cueDur').validity.valid};
  `);
  check('CONTROLLER_REJECTS_INVALID_CUE_DURATION_OK',cueDuration.rejected&&cueDuration.added&&cueDuration.editRejected,cueDuration);
  await evaluate(`
    window.alerts=[];window.alert=message=>alerts.push(message);
    S.goAutoStart=false;S.studioDirect=false;
    const template=PTLT.makeTemplate({id:'delayed-template',name:'Delayed LT',layers:[PTLT.makeDynamicTextLayer({id:'speaker',field:'speakerName'})]});
    ltLibrary={schemaVersion:1,activeTemplateId:template.id,templates:[template]};saveLtLibrary();
    window.makeReliabilityCues=()=>migrateCues([
      {id:'cue-live',name:'Live cue',speakerName:'Live Speaker',durationMs:60000,lowerThirdAuto:true,lowerThirdDelayMs:120,lowerThirdDurationMs:0,lowerThirdTemplateId:template.id},
      {id:'cue-next',name:'Next cue',speakerName:'Next Speaker',durationMs:60000}
    ]);
    cues=makeReliabilityCues();currentCue=-1;goLiveWithCue(0);reorderCueById('cue-next','cue-live');
  `);
  await pause(300);
  const delayed = await evaluate(`return {cue:cues[currentCue].id,visible:S.lowerThird.visible,speaker:S.lowerThird.runtime?.resolvedData?.speakerName||S.lowerThird.name};`);
  check('CONTROLLER_DELAYED_LT_SURVIVES_CUE_REORDER_OK', delayed.cue === 'cue-live' && delayed.visible, delayed);
  await evaluate(`hideLowerThird({force:true});cues=makeReliabilityCues();currentCue=-1;goLiveWithCue(0);goLiveWithCue(1);`);
  await pause(250);
  check('CONTROLLER_NEXT_GO_CANCELS_OLD_DELAYED_LT_OK', await evaluate(`return cues[currentCue].id==='cue-next'&&!S.lowerThird.visible;`));

  const beforeGo = states.length;
  const quotaGo = await evaluate(`
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){if(key==='pt_cues')throw new DOMException('quota','QuotaExceededError');return original.call(this,key,value);};
    let error='';try{cues=makeReliabilityCues();currentCue=-1;goLiveWithCue(1);}catch(e){error=e.message;}finally{Storage.prototype.setItem=original;}
    const save=await flushShowAutosave({reason:'quota-go-test',force:true});return {error,save,cue:cues[currentCue].id};
  `);
  await pause(30);
  check('CONTROLLER_GO_SURVIVES_LEGACY_CACHE_QUOTA_OK', !quotaGo.error && states.slice(beforeGo).some(state => state.goTransaction?.cueId === 'cue-next') && quotaGo.save.ok && lastSaved?.show.rundown[1].status === 'live', quotaGo);

  const restored = await evaluate(`
    const doc=collectShowDocument();doc.show.name='Disk document';doc.show.rundown[0].name='Authoritative disk cue';doc.show.branding.bgColor='#234567';
    doc.show.lowerThird.library={schemaVersion:1,activeTemplateId:null,templates:[]};
    const original=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw new DOMException('quota','QuotaExceededError');};
    let applied=false,error='';try{applied=applyShowDocument(doc,{source:'show-document',announce:false});}catch(e){error=e.message;}finally{Storage.prototype.setItem=original;}
    return {applied,error,name:cues[0].name,color:S.bgColor,running:S.running,outputOpen,templates:ltLibrary.templates.length};
  `);
  check('CONTROLLER_DISK_DOCUMENT_SURVIVES_FULL_LEGACY_CACHE_OK', restored.applied && !restored.error && restored.name === 'Authoritative disk cue' && restored.color === '#234567' && !restored.running && !restored.outputOpen, restored);
  check('CONTROLLER_DISK_DOCUMENT_MIGRATES_LT_LIBRARY_WITHOUT_CACHE_OK', restored.templates >= 4, restored);

  openedDocument = await evaluate('return collectShowDocument();');
  saveFailure = true;
  const openFailure = await evaluate(`await openShowDocument({confirmed:true,silent:true});return {kind:$('showSaveStatus').dataset.kind,name:showMeta.name};`);
  check('CONTROLLER_OPEN_AUTOSAVE_ERROR_REMAINS_VISIBLE_OK', openFailure.kind === 'error', openFailure);
  const importFailure = await evaluate(`alerts.length=0;await importPortableShow({confirmed:true});return {kind:$('showSaveStatus').dataset.kind,alerts:alerts.slice()};`);
  check('CONTROLLER_IMPORT_AUTOSAVE_FAILURE_REPORTED_OK', importFailure.kind === 'error' && importFailure.alerts.some(message => message.includes('simulated disk full')), importFailure);
  saveFailure = false;
  const recovered = await evaluate(`const result=await flushShowAutosave({reason:'retry',force:true});return {ok:result.ok,kind:$('showSaveStatus').dataset.kind};`);
  check('CONTROLLER_AUTOSAVE_CAN_RETRY_AFTER_DISK_FAILURE_OK', recovered.ok && recovered.kind === 'saved', recovered);
  const transitions = await evaluate(`
    S.studioDirect=false;S.sceneFadeMs=700;
    takePreview('cut');const cut=programState.sceneFadeMs;
    takePreview('transition');return {cut,fade:programState.sceneFadeMs,preference:S.sceneFadeMs};
  `);
  check('CONTROLLER_CUT_DOES_NOT_USE_FADE_PREFERENCE_OK', transitions.cut===0 && transitions.fade===700 && transitions.preference===700, transitions);
  const identity = await evaluate(`
    S.scenes=[{id:'origin',name:'Origin',layers:[{id:'shared',type:'text',text:'Original'}]},
      {id:'incoming',name:'Incoming',layers:[{id:'shared',type:'text',text:'Incoming'}]}];
    S.activeSceneId='origin';ensureScenes();programState=outputSnapshot(S);
    S.activeSceneId='incoming';selectedLayerId='shared';takeSelectedLayer();
    const first=cloneState(activeScene(programState).layers);
    selectedLayer().text='Updated incoming';takeSelectedLayer();
    return {first,second:cloneState(activeScene(programState).layers),found:findProgramLayer(selectedLayer())?.text};
  `);
  check('CONTROLLER_STUDIO_LAYER_TAKE_IS_SOURCE_SCOPED_OK', identity.first.length===2 && identity.second.length===2 && new Set(identity.second.map(row=>row.id)).size===2 && identity.second.some(row=>row.text==='Original') && identity.found==='Updated incoming', identity);
  const lifecycle = await evaluate(`
    const scene=currentScene();scene.layers=[{id:'decoder',type:'video',src:'data:video/mp4;base64,',playbackState:'paused',muted:true}];
    renderMonitorScene('pv',S);const first=$('pvScene').querySelector('video');
    scene.layers[0].x=12;monitorSceneKeys.pv='';renderMonitorScene('pv',S);
    const same=first===$('pvScene').querySelector('video');
    const retired=$('pvScene').querySelector('video');scene.layers=[];renderMonitorScene('pv',S);
    return {same,paused:retired.paused,released:!retired.__showSlateTransportCleanup,src:retired.getAttribute('src')};
  `);
  check('CONTROLLER_TRANSFORM_PRESERVES_VIDEO_DECODER_OK', lifecycle.same, lifecycle);
  check('CONTROLLER_REMOVED_VIDEO_RELEASES_RESOURCES_OK', lifecycle.paused && lifecycle.released && lifecycle.src===null, lifecycle);
  const pin = await evaluate(`
    S.scenes=[{id:'camera-scene',name:'Camera',layers:[{id:'pin-camera',type:'capture',inputId:'retained-input',livePersistent:true}]},
      {id:'next-scene',name:'Next',layers:[{id:'next-text',type:'text',text:'Next'}]}];
    S.activeSceneId='camera-scene';S.liveInputs=[{id:'retained-input',type:'device',videoDeviceId:'fixture-device',name:'Pinned camera'}];
    ensureScenes();programState=outputSnapshot(S);S.liveInputs=[];
    takeLiveModeScene('next-scene');
    const retained=activeScene(programState).layers.some(row=>row.inputId==='retained-input');
    const definition=programState.liveInputs.find(row=>row.id==='retained-input');
    liveModePreferences.transition='cut';selectLiveModeClip('next-scene','next-text',{previewOnly:true});takeLiveModeClip();
    const cut=programState.sceneFadeMs;
    liveModePreferences.transition='fade';takeLiveModeClip();
    return {retained,definition,cut,fade:programState.sceneFadeMs};
  `);
  check('CONTROLLER_PIN_RETAINS_CAPTURE_DEFINITION_OK', pin.retained && pin.definition?.videoDeviceId==='fixture-device', pin);
  check('CONTROLLER_CLIP_TAKE_RESPECTS_TRANSITION_OK', pin.cut===0 && pin.fade>0, pin);
  const liveOps = await evaluate(`
    S.studioDirect=false;contentItems=[];
    S.scenes=[{id:'air',name:'On air',layers:[{id:'air-text',type:'text',text:'On air'},{id:'air-timer',type:'timer'}]}];
    S.activeSceneId='air';ensureScenes();takePreview('cut');
    const layer=currentScene().layers.find(row=>row.id==='air-text');
    const programText=()=>activeScene(programState).layers.find(row=>(row.programSourceLayerId||row.id)==='air-text').text;
    layer.text='UNFINISHED PREVIEW EDIT';
    setDuration(60000);
    $('btnStart').click();
    const mouseStart={running:programState.running,text:programText()};
    $('btnStart').click();
    document.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));
    const spaceStart={running:programState.running,text:programText()};
    document.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));
    executeRemoteCommand({type:'startPause'});
    const remoteStart={running:programState.running,text:programText()};
    executeRemoteCommand({type:'startPause'});
    $('msgInput').value='WRAP UP';$('btnMsgSend').click();
    const message={program:programState.message.text,text:programText()};
    $('btnMsgClear').click();
    cues=migrateCues([{id:'q1',name:'One',durationMs:60000},{id:'q2',name:'Two',durationMs:60000},{id:'q3',name:'Three',durationMs:60000}]);
    currentCue=-1;selectedCue=-1;renderCues();
    goLiveWithCue(1,{autostart:true});
    const go={cue:programState.currentCue,running:programState.running,text:programText()};
    takePreview('cut');
    const take={text:programText()};
    return {mouseStart,spaceStart,remoteStart,message,go,take};
  `);
  check('CONTROLLER_TIMER_START_DOES_NOT_TAKE_PREVIEW_OK', liveOps.mouseStart.running && liveOps.mouseStart.text==='On air' && liveOps.remoteStart.running && liveOps.remoteStart.text==='On air', liveOps);
  check('CONTROLLER_SPACE_STARTS_PROGRAM_TIMER_OK', liveOps.spaceStart.running && liveOps.spaceStart.text==='On air', liveOps.spaceStart);
  check('CONTROLLER_PRESENTER_MESSAGE_IS_LIVE_ONLY_OK', liveOps.message.program==='WRAP UP' && liveOps.message.text==='On air', liveOps.message);
  check('CONTROLLER_GO_WITHOUT_CONTENT_KEEPS_PREVIEW_EDITS_OK', liveOps.go.cue===1 && liveOps.go.running && liveOps.go.text==='On air' && liveOps.take.text==='UNFINISHED PREVIEW EDIT', liveOps);
  const rundownDelete = await evaluate(`
    executeRemoteCommand({type:'reset'});
    cues=migrateCues([{id:'d1',name:'Opening',durationMs:60000},{id:'d2',name:'Keynote',durationMs:60000},{id:'d3',name:'Panel',durationMs:60000},{id:'d4',name:'Closing',durationMs:60000}]);
    currentCue=-1;selectedCue=-1;renderCues();
    goLiveWithCue(2,{autostart:false});
    const rows=()=>[...document.querySelectorAll('#cueList .del')];
    const liveDeleteDisabled=rows()[2].disabled;
    rows()[2].click();
    const liveKept=cues.length===4&&cues[currentCue].id==='d3';
    rows()[0].click();
    return {liveDeleteDisabled,liveKept,live:cues[currentCue]?.id,programLive:programState.cues[programState.currentCue]?.id,next:cues[nextRunnableCueIndex()]?.id,count:programState.cues.length};
  `);
  check('CONTROLLER_LIVE_CUE_CANNOT_BE_DELETED_OK', rundownDelete.liveDeleteDisabled && rundownDelete.liveKept, rundownDelete);
  check('CONTROLLER_DELETE_ABOVE_LIVE_KEEPS_LIVE_CUE_OK', rundownDelete.live==='d3' && rundownDelete.programLive==='d3' && rundownDelete.next==='d4' && rundownDelete.count===3, rundownDelete);
  check('CONTROLLER_RELIABILITY_WINDOW_HIDDEN_OK', !win.isVisible());
  const fixtureMedia=fs.readFileSync(path.join(__dirname,'fixtures/lower-third/opaque-h264.mp4')).toString('base64');
  const fixtureImage=fs.readFileSync(path.join(__dirname,'fixtures/lower-third/opaque-static.jpg')).toString('base64');
  const sequence=await evaluate(`
    S.studioDirect=false;
    S.scenes=[{id:'qa-slides',name:'QA',layers:[]}];S.activeSceneId='qa-slides';
    ensureScenes();programState=outputSnapshot(S);
    $('newSequence').click();

    const original=importLocalMediaFile;
    try{
      importLocalMediaFile=async file=>({ok:true,src:URL.createObjectURL(file),bytes:file.size,mime:file.type,storage:'session',portable:true});
      const imageFile=name=>new File([Uint8Array.from(atob('${fixtureImage}'),ch=>ch.charCodeAt(0))],name,{type:'image/jpeg'});
      const clipFile=new File([Uint8Array.from(atob('${fixtureMedia}'),ch=>ch.charCodeAt(0))],'Video.mp4',{type:'video/mp4'});
      await $('slideFiles').onchange({target:{files:[imageFile('Title 2.png'),clipFile,imageFile('Title 1.png')]}});
      $('slideSort').click();
      $('slideDefault').value='0.5';$('slideApply').click();$('slideSave').click();
      const preview=selectedLayer();
      const safe=activeScene(programState).layers.length===0&&preview.slideList.items[0].name==='Title 1.png';
      takeLiveModeClip();
      const layer=activeScene(programState).layers[0];
      const playing=layer.slideList.playing;
      const waited=Date.now();
      while(layer.slideList.index===0&&Date.now()-waited<1800)await new Promise(resolve=>setTimeout(resolve,20));
      const automatic=layer.slideList.index===1;
      const saved=JSON.stringify(collectShowDocument()).includes('Video.mp4');


      const item=layer.slideList.items[2];
      const videoDuration=item?.type==='video'&&item.seconds===item.sourceDuration&&item.sourceDuration>0;
      setConferenceLiveMode(true);
      $('slideTransport').querySelector('[data-slide=next]').click();
      const onAir=activeScene(programState).layers[0];
      const switched=onAir.type==='video'&&onAir.slideList.index===2;
      $('slideTransport').querySelector('[data-slide=pause]').click();
      const paused=!onAir.slideList.playing&&onAir.playbackState==='paused';
      const videoStart=Date.now();
      while(!document.querySelector('#pgScene video')?.videoWidth&&Date.now()-videoStart<4000)await new Promise(resolve=>setTimeout(resolve,25));
      const decoded=!!document.querySelector('#pgScene video')?.videoWidth;


      $('slideTransport').querySelector('[data-slide=restart]').click();
      const restarted=onAir.slideList.index===0&&onAir.slideList.playing;
      setConferenceLiveMode(false);
      renderInspector();
      return {safe,playing,automatic,saved,decoded,videoDuration,switched,paused,restarted,preview:preview.slideList.index,edit:!$('editSequence').hidden};
    }finally{importLocalMediaFile=original;}
  `);
  check('SLIDESHOW_EDITOR_TAKE_PREVIEW_ISOLATION_OK',sequence.safe&&sequence.playing&&sequence.preview===0&&sequence.edit,sequence);
  check('SLIDESHOW_H264_METADATA_LIVE_NEXT_PAUSE_RESTART_OK',sequence.videoDuration&&sequence.switched&&sequence.paused&&sequence.restarted,sequence);
  check('SLIDESHOW_AUTO_CLOCK_SAVE_DECODE_OK',sequence.automatic&&sequence.saved&&sequence.decoded,sequence);
  if(process.env.SHOWSLATE_SLIDE_SHOTS){
    await evaluate("$('editSequence').click();");
    for(const [w,h] of [[1440,900],[1024,700],[900,600]]){
      win.setContentSize(w,h);
      await pause(250);
      fs.writeFileSync(path.join(process.env.SHOWSLATE_SLIDE_SHOTS,'slides-'+w+'.png'),(await win.webContents.capturePage()).toPNG());
    }
    await evaluate("$('slideClose').click();");
  }
  const operator=await evaluate(`
    S.studioDirect=false;
    setProgramBlackout(true); takePreview('cut');
    const blackAfterTake=programState.blackout;
    setProgramBlackout(false);
    const preview=selectedLayer();
    const live=findProgramLayer(preview);
    ShowSlateSequence.command(live,'next');
    const same=layerProgramInfo(preview).key;
    preview.slideList.items[0].seconds+=2;
    const changed=layerProgramInfo(preview).key;
    preview.slideList.items[0].seconds-=2;
    S.studioDirect=true;
    const before=JSON.stringify(live.slideList);
    adjust(10);
    const timer=before===JSON.stringify(findProgramLayer(preview).slideList);
    selectedLayer().x=4; sceneDirty();
    const edit=before===JSON.stringify(findProgramLayer(preview).slideList)&&findProgramLayer(preview).x===4;
    S.studioDirect=false;
    S.running=false; const rem=S.remMs;
    const key=(key,opts={},target=document.body)=>target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...opts}));
    key('ArrowRight');
    const arrowSafe=S.remMs===rem&&selectedLayer().x>4;
    const x=selectedLayer().x; $('sourceOverlay').classList.add('open'); key('ArrowRight'); $('sourceOverlay').classList.remove('open');
    const modalSafe=x===selectedLayer().x;
    key('b',{ctrlKey:true});
    const modifierSafe=!programState.blackout;
    setProgramBlackout(false);key('b');key('b',{repeat:true});
    const heldBlack=programState.blackout;
    setProgramBlackout(false);
    return {blackAfterTake,same,changed,timer,edit,arrowSafe,modalSafe,modifierSafe,heldBlack};
  `);
  check('STUDIO_BLACK_PERSISTS_DURING_CUT_OK',operator.blackAfterTake,operator);
  check('STUDIO_DISTINGUISHES_PLAYBACK_FROM_EDITS_OK',operator.same==='live'&&operator.changed==='changed',operator);
  check('STUDIO_DIRECT_TIMER_AND_LAYOUT_KEEP_PLAYLIST_OK',operator.timer&&operator.edit,operator);
  check('STUDIO_ARROW_HAS_SINGLE_TARGET_OK',operator.arrowSafe,operator);
  check('STUDIO_OVERLAY_BLOCKS_LAYER_CHANGES_OK',operator.modalSafe,operator);
  check('STUDIO_BLACK_SHORTCUT_MODIFIERS_AND_REPEAT_OK',operator.modifierSafe&&operator.heldBlack,operator);
  const slideMonitor=await evaluate(`
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const preview=selectedLayer();
    const image={type:'image',src:'data:image/jpeg;base64,${fixtureImage}',seconds:.3};
    const video={type:'video',src:'data:video/mp4;base64,${fixtureMedia}',sourceDuration:1,seconds:5};
    preview.slideList={items:[image,video],repeat:true,mode:'manual',transition:'fade',transitionMs:400};
    preview.muted=true;preview.videoAudioConfigured=true;
    ShowSlateSequence.start(preview,ShowSlateSequence.now(),false);
    takePreview('cut');
    const pg=$('pgScene'),pv=$('pvScene');
    const show=()=>renderStage('pg',programState,Date.now());
    const layer=findProgramLayer(preview);
    // TAKE invalidates both scene keys. Paint both before recording the
    // starting selection, or the first RAF can replace a pre-TAKE node
    // during the transition, depending on how fast the Program JPEG decodes.
    renderStage('pv',S,Date.now());
    show();
    await Promise.all([pv.querySelector('img').decode(),pg.querySelector('img').decode()]);
    const selection=pv.querySelector('.pv-scene-selection');
    ShowSlateSequence.command(layer,'next');
    show();
    const decoder=pg.querySelector('video');
    const limit=Date.now()+3000;
    while(!decoder.getAnimations().length&&Date.now()<limit)await wait(15);
    const transition=decoder.getAnimations()[0];
    const during=pg.querySelectorAll('video').length===1&&!!pg.querySelector('canvas[data-monitor-still]')&&
      transition?.effect.getTiming().duration===400&&!decoder.paused;
    ShowSlateSequence.command(layer,'prev');
    show();
    const returned=pg.querySelector('img');
    await returned.decode();
    const retired=!decoder.isConnected&&decoder.paused&&!decoder.__showSlateTransportCleanup&&decoder.getAttribute('src')===null;
    const frozen=pg.querySelectorAll('canvas[data-monitor-still]').length===1&&!pg.querySelector('video');
    await wait(550);
    const done=!pg.querySelector('canvas[data-monitor-still]')&&!returned.getAnimations().length;
    const sameSelection=!!selection&&selection===pv.querySelector('.pv-scene-selection');
    const sameLayer=selection?.dataset.layerId===preview.id&&selectedLayerId===preview.id;
    const noPreviewEffect=!pv.querySelector('canvas[data-monitor-still]');
    const safe=sameSelection&&sameLayer&&noPreviewEffect;
    return {during,retired,frozen,done,safe,sameSelection,sameLayer,noPreviewEffect};
  `);
  check('STUDIO_MONITOR_TRANSITION_KEEPS_ONE_VIDEO_AND_SELECTION_OK',slideMonitor.during&&slideMonitor.safe,slideMonitor);
  check('STUDIO_MONITOR_TRANSITION_FREEZES_PIXELS_AND_RETIRES_DECODER_OK',slideMonitor.retired&&slideMonitor.frozen&&slideMonitor.done,slideMonitor);
  const clockCase=await evaluate(`
    cues=migrateCues([1,2,3].map(id=>({id:'t'+id,name:'Cue '+id,durationMs:60000})));
    currentCue=-1;S.soundZero=false;S.goAutoStart=true;autoNext=true;
    goLiveWithCue(0,{autostart:true});
    S.endAt=Date.now()-100;
    checkRundownClock(Date.now());
    goNext();
    await new Promise(resolve=>setTimeout(resolve,950));
    const manual=currentCue;
    S.endAt=Date.now()-100;checkRundownClock(Date.now());
    await new Promise(resolve=>setTimeout(resolve,950));
    const automatic=currentCue;
    currentCue=-1;autoNext=false;S.running=false;setConferenceLiveMode(true);
    const press=detail=>$('liveModeCueGo').dispatchEvent(new MouseEvent('click',{detail,bubbles:true}));
    press(1);press(2);
    return {manual,automatic,double:currentCue};
  `);
  check('STUDIO_MANUAL_GO_CANCELS_PENDING_AUTO_NEXT_OK',clockCase.manual===1&&clockCase.automatic===2,clockCase);
  check('STUDIO_DOUBLE_CLICK_GO_MOVES_ONCE_OK',clockCase.double===0,clockCase);
  await evaluate('showAutosaveReady=false;clearTimeout(showAutosaveTimer);clearScheduledLowerThirdAuto();');
  if (failures.length) throw new Error(failures.join(', '));
  console.log(`CONTROLLER_RELIABILITY_RENDERER_TESTS_OK count=${checks}`);
  win.destroy();
  require('./cleanup-profile.js')(profile);
  app.quit();
}).catch(error => {
  console.error(error && error.stack || error);
  if (win && !win.isDestroyed()) win.destroy();
  require('./cleanup-profile.js')(profile);
  app.exit(1);
});
