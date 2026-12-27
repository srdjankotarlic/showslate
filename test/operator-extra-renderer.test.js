'use strict';
// Isolated menu, navigation, setup, mapping and Live control regression. Uses its own in-memory
// partition for each scenario. No hardware, clipboard, recording or file export.
const {app,BrowserWindow,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT||path.join(__dirname,'..'));
const target=path.resolve(process.argv[2]||path.join(__dirname,'../artifacts/qa2-rehearsal'));
fs.mkdirSync(target,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-extra-')));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const report={cases:[],errors:[],unsafe:[],ids:{},checks:[]};
const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
let win,scene;
const invoke=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const write=()=>fs.writeFileSync(path.join(target,'extra.json'),JSON.stringify(report,null,2));
const verify=(name,value,detail)=>{report.checks.push({case:scene?.name,name,ok:!!value,detail});if(!value)console.log('FAIL',scene?.name,name,JSON.stringify(detail));};
for(const key of ['control-status','close-output','set-output-configs','ctl-on-top','fit-window','show-document-clear-path','live-input-unsubscribe','output-rendered','state'])ipcMain.on(key,()=>{});
for(const key of ['open-output','send-to-display','toggle-fullscreen','exit-fullscreen'])ipcMain.on(key,()=>report.unsafe.push(key));
for(const [key,handler] of Object.entries({
  displays:()=>[{id:101,label:"QA Primary",width:1920,height:1080,primary:true,bounds:{x:0,y:0,width:1920,height:1080}},{id:102,label:"QA Secondary",width:1920,height:1080,bounds:{x:1920,y:0,width:1920,height:1080}}],'output-open':()=>false,'output-configs':()=>[], 'network-info':()=>({running:false}),
  'build-info':()=>({version:'test',commit:'workflow',isPackaged:false}),
  'show-document-status':()=>({ok:true,path:''}),'recording-settings':()=>({directory:'',includeAudio:false}),
  'show-storage-status':()=>({ok:true,autosaveEnabled:true,recoveryAvailable:false,currentAvailable:false}),
  'show-storage-save':()=>({ok:true}),'show-storage-load-current':()=>({ok:false}),
  'show-preflight-inspect':(_,payload)=>require(path.join(root,'src/show-storage/preflight.js')).evaluatePreflight(payload.document,{lastSaveOk:payload.lastSaveOk,autosaveWritable:true}),
  'identify-displays':()=>0,qr:()=>'', 'share-info':()=>({}),'live-input-statuses':()=>[],
  'live-input-configure':()=>({ok:true}),'live-input-devices':()=>({cameras:[],microphones:[]}),
  'live-input-permissions':()=>({camera:'denied',microphone:'denied',screen:'denied'})
}))ipcMain.handle(key,handler);
async function start(width,height,locale){
  const name=locale+'-'+width+'x'+height; scene={name,panels:[],clicks:[],dialogs:[]};report.cases.push(scene);
  const part=session.fromPartition('operator-extra-'+name);
  part.setPermissionCheckHandler(()=>false);part.setPermissionRequestHandler((_,__,done)=>done(false));
  win=new BrowserWindow({width,height,show:false,frame:false,useContentSize:true,webPreferences:{
    preload:path.join(root,'preload.js'),session:part,nodeIntegration:false,offscreen:true,contextIsolation:true,backgroundThrottling:false}});
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message',e=>{if(e.level==='error')report.errors.push({name,message:e.message.slice(0,240)});});
  await win.loadFile(path.join(root,'controller.html'));
  for(let i=0;i<100&&!await invoke(()=>showAutosaveReady);i++)await sleep(50);
  for(let n=0;n<3;n++){
    const [w,h]=await invoke(()=>[innerWidth,innerHeight]);if(w===width&&h===height)break;
    const [a,b]=win.getContentSize();win.setContentSize(a+width-w,b+height-h);await sleep(100);
  }
  const init=await invoke(locale=>{
    const select=$('langSel');select.value=locale;select.dispatchEvent(new Event('change',{bubbles:true}));
    window.qaAlerts=[];window.alert=value=>qaAlerts.push(value);window.confirm=()=>false;
    window.clicked=[];window.keyEvents=[];
    window.qaId=el=>el?.id||el?.dataset?.sourceKind||el?.dataset?.pane||el?.dataset?.slide||el?.getAttribute?.('aria-label')||el?.classList?.[0]||el?.tagName;
    document.addEventListener('click',e=>clicked.push(qaId(e.target.closest('button,input,[role=button],summary,select')||e.target)),true);
    window.addEventListener('keydown',e=>keyEvents.push(e.key),true);
    return [innerWidth,innerHeight,document.documentElement.lang,showAutosaveReady];
  },locale);
  verify('INIT',init[0]===width&&init[1]===height&&init[2]===locale&&init[3]&&!win.isVisible()&&win.webContents.isAudioMuted(),init);
  await sleep(350);win.webContents.invalidate();await sleep(260);
}
async function click(selector,required=true){
  const d=await invoke(selector=>{
    const el=document.querySelector(selector);if(!el)return null;
    el.scrollIntoView({behavior:'instant',block:'nearest',inline:'nearest'});
    const r=el.getBoundingClientRect();
    const x=Math.floor(r.left+r.width/2),y=Math.floor(r.top+r.height/2);
    const hit=document.elementFromPoint(x,y);
    return {id:qaId(el),x,y,hit:qaId(hit),can:!el.disabled&&!!r.width&&el.contains(hit),start:clicked.length};
  },selector);
  if(d?.can){
    const opts={x:d.x,y:d.y,button:'left',clickCount:1};
    for(const type of ['mouseMove','mouseDown','mouseUp'])win.webContents.sendInputEvent({...opts,type});
    await sleep(80);
    d.events=await invoke(from=>clicked.slice(from),d.start);
  }
  const ok=d?.events?.includes(d.id);
  if(ok&&report.ids[d.id])report.ids[d.id].clicked=true;
  scene.clicks.push({selector,...d,ok:!!ok});
  if(required)verify('CLICK_'+selector,ok,d);
  return !!ok;
}
async function key(keyCode){
  win.webContents.sendInputEvent({type:'keyDown',keyCode});
  win.webContents.sendInputEvent({type:'keyUp',keyCode});
  await sleep(90);
}

ipcMain.handle('recording-save-settings',(_,p)=>({ok:true,settings:p.settings}));
ipcMain.handle('live-input-subscribe',()=>({ok:false}));
ipcMain.handle('live-input-desktop-sources',()=>[]);
ipcMain.handle('live-input-signal-to-hub',()=>({ok:false}));
report.exercises=[]; report.root=root;
async function exercise(scope,label,buttons='',fields=true){
  const row=await invoke((scope,label,buttons,fields)=>{
    const panel=document.querySelector(scope),start=qaEvents.length;
    const visible=el=>!!(el&&!el.disabled&&!el.readOnly&&el.getClientRects().length&&el.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})&&!el.closest('[aria-hidden="true"]'));
    const result={label,scope,opened:[],modified:[],skipped:[],buttons:[],visible:!!panel?.getClientRects().length};
    if(!result.visible)return result;
    for(const d of panel.querySelectorAll('details:not([open])')){
      const s=d.querySelector('summary');if(!visible(s))continue;
      s.click();if(d.open)result.opened.push(d.id||s.innerText.trim());
    }
    const skip=/^(?:recordingDirectory|chkLock|inspLocked|inspVisible|inspLiveAudio|inspLiveMonitoring|inspVideoPreviewAudio|inspVideoProgramAudio|inspVideoMuted|chkChimes|chkSound|chkSched|chkGoAuto|chkDirectProgram|chkTransparent|chkTextOnly|ltPresetSel|inspTimerMessageFlash)$/;
    if(fields)for(const id of [...panel.querySelectorAll('input[id],textarea[id],select[id]')].map(e=>e.id)){
      const el=$(id);if(!visible(el)||skip.test(id)||el.type==='file'||el.type==='hidden')continue;
      const prev=el.value;
      if(el.type==='checkbox'){el.click();if($(id)?.checked===el.checked)$(id).click();result.modified.push(id);continue;}
      if(el.tagName==='SELECT'){
        const option=[...el.options].find(o=>!o.disabled&&o.value&&o.value!==prev);
        if(!option){result.skipped.push(id);continue;}
        el.value=option.value;
      }else if(el.type==='color')el.value='#12a9b5';
      else if(el.type==='time')el.value='12:31';
      else if(el.type==='number'||el.type==='range'){
        if(!el.value)el.value=el.min||'1';
        if(el.step==='any')el.value=String(+el.value+1);
        else{el.stepUp();if(el.value===prev)el.stepDown();}
      }else if(el.type==='date')el.value='2026-01-01';
      else el.value=/[dD]ur|yellowInput|redInput|schedInput/.test(id)?'0:45':'Proba Č 02';
      if(prev===el.value){result.skipped.push(id);continue;}
      const emit=id=>{for(const name of ['input','change'])$(id)?.dispatchEvent(new Event(name,{bubbles:true}));};
      emit(id);result.modified.push(id);if($(id)){$(id).value=prev;emit(id);}
    }
    for(const id of buttons.split(' ').filter(Boolean)){
      if(!visible($(id))){result.skipped.push(id);continue;}
      $(id).click();result.buttons.push(id);
    }
    result.events=[...new Set(qaEvents.slice(start).map(e=>e.id))];
    return result;
  },scope,label,buttons,fields);
  console.log('PANEL',label,row.visible,row.modified.length,row.buttons.length,'skip',row.skipped.join(','));
  report.exercises.push(row);verify(label+'_visible',row.visible,row.scope);write();
}

