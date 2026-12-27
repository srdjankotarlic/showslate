'use strict';

// Real, hidden controller with synthetic media, no display / network / audio routes.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = process.env.SHOWSLATE_TEST_APP_ROOT || path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'showslate-sliderender-'));
app.setPath('userData', temp);
const channels = {
  'network-info': { running:false }, 'output-open':false, 'output-configs':[], displays:[],
  'show-document-status':{ ok:true }, 'show-storage-status':{ ok:true, autosaveEnabled:true },
  'show-storage-load-current':{ok:false}, 'show-storage-save':{ok:true}, 'recording-settings':{},
  'live-input-statuses':[], 'live-input-configure':{ok:true}, 'build-info':{version:'test'},
  'live-input-devices':{ cameras:[], microphones:[] }, 'live-input-permissions':{},
  'qr':'','share-info':{},'show-preflight-inspect':{ overall:'warning', checks:[], counts:{} }
};
for (const [name, value] of Object.entries(channels)) ipcMain.handle(name, () => value);
const sent = [];
ipcMain.on('state', (_, state) => sent.push(state));
let win;
const evaluate = source => win.webContents.executeJavaScript('(async () => {\n'+source+'\n})()');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const bad = [];
let count = 0;
function check(name, ok, detail = '') {
  console.log(name + '=' + !!ok + ' ' + JSON.stringify(detail));
  if (!ok) bad.push(name);
  count++;
}
async function test() {
  win = new BrowserWindow({width:1024, height:700, show:false, webPreferences:{
    preload:path.join(root, 'preload.js'), contextIsolation:true, nodeIntegration:false, backgroundThrottling:false
  }});
  win.webContents.setAudioMuted(true);
  await win.loadFile(path.join(root, 'controller.html'));
  const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', 'lower-third', name)).toString('base64');
  await evaluate(
    "window.img64='"+fixture('opaque-static.jpg')+"';window.vid64='"+fixture('opaque-h264.mp4')+"';"
  );
  await evaluate(`
    window.ms=delay=>new Promise(resolve=>setTimeout(resolve,delay));
    for(let i=0;i<100&&!showAutosaveReady;i++)await ms(50);
    window.errors=[]; window.addEventListener('error',event=>errors.push(event.message));
    window.alert=message=>errors.push(message);
    window.click=id=>$(id).click();
    window.rows=()=>[...document.querySelectorAll('#slideRows .slideRow')];
    window.edit=(field,text)=>{field.value=text;field.dispatchEvent(new Event('input',{bubbles:true}));};
    window.file=(name='čćšđž.jpg',bytes=img64)=>new File(
      [Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name,{type:name.endsWith('.mp4')?'video/mp4':'image/jpeg'});
    window.loadFiles=(...files)=>$('slideFiles').onchange({target:{files,value:''}});
    window.closeEditor=async()=>{if($('slideEditor').open)click('slideClose');await ms(60);};
    window.waitReady=async()=>{for(let i=0;i<160&&$('slideSave').disabled;i++)await ms(25);};
    window.imports=[];
    window.normalImport=async file=>{
      imports.push(file.name);
      return {ok:true,src:URL.createObjectURL(file),bytes:file.size,mime:file.type,storage:'session',portable:true};
    };
    importLocalMediaFile=normalImport;
    window.reset=async()=>{
      await closeEditor(); setConferenceLiveMode(false); S.studioDirect=false;
      S.scenes=[{id:'qa-list',name:'QA',layers:[]}]; S.activeSceneId='qa-list'; selectedLayerId=null;
      ensureScenes(); programState=outputSnapshot(S); renderInspector();
    }; await reset();
  `);
  const race = await evaluate(`
    click('newSequence');
    let release;
    importLocalMediaFile=async source=>{await new Promise(resolve=>release=resolve);return normalImport(source);};
    const slow=loadFiles(file('first.jpg'));for(let i=0;i<120&&!release;i++)await ms(25);
    if(!release)throw Error('Importer did not start');
    const guarded=$('slideSort').disabled&&$('slideApply').disabled&&$('slideSave').disabled;
    await closeEditor();importLocalMediaFile=normalImport;
    click('newSequence'); const enabled=!$('slideAdd').disabled;
    await loadFiles(file('second.jpg'));release();await slow;
    return {enabled,guarded,items:rows().length,correct:$('slideRows').textContent.includes('second.jpg'),ready:!$('slideSave').disabled};
  `);
  check('EDITOR_IMPORT_SESSION_ISOLATED',race.enabled&&race.guarded&&race.items===1&&race.correct&&race.ready,race);
  const quick = await evaluate(`
    await reset(); click('newSequence'); click('slideClose'); click('newSequence'); await ms(60);
    await loadFiles(file());return {open:$('slideEditor').open,items:rows().length};
  `);
  check('EDITOR_RAPID_REOPEN',quick.open&&quick.items===1,quick);
  const invalid = await evaluate(`
    await reset();click('newSequence');imports.length=0;
    await loadFiles(file('broken.mp4','AAAA'),file('unsupported.txt'),file('broken.jpg','AA=='));
    return {count:rows().length,disabled:$('slideSave').disabled,text:$('slideEditor').textContent.includes('broken.mp4'),imports:imports.length};
  `);
  check('EDITOR_INVALID_BEFORE_IMPORT',invalid.count===0&&invalid.disabled&&invalid.text&&!invalid.imports,invalid);
  const values = await evaluate(`
    await reset();click('newSequence');await loadFiles(file('1.jpg'),file('10.jpg'),file('2.jpg'),file('2.jpg'));
    click('slideSort');const row=()=>rows()[0].querySelector('input');
    const blocked=['','-1','0','0.01','NaN','86401','1e4','0xff','Infinity'].every(text=>{edit(row(),text);return $('slideSave').disabled;});
    const accepted=['0.1','0.25','0.5','1','3','9.75','86400','2,5'].every(text=>{edit(row(),text);return !$('slideSave').disabled;});
    edit($('slideDefault'),'0');const noDefault=$('slideSave').disabled;
    edit($('slideDefault'),'2,5');click('slideApply');click('slideSave');
    const items=selectedLayer()?.slideList?.items||[];
    return {blocked,accepted,noDefault,program:activeScene(programState).layers.length,items:items.map(i=>i.name+':'+i.seconds).join('|')};
  `);
  check('EDITOR_DURATION_LIMITS_DECIMAL_COMMA',values.blocked&&values.accepted&&values.noDefault,values);
  check('EDITOR_NUMERIC_SORT_DUPLICATES_PREVIEW',values.items==='1.jpg:2.5|2.jpg:2.5|2.jpg:2.5|10.jpg:2.5'&&!values.program,values);
  const full=await evaluate(`
    await reset();click('newSequence');await loadFiles(file('one.mp4',vid64),file());
    const video=rows()[0],input=video.querySelector('input');
    edit(input,'9,75'); video.querySelector('button').click();
    const seconds=Number(input.value);click('slideSave');
    const clip=selectedLayer()?.slideList?.items[0];
    return {seconds,source:clip?.sourceDuration,stored:clip?.seconds};
  `);
  check('EDITOR_FULL_RESTORES_SOURCE_DURATION',full.source>0&&full.seconds===full.source&&full.stored===full.source,full);
  const missing=await evaluate(`
    await reset();click('newSequence');await loadFiles(file('first.jpg'),file('lost.jpg'));
    edit(rows()[1].querySelector('input'),'9,75');click('slideSave');
    const layer=selectedLayer();URL.revokeObjectURL(layer.slideList.items[1].src);
    click('editSequence');
    for(let i=0;i<100&&$('slideRows').inert;i++)await ms(30);
    const blocked=$('slideSave').disabled&&rows()[1].classList.contains('missing');
    const picker=$('slideFiles');picker.click=()=>{};
    const replace=rows()[1].querySelector('[aria-label^="Replace file"]');
    if(replace){replace.click();await loadFiles(file('recovered.jpg'));}
    delete picker.click;
    const ready=!$('slideSave').disabled&&!rows()[1].classList.contains('missing');
    click('slideSave');const items=selectedLayer().slideList.items;
    return {blocked,ready,names:items.map(item=>item.name),duration:items[1].seconds};
  `);
  check('EDITOR_MISSING_REPAIRED_IN_PLACE',missing.blocked&&missing.ready&&missing.names.join()==='first.jpg,recovered.jpg'&&missing.duration===9.75,missing);
  const isolation=await evaluate(`
    await reset(); click('newSequence');await loadFiles(file('a.jpg'),file('b.jpg'));click('slideSave');
    takeLiveModeClip();const pgItems=()=>activeScene(programState).layers[0].slideList.items.map(item=>item.name).join();
    click('editSequence');await waitReady();
    rows()[0].querySelector('button:last-child').click();
    $('slideEditor').dispatchEvent(new Event('cancel',{cancelable:true}));
    await ms(30);
    const cancelled=!$('slideEditor').open&&selectedLayer().slideList.items.length===2&&pgItems()==='a.jpg,b.jpg';
    await closeEditor();click('editSequence');await waitReady();
    rows()[0].querySelector('button:last-child').click();click('slideSave');
    const protectedProgram=selectedLayer().slideList.items.length===1&&pgItems()==='a.jpg,b.jpg';
    takeLiveModeClip();return {cancelled,protectedProgram,after:pgItems()};
  `);
  check('EDITOR_CANCEL_AND_PREVIEW_ISOLATION_UNTIL_TAKE',isolation.cancelled&&isolation.protectedProgram&&isolation.after==='b.jpg',isolation);
  const direct = await evaluate(`
    await reset();setConferenceLiveMode(true);click('liveModeDirect');click('deckSequence');
    await loadFiles(file('loop.mp4',vid64),file());await waitReady();
    let prompts=0;window.confirm=()=>{prompts++;return false;};
    const labelled=/program/i.test($('slideSave').textContent);
    click('slideSave');
    const cancelled=$('slideEditor').open&&!currentScene().layers.length&&!activeScene(programState).layers.length;
    window.confirm=()=>{prompts++;return true;};if($('slideEditor').open)click('slideSave');
    const pg=activeScene(programState).layers[0];
    return {prompts,labelled,cancelled,playing:pg?.slideList?.playing,muted:pg?.muted,kind:pg?.type};
  `);
  check('EDITOR_LIVE_DIRECT_EXPLICIT_CANCEL',direct.cancelled&&direct.labelled&&direct.prompts===2,direct);
  check('EDITOR_LIVE_DIRECT_STARTS_MUTED',direct.playing&&direct.muted&&direct.kind==='video',direct);
  const monitor = await evaluate(`
    const command=key=>$('slideTransport').querySelector('[data-slide="'+key+'"]').click();
    const sync=syncProgramVideoAudio;let calls=0;
    syncProgramVideoAudio=()=>{calls++;sync();};
    try{
      command('next');
      const retired=!$('pgScene').querySelector('video')&&!!$('pgScene').querySelector('img')&&programAudioNodes.size===0;
      command('prev');
      const ready=!!$('pgScene').querySelector('video');
      return {retired,ready,calls};
    }finally{syncProgramVideoAudio=sync;}
  `);
  check('EDITOR_PGM_MEDIA_AND_AUDIO_BEFORE_NEXT_RAF',monitor.retired&&monitor.ready&&monitor.calls===2,monitor);
  const playback=await evaluate(`
    await reset();setConferenceLiveMode(true);click('liveModePreviewFirst');click('deckSequence');
    const choose=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('change',{bubbles:true}));};
    const hotkey=(key,extra={},target=$('liveModeWorkspace'))=>target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extra}));
    await $('slideDirectory').onchange({target:{files:[file('10.jpg'),file('._hidden.jpg'),file('2.jpg'),file('1.jpg'),file('skip.txt')]}});
    const hideGuard=$('slideHide').disabled;click('slideRepeat');click('slideHide');
    choose('slidePlayback','manual');choose('slideTransition','swipe');
    edit($('slideTransitionMs'),'10001');const blocked=$('slideSave').disabled;
    edit($('slideTransitionMs'),'475');edit($('slideDefault'),'0,1');click('slideApply');click('slideSave');
    const initial=selectedLayer().slideList;
    const names=initial.items.map(item=>item.name).join();
    takeLiveModeClip();await ms(250);const playing=()=>activeScene(programState).layers[0].slideList;
    const paused=playing().index===0&&$('slideClock').textContent.includes('MAN');
    hotkey('PageDown',{repeat:true});hotkey('PageDown',{ctrlKey:true});hotkey('PageDown',{shiftKey:true});
    hotkey('PageDown',{},$('msgInput'));click('deckSequence');await waitReady();
    hotkey('PageDown');const guarded=playing().index===0;
    const stored=$('slidePlayback').value==='manual'&&$('slideTransition').value==='swipe'&&$('slideTransitionMs').value==='475'&&$('slideHide').checked;
    await closeEditor();hotkey('PageDown');const next=playing().index===1;
    hotkey('PageUp');const back=playing().index===0;
    hotkey('PageDown');hotkey('PageDown');hotkey('PageDown');
    const hidden=ShowSlateSequence.hidden(playing())&&$('slideClock').textContent.startsWith('OFF');
    $('slideTransport').querySelector('[data-slide=restart]').click();
    const restarted=playing().index===0&&!ShowSlateSequence.hidden(playing());
    click('deckSequence');await waitReady();click('slideShuffle');click('slideRepeat');
    choose('slideTransition','slide');click('slideSave');takeLiveModeClip();
    const shuffled=playing().shuffle&&[...playing().order].sort().join()==='0,1,2'&&playing().transition==='slide'&&!playing().hideAtEnd;
    hotkey('PageDown');const ordinal=$('slideClock').textContent.includes('2/3')&&playing().index===playing().order[1];
    setConferenceLiveMode(false);const before=playing().index;hotkey('PageDown',{},document.body);const offLive=playing().index===before;
    return {names,hideGuard,blocked,stored,paused,guarded,next,back,hidden,restarted,shuffled,ordinal,offLive};
  `);
  check('EDITOR_FOLDER_NATURAL_ORDER_SUPPORTED_ONLY',playback.names==='1.jpg,2.jpg,10.jpg',playback);
  check('EDITOR_TRANSITION_SETTINGS_SAVED',playback.hideGuard&&playback.blocked&&playback.stored,playback);
  check('EDITOR_MANUAL_PAGE_KEYS_GUARDED',playback.paused&&playback.guarded&&playback.next&&playback.back&&playback.offLive,playback);
  check('EDITOR_HIDE_END_RESTART',playback.hidden&&playback.restarted,playback);
  check('EDITOR_SHUFFLED_ORDINAL',playback.shuffled&&playback.ordinal,playback);
  await evaluate(`
    await reset(); S.studioDirect=true;click('newSequence');await loadFiles(file());await waitReady();
    window.confirm=()=>true;
  `);
  await wait(60);sent.length=0;
  await evaluate("click('slideSave');");
  await wait(100);
  const plays = sent.map(state=>state.scenes.find(scene=>scene.id===state.activeSceneId)?.layers[0]?.slideList?.playing).filter(value=>value!==undefined);
  check('EDITOR_STUDIO_DIRECT_ATOMIC',plays.length===1&&plays[0],plays);
  const many = await evaluate(`
    await reset();click('newSequence');
    await loadFiles(...Array.from({length:100},(_,i)=>file((100-i)+'.jpg')),file('loop.mp4',vid64));
    click('slideSort');await waitReady();
    const box=$('slideRows');box.scrollTop=box.scrollHeight;
    const count=rows().length,scrolled=box.scrollTop>0,players=box.querySelectorAll('video').length;
    const rect=$('slideSave').getBoundingClientRect();const visible=rect.bottom<=innerHeight&&rect.right<=innerWidth&&box.scrollWidth<=box.clientWidth;
    await closeEditor();return {count,scrolled,players,visible,cleared:!rows().length};
  `);
  check('EDITOR_100_IMAGES_SCROLL_BOUNDED_DECODERS',many.count===101&&many.scrolled&&!many.players&&many.visible&&many.cleared,many);
  const hotkeys = await evaluate(`
    await reset(); click('newSequence');let escaped=0;
    const hit=()=>escaped++; document.addEventListener('keydown',hit,true);
    for (const key of [' ','Enter','ArrowRight','Escape'])$('slideName').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
    await closeEditor();let recovered=0;
    document.addEventListener('keydown',()=>recovered++,{capture:true,once:true});
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'F16',bubbles:true}));
    document.removeEventListener('keydown',hit,true);
    return {escaped:escaped-1,recovered};
  `);
  check('EDITOR_GLOBAL_SHORTCUTS_ISOLATED',hotkeys.escaped===0&&hotkeys.recovered===1,hotkeys);
  // Operator checks use the real dialog in both languages and test pointer
  // reachability including clipping by the list's independent scroll viewport.
  const shot=async name=>{
    const directory=process.env.SHOWSLATE_EDITOR_SHOTS;
    if(!directory)return;
    fs.mkdirSync(directory,{recursive:true});
    await win.webContents.capturePage(); // Flush the last painted frame of a hidden window.
    await wait(130);
    fs.writeFileSync(path.join(directory,name+'.png'),(await win.webContents.capturePage()).toPNG());
  };
  await evaluate(`
    window.choose=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('change',{bubbles:true}));};
    window.access=node=>{
      if(!node)return false;
      const box=node.getBoundingClientRect(), x=box.left+box.width/2,y=box.top+box.height/2;
      return box.width>0&&box.height>0&&box.left>=-1&&box.right<=innerWidth+1&&box.top>=-1&&
        box.bottom<=innerHeight+1&&node.contains(document.elementFromPoint(x,y));
    };
    window.pickerCalls=[];
    for(const id of ['slideFiles','slideDirectory'])$(id).click=()=>pickerCalls.push([id,$(id).multiple]);
  `);
  for(const locale of ['en','sr']){
    for(const [width,height] of [[884,560],[900,600],[1280,800]]){
      const suffix=locale+'_'+width;
      win.setContentSize(width,height);
      for(let i=0;i<40;i++){
        if(await evaluate('return innerWidth==='+width+'&&innerHeight==='+height+';'))break;
        if(i%5===0)await win.webContents.capturePage();
        await wait(50);
      }
      const empty=await evaluate(`
        await reset(); lang='${locale}';applyLang();setConferenceLiveMode(true);click('liveModePreviewFirst');
        $('deckSequence').focus();click('deckSequence');await ms(60);
        const dialog=$('slideEditor'),drop=dialog.querySelector('.slideEmpty');
        const active=document.activeElement===$('slideName');
        const translated=$('slideCancel').textContent===(lang==='sr'?'Otkaži':'Cancel');
        const launchers=[drop,$('slideAdd'),$('slideFolder')];pickerCalls.length=0;launchers.forEach(b=>b.click());
        return {w:innerWidth,h:innerHeight,open:dialog.open,active,translated,
          pickers:pickerCalls.map(p=>p.join(':')).join(),disabled:$('slideSave').disabled&&$('slideApply').disabled&&$('slideSort').disabled,
          reachable:launchers.every(access)&&access($('slideCancel'))&&access($('slideClose'))};
      `);
      check('EDITOR_FIRST_OPEN_'+suffix,empty.w===width&&empty.h===height&&empty.open&&empty.active&&empty.translated&&empty.reachable&&empty.disabled&&
        empty.pickers==='slideFiles:true,slideFiles:true,slideDirectory:true',empty);
      if(width===884)await shot('empty-'+suffix);
      const pane=await evaluate(`
        const drop=new DataTransfer();
        for(let i=1;i<=8;i++)drop.items.add(file('Pano čćšđž – '+i+' dugačak naziv snimka za proveru širine.jpg'));
        drop.items.add(file('test.mp4',vid64));
        $('slideEditor').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:drop}));
        await waitReady();edit($('slideName'),'Test živog prenosa '+lang);
        choose('slidePlayback','manual');choose('slideTransition','fade');edit($('slideTransitionMs'),'550');
        click('slideRepeat');click('slideShuffle');click('slideHide');click('slideMute');
        const root=$('slideEditor'),box=$('slideRows'),all=rows();
        const fixed=[...root.querySelectorAll('button,input:not([type=file]),select')].filter(node=>!box.contains(node));
        const blocked=fixed.filter(node=>!access(node)).map(node=>node.id);
        const clipped=fixed.filter(node=>node.tagName==='BUTTON'&&node.scrollWidth>node.clientWidth+1).map(node=>node.id);
        const rowBlocked=[];
        for(const row of all){
          row.scrollIntoView({block:'nearest'});
          for(const node of row.querySelectorAll('button,input'))if(!access(node))rowBlocked.push([row.querySelector('.slideIndex').textContent,node.title]);
        }
        const status=$('slideNotice').textContent;
        return {count:all.length,blocked,clipped,rowBlocked,
          audioStatus:lang==='sr'?status.includes('Zvuk'):status.includes('Audio'),
          horizontal:Math.max(root.scrollWidth-root.clientWidth,box.scrollWidth-box.clientWidth),
          vertical:root.scrollHeight-root.clientHeight,lastSec:access(all.at(-1)?.querySelector('input'))};
      `);
      check('EDITOR_HIT_TARGETS_'+suffix,pane.count===9&&!pane.blocked.length&&!pane.clipped.length&&!pane.rowBlocked.length&&
        pane.audioStatus&&pane.horizontal<=1&&pane.vertical<=1&&pane.lastSec,pane);
      await shot('panel-'+suffix);
      const dock=await evaluate(`
        click('slideMute');click('slideShuffle');choose('slidePlayback','auto');
        edit($('slideDefault'),'86400');click('slideApply');click('slideSave');
        const list=selectedLayer()?.slideList;
        const before=$('slideTransport');const unarmed=[...before.querySelectorAll('button')].every(b=>b.disabled);
        click('liveModeTakeClip');await ms(90);
        const onAir=()=>activeScene(programState).layers.find(layer=>layer.slideList);
        const hitTargets=[...before.querySelectorAll('button'),$('liveModeTakeClip'),$('liveModeHideClip')];
        const blocked=hitTargets.filter(node=>!access(node)).map(node=>node.id||node.dataset.slide);
        const button=action=>before.querySelector('[data-slide="'+action+'"]');
        const titles=hitTargets.slice(0,6).every(button=>!!button.title&&!!button.getAttribute('aria-label'));
        const step=action=>{button(action).click();const list=onAir().slideList;return [list.index,list.playing];};
        const steps=['pause','next','prev','play','next','stop','restart'].map(step);
        const ready=JSON.stringify(steps)===JSON.stringify([[0,false],[1,false],[0,false],[0,true],[1,true],[0,false],[0,true]]);
        const remaining=$('slideClock').textContent;
        const title=$('slideClock').title;
        const name=onAir().slideList.items[0].name;
        return {unarmed,titles,blocked,steps,ready,remaining,correctTitle:title.includes(name),
          metadata:list?.items.length===9&&list.items[0].seconds===86400&&list.items[8].seconds!==86400&&list.transition==='fade'&&list.transitionMs===550&&list.hideAtEnd};
      `);
      check('EDITOR_LIVE_TRANSPORT_'+suffix,dock.unarmed&&dock.titles&&!dock.blocked.length&&dock.ready&&dock.metadata&&dock.correctTitle,dock);
      await shot('live-'+suffix);
      const cancel=await evaluate(`
        const original=JSON.stringify(selectedLayer().slideList);
        $('deckSequence').focus();click('deckSequence');await waitReady();
        edit($('slideName'),'Rejected');click('slideCancel');await ms(30);
        return {focus:document.activeElement?.id,closed:!$('slideEditor').open,
          unchanged:JSON.stringify(selectedLayer().slideList)===original&&selectedLayer().name!=='Rejected'};
      `);
      check('EDITOR_CANCEL_RESTORE_'+suffix,cancel.focus==='deckSequence'&&cancel.closed&&cancel.unchanged,cancel);
    }
  }
  const keyboard=await evaluate(`
    await reset();lang='en';applyLang();$('studioSequence').focus();click('studioSequence');
    await loadFiles(file('A.jpg'),file('B.jpg'),file('C.jpg'),file('D.jpg'));
    const selectButton=(index,pattern)=>[...rows()[index].querySelectorAll('button')].find(button=>pattern.test(button.title));
    const press=(index,pattern)=>{const b=selectButton(index,pattern);b.focus();b.click();};
    const inRow=index=>rows()[index].contains(document.activeElement);
    press(0,/Move down/i);const first=inRow(1);
    press(1,/Move up/i);const second=inRow(0);
    press(1,/Remove/i);const third=inRow(1);
    press(2,/Remove/i);const fourth=inRow(1);
    const order=rows().map(node=>node.querySelector(':scope > div > span').textContent).join();
    click('slideCancel');await ms(40);
    return {first,second,third,fourth,order,focused:document.activeElement?.id};
  `);
  check('EDITOR_REORDER_RETAIN_KEYBOARD_FOCUS',keyboard.first&&keyboard.second&&keyboard.third&&keyboard.fourth&&keyboard.order==='A.jpg,C.jpg',keyboard);
  check('EDITOR_STUDIO_CANCEL_FOCUS',keyboard.focused==='studioSequence',keyboard);
  const notices=await evaluate(`
    await reset();click('studioSequence');await loadFiles(file('ok.jpg'),file('broken.mp4','AA=='));
    const named=$('slideNotice').textContent.includes('broken.mp4');
    edit(rows()[0].querySelector('input'),'0');const invalid=$('slideSave').disabled&&$('slideNotice').textContent.includes('86400');
    edit(rows()[0].querySelector('input'),'2');const resume=!$('slideSave').disabled&&$('slideNotice').textContent.includes('broken.mp4');
    await loadFiles(file('valid.jpg'));const clear=$('slideNotice').hidden;
    return {named,invalid,resume,clear};
  `);
  check('EDITOR_BLOCKING_REASON_HAS_PRIORITY',notices.named&&notices.invalid&&notices.resume&&notices.clear,notices);
  const staleClock=await evaluate(`
    await reset();setConferenceLiveMode(true);click('liveModePreviewFirst');click('deckSequence');
    choose('slidePlayback','manual');await loadFiles(file('first.jpg'));click('slideSave');click('liveModeTakeClip');
    const before=$('slideClock').title;
    click('deckSequence');await waitReady();rows()[0].querySelector('[aria-label^="Replace file"]').click();
    await loadFiles(file('second.jpg'));click('slideSave');const preview=$('slideClock').title;
    click('liveModeTakeClip');await ms(70);return {before,preview,after:$('slideClock').title};
  `);
  check('EDITOR_PGM_TITLE_UPDATES_ON_IDENTICAL_TIME',staleClock.before.includes('first.jpg')&&staleClock.preview===staleClock.before&&staleClock.after.includes('second.jpg'),staleClock);
  const actions=await evaluate(`
    const control=name=>$('slideTransport').querySelector('[data-slide="'+name+'"]');
    const can=name=>!control(name).disabled;
    const running=can('pause')&&!can('play');
    control('pause').focus();
    control('pause').click();
    const stopped=!can('pause')&&can('play');
    const movedToPlay=document.activeElement===control('play');
    control('play').click();
    const movedToPause=document.activeElement===control('pause');
    click('deckSequence');await waitReady();click('slideRepeat');click('slideSave');click('liveModeTakeClip');
    control('next').click();await ms(70);
    const ended=!can('play')&&!can('pause')&&can('restart');
    control('restart').click();
    return {running,stopped,ended,restarted:can('pause')&&!can('play'),movedToPlay,movedToPause};
  `);
  check('EDITOR_TRANSPORT_CHANGES_WITH_PLAYBACK',actions.running&&actions.stopped&&actions.ended&&actions.restarted,actions);
  check('EDITOR_TRANSPORT_RETAINS_KEYBOARD_FOCUS',actions.movedToPlay&&actions.movedToPause,actions);
  const returnTargets=await evaluate(`
    await reset();setCompositorOpen(true,{persist:false});setSourceInspectorCollapsed(false,{persist:false});
    $('btnAddSource').focus();click('btnAddSource');$('newSequence').focus();click('newSequence');
    click('slideCancel');await ms(40);const source=document.activeElement.id;
    click('studioSequence');await loadFiles(file());click('slideSave');await ms(40);
    const studio=document.activeElement.id;
    $('editSequence').closest('details')?.setAttribute('open','');
    $('editSequence').scrollIntoView({block:'center'});$('editSequence').focus();click('editSequence');await waitReady();
    click('slideClose');await ms(40);const inspector=document.activeElement.id;
    $('studioSequence').focus();click('studioSequence');await waitReady();
    $('slideEditor').dispatchEvent(new Event('cancel',{cancelable:true}));await ms(40);
    return {source,studio,inspector,studioEdit:document.activeElement.id};
  `);
  check('EDITOR_SOURCE_AND_INSPECTOR_RESTORE_FOCUS',returnTargets.source==='btnAddSource'&&
    returnTargets.studio==='studioSequence'&&returnTargets.inspector==='editSequence'&&returnTargets.studioEdit==='studioSequence',returnTargets);
  check('EDITOR_NO_RENDERER_ERRORS',await evaluate('return errors.length===0;'),await evaluate('return errors.slice(0,5);'));
  await evaluate("await closeEditor();showAutosaveReady=false;clearTimeout(showAutosaveTimer);");
  if(bad.length)throw new Error(bad.join(', '));
  console.log('SEQUENCE_EDITOR_TESTS_OK count='+count);
}
app.whenReady().then(test).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  if(win&&!win.isDestroyed())win.destroy();
  require('./cleanup-profile.js')(temp);
  app.exit(process.exitCode||0);
});

