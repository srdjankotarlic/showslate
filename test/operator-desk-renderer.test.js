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
const write=()=>fs.writeFileSync(path.join(target,'desk.json'),JSON.stringify(report,null,2));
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
  const part=session.fromPartition('operator-desk-'+name);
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

async function operate(){
  const action=async (button)=>invoke(id=>{const b=$(id);if(!b||b.disabled)return false;b.click();return true;},button);
  const test=async(name,expression)=>{const [ok,detail]=await invoke(expression);verify(name,ok,detail);console.log(name,ok,JSON.stringify(detail));};
  await invoke(()=>{cues=[];currentCue=selectedCue=-1; renderCues();});
  await press("btnSidebarRundown btnDemoShow",false);
  await sleep(300);
  await test("initial demo",()=>[cues.length>2,[cues.length,S.scenes.length,currentCue,selectedCue]]);
  await invoke(()=>{currentCue=selectedCue=-1;renderCues();$('btnGoNext').click();$('btnGoNext').click()});
  await test("next twice",()=>[currentCue===1,[currentCue,selectedCue]]);
  await action("btnBack");
  await test("previous cue only in preview",()=>[currentCue===1&&selectedCue===0,[currentCue,selectedCue]]);
  await invoke(()=>setConferenceLiveMode(true));
  await press("liveModeCueGo liveModeCueBack",false);
  await test("live next & preview",()=>[currentCue===2&&selectedCue===1,[currentCue,selectedCue]]);
  await invoke(()=>{setConferenceLiveMode(false);$('btnReset').click();});
  await invoke(()=>{setQA('msgInputC','Test 232');$('btnMsgSendC').click();});
  await test('speaker message',()=>[S.message.text==='Test 232',S.message.text]);
  await invoke(()=>{$('btnMsgClear').click();setQA('targetInput','23:59');$('btnTarget').click()});
  await test('target time starts',()=>[S.running&&S.message.text==='', [S.running,S.message.text]]);
  await invoke(()=>{$('btnReset').click();window._old=[S.soundZero,S.chimes];$('chkSound').click();$('chkChimes').click();});
  await test('sound toggles',()=>[S.soundZero!==_old[0]&&S.chimes!==_old[1],[S.soundZero,S.chimes]]);
  await invoke(()=>{$('chkSound').click();$('chkChimes').click();$('btnCueNew').click();});
  await sleep(80);
  await invoke(()=>{const s=$('cueContentItem');setQA(s.id,[...s.options].find(o=>o.value)?.value||'');$('cueContentAuto').click();$('cueContentAuto').click();$('btnCuePreviewScene').click()});
  await test('link scene',()=>[$('cueContentAuto').checked&&!!$('cueContentItem').value,[$('cueContentItem').value,$('cueContentAuto').checked]]);
  await invoke(()=>{$('btnSidebarSlides').click();$('btnSceneLibraryDuplicate').click();});
  await sleep(100);
  await invoke(()=>{$('btnSceneLibraryRename').click();setQA('modalInput','Renamed');$('modalOk').click();});
  await sleep(80);
  await test('rename',()=>[currentScene().name==='Renamed',currentScene().name]);
  await action('btnSlideDelete');
  await test('delete preview scene',()=>[S.scenes.every(s=>s.name!=='Renamed'),S.scenes.length]);
  await invoke(()=>{window.origCount=S.scenes.length;$('btnSceneAdd').click();setQA('modalInput','Temp');$('modalOk').click();});
  await sleep(75);
  await invoke(()=>$('btnSceneDuplicate').click());
  await test('duplicate',()=>[S.scenes.length===origCount+2,[S.scenes.length,origCount]]);
  await invoke(()=>{$('btnSceneDelete').click();$('btnSceneDelete').click();});
  await test('delete',()=>[S.scenes.length===origCount,S.scenes.length]);
  await invoke(()=>{
    const deck=addContentScene('Page test','pdf',[{id:makeId('layer'),type:'pdf',name:'Page test',src:'',page:1,visible:true,fit:'contain',x:0,y:0,w:100,h:100,opacity:1}],{assetId:'',page:1});
    selectContentItem(deck.id);$('btnSlideNext').click();
  });
  await test('PDF next (mock)',()=>[selectedContentItem().page===2,selectedContentItem().page]);
  await invoke(()=>{$('btnSlidePrev').click();$('btnSlidePrev').click();});
  await test('PDF start limit',()=>[selectedContentItem().page===1,selectedContentItem().page]);
  await invoke(()=>{$('btnSettingsDrawer').click();$('btnSetupClose').click();});
  await invoke(()=>{const a=$('canvasSceneSelect');setQA(a.id,a.options[0]?.value);setQA('canvasAspectSel','4:3');setQA('sceneFadeSel','0');});
  await test('scene properties',()=>[S.canvasAspect==='4:3'&&S.sceneFadeMs===0,[S.canvasAspect,S.sceneFadeMs]]);
  await invoke(()=>{$('btnCompositor').click();$('btnCompositorClose').click();$('btnAddSource').click();$('newSequence').click();});
  await test('source slideshow',()=>[$('slideEditor').open,$('slideEditor').open]);
  await key('Escape');
  await invoke(()=>{$('btnRundownDrawer').click();$('btnRundownDrawer').click();});
}
async function outputChecks(){
  await invoke(async()=>{
    await openPreflight();renderPreflight({overall:'blocking',checks:[]});
    window.wasBlocked=$('btnPreflightContinue').disabled;
    renderPreflight({overall:'ready',checks:[]});
    $('btnPreflightContinue').click();
    setQA('displaySel','102');
    outputConfigs=[];S.primaryLiveAudio=false;$('chkPrimaryLiveAudio').checked=false;
    $('chkPrimaryLiveAudio').click();
  });
  const result=await invoke(()=>[wasBlocked,!$('btnPreflightContinue').disabled,$('displaySel').value,S.primaryLiveAudio]);
  verify('preflight blocking + simulated display/audio',result[0]&&result[1]&&result[2]==='102'&&result[3],result);
  await invoke(src=>{
    $('chkPrimaryLiveAudio').click();
    S.studioDirect=false;S.sceneFadeMs=0;
    const item={id:'qa-video',type:'video',name:'Test video',src,visible:true,muted:true};
    currentScene().layers=[item];selectedLayerId=item.id;
    renderScenesUI();setCompositorOpen(true);programState=outputSnapshot(S);
    takeLiveModeScene(currentScene().id);
    renderScenesUI();
  },require('node:url').pathToFileURL(path.join(__dirname,'fixtures/lower-third/opaque-h264.mp4')).href);
  await sleep(210);
  const targets=await invoke(()=>{
    const buttons=['inspVideoTargetProgram','inspVideoTargetBoth','inspVideoPreviewAudio','inspVideoProgramAudio','inspVideoMuted'];
    const outcomes=buttons.map(id=>{const e=$(id),n=qaEvents.length;e.click();return qaEvents.length>n;});
    $('inspVideoMuted').click();$('inspVideoPreviewAudio').click();$('inspVideoProgramAudio').click();
    const count=currentScene().layers.length;$('inspDuplicate').click();const added=currentScene().layers.length;$('inspDelete').click();
    return {outcomes,count,added,end:currentScene().layers.length};
  });
  verify('audio target actions + layer copy and delete',targets.outcomes.every(Boolean)&&targets.count===targets.end&&targets.added===targets.end+1,targets);
  await invoke(()=>setCompositorOpen(false));
}
async function live(){
  await invoke(files=>{
    const scene=id=>({id,name:id.toUpperCase(),layers:[{id:'fill-'+id,type:'image',src:files[0],name:'test',slideList:{mode:'manual',repeat:true,items:files.map((src,i)=>({type:'image',src,name:'Test '+i,seconds:2}))}}]});
    S.studioDirect=false;S.sceneFadeMs=0;S.scenes=[scene('a'),scene('b')];S.activeSceneId='a';selectedLayerId='fill-a';
    contentItems=[];ensureScenes();programState=outputSnapshot(S);normalizeContentWorkflow({items:[]});
    liveModePreferences=PTLIVE.normalizePreferences({triggerMode:'preview',transition:'cut'});
    renderScenesUI();setConferenceLiveMode(true);takeLiveModeScene('a');selectLiveModeClip('a','fill-a',{previewOnly:true});
  },['opaque-static.jpg','alpha-static.png'].map(f=>require('node:url').pathToFileURL(path.join(__dirname,'fixtures/lower-third',f)).href));

  await press('liveModeFollow');
  await invoke(()=>{setQA('followScope','clip');setQA('followAction','jump');setQA('followDuration','1');setQA('followTarget','b');setQA('followLoops','1');});
  await press('followSave liveModeTakeScene');
  await sleep(80);
  const status=await invoke(()=>[selectedLayer().liveFollow,$('followPanic').hidden,$('followPanic').innerText,programState.activeSceneId]);
  verify("explicit target",status[0]?.target==='b'&&!status[1],status);
  await press("followPanic");
  await sleep(1100);
  const after=await invoke(()=>[programState.activeSceneId,$('followPanic').hidden]);
  verify('stop follow',after[0]==='a'&&after[1],after);
  await press("liveModeTakeScene");
  await sleep(1260);
  const played=await invoke(()=>programState.scenes.find(s=>s.id===programState.activeSceneId).layers.map(l=>l.id));
  verify('jump executed',played.includes('fill-b'),played);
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
  for(const test of [operate,outputChecks,live]){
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
  report.summary={version:report.version,distinct:report.exercised.length,additional:report.additional.length,checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length};
  console.log(JSON.stringify(report.summary));write();app.exit(report.summary.failed?1:0);
}).catch(e=>{console.log(e.stack);report.errors.push(String(e));write();app.exit(1);});