const memory={},io=report.io=[];
for(const [channel,fn] of Object.entries({
 'show-document-save':p=>{memory.show=p.document;return {ok:true,path:p.saveAs?'Q:/mock-copy.showslate':'Q:/mock.showslate'};},
 'show-document-open':()=>({ok:true,path:'Q:/mock-copy.showslate',document:memory.show}),
 'show-package-export':p=>{memory.pack=p.document;return {ok:true};},
 'show-package-import':()=>({ok:true,document:memory.pack}),
 'show-folder-import':()=>({ok:false,canceled:true})
}))ipcMain.handle(channel,(_,p)=>{io.push({channel,saveAs:p?.saveAs});return fn(p);});
async function press(ids,strict=true){
  const failed=await invoke(async ids=>{
    const failed=[];
    for(const id of ids.split(' ')){
      const el=$(id);
      if(!el||el.disabled||!el.getClientRects().length){failed.push(id);continue;}
      el.click();await new Promise(resolve=>setTimeout(resolve,25));
    }
    return failed;
  },ids);
  if(strict)verify('activate '+ids,!failed.length,failed);
  else if(failed.length)console.log('skipped',failed.join(','));
}
async function menus(){
  await press('btnTb');
  await exercise('#tbMenu','more','btnAbout');
  await key('Escape');
  await press('btnSettingsDrawer');
  await invoke(()=>document.querySelector('#setupTabs [data-pane=timer]').click());
  await sleep(150);
  await press('chkDirectProgram chkDirectProgram chkLock chkLock chkGoAuto chkGoAuto chkSched chkSched',false);
  await invoke(()=>document.querySelector('#setupTabs [data-pane=look]').click());
  await press('chkTextOnly chkTextOnly chkTransparent chkTransparent btnLogoClear btnSetupClose',false);
  await key('Escape');
  await press('btnCanvasSceneAdd modalOk',false);
  await key('Escape');
  await press('btnCompositorClose btnCompositor',false);
}
async function files(){
  await invoke(()=>{currentScene().name='PROBA 123';});
  for(const id of ['btnShowSave','btnShowSaveAs','btnShowOpen','btnShowExport','btnShowImport']){
    if(id==='btnShowOpen'||id==='btnShowImport')await invoke(()=>{currentScene().name='TEMP';});
    await press('btnShowFileMenu '+id);await sleep(80);
    const status=await invoke(()=>[currentScene().name,showDocumentPath]);
    verify(id,status[0]==='PROBA 123'&&status[1]===({btnShowSave:'Q:/mock.showslate',btnShowSaveAs:'Q:/mock-copy.showslate',btnShowOpen:'Q:/mock-copy.showslate',btnShowExport:'Q:/mock-copy.showslate',btnShowImport:''})[id],status);
  }
  verify('mock disk',io.length===5&&io[0].saveAs===false&&io[1].saveAs===true,io.slice());
  await press('btnShowFileMenu btnImportShowFolder');await sleep(90);
  verify('cancel folder',io.at(-1)?.channel==='show-folder-import'&&await invoke(()=>currentScene().name==='PROBA 123'));
  await press('btnWizardClose');
}
async function wizard(){
  await press('btnShowFileMenu btnNewShow');await sleep(90);
  await press('btnWizardNext');verify('blank blocked',await invoke(()=>wizardStep===0&&!!$('wizardError').textContent));
  for(let i=0;i<7;i++){
    await exercise('#newShowOverlay','wizard-'+i);
    if(i===0)await invoke(()=>setQA('wizardShowName','QA'));
    if(i===1)await invoke(()=>setQA('wizardRundownText','Opening,10:00,Host welcome\nKeynote,30:00,Main stage'));
    if(i===2)await invoke(()=>setQA('wizardDisplay','102'));
    if(i===6)break;
    await press('btnWizardNext');
    const st=await invoke(()=>[wizardStep,$('wizardError').textContent,$('wizardDisplay').value]);
    verify('page '+i,st[0]===i+1,st);if(st[0]!==i+1)break;
  }
  await press('btnWizardBack btnWizardCancel');
  await press('btnShowFileMenu btnPreflight');await sleep(100);
  await press('btnPreflightRefresh btnPreflightContinue',false);await key('Escape');
  await press('btnShowFileMenu btnPreflight');await sleep(100);await press('btnPreflightClose');
}
async function mapping(){
  await press('btnCompositionWorkspace btnMappingAdd btnMappingInputMode');
  const count=await invoke(()=>activeComposition().mappings.length);
  await exercise('#compositionWorkspace','input','btnMappingInputFull btnMappingOutputMode');
  await exercise('#compositionWorkspace','output','btnMappingOutputCenter btnMappingOutputFull btnMappingPattern');
  await invoke(()=>{if(!$('mappingWarpEnabled').checked)$('mappingWarpEnabled').click();});
  await exercise('#compositionWorkspace','warp','btnMappingWarpReset btnMappingMaskReset btnMappingDuplicate');
  verify('duplicate',await invoke(n=>activeComposition().mappings.length===n+1,count));
  await press('btnMappingDelete');
  verify('delete',await invoke(n=>activeComposition().mappings.length===n,count));
  await press('btnCompositionSave',false);
  await press('btnCompositionClose',false);
  await press('btnCompositionWorkspace btnCompositionCloseX');
  await press('btnOpenOut btnOutputRouterAdd btnOutputRouterClose btnOpenOut btnOutputRouterCloseX');
  await press('btnAddSource btnSourceClose btnAddSource btnSourceCloseX',false);
}
async function live(){
  await invoke(files=>{
    const scene=id=>({id,name:id.toUpperCase(),layers:[{id:'fill-'+id,type:'image',src:files[0],name:'test',slideList:{mode:'manual',repeat:true,items:files.map((src,i)=>({type:'image',src,name:'Test '+i,seconds:2}))}}]});
    S.studioDirect=false;S.sceneFadeMs=0;S.scenes=[scene('a'),scene('b')];S.activeSceneId='a';selectedLayerId='fill-a';
    contentItems=[];ensureScenes();programState=outputSnapshot(S);normalizeContentWorkflow({items:[]});
    liveModePreferences=PTLIVE.normalizePreferences({triggerMode:'preview',transition:'cut'});
    renderScenesUI();setConferenceLiveMode(true);takeLiveModeScene('a');selectLiveModeClip('a','fill-a',{previewOnly:true});
  },['opaque-static.jpg','alpha-static.png'].map(f=>require('node:url').pathToFileURL(path.join(__dirname,'fixtures/lower-third',f)).href));
  await press('liveModeFade liveModeNext');
  verify('navigate preview',await invoke(()=>S.activeSceneId==='b'&&programState.activeSceneId==='a'));
  await press('liveModePrevious liveModeCut liveModeDirect liveModePreviewFirst liveModeTakeScene');
  await invoke(src=>{
    const item={id:'qa-video',type:'video',name:'Test video',src,visible:true,muted:true};
    currentScene().layers.push(item);renderScenesUI();
    selectLiveModeClip('a',item.id,{previewOnly:true});takeLiveModeScene('a');
  },require('node:url').pathToFileURL(path.join(__dirname,'fixtures/lower-third/opaque-h264.mp4')).href);
  await sleep(160);
  await press('liveModeTargetPreview liveModeTargetProgram liveModeTargetBoth liveModeRestart liveModePlay liveModePause liveModeStop',false);
  await invoke(()=>selectLiveModeClip('a','fill-a',{previewOnly:true}));
  await press('liveModeFollow');
  await invoke(()=>{setQA('followScope','clip');setQA('followAction','next');setQA('followDuration','10');setQA('followLoops','1');$('followWrap').click();});
  await press('followSave');
  verify('follow',await invoke(()=>selectedLayer()?.liveFollow?.action==='next'));
  await press('liveModeFollow followCancel liveModeFollow followClose');
  await press('liveModeTakeClip followPanic liveModeHideClip',false);
  await press('deckSequence');await exercise('#slideEditor','slides','slideCancel');
  await press('deckSequence slideClose');
  await press('btnConferenceLive');
  await press('btnFadeBlack btnFadeBlack btnTake btnTakeLayer btnHideLayer btnInspectorToggle btnInspectorToggle',false);
  await press('editSequence',false);
  if(await invoke(()=>$('slideEditor').open)){
    await exercise('#slideEditor','edit','slideApply slideSort slideSave');
    await key('Escape');
  }
  await press('inspDuplicate inspDelete btnCanvasSceneDuplicate btnCanvasSceneDelete btnCanvasSceneAdd',false);
  await exercise('#modalOverlay','modal','modalCancel');
}

