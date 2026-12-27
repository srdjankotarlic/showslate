'use strict';
// Isolated graphics, template, media and inspector regression. Uses its own in-memory
// partition for each scenario. No hardware, clipboard, recording or file export.
const {app,BrowserWindow,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT||path.join(__dirname,'..'));
const target=path.resolve(process.argv[2]||path.join(__dirname,'../artifacts/qa2-rehearsal'));
fs.mkdirSync(target,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-graphics-')));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const report={cases:[],errors:[],unsafe:[],ids:{},checks:[]};
const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
let win,scene;
const invoke=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const write=()=>fs.writeFileSync(path.join(target,'graphics.json'),JSON.stringify(report,null,2));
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
  const part=session.fromPartition('operator-graphics-'+name);
  part.protocol.handle('media',()=>new Response(png,{headers:{'Content-Type':'image/png'}}));part.setPermissionCheckHandler(()=>false);part.setPermissionRequestHandler((_,__,done)=>done(false));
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

const png=fs.readFileSync(path.join(__dirname,'fixtures/lower-third/alpha-static.png'));
const source='data:image/png;base64,'+png.toString('base64');
let exported;
report.io=[];
ipcMain.handle('lt-package-export',(_,payload)=>{exported=payload.template;return {ok:true,assets:2};});
ipcMain.handle('lt-package-import',()=>({ok:true,template:{...exported,id:'import-copy'},assets:2}));
ipcMain.handle('media-import-file',(_,p)=>{
  report.io.push(p.name);
  return {ok:true,src:'media://mock.png',mime:'image/png',bytes:png.length,portable:true,storage:'mock'};
});
const set=(id,v)=>invoke((id,v)=>qaSet(id,v),id,v);
async function promptText(id,v){await press(id);await set('modalInput',v);await press('modalOk');}
async function graphics(){
  await press('btnSettingsDrawer');await sleep(220);
  await invoke(()=>document.querySelector('#setupTabs [data-pane=look]').click());
  await press('btnLogo');
  verify('logo loaded',await invoke(()=>S.logo?.startsWith('media://')));
  await press('btnLogoClear');
  verify('logo clear',await invoke(()=>!S.logo));
  await invoke(()=>document.querySelector('#setupTabs [data-pane=lt]').click());
  await press('btnLtFromCue btnLtGraphic',false);
  verify('graphic loaded',await invoke(()=>S.lowerThird.graphic?.startsWith('media://')));
  await press('btnLtGraphicClear');
  verify('graphic clear',await invoke(()=>!S.lowerThird.graphic));
  const n=await invoke(()=>ltPresets.length);
  await set('ltName','Proba ŠĐ');await promptText('btnLtSavePreset','QA preset');
  await invoke(()=>qaSet('ltPresetSel',$('ltPresetSel').options[$('ltPresetSel').length-1].value));
  verify('preset restore',await invoke(n=>ltPresets.length===n+1&&S.lowerThird.name==='Proba ŠĐ',n));
  await press('btnLtDeletePreset');verify('delete preset',await invoke(n=>ltPresets.length===n,n));
  await press('btnLtStudioOpen');await sleep(150);
  await promptText('btnLtStudioNew','Test live');await promptText('btnLtStudioRename','Final title');
  await promptText('btnLtStudioAddStatic','ПОЗДРАВ');
  verify('template + text',await invoke(()=>ltCurrentTemplate()?.name==='Final title'&&ltSelectedLayer()?.text==='ПОЗДРАВ'));
  await press('btnLtStudioAddLogo btnLtStudioAddMedia ltLayerFitMedia');
  verify('media + logo',await invoke(()=>['logo','media'].every(type=>ltCurrentTemplate().layers.some(l=>l.type===type))));
  await invoke(()=>{for(const phase of ['Intro','Hold','Outro']){
    qaSet('ltAnim'+phase+'Mode','media');qaSet('ltAnim'+phase+'Asset',ltSelectedLayer().id);
  }});
  const links=()=>invoke(()=>{const t=ltCurrentTemplate();return Object.values(t.phases).map(phase=>({id:phase.mediaLayerId,bound:t.layers.some(l=>l.id===phase.mediaLayerId)}));});
  const orig=await links();verify('phase links',orig.every(p=>p.bound),orig);
  await press('btnLtStudioSave btnLtPreviewSequence btnLtStudioPreview btnLtStudioTake btnLtStudioHide btnLtStudioExport btnLtStudioImport');
  verify('exported',!!exported);verify('template imported',await invoke(()=>ltCurrentTemplate().id==='import-copy'&&!ltStudioState.dirty));
  const orig2=await links();verify('import links',orig2.every(p=>p.bound),orig2);await press('btnLtStudioDuplicate');const dup=await links();console.log('DUP',await invoke(()=>[ltCurrentTemplate().id,ltCurrentTemplate().name,ltCustomTemplates().map(t=>t.name)]));
  verify('duplicate links',dup.length===3&&dup.every(p=>p.bound),dup);
  await press('btnLtStudioSave');verify('duplicate saved',await invoke(()=>!ltStudioState.dirty&&PTLT.validateLowerThirdTemplate(ltCurrentTemplate()).ok));const deleted=await invoke(()=>ltCurrentTemplate().id);await press('btnLtStudioDelete');verify('delete copy',await invoke(id=>!ltCustomTemplates().some(t=>t.id===id),deleted));
  await press('btnLtStudioClose');await invoke(()=>closeDrawers());
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  report.version=require(path.join(root,'package.json')).version;
  report.hash=!root.endsWith('.asar')?null:require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(root)).digest('hex');
  await start(1707,980,'en');
  await invoke(src=>{
    window.confirm=()=>true;window.prompt=()=>null;window.qaEvents=[];
    window.qaSet=(id,v)=>{const t=$(id);t.value=v;for(const k of ['input','change'])t.dispatchEvent(new Event(k,{bubbles:true}));};
    window.qaPng=src;
    for(const kind of ['input','change','click'])document.addEventListener(kind,e=>{
      const t=e.target.closest('button,input,textarea,select,summary');if(t?.id)qaEvents.push({id:t.id,kind,trusted:e.isTrusted});
      if(kind==='click'&&t?.type==='file'){
        e.preventDefault();
        const dt=new DataTransfer();const file=new File([Uint8Array.from(atob(src.split(',')[1]),c=>c.charCodeAt(0))],t.id+'.png',{type:'image/png'});
        dt.items.add(file);t.files=dt.files;t.dispatchEvent(new Event('change',{bubbles:true}));
      }
    },true);
  },source);
  const tests=[graphics];if(typeof inspectors==='function')tests.push(inspectors);
  for(const task of tests){
    console.log(task.name);
    await task();report.events=await invoke(()=>qaEvents);write();
  }
  verify('safe',!report.unsafe.length,report.unsafe);verify('no errors',!report.errors.length,report.errors);
  report.exercised=[...new Set(report.events.map(e=>e.id))].sort();
  const priorPath=path.join(target,'../operator-extra/Zbirni spisak komandi.csv');
  const prior=fs.existsSync(priorPath)?fs.readFileSync(priorPath,'utf8').split(/\r?\n/).filter(l=>l.includes(';"Da";')).map(l=>l.split(';')[0].replaceAll('"','')):[];
  report.additional=report.exercised.filter(id=>!prior.includes(id));
  report.summary={version:report.version,distinct:report.exercised.length,additional:report.additional.length,checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length};
  console.log(JSON.stringify(report.summary));write();app.exit(report.summary.failed?1:0);
}).catch(e=>{console.log(e.stack);report.errors.push(String(e));write();app.exit(1);});



