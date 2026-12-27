'use strict';
// Isolated menu, navigation, setup, mapping and Live control regression. Uses its own in-memory
// partition for each scenario. No hardware, clipboard, recording or file export.
const {app,BrowserWindow,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT||path.join(__dirname,'..'));
const target=path.resolve(process.argv[2]||path.join(__dirname,'../artifacts/qa-router'));
fs.mkdirSync(target,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-routing-')));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const report={cases:[],errors:[],unsafe:[],ids:{},checks:[]};
const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
let win,scene;
const invoke=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const write=()=>fs.writeFileSync(path.join(target,'routing.json'),JSON.stringify(report,null,2));
const verify=(name,value,detail)=>{report.checks.push({case:scene?.name,name,ok:!!value,detail});if(!value)console.log('FAIL',scene?.name,name,JSON.stringify(detail));};
for(const key of ['control-status','ctl-on-top','fit-window','show-document-clear-path','live-input-unsubscribe','output-rendered','state'])ipcMain.on(key,()=>{});
const mock=report.mock=[],devices=['videoinput','audioinput','audiooutput'].flatMap(kind=>[1,2].map(index=>({kind,deviceId:kind+index,label:'Synthetic '+kind+index})));
let permission='not-determined';
for(const key of ['open-output','send-to-display','toggle-fullscreen','exit-fullscreen','close-output','set-output-configs'])ipcMain.on(key,(_,p)=>mock.push({key,value:p}));
for(const key of ['open-privacy-settings','live-input-restart','live-input-subscribe','live-input-signal-to-hub'])ipcMain.handle(key,(_,id)=>{mock.push({key,id});return {ok:true};});
ipcMain.handle('live-input-desktop-sources',()=>[{id:'screen:1:0',name:'QA Screen',display_id:'102'}]);
for(const [key,handler] of Object.entries({
  displays:()=>[{id:101,label:"QA Primary",width:1920,height:1080,primary:true,bounds:{x:0,y:0,width:1920,height:1080}},{id:102,label:"QA Secondary",width:1920,height:1080,bounds:{x:1920,y:0,width:1920,height:1080}}],'output-open':()=>false,'output-configs':()=>[], 'network-info':()=>({running:false}),
  'build-info':()=>({version:'test',commit:'workflow',isPackaged:false}),
  'show-document-status':()=>({ok:true,path:''}),'recording-settings':()=>({directory:'',includeAudio:false}),
  'show-storage-status':()=>({ok:true,autosaveEnabled:true,recoveryAvailable:false,currentAvailable:false}),
  'show-storage-save':()=>({ok:true}),'show-storage-load-current':()=>({ok:false}),
  'show-preflight-inspect':(_,payload)=>require(path.join(root,'src/show-storage/preflight.js')).evaluatePreflight(payload.document,{lastSaveOk:payload.lastSaveOk,autosaveWritable:true}),
  'identify-displays':()=>{mock.push({key:'identify'});return 2;},qr:()=>'', 'share-info':()=>({}),'live-input-statuses':()=>[],
  'live-input-configure':()=>({ok:true}),'live-input-devices':(_,request)=>{mock.push({key:'inventory',request,permission});return {devices,permissions:{camera:permission,microphone:permission},permissionRequest:request?{type:request,granted:false}:null};},
  'live-input-permissions':()=>({camera:'denied',microphone:'denied',screen:'denied'})
}))ipcMain.handle(key,handler);
async function start(width,height,locale){
  const name=locale+'-'+width+'x'+height; scene={name,panels:[],clicks:[],dialogs:[]};report.cases.push(scene);
  const part=session.fromPartition('operator-routing-'+name);
  part.setPermissionCheckHandler(()=>false);part.setPermissionRequestHandler((_,__,done)=>done(false));
  part.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}));
  win=new BrowserWindow({width,height,show:false,frame:false,useContentSize:true,webPreferences:{
    preload:path.join(root,'preload.js'),session:part,nodeIntegration:false,offscreen:true,contextIsolation:true,backgroundThrottling:false}});
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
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

