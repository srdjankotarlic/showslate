'use strict';
// End-to-end desktop workflow and command inventory. Uses its own in-memory
// partition for each scenario. No hardware, clipboard, recording or file export.
const {app,BrowserWindow,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT||path.join(__dirname,'..'));
const target=path.resolve(process.argv[2]||path.join(__dirname,'../artifacts/qa2-rehearsal'));
fs.mkdirSync(target,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-workflow-')));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const report={cases:[],errors:[],unsafe:[],ids:{},checks:[]};
const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
let win,scene;
const invoke=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const write=()=>fs.writeFileSync(path.join(target,'audit.json'),JSON.stringify(report,null,2));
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
  const part=session.fromPartition('operator-'+name);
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
async function scan(name,scope='body',photo=false){
  await sleep(85);
  const panel=await invoke((name,scope)=>{
    const root=document.querySelector(scope);
    const controls=[],all=[];
    const nodes=[...(root?.querySelectorAll('button,select,input,textarea,[role=button],summary,a[href]')||[])];
    const measure=el=>{
      const r=el.getBoundingClientRect(),s=getComputedStyle(el);
      if(el.id)all.push([el.id,el.tagName,el.type]);
      if(el.closest('[aria-hidden=true]')||!r.width||!r.height||!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return;
      const label=String(el.innerText||el.getAttribute('aria-label')||el.title||'').trim().slice(0,90);
      const hit=document.elementFromPoint(r.x+r.width*.5,r.y+r.height*.5);
      const points=[[.5,.5],[.1,.1],[.9,.9],[.5,.15],[.5,.85]];
      const reach=points.some(([x,y])=>el.contains(document.elementFromPoint(r.x+r.width*x,r.y+r.height*y)));
      const outside=r.left<-.5||r.top<-.5||r.right>innerWidth+.5||r.bottom>innerHeight+.5;
      const clipping=el.tagName==='BUTTON'&&(el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1);
      const nameMissing=el.tagName==='BUTTON'&&!label;
      let scroll=false;
      for(let p=el.parentElement;p&&p!==document.body;p=p.parentElement){
        const style=getComputedStyle(p);
        if((['scroll','auto'].includes(style.overflowY)&&p.scrollHeight>p.clientHeight+1)||(['scroll','auto'].includes(style.overflowX)&&p.scrollWidth>p.clientWidth+1))scroll=true;
      }
      controls.push({id:qaId(el),kind:el.tagName,label,box:[r.x,r.y,r.width,r.height].map(Math.round),outside,scroll,reach,hit:qaId(hit),
        disabled:el.disabled||false,clip:clipping,extra:[el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight],nameMissing});
    };
    nodes.forEach(measure);
    return {name,scope,controls,all,overflow:[document.documentElement.scrollWidth-innerWidth,document.documentElement.scrollHeight-innerHeight],
      classes:document.body.className,focus:qaId(document.activeElement),focusInside:root?.contains(document.activeElement),visible:!!root?.getBoundingClientRect().width};
  },name,scope);
  for(const [id,tag,type] of panel.all){
    const entry=report.ids[id]||={tag,type,visible:[],hit:false,clicked:false};
    if(panel.controls.some(c=>c.id===id)){if(!entry.visible.includes(name))entry.visible.push(name);}
    if(panel.controls.some(c=>c.id===id&&c.reach))entry.hit=true;
  }
  delete panel.all;
  scene.panels.push(panel);
  const blocked=panel.controls.filter(c=>!c.disabled&&!c.reach&&!c.scroll).map(c=>c.id);
  const clipped=panel.controls.filter(c=>c.clip).map(c=>c.id);
  console.log('SCAN',scene.name,name,panel.controls.length,'blocked',blocked.join(','),'clipped',clipped.join(','),'focus',panel.focus);
  verify('PAGE_'+name,panel.overflow.every(v=>v<=1)&&panel.visible,panel.overflow);
  if(photo&&panel.visible)try{win.webContents.invalidate();await sleep(65);fs.writeFileSync(path.join(target,scene.name+'-'+name+'.png'),(await win.webContents.capturePage()).toPNG());}catch(error){console.log('Capture not ready',name,error.message);}
  write();return panel;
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
async function dialog(name,trigger,scope,close,photo=false){
  if(!await click(trigger))return;
  const panel=await scan(name,scope,photo);
  await key('Escape');
  const state=await invoke(scope=>{
    const root=document.querySelector(scope);
    return {dismissed:!root?.getBoundingClientRect().width||root.getAttribute('aria-hidden')==='true'||!root.checkVisibility({checkOpacity:true}),focus:qaId(document.activeElement),last:keyEvents.at(-1),selected:selectedLayerId};
  },scope);
  scene.dialogs.push({name,trigger,scope,opened:panel.visible,initialFocus:panel.focus,focusInside:panel.focusInside,...state});
  verify('ESC_'+name,state.dismissed&&state.last==='Escape',state);
  if(!state.dismissed&&close)await click(close);
}
async function run(w,h,lang){
  await start(w,h,lang);
  const photo=w===900||lang==='sr';
  await scan('first','body',true);
  await dialog('menu','#btnShowFileMenu','#showFileMenu','#btnShowFileMenu',photo);
  await dialog('more','#btnTb','#tbMenu','#btnTb',photo);
  await dialog('source','#btnAddSource','#sourceOverlay','#btnSourceClose',photo);
  await dialog('slides','#studioSequence','#slideEditor','#slideCancel',photo);
  await dialog('outputs','#btnOpenOut','#outputRouterOverlay','#btnOutputRouterClose',photo);
  await dialog('mapping','#btnCompositionWorkspace','#compositionWorkspace','#btnCompositionClose',photo);
  if(await click('#btnAddSource')){
    if(await click('[data-source-kind="color"]')){
      await scan('new-color','#sourceOverlay',photo);
      await click('#btnColorAdd');
    }
  }
  await scan('layer','body',photo);
  await click('#btnConferenceLive');
  await scan('live','body',true);
  await dialog('follow','#liveModeFollow','#followEditor','#followCancel',photo);
  await dialog('slideshow-live','#deckSequence','#slideEditor','#slideCancel',photo);
  if(await click('#liveModeTakeClip')){
    const onAir=await invoke(()=>activeScene(programState)?.layers.some(l=>l.type==='color'&&l.visible!==false));verify('TAKE_CLIP',onAir);
    await click('#liveModeBlack');const black=await invoke(()=>programState?.blackout);
    await click('#liveModeBlack');verify('BLACK_RETURN',black&&await invoke(()=>!programState.blackout));
  }
  await click('#btnConferenceLive');
  if(typeof extra==='function')await extra(w,h,lang,photo);
  reviewLayout(scene);
  await invoke(()=>{showAutosaveReady=false;clearTimeout(showAutosaveTimer);clearScheduledLowerThirdAuto();});
  write();win.destroy();
}
function reviewLayout(row) {
  const get=(panel,id)=>row.panels.find(t=>t.name===panel)?.controls.find(c=>c.id===id);
  const more=['btnFs','btnCloseOut'].map(id=>get('more',id));
  const commands=[get('first','btnReport'),get('cue','btnCueAdd'),get('cue-edit','btnCueSave'),...more];
  verify('CONTROL_LABELS_FIT',commands.every(c=>c?.reach&&!c.clip),commands.map(c=>[c?.id,c?.box,c?.extra]));
  verify('FULL_MENU_HIT_AREA',more.every(c=>c?.box[2]>=160),more.map(c=>c?.box[2]));
  const exitFocus=row.dialogs.filter(d=>!d.focusInside||d.focus!==(['wizard','preflight'].includes(d.name)?'btnShowFileMenu':d.trigger.slice(1)));
  verify('DIALOG_FOCUS_IN_OUT',row.dialogs.length>=12&&!exitFocus.length,exitFocus);
  const important=['liveModeTakeScene','liveModeBlack','liveModeFollow','deckSequence','liveModeTakeClip','liveModeHideClip'];
  const missing=important.filter(id=>{const c=get('live',id);return !c||c.clip||c.outside||!c.reach;});
  verify('LIVE_CONTROLS_VISIBLE',!missing.length,missing);
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const cases=[[900,600,'sr'],[900,600,'en'],[1280,800,'sr'],[1280,800,'en'],[1707,980,'sr'],[1707,980,'en']];
  for(const [w,h,lang] of cases.slice(0,Number(process.env.QA_CASES)||cases.length))await run(w,h,lang);
  verify('NO_EXTERNAL_IO',!report.unsafe.length,report.unsafe);
  verify('NO_CONSOLE_ERRORS',!report.errors.length,report.errors);
  const ids=Object.values(report.ids);
  report.summary={cases:report.cases.length,ids:ids.length,visible:ids.filter(i=>i.visible.length).length,reachable:ids.filter(i=>i.hit).length,clicked:ids.filter(i=>i.clicked).length,
    checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length};
  console.log(JSON.stringify(report.summary));write();app.exit(report.summary.failed?1:0);
}).catch(error=>{report.errors.push(String(error));console.error(error.stack);write();app.exit(1);});



async function extra(w,h,lang,photo){
  if(await click('#btnShowFileMenu'))await dialog('wizard','#btnNewShow','#newShowOverlay','#btnWizardCancel',photo);
  if(await click('#btnShowFileMenu'))await dialog('preflight','#btnPreflight','#preflightOverlay','#btnPreflightContinue',photo);
  if(!await invoke(()=>$('btnCueNew').getBoundingClientRect().width>0))await click('#btnRundownDrawer');
  await click('#btnReport');verify('EMPTY_REPORT_MESSAGE',await invoke(()=>qaAlerts.length>0));
  await click('#btnSidebarSlides');await scan('scenes','#sidebarSlidesPane',photo);
  if(await click('#btnSceneLibraryNew')){
    await scan('name','#modalOverlay',photo);
    const size=await invoke(()=>S.scenes.length);
    await key('Escape');
    verify('CANCEL_NAMING',await invoke(size=>!$('modalOverlay').classList.contains('open')&&S.scenes.length===size,size));
    if(await click('#btnSceneLibraryNew')){
      await invoke(()=>{$('modalInput').value='Sala ČŠĐ 02';});await key('Enter');
      verify('ADD_SCENE',await invoke(()=>currentScene()?.name==='Sala ČŠĐ 02'));
      await click('#btnSceneLibraryDuplicate');
      verify('DUPLICATE_SCENE',await invoke(size=>S.scenes.length===size+2,size));
    }
  }
  await click('#btnSidebarRundown');
  if(await click('#btnCueNew')){
    const panel=await scan('cue','#cueEditor',photo);
    verify('CUE_NAME_FOCUSED',panel.focus==='cueName',panel.focus);
    await key('B');await key('N');
    verify('EDITING_IGNORES_SHORTCUTS',await invoke(()=>!programState.blackout&&!S.running&&currentCue===-1));
    await invoke(()=>{$('cueName').value='Čekanje 1';$('cueDur').value='0:17';});
    if(await click('#btnCueAdd')){
      verify('ADD_CUE',await invoke(()=>cues.length===1&&cues[0].durationMs===17000));
      await scan('cue-edit','#cueEditor',photo);
      await click('#btnCueEdit');
      await click('#btnGo');
      verify('GO_CUE',await invoke(()=>currentCue===0));
      await dialog('report','#btnReport','#reportOverlay','#btnReportClose',photo);
    }
  }
  if(await click('#btnSettingsDrawer')){
    await sleep(180);
    for(const pane of ['timer','look','lt','record','net']){
      if(!await click('#setupTabs [data-pane="'+pane+'"]'))continue;
      await scan('settings-'+pane,'#setupWrap',photo);
      if(pane==='timer'){
        await click('#btnReset');
        verify('RESET',await invoke(()=>!S.running));
        await click('#btnStart');verify('START',await invoke(()=>S.running));
        await click('#btnStart');verify('PAUSE',await invoke(()=>!S.running));
      }
      if(pane==='lt')await dialog('lt-studio','#btnLtStudioOpen','#ltStudio','#btnLtStudioClose',photo);
    }
    await key('Escape');
    const drawer=await invoke(()=>({open:document.body.classList.contains('dr-setup'),focused:qaId(document.activeElement)}));
    verify('SETTINGS_ESCAPE',!drawer.open,drawer);
    if(drawer.open)await click('#btnSetupClose',false);
  }
}



