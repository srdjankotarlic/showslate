'use strict';
// Settings, sidebars, lower third and layer inspector regression. Uses its own in-memory
// partition for each scenario. No hardware, clipboard, recording or file export.
const {app,BrowserWindow,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT||path.join(__dirname,'..'));
const target=path.resolve(process.argv[2]||path.join(__dirname,'../artifacts/qa2-rehearsal'));
fs.mkdirSync(target,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-settings-')));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const report={cases:[],errors:[],unsafe:[],ids:{},checks:[]};
const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
let win,scene;
const invoke=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const write=()=>fs.writeFileSync(path.join(target,'settings.json'),JSON.stringify(report,null,2));
const verify=(name,value,detail)=>{report.checks.push({case:scene?.name,name,ok:!!value,detail});if(!value)console.log('FAIL',scene?.name,name,JSON.stringify(detail));};
for(const key of ['control-status','close-output','set-output-configs','ctl-on-top','fit-window','show-document-clear-path','live-input-unsubscribe','output-rendered','state'])ipcMain.on(key,()=>{});
for(const key of ['open-output','send-to-display','toggle-fullscreen','exit-fullscreen'])ipcMain.on(key,()=>report.unsafe.push(key));
for(const [key,handler] of Object.entries({
  displays:()=>[],'output-open':()=>false,'output-configs':()=>[], 'network-info':()=>({running:false}),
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
  const part=session.fromPartition('operator-settings-'+name);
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
async function settings(){
  if(await click('#btnTb')){
    await invoke(()=>{if(!$('chkAdvanced').checked)$('chkAdvanced').click();});
    await key('Escape');
  }
  await click('#btnSettingsDrawer');await sleep(220);
  for(const pane of ['timer','look','record','net','lt']){
    if(!await click('#setupTabs [data-pane="'+pane+'"]'))continue;
    await exercise('#pane-'+pane,pane,pane==='look'?'btnTextClear':pane==='lt'?'btnLtShow btnLtHide':'');
    if(pane==='net'){
      const copied=await invoke(()=>{
        const captured=[];
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>captured.push(value)}});
        showNet({ip:'192.0.2.4',port:42000,token:'TEST',running:true,clients:1});
        for(const action of ['Url','Remote','Backstage','Signal','Api'])$('btnCopy'+action).click();
        return captured;
      });
      verify('copy_to_mock',copied.length===5&&copied[1].endsWith('/remote?t=TEST')&&copied[4].endsWith('/cmd?type=start&t=TEST'),copied);
    }
    if(pane==='timer'){
      const result=await invoke(()=>{
        $('durInput').value='0:47';$('btnSetDur').click();$('btnStart').click();const started=S.running;$('btnReset').click();
        return {started,stopped:!S.running,value:$('durInput').value};
      });
      verify('duration_start_reset',result.started&&result.stopped,result);
    }
  }
  if(await click('#btnLtStudioOpen')){
    await sleep(150);
    await exercise('#ltStudio','lt-editor','btnLtStudioDuplicate btnLtStudioAddDynamic btnLtStudioAddShape',false);
    const state=await invoke(()=>{
      const count=()=>ltCurrentTemplate()?.layers.length;const before=count();$('btnLtStudioUndo').click();const undo=count();
      $('btnLtStudioRedo').click();return {before,undo,redo:count()};
    });
    verify('undo_redo',state.before&&state.before!==state.undo&&state.before===state.redo,state);
    await exercise('#ltStudio','lt-shape','ltLayerCenter ltLayerFull ltLayerReset btnLtStudioAddDynamic');
    await exercise('#ltStudio','lt-text','btnLtStudioPreview btnLtStudioHide');
    await key('Escape');
  }
  await key('Escape');
}
async function sidebars(){
  if(!await invoke(()=>document.body.classList.contains('compositor-open')))await click('#btnCompositor');
  await sleep(200);
  if(await click('#btnMsgDrawer')){
    await sleep(280);
    await click('#btnMsgClear');
    await key('Escape');
  }
  if(await invoke(()=>document.body.classList.contains('compositor-open')))await click('#btnCompositor');
  if(!await invoke(()=>$('msgInput').getClientRects().length))await click('#btnMsgDrawer');
  await sleep(200);
  await exercise('.panel-message','message');
  const msg=await invoke(()=>{
    $('msgInput').value='Čekanje';$('btnMsgSend').click();const p=S.message.text;$('btnMsgClear').click();return [p,S.message.text];
  });
  verify('send_clear',msg[0]==='Čekanje'&&msg[1]==='',msg);
  await key('Escape');
  if(!await invoke(()=>$('btnCueNew').getClientRects().length))await click('#btnRundownDrawer');
  await sleep(200);
  if(await click('#btnCueNew')){
    await exercise('.card-rundown','rundown');
    const cue=await invoke(()=>{
      $('cueName').value='Demo QA';$('cueDur').value='0:51';$('cueLtName').value='Proba ŽŠ';$('btnCueAdd').click();
      const added=cues[0]?.durationMs;$('cueDur').value='1:00';$('btnCueSave').click();return [added,cues[0]?.durationMs];
    });
    verify('cue_add_edit',cue[0]===51000&&cue[1]===60000,cue);
    await click('#btnCueEdit');
  }
  await key('Escape');
}
async function inspect(){
  if(!await invoke(()=>document.body.classList.contains('compositor-open')))await click('#btnCompositor');
  await sleep(200);
  const fixture=f=>require('node:url').pathToFileURL(path.join(__dirname,'fixtures/lower-third',f)).href;
  const types=['text','color','timer','image','video','pdf','lowerThird','capture','audio','window'];
  await invoke((types,files)=>{
    S.studioDirect=false;
    const sc=currentScene();sc.layers=types.map(type=>PTCOMP.normalizeLayer({type,id:'qa-'+type,name:type,src:files[type]||'',text:'Before',x:5,y:5,w:70,h:70}));
    programState=outputSnapshot(S);renderScenesUI();selectLayer('qa-text');
  },types,{image:fixture('alpha-static.png'),video:fixture('opaque-h264.mp4')});
  const buttons={
    text:'inspAlignLeft inspAlignRight inspAlignTop inspAlignBottom inspAlignHCenter inspAlignVCenter inspCenter inspFull inspResetTransform inspResetCrop inspResetAppearance',
    timer:'inspTimerSet inspTimerStart inspTimerReset inspTimerMessageSend inspTimerMessageClear',
    image:'inspResetCrop inspMediaMatchAspect inspImageOneToOne',
    video:'inspVideoTargetPreview inspVideoRestart inspVideoPlay inspVideoPause inspVideoStop inspVideoSetIn inspVideoSetOut inspVideoClearRange',
    pdf:'inspPdfNext inspPdfPrevious',lowerThird:'inspLowerThirdPreview inspLowerThirdHide',
    capture:'inspLiveFitContain inspLiveFitCover'
  };
  for(const type of types){
    const selected=await invoke(type=>{selectLayer('qa-'+type);return selectedLayer()?.type;},type);
    verify('select_'+type,type===selected,selected);
    await exercise(['text','image'].includes(type)?'#inspector':'#inspSourceSection',type,buttons[type]||'');
    if(type==='text'){
      const result=await invoke(()=>{
        $('inspText').value='Тест Ђ';$('inspText').dispatchEvent(new Event('input',{bubbles:true}));
        $('inspRotation').value='12';$('inspRotation').dispatchEvent(new Event('change',{bubbles:true}));
        $('inspOpacity').value=63;$('inspOpacity').dispatchEvent(new Event('input',{bubbles:true}));
        const {rotation,opacity,text}=selectedLayer();
        return {rotation,opacity,text,prior:activeScene(programState).layers.find(l=>l.id==='qa-text')?.text};
      });
      verify('edits_preview_only',result.opacity===.63&&result.rotation===12&&result.text==='Тест Ђ'&&result.prior==='Before',result);
      await invoke(()=>document.activeElement.blur());const x=await invoke(()=>selectedLayer().x);await key('Right');
      verify('nudge',await invoke(x=>selectedLayer().x!==x,x));
      await invoke(()=>$('inspLocked').click());const locked=await invoke(()=>selectedLayer().x);await key('Right');
      verify('locked_nudge',await invoke(x=>selectedLayer().locked&&selectedLayer().x===x,locked));
      await invoke(()=>{$('inspLocked').click();$('inspVisible').click();$('inspVisible').click();});
    }
  }
}
async function shortcuts(){
  await invoke(()=>{document.activeElement.blur();$('btnReset').click();});
  await key('Space');const running=await invoke(()=>S.running);await key('R');
  verify('space_reset',running&&await invoke(()=>!S.running));
  await key('B');const black=await invoke(()=>programState.blackout);await key('B');
  verify('black_return',black&&await invoke(()=>!programState.blackout));
  await key('M');await sleep(340);const focus=await invoke(()=>({id:document.activeElement.id,classes:document.body.className,rect:$('msgInput').getBoundingClientRect().x}));
  verify('message_shortcut',focus.id==='msgInput'&&focus.rect>=0&&focus.rect<1707,focus);
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  await start(1707,980,'en');
  await invoke(()=>{
    window.qaEvents=[];
    for(const kind of ['input','change','click'])document.addEventListener(kind,e=>{
      const t=e.target.closest('button,input,textarea,select,summary');if(t?.id)qaEvents.push({id:t.id,kind,trusted:e.isTrusted});
    },true);
  });
  await settings();await sidebars();await inspect();await shortcuts();
  await sleep(350);
  verify('no_external',!report.unsafe.length,report.unsafe);verify('no_errors',!report.errors.length,report.errors);
  const priorPath=process.env.QA_BASELINE||path.resolve(__dirname,'../artifacts/qa2-rehearsal/verified/audit.json');
  const prior=fs.existsSync(priorPath)?JSON.parse(fs.readFileSync(priorPath,'utf8')).ids:null;
  report.events=await invoke(()=>qaEvents);
  const ids=[...new Set(report.events.map(e=>e.id))].sort();
  report.exercised=ids;report.additional=prior?ids.filter(id=>!prior[id]?.clicked):null;
  report.summary={ids:ids.length,additional:report.additional?.length,previouslyUnseen:prior?ids.filter(id=>!prior[id]?.visible?.length).length:null,
    checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length};
  console.log(JSON.stringify(report.summary));write();app.exit(report.summary.failed?1:0);
}).catch(error=>{report.errors.push(String(error));console.error(error.stack);write();app.exit(1);});