const step=async(fn,...args)=>{const result=await invoke(fn,...args);await sleep(90);return result;};
app.whenReady().then(async()=>{
  report.version=require(path.join(root,'package.json')).version;
  report.hash=require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(root)).digest('hex');
  report.root=root;
  await start(1707,980,'en');
  await step(()=>{
    window.confirm=()=>true;window.prompt=()=>null;
    window.qaEvents=[];window.skipped=[];
    for(const kind of ['input','change','click'])document.addEventListener(kind,e=>{
      const t=e.target.closest('button,input,textarea,select,summary');
      if(t?.id)qaEvents.push({id:t.id,kind,trusted:e.isTrusted,shown:!!t.getClientRects().length});
    },true);
    window.act=(...ids)=>{for(const id of ids){
      const el=$(id);if(!el||el.disabled){skipped.push(id);continue;}
      el.click();
    }};
    window.change=(id,value)=>{
      const el=$(id);if(!el||el.disabled){skipped.push(id);return;}
      el.value=value;if(el.value!==String(value)){skipped.push(id+'='+value);return;}
      for(const kind of ['input','change'])el.dispatchEvent(new Event(kind,{bubbles:true}));
    };
    window.pick=kind=>{closeSourceDialog();act('btnAddSource');document.querySelector('[data-source-kind="'+kind+'"]').click();};
    for(const proto of [HTMLMediaElement.prototype,AudioContext.prototype])proto.setSinkId=async()=>{};
    S.studioDirect=false;setCompositorOpen(true);pick('device');
  });
  await step(()=>act('btnCameraPermission'));await step(()=>act('btnCameraSettings','btnMicrophonePermission'));
  await step(()=>act('btnMicrophoneSettings'));
  verify('blocked camera',await invoke(()=>$('btnDeviceAdd').disabled));
  await step(()=>pick('audio'));await step(()=>act('btnAudioPermission'));await step(()=>act('btnAudioSettings'));
  verify('blocked mic',await invoke(()=>$('btnAudioAdd').disabled));
  permission='granted';
  await step(()=>pick('device'));
  await step(()=>{
    for(const [id,value] of Object.entries({sourceVideoDevice:'videoinput2',sourceAudioDevice:'audioinput2',sourceDeviceResolution:'1280x720',sourceDeviceFps:'59.94',sourceQualityProfile:'quality',sourceDeviceCaptureMode:'compatible',sourceDeviceName:'QA input'}))change(id,value);
    act('btnDeviceAdd');
  });
  const device=await invoke(()=>liveInputDefinition(selectedLayer()?.inputId));
  verify('device format',device?.width===1280&&device.height===720&&device.fps===59.94&&device.videoDeviceId==='videoinput2'&&device.audioDeviceId==='audioinput2',device);
  await step(()=>{act('inspLiveAudio');change('inspLiveMonitoring','monitor-only');act('inspLiveRestart','inspLiveChange');});
  verify('replacement picker',await invoke(()=>$('sourceVideoDevice').value==='videoinput2'));
  await step(()=>{act('btnSourceCloseX');pick('audio');});
  await step(()=>{change('sourceAudioInputDevice','audioinput2');change('sourceAudioName','QA mix');act('btnAudioAdd');});
  verify('input mixer',await invoke(()=>selectedLayer()?.type==='audio'&&liveInputDefinition(selectedLayer()?.inputId)?.audioDeviceId==='audioinput2'));
  await step(()=>pick('screen'));await step(()=>act('sourceDesktopAudio','btnDesktopRefresh'));
  await step(()=>{closeSourceDialog();pick('color');change('sourceColorName','QA Color');change('sourceColorValue','#1a2b3c');act('btnColorAdd');});
  verify('color source',await invoke(()=>selectedLayer().color==='#1a2b3c'));
  await step(()=>act('btnAudioRefresh'));await step(()=>{change('audioProgramRoute','primary');change('audioProgramDevice','audiooutput2');change('audioMonitorDevice','audiooutput1');});
  const audio=await invoke(()=>[S.primaryLiveAudio,S.programAudioDeviceId,S.monitorAudioDeviceId]);
  verify('separate routes',audio.join()==='true,audiooutput2,audiooutput1',audio);
  await step(()=>{change('audioProgramRoute','off');act('btnCompositionWorkspace','btnCompositionNew');});
  const name=async text=>step(text=>{change('modalInput',text);act('modalOk');},text);
  await name('QA new');await step(()=>act('btnCompositionRename'));await name('QA renamed');
  verify('rename',await invoke(()=>activeComposition().name==='QA renamed'));
  const n=await invoke(()=>S.compositions.length);
  await step(()=>act('btnCompositionDuplicate'));verify('duplicate',await invoke(()=>S.compositions.length)===n+1);
  await step(()=>act('btnCompositionDelete'));verify('delete',await invoke(()=>S.compositions.length)===n);
  await step(()=>act('btnMappingAdd','btnMappingOutputMode','btnMappingIdentify'));
  await step(()=>{
    if(!$('mappingWarpEnabled').checked)act('mappingWarpEnabled');
    change('mappingWarpMode','mesh');change('mappingMeshColumns',3);change('mappingMeshRows',2);
  });
  const mesh=await invoke(()=>selectedProjectorMapping()?.warp?.mesh);
  verify('mesh',mesh?.columns===3&&mesh?.rows===2,mesh);
  await step(()=>act('btnCompositionApply','btnCompositionClose'));
  await step(()=>{setConferenceLiveMode(true);const select=$('liveModeComposition');const other=[...select.options].find(o=>o.value!==select.value);if(other)change('liveModeComposition',other.value);});
  await step(()=>{setConferenceLiveMode(false);act('btnOpenOut','btnOutputIdentify','btnOutputRouterAdd','btnOutputRouterApply');});
  await step(()=>act('btnOutputStopAll','btnOutputRouterClose'));
  verify('stop all',await invoke(()=>outputConfigs.length>0&&outputConfigs.every(c=>!c.enabled)));
  await step(()=>{act('btnTb','btnIdentify','btnFs','btnCloseOut');act('btnShowFileMenu','btnPreflight');});
  await step(()=>act('btnPreflightIdentify','btnPreflightTestOutputs'));
  await step(()=>{closePreflight();act('btnAddOutput','btnApplyOutputs','btnOutputRouterClose');});
  verify('settings requests mocked',mock.filter(e=>e.key==='open-privacy-settings').length===3);
  verify('restart mocked',mock.some(e=>e.key==='live-input-restart'));
  verify('fullscreen mocked',mock.some(e=>e.key==='toggle-fullscreen'));
  verify('identify mocked',mock.filter(e=>e.key==='identify').length>=3);
  verify('route IPC',mock.some(e=>e.key==='set-output-configs'&&e.value?.length));
  const audit=await invoke(()=>({events:qaEvents,skipped,alerts:qaAlerts}));Object.assign(report,audit);
  report.exercised=[...new Set(report.events.map(e=>e.id))].sort();
  report.shown=[...new Set(report.events.filter(e=>e.shown).map(e=>e.id))].sort();
  verify('console',!report.errors.length,report.errors);
  report.summary={distinct:report.exercised.length,visible:report.shown.length,checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length};
  console.log(report.summary,report.skipped,report.exercised.join(','));write();win.destroy();app.exit(report.summary.failed?1:0);
}).catch(error=>{console.error(error);report.errors.push(String(error));write();app.exit(1);});
