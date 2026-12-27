'use strict';
// Installed renderer in hidden isolated profiles with mocked IO. Recording stops at the prepare stub.
const {app,BrowserWindow,ipcMain,session}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.env.SHOWSLATE_TEST_APP_ROOT||path.join(__dirname,'..'));
const target=path.resolve(process.argv[2]||path.join(__dirname,'../artifacts/qa2-files'));
fs.mkdirSync(target,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ShowSlate-file-')));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const report={cases:[],errors:[],unsafe:[],ids:{},checks:[]};
const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
let win,scene;
const invoke=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const write=()=>fs.writeFileSync(path.join(target,'file.json'),JSON.stringify(report,null,2));
const verify=(name,value,detail)=>{report.checks.push({case:scene?.name,name,ok:!!value,detail});if(!value)console.log('FAIL',scene?.name,name,JSON.stringify(detail));};
for(const key of ['control-status','close-output','set-output-configs','ctl-on-top','fit-window','show-document-clear-path','live-input-unsubscribe','output-rendered','state'])ipcMain.on(key,()=>{});
for(const key of ['open-output','send-to-display','toggle-fullscreen','exit-fullscreen'])ipcMain.on(key,()=>report.unsafe.push(key));
for(const [key,handler] of Object.entries({
  displays:()=>[{id:101,label:"QA Primary",width:1920,height:1080,primary:true,bounds:{x:0,y:0,width:1920,height:1080}},{id:102,label:"QA Secondary",width:1920,height:1080,bounds:{x:1920,y:0,width:1920,height:1080}}],'output-open':()=>false,'output-configs':()=>[], 'network-info':()=>({running:false}),
  'build-info':()=>({version:'test',commit:'workflow',isPackaged:false}),
  'show-document-status':()=>({ok:true,path:''}),'recording-settings':()=>({ok:true,settings:memory.settings,lastPath:'Q:/mock/last.webm'}),
  'show-storage-status':()=>({ok:true,autosaveEnabled:true,recoveryAvailable:!!memory.recovery,hasLastSaved:true,currentAvailable:false}),
  'show-storage-save':()=>({ok:true}),'show-storage-load-current':()=>({ok:false}),
  'show-preflight-inspect':(_,payload)=>require(path.join(root,'src/show-storage/preflight.js')).evaluatePreflight(payload.document,{lastSaveOk:payload.lastSaveOk,autosaveWritable:true}),
  'identify-displays':()=>{io.push('identify');return 2;},qr:()=>'', 'share-info':()=>({}),'live-input-statuses':()=>[],
  'live-input-configure':()=>({ok:true}),'live-input-devices':()=>({cameras:[],microphones:[]}),
  'live-input-permissions':()=>({camera:'denied',microphone:'denied',screen:'denied'})
}))ipcMain.handle(key,handler);
async function start(width,height,locale){
  const name=locale+'-'+width+'x'+height; scene={name,panels:[],clicks:[],dialogs:[]};report.cases.push(scene);
  const part=session.fromPartition('operator-file-'+name+report.cases.length);
  part.setPermissionCheckHandler(()=>false);part.setPermissionRequestHandler((_,__,done)=>done(false));
  part.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*','ws://*/*','wss://*/*']},(_,done)=>done({cancel:true}));
  part.on('will-download',e=>{e.preventDefault();report.unsafe.push('download');});
  win=new BrowserWindow({width,height,show:false,frame:false,useContentSize:true,webPreferences:{
    preload:path.join(root,'preload.js'),session:part,nodeIntegration:false,offscreen:true,contextIsolation:true,backgroundThrottling:false}});
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message',e=>{if(e.level==='error'&&e.message.includes('SHOWSLATE_RECORDING_START_FAILED')&&e.message.includes('QA blocked'))return;
    if(e.level==='error')report.errors.push({name,message:e.message.slice(0,240)});});
  await win.loadFile(path.join(root,'controller.html'));
  for(let i=0;i<100&&!await invoke(()=>showAutosaveReady||$('showRecoveryOverlay').classList.contains('open'));i++)await sleep(50);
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
    return [innerWidth,innerHeight,document.documentElement.lang,showAutosaveReady||$('showRecoveryOverlay').classList.contains('open')];
  },locale);
  verify('INIT',init[0]===width&&init[1]===height&&init[2]===locale&&init[3]&&!win.isVisible()&&win.webContents.isAudioMuted(),init);
  await sleep(180);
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
const io=report.io=[], memory={settings:{directory:'Q:/mock',includeAudio:false}};
for(const [channel,fn] of Object.entries({
 'show-storage-recover':choice=>({ok:true,source:choice,document:choice==='discard'?null:memory.show}),
 'show-folder-import':()=>({ok:false,canceled:true}),
 'media-import-file':p=>({ok:true,src:memory.logo,mime:'image/png',originalName:p.name,bytes:p.size}),
 'lt-package-export':p=>{memory.template=p.template;return {ok:true,assets:0};},
 'lt-package-import':()=>({ok:true,template:{...memory.template,id:'qa-import'},assets:0}),
 'recording-save-settings':p=>({ok:true,settings:memory.settings=p.settings}),
 'recording-choose-directory':()=>({ok:true,settings:{...memory.settings,directory:'Q:/new'}}),
 'recording-open-directory':()=>({ok:true}),
 'recording-reveal-last':()=>({ok:true}),
 'recording-prepare':()=>({ok:false,error:'QA blocked'})
}))ipcMain.handle(channel,(_,p)=>{io.push(channel==='show-storage-recover'?channel+' '+p:channel);return fn(p);});
async function setup(){
  memory.logo=await invoke(()=>{
    window.confirm=()=>true;window.prompt=()=>null;
    window.qaEvents=[];window.setQA=(id,v)=>{const e=$(id);e.value=v;for(const k of ['input','change'])e.dispatchEvent(new Event(k,{bubbles:true}));};
    for(const kind of ['input','change','click'])document.addEventListener(kind,e=>{
      const t=e.target.closest('button,input,textarea,select,summary');if(t?.id)qaEvents.push({id:t.id,kind,trusted:e.isTrusted});
    },true);
    window.qaFiles=[];window.qaCapture=0;
    Object.defineProperty(navigator,'mediaDevices',{value:{enumerateDevices:async()=>[],getUserMedia:async()=>{qaCapture++;throw Error('Forbidden capture');}}});
    const blobs=new Map(),create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=b=>{const url=create(b);blobs.set(url,b);return url;};
    HTMLAnchorElement.prototype.click=async function(){
      const csv=this.href.startsWith('data:')?decodeURIComponent(this.href.split(',')[1]):await blobs.get(this.href).text();
      qaFiles.push({name:this.download,csv});
    };
    const canvas=document.createElement('canvas');canvas.width=canvas.height=2;const png=canvas.toDataURL();
    const native=HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click=function(){
      if(this.type!=='file')return native.call(this);
      const csv=this.id==='cueFile'?'name,duration,note\n"QA, čć",02:30,"A ""quote"""\nInvalid,row':'Opening,10:00,First\nClosing,15:00,Last';
      const file=/rundown|cueFile/i.test(this.id)?new File([csv],'qa.csv',{type:'text/csv'}):new File([Uint8Array.from(atob(png.split(',')[1]),c=>c.charCodeAt(0))],'qa.png',{type:'image/png'});
      Object.defineProperty(this,'files',{configurable:true,value:[file]});this.dispatchEvent(new Event('change',{bubbles:true}));
    };
    return png;
  });
}
async function pane(name){await invoke(n=>document.querySelector('#setupTabs [data-pane='+n+']').click(),name); await sleep(70);}
async function recording(){
  await press('btnSettingsDrawer');await pane('record');
  await invoke(()=>setQA('recordingFilePrefix','Test session'));
  await press('recordingDirectory btnRecordingBrowse btnRecordingOpenFolder btnRecordingReveal');await sleep(260);
  verify('folder and edited name saved together',memory.settings.directory==='Q:/new'&&memory.settings.filePrefix==='Test session',memory.settings);
  verify('open and reveal mocked',io.includes('recording-open-directory')&&io.includes('recording-reveal-last'));
  for(const id of ['btnRecordingStart','btnRecordProgram']){
    await press(id);await sleep(90);
    verify(id+' rejects failed prepare and releases controls',await invoke(()=>$('recordingStatusText').textContent.includes('QA blocked')&&!$('btnRecordingStart').disabled&&$('btnRecordProgram').getAttribute('aria-pressed')==='false'&&!qaCapture));
  }
  verify('both stop before capture',io.filter(e=>e==='recording-prepare').length===2);
  await pane('look');await press('btnLogo');verify('logo loaded',await invoke(()=>S.logo.startsWith('data:image')));
  await press('btnLogoClear');verify('logo cleared',await invoke(()=>!S.logo));
  await pane('lt');
  await press('btnLtGraphic');verify('graphic loaded',await invoke(()=>S.lowerThird.graphic.startsWith('data:image')));
  await press('btnLtGraphicClear');verify('graphic cleared',await invoke(()=>!S.lowerThird.graphic));
  await press('btnLtSavePreset');await invoke(()=>setQA('modalInput','Test preset'));await press('modalOk');
  await invoke(()=>setQA('ltPresetSel',$('ltPresetSel').options[$('ltPresetSel').options.length-1].value));
  verify('preset saved',await invoke(()=>ltPresets.at(-1)?.label==='Test preset'));
  await press('btnLtDeletePreset');verify('preset deleted',await invoke(()=>!ltPresets.length));
  await press('btnLtStudioOpen');await sleep(150);await press('btnLtStudioNew modalOk btnLtStudioRename');await invoke(()=>setQA('modalInput','QA Template'));
  await press('modalOk btnLtStudioAddStatic btnLtStudioSave btnLtStudioExport btnLtStudioImport');await sleep(90);
  verify('template exported and fresh ID imported',memory.template?.name==='QA Template'&&await invoke(()=>ltCurrentTemplate()?.id==='qa-import'));
  await press('btnLtStudioDelete btnLtStudioAddMedia btnLtStudioAddLogo');await sleep(150);
  verify('media and logo added',await invoke(n=>ltCurrentTemplate().layers.length===n+2,memory.template?.layers.length));
  await press('btnLtStudioSave btnLtStudioClose');await sleep(130);
  await invoke(()=>closeDrawers());
}
async function wizard(){
  await press('btnShowFileMenu btnNewShow');await sleep(100);await invoke(()=>setQA('wizardShowName','QA Show'));
  await press('btnWizardNext btnWizardShowFolder btnWizardRundownFile');await sleep(100);
  verify('file read after cancelling folder',io.includes('show-folder-import')&&await invoke(()=>$('wizardRundownText').value.includes('Opening')));
  await press('btnWizardNext');await invoke(()=>setQA('wizardDisplay','102'));
  await press('btnWizardNext btnWizardLogo');await sleep(80);
  verify('wizard logo',await invoke(()=>wizardLogo.startsWith('data:image')));
  await press('btnWizardLogoClear btnWizardNext btnWizardNext btnWizardIdentify btnWizardCheck');
  verify('check result',await invoke(()=>$('wizardTestResult').matches('.good,.bad')&&!wizardLogo));
  await press('btnWizardNext btnWizardFinish');await sleep(200);
  memory.show=await invoke(()=>collectShowDocument());
  verify('show created',memory.show.show.name==='QA Show'&&memory.show.show.rundown.length===2&&memory.show.show.rundown[1].durationMs===900000);
  await press('btnPreflightIdentify');verify('identification mock',io.filter(x=>x==='identify').length===2);
  const blocked=await invoke(()=>$('btnPreflightContinue').disabled);
  await press(blocked?'btnPreflightClose':'btnPreflightContinue');
}
async function reports(){
  await press('btnCueImport');await sleep(130);
  verify('CSV escaped title and note, invalid time skipped',await invoke(()=>cues.length===3&&cues[2].name==='QA, čć'&&cues[2].note==='A "quote"'&&cues[2].durationMs===150000));
  await press('btnCueExport btnReport btnReportExport btnReportClose btnReport btnReportCloseX');
  const files=report.files=await invoke(()=>qaFiles);
  verify('CSV rundown round trip',await invoke(()=>qaFiles.length===2&&parseRundownCSV(qaFiles[0].csv)[2]?.name==='QA, čć'));
  verify('report export and closure',files[1]?.name==='QA-Show-report.csv'&&files[1].csv.includes('QA, čć')&&await invoke(()=>!$('reportOverlay').classList.contains('open')));
}
async function recovery(){
  memory.recovery=true;
  for(const [id,choice] of [['Recover','recover'],['LastSaved','last-saved'],['Discard','discard']]){
    win.destroy();await start(1280,800,'en');await setup();
    verify('awaiting recovery '+choice,await invoke(()=>!showAutosaveReady&&$('showRecoveryOverlay').classList.contains('open')));
    await press('btnRecovery'+id);await sleep(100);
    const r=await invoke(()=>[showAutosaveReady,$('showRecoveryOverlay').classList.contains('open'),collectShowDocument().show.name,cues.length]);
    verify('recovery '+choice,io.includes('show-storage-recover '+choice)&&r[0]&&!r[1]&&(id==='Discard'?r[2]!=='QA Show':r[2]==='QA Show'&&r[3]===2),r);
    report.events.push(...await invoke(()=>qaEvents));
  }
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  report.version=require(path.join(root,'package.json')).version;
  report.hash=require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(root)).digest('hex');
  await start(1707,980,'en');await setup();
  for(const test of [recording,wizard,reports]){
    console.log('test',test.name);
    await test();report.events=await invoke(()=>qaEvents);write();
  }
  await recovery();
  verify('safe',!report.unsafe.length,report.unsafe);
  verify('no errors',!report.errors.length,report.errors);
  const before=JSON.parse(fs.readFileSync(path.join(target,'../operator/audit.json'),'utf8'));
  const previous=JSON.parse(fs.readFileSync(path.join(target,'../operator-settings/settings.json'),'utf8'));
  const seen=new Set([...JSON.parse(fs.readFileSync(path.join(target,'../operator-extra/extra.json'),'utf8')).exercised,...previous.exercised,...Object.keys(before.ids).filter(id=>before.ids[id].clicked)]);
  report.exercised=[...new Set(report.events.map(e=>e.id))].sort();
  report.additional=report.exercised.filter(id=>!seen.has(id));
  report.summary={version:report.version,distinct:report.exercised.length,additional:report.additional.length,combined:seen.size+report.additional.length,checks:report.checks.length,failed:report.checks.filter(c=>!c.ok).length};
  console.log(JSON.stringify(report.summary));write();app.exit(report.summary.failed?1:0);
}).catch(e=>{console.log(e.stack);report.errors.push(String(e));write();app.exit(1);});