app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  report.version=require(path.join(root,'package.json')).version;
  report.hash=require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(root)).digest('hex');
  await start(1707,980,'en');
  await invoke(()=>{
    window.confirm=()=>true;window.prompt=()=>null;
    window.qaEvents=[];window.setQA=(id,v)=>{const e=$(id);e.value=v;for(const k of ['input','change'])e.dispatchEvent(new Event(k,{bubbles:true}));};
    for(const kind of ['input','change','click'])document.addEventListener(kind,e=>{
      const t=e.target.closest('button,input,textarea,select,summary');if(t?.id)qaEvents.push({id:t.id,kind,trusted:e.isTrusted});
    },true);
  });
  for(const test of [files,wizard,mapping,menus,live]){
    console.log('test',test.name);
    await test();report.events=await invoke(()=>qaEvents);write();
  }
  verify('safe',!report.unsafe.length,report.unsafe);
  verify('no errors',!report.errors.length,report.errors);
  const before=JSON.parse(fs.readFileSync(path.join(target,'../operator/audit.json'),'utf8'));
  const previous=JSON.parse(fs.readFileSync(path.join(target,'../operator-settings/settings.json'),'utf8'));
  const seen=new Set([...previous.exercised,...Object.keys(before.ids).filter(id=>before.ids[id].clicked)]);
  report.exercised=[...new Set(report.events.map(e=>e.id))].sort();
  report.additional=report.exercised.filter(id=>!seen.has(id));
  report.summary={version:report.version,distinct:report.exercised.length,additional:report.additional.length,combined:seen.size+report.additional.length,checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length};
  console.log(JSON.stringify(report.summary));write();app.exit(report.summary.failed?1:0);
}).catch(e=>{console.log(e.stack);report.errors.push(String(e));write();app.exit(1);});