async function inspectors(){
  if(!await invoke(()=>document.body.classList.contains('compositor-open')))await press('btnCompositor');
  await invoke(()=>{
    S.studioDirect=false;
    currentScene().layers=['text','color','image','timer','lowerThird'].map(type=>PTCOMP.normalizeLayer({type,id:'qa-'+type,name:type,text:'Title',src:type==='image'?'media://mock.png':'',sourceWidth:640,sourceHeight:360}));
    programState=outputSnapshot(S);renderScenesUI();selectLayer('qa-text');
    if(!$('inspShadowEnabled').checked)$('inspShadowEnabled').click();
    qaSet('inspShadowColor','#040818');qaSet('inspShadowBlur',5);qaSet('inspShadowX',7);qaSet('inspShadowY',9);
  });
  verify('shadow',await invoke(()=>{const l=selectedLayer();return l.shadowEnabled&&l.shadowX===7&&l.shadowY===9&&l.shadowBlur===5;}));
  await invoke(()=>{selectLayer('qa-color');qaSet('inspColorFillType','linear');qaSet('inspGradientAngle',121);qaSet('inspSourceColor2','#ffffff');});
  verify('linear',await invoke(()=>selectedLayer().gradientAngle===121&&selectedLayer().color2==='#ffffff'));
  await invoke(()=>{qaSet('inspColorFillType','radial');qaSet('inspGradientCenterX',26);qaSet('inspGradientCenterY',78);});
  verify('radial',await invoke(()=>selectedLayer().gradientCenterX===26&&selectedLayer().gradientCenterY===78));
  await invoke(()=>selectLayer('qa-image'));
  await press('inspImageOneToOne inspMediaMatchAspect inspMediaReplace');
  await sleep(130);
  await invoke(()=>selectLayer('qa-timer'));
  await invoke(()=>{ inspTimerMessage.focus();qaSet('inspTimerMessage','Studio'); });
  await invoke(()=>{ inspTimerMessageFlash.focus();if(!inspTimerMessageFlash.checked)inspTimerMessageFlash.click(); });await sleep(320);await press('inspTimerMessageSend');
  const m=await invoke(()=>S.message);verify('timer message',m.text==='Studio'&&m.flash,m);
  await press('inspTimerMessageClear');verify('clear draft',await invoke(()=>!S.message.text&&!S.message.flash&&!$('inspTimerMessage').value&&!$('inspTimerMessageFlash').checked));
  await invoke(()=>selectLayer('qa-lowerThird'));await press('inspLowerThirdTake inspLowerThirdStudio btnLtStudioClose');
  await press('studioSequence slideAdd');await sleep(180);
  await press('slideFolder');await sleep(180);
  await invoke(()=>{if($('slideRepeat').checked)$('slideRepeat').click();qaSet('slideTransition','fade');qaSet('slideTransitionMs','350');});
  await press('slideHide slideSave');
  verify('fade hide',await invoke(()=>selectedLayer()?.slideList?.transitionMs===350&&selectedLayer()?.slideList?.hideAtEnd===true));
  await invoke(()=>{setCompositorOpen(false);applyCompactMode(true);});
  await sleep(160);
  if(await invoke(()=>$('msgInputC').getClientRects().length>0)){
    await set('msgInputC','Studio B');await press('btnMsgSendC');verify('compact message',await invoke(()=>S.message.text==='Studio B'));
  }
}


