// One playlist is one ordinary compositor layer. Only Program advances automatically.
(()=>{
  'use strict';
  const clock=window.ShowSlateSequence;
  const label=(en,sr)=>lang==='sr'?sr:en;
  const direct=()=>conferenceLiveMode?liveModePreferences.triggerMode==='direct':!!S.studioDirect;
  const accepted=name=>/\.(png|jpg|jpeg|gif|webp|avif|bmp|svg|mp4|m4v|mov|webm|ogv)$/i.test(name);
  const naturalOrder=(a,b)=>String(a.name).localeCompare(String(b.name),undefined,{numeric:true,sensitivity:'base'});
  const dialog=document.createElement('dialog');
  dialog.id='slideEditor';
  dialog.setAttribute('aria-labelledby','slideTitle');
  dialog.innerHTML=`
    <header>
      <h2 id="slideTitle">Slideshow</h2><span id="slideMode"></span>
      <button type="button" id="slideClose" aria-label="Close">✕</button>
    </header>
    <div class="slideOptions">
      <label class="slideNameLabel"><span id="slideNameLabel"></span>
        <input id="slideName" maxlength="80" placeholder="Slideshow" autofocus>
      </label>
      <label><input type="checkbox" id="slideRepeat" checked><span id="slideRepeatLabel"></span></label>
      <label><input type="checkbox" id="slideShuffle"><span id="slideShuffleLabel"></span></label>
      <label><input type="checkbox" id="slideMute" checked><span id="slideMuteLabel"></span></label>
    </div>
    <div class="slidePlayback">
      <label><span id="slidePlaybackLabel"></span>
        <select id="slidePlayback"><option value="auto">Auto</option><option value="manual">Manual</option></select>
      </label>
      <label><span id="slideTransitionLabel"></span>
        <select id="slideTransition">
          <option value="cut">Cut</option><option value="fade">Fade</option>
          <option value="swipe">Swipe</option><option value="slide">Slide</option>
        </select>
      </label>
      <label><input type="number" id="slideTransitionMs" min="0" max="10000" step="1" required>ms</label>
      <label><input type="checkbox" id="slideHide"><span id="slideHideLabel"></span></label>
    </div>
    <div class="slideTools">
      <input type="file" id="slideFiles" multiple accept="image/*,video/*" hidden>
      <input type="file" id="slideDirectory" multiple webkitdirectory hidden>
      <button id="slideAdd"></button><button id="slideFolder"></button><button id="slideSort"></button>
      <label><span id="slideDefaultLabel"></span>
        <input id="slideDefault" type="text" inputmode="decimal" value="5" required>
      </label>
      <button id="slideApply"></button>
    </div>
    <div id="slideRows"></div>
    <p id="slideNotice" role="alert" hidden></p>
    <p id="slideHint"></p>
    <footer>
      <strong id="slideInfo" role="status"></strong>
      <button id="slideCancel"></button><button id="slideSave"></button>
    </footer>`;
  document.body.appendChild(dialog);
  const bar=document.createElement('div');
  bar.id='slideTransport';
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','Slideshow · Program');
  const commands=[
    ['restart','↶','Restart','Ispočetka'],['prev','◀','Previous','Prethodna'],
    ['play','▶','Play','Nastavi'],['pause','Ⅱ','Pause','Pauza'],
    ['stop','■','Stop and return to first','Zaustavi i vrati na početak'],['next','▶|','Next','Sledeća']
  ];
  for(const [action,symbol] of commands){
    const button=document.createElement('button');
    button.type='button';button.dataset.slide=action;button.textContent=symbol;
    bar.append(button);
  }
  const counter=document.createElement('span');
  counter.id='slideClock';bar.append(counter);
  const playButton=bar.querySelector('[data-slide="play"]');
  const pauseButton=bar.querySelector('[data-slide="pause"]');
  const transport=document.querySelector('.live-mode-transport');
  transport.after(bar);
  let draft=null,selected=null;
  const live=()=>selected&&liveModeProgramLayer(selected,S.activeSceneId);
  function updateControls(){
    selected=activeScene(S)?.layers.find(layer=>layer.id===selectedLayerId);
    const item=selected?.slideList;
    $('deckSequence').textContent=item?label('Edit list','Uredi listu'):'Slideshow';
    bar.hidden=!item;
    transport.hidden=!!item;
    const onAir=live();
    bar.querySelectorAll('button').forEach((button,i)=>{
      const [,,en,sr]=commands[i];
      const key=button.dataset.slide==='prev'?'PageUp':button.dataset.slide==='next'?'PageDown':'';
      button.title=label(en,sr)+' · Program'+(key?' · '+key:'');
      if(key)button.setAttribute('aria-keyshortcuts',key);
      button.setAttribute('aria-label',button.title);
      button.disabled=!onAir?.slideList;
    });
    if(item)displayClock(onAir);
  }
  function displayClock(layer){
    const list=layer?.slideList;
    const entry=list?.items?.[list.index];
    const left=entry?Math.max(0,entry.seconds-clock.elapsed(list,clock.now())):0;
    const manualImage=list?.mode==='manual'&&entry?.type==='image';
    const state=clock.hidden(list)?'OFF':list?.ended?'HOLD':list?.waiting?'WAIT':list?.playing?'PGM':'Ⅱ';
    const remaining=manualImage||list?.waiting?'MAN':left.toFixed(1)+'s';
    const message=entry?state+' '+(clock.ordinal(list)+1)+'/'+list.items.length+' · '+remaining:label('TAKE CLIP','PUSTI KLIP');
    // Two manual cues or equally timed lists can display identical clock text.
    // Keep the source identity and enabled actions independent of that text.
    const title=entry?'Program · '+entry.name:label('Take this clip to start playback','Pokreni listu sa PUSTI KLIP');
    if(counter.title!==title)counter.title=title;
    const playDisabled=!entry||list.playing||list.ended===true;
    const pauseDisabled=!entry||!list.playing;
    const focused=document.activeElement;
    if(playButton.disabled!==playDisabled)playButton.disabled=playDisabled;
    if(pauseButton.disabled!==pauseDisabled)pauseButton.disabled=pauseDisabled;
    if(focused===playButton&&playDisabled&&!pauseDisabled)pauseButton.focus({preventScroll:true});
    if(focused===pauseButton&&pauseDisabled&&!playDisabled)playButton.focus({preventScroll:true});
    if(counter.textContent!==message){
      counter.textContent=message;
      counter.dataset.state=entry?state:'preview';
    }
  }
  function publishProgram(){
    api.sendState(programState);
    // Chromium may suspend requestAnimationFrame on a minimized desk. The
    // controller owns Program audio, so retire stale media at the cut itself.
    renderStage('pg',programState,Date.now());
    syncProgramVideoAudio();
    // At a cut the new frame and its operator labels belong to the same item.
    if(conferenceLiveMode)updateLiveModeTransportUI(Date.now(),true);
  }
  function controlProgram(action){
    const layer=live();
    if(action&&layer?.slideList&&clock.command(layer,action)){
      window.studioFollow?.transport(layer,action);
      publishProgram();
      displayClock(layer);
      return true;
    }
    return false;
  }
  bar.addEventListener('click',event=>controlProgram(event.target.dataset.slide));
  window.addEventListener('keydown',event=>{
    if(!conferenceLiveMode||!['PageUp','PageDown'].includes(event.key)||event.shiftKey||
      event.repeat||operatorKeysBlocked(event)||!selected?.slideList||selectedLayerId!==selected.id)return;
    if(controlProgram(event.key==='PageUp'?'prev':'next')){
      event.preventDefault();event.stopPropagation();
    }
  },true);

  // Keep validity, thumbnails and pending reads out of the saved show and Program state.
  function discard(){
    const old=draft;
    draft=null;
    old?.abort.abort();
    $('slideRows').replaceChildren();
    $('slideFiles').value='';
    $('slideDirectory').value='';
    dialog.classList.remove('dragging');
  }
  function closeList(){
    const opener=draft?.opener;
    discard();dialog.close();
    if(opener?.isConnected&&!opener.disabled)opener.focus({preventScroll:true});
  }
  function openList(layer,opener){
    if(dialog.open)return;
    discard();
    const items=Array.isArray(layer?.slideList?.items)?cloneState(layer.slideList.items):[];
    // Malformed legacy rows remain visible and repairable at their original position.
    for(const [index,item] of items.entries()){
      if(!item||typeof item!=='object'||Array.isArray(item))items[index]={};
      if(!items[index].name)items[index].name=label('Item ','Stavka ')+(index+1);
    }
    draft={sceneId:currentScene().id,layerId:layer?.id,items,opener,abort:new AbortController(),
      posters:new Map(),unavailable:new Set(),busy:false,warning:'',direct:direct()};
    window.addEventListener('keydown',event=>event.stopPropagation(),{capture:true,signal:draft.abort.signal});
    dialog.dataset.mode=draft.direct?'direct':'preview';
    $('slideTitle').textContent=layer?label('Edit slideshow','Uredi listu'):label('New slideshow','Nova lista');
    $('slideMode').textContent=draft.direct?'DIRECT → PROGRAM':'PREVIEW';
    $('slideClose').setAttribute('aria-label',label('Close','Zatvori'));
    $('slideNameLabel').textContent=label('Name','Naziv');
    $('slideName').value=layer?.name||'Slideshow';
    $('slideRepeatLabel').textContent=label('Loop list','Ponavljaj listu');
    $('slideRepeat').checked=layer?.slideList?.repeat!==false;
    const list=layer?.slideList;
    $('slideShuffleLabel').textContent=label('Shuffle','Nasumično');
    $('slideShuffle').checked=list?.shuffle===true;
    $('slideHideLabel').textContent=label('Hide at end','Sakrij na kraju');
    $('slideHide').checked=list?.hideAtEnd===true;
    $('slideHideLabel').parentElement.title=label('Turn off Loop list to hide the final item','Isključi ponavljanje za skrivanje poslednje stavke');
    $('slidePlaybackLabel').textContent=label('Advance','Promena');
    $('slidePlayback').options[1].textContent=label('Manual','Ručno');
    $('slidePlayback').value=list?.mode==='manual'?'manual':'auto';
    $('slideTransitionLabel').textContent=label('Transition','Prelaz');
    $('slideTransition').value=['fade','swipe','slide'].includes(list?.transition)?list.transition:'cut';
    $('slideTransitionMs').setAttribute('aria-label',label('Transition duration in ms','Trajanje prelaza u ms'));
    $('slideTransitionMs').value=String(Number.isInteger(list?.transitionMs)?list.transitionMs:300);
    $('slideMuteLabel').textContent=label('Mute','Bez zvuka');
    $('slideMute').checked=layer?.muted!==false;
    $('slideDefaultLabel').textContent=label('Image (s)','Slika (s)');
    $('slideDefault').value=String(layer?.slideList?.defaultSeconds||5);
    $('slideAdd').textContent=label('+ Images / videos','+ Slike / video');
    $('slideFolder').textContent='+ Folder';
    $('slideFolder').title=label('Add supported files from this folder and its subfolders in natural order','Dodaj fajlove iz foldera i podfoldera po nazivu');
    $('slideSort').textContent=label('Sort A–Z','Poređaj A–Z');
    $('slideApply').textContent=label('Apply to images','Primeni na slike');
    $('slideCancel').textContent=label('Cancel','Otkaži');
    $('slideSave').textContent=draft.direct?label('Send to Program…','Pošalji na Program…'):label('Save to Preview','Sačuvaj u Preview');
    paint();
    $('slideRows').scrollTop=0;
    dialog.showModal();
    if(!layer)$('slideName').select();
    if(items.length)inspectList(draft);
  }
  function duration(input){
    const raw=input.value.trim();
    const value=/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(raw)?Number(raw.replace(',','.')):NaN;
    const valid=Number.isFinite(value)&&value>=clock.MIN&&value<=clock.MAX;
    input.setCustomValidity(valid?'':label('Use 0.1 to 86400 seconds.','Unesi od 0,1 do 86400 sekundi.'));
    input.setAttribute('aria-invalid',String(!valid));
    return valid?value:NaN;
  }
  function summary(){
    if(!draft)return;
    const {items,busy,unavailable,warning}=draft;
    const manual=$('slidePlayback').value==='manual';
    dialog.dataset.advance=manual?'manual':'auto';
    $('slideDefaultLabel').textContent=manual?'Auto (s)':label('Image (s)','Slika (s)');
    $('slideHide').disabled=$('slideRepeat').checked;
    $('slideTransitionMs').disabled=$('slideTransition').value==='cut';
    const speedOk=$('slideTransitionMs').checkValidity();
    const ok=Number.isFinite(duration($('slideDefault')))&&items.every(clock.valid)&&speedOk;
    const count=items.length;
    const total=ok?Number(items.reduce((sum,item)=>sum+item.seconds,0).toFixed(3))+' s':'—';
    $('slideInfo').textContent=busy?draft.progress:label('Items','Stavke')+' '+count+'  ·  '+(manual?label('Manual','Ručno'):total);
    $('slideSave').disabled=busy||!count||!ok||!!unavailable.size;
    $('slideAdd').disabled=busy;
    $('slideFolder').disabled=busy;
    $('slideApply').disabled=busy||!items.some(entry=>entry.type==='image');
    $('slideSort').disabled=busy||count<2;
    $('slideDefault').disabled=busy;
    $('slideRows').inert=busy;
    $('slideRows').setAttribute('aria-busy',String(busy));
    const notice=unavailable.size?label('Replace or remove unavailable files.','Zameni ili ukloni nedostupne fajlove.'):
      !speedOk?label('Use 0 to 10000 ms for transitions.','Unesi od 0 do 10000 ms za prelaz.'):
      !ok?label('Enter a duration from 0.1 to 86400 seconds.','Unesi trajanje od 0,1 do 86400 sekundi.'):
      warning||(!$('slideMute').checked?label('Audio is enabled for this list. Check the Program route.','Zvuk liste je uključen. Proveri izlaz za Program.'):'');
    $('slideNotice').textContent=notice;
    $('slideNotice').hidden=!notice;
    const hint=$('slideHint');
    const extended=draft.items.some(item=>item.type==='video'&&item.sourceDuration>0&&item.seconds>item.sourceDuration);
    hint.textContent=manual?label('Live · Page Up / Page Down to advance. Image durations apply in Auto only.','Live · Page Up / Page Down za promenu. Trajanje slika važi samo u režimu Auto.'):
      extended?label('Extended videos repeat.','Produženi video se ponavlja.'):
      !$('slideRepeat').checked&&!$('slideHide').checked?label('Hold last frame','Zadrži poslednji kadar'):'';
    hint.hidden=!hint.textContent;
  }
  function paint(){
    const rows=$('slideRows');
    const scroll=rows.scrollTop;
    rows.replaceChildren();
    if(!draft.items.length){
      const empty=document.createElement('button');
      empty.className='slideEmpty';
      empty.textContent=label('Drop images and videos here or click to browse','Prevuci slike i video ovde ili klikni za izbor');
      empty.onclick=()=>$('slideAdd').click();
      rows.append(empty);
    }
    draft.items.forEach((entry,i)=>{
      const row=document.createElement('div');
      row.className='slideRow';
      row.dataset.kind=entry.type;
      const index=document.createElement('span');index.className='slideIndex';
      index.textContent=String(i+1).padStart(2,'0');
      const poster=document.createElement('img');poster.alt='';poster.loading='lazy';
      const image=draft.posters.get(entry.src);
      if(image)poster.src=image;
      const caption=document.createElement('div');
      const name=document.createElement('span');
      name.textContent=entry.name;name.title=entry.name;
      const meta=document.createElement('small');
      const missing=draft.unavailable.has(entry);
      row.classList.toggle('missing',missing);
      meta.textContent=missing?label('Unavailable','Nedostupno'):
        entry.type==='video'?'Video · '+Number(Number(entry.sourceDuration).toFixed(3))+' s':label('Image','Slika');
      caption.append(name,meta);
      const seconds=document.createElement('input');
      Object.assign(seconds,{type:'text',inputMode:'decimal',required:true,value:Number.isFinite(entry.seconds)?String(entry.seconds):''});
      seconds.setAttribute('aria-label',entry.name+label(' · seconds',' · sekunde'));
      seconds.oninput=()=>{entry.seconds=duration(seconds);summary();};
      duration(seconds);
      const field=document.createElement('label');field.append(seconds,'s');
      row.append(index,poster,caption,field);
      function control(text,title,disabled,run){
        const button=document.createElement('button');
        button.textContent=text;button.title=title;button.disabled=disabled;
        button.setAttribute('aria-label',title+' · '+entry.name);
        button.onclick=run;
        row.appendChild(button);
      }
      const full=entry.type==='video'&&!!entry.sourceDuration;
      control(label('Full','Ceo'),label('Use full video duration','Ceo video'),!full,()=>{
        seconds.value=String(entry.sourceDuration);seconds.oninput();
      });
      function move(offset){
        draft.items.splice(i+offset,0,...draft.items.splice(i,1));paint();
        const moved=rows.children[i+offset];
        const arrow=moved.querySelector(offset<0?'button:nth-last-child(3)':'button:nth-last-child(2)');
        // Preserve keyboard ownership as a row moves. At a boundary the
        // same arrow is disabled, so focus the duration rather than Delete.
        (arrow.disabled?moved.querySelector('input'):arrow).focus({preventScroll:true});
        moved.scrollIntoView({block:'nearest'});
      }
      control(label('Replace','Zameni'),label('Replace file','Zameni fajl'),false,()=>pickFile(entry));
      control('↑',label('Move up','Pomeri gore'),i===0,()=>move(-1));
      control('↓',label('Move down','Pomeri dole'),i===draft.items.length-1,()=>move(1));
      control('×',label('Remove from list','Ukloni iz liste'),false,()=>{
        draft.items.splice(i,1);draft.unavailable.delete(entry);paint();
        const next=rows.children[Math.min(i,draft.items.length-1)];
        (next?.querySelector('input')||$('slideAdd')).focus({preventScroll:true});
        next?.scrollIntoView({block:'nearest'});
      });
      rows.appendChild(row);
    });
    rows.scrollTop=scroll;
    summary();
  }

  // A detached, muted decoder is released before starting the next file. Metadata
  // alone can be available for a video whose first frame cannot be decoded.
  function probe(src,type,signal){
    return new Promise((resolve,reject)=>{
      const video=type==='video';
      const media=document.createElement(video?'video':'img');
      const fail=()=>finish(null);
      const timer=setTimeout(fail,8000);
      function finish(result){
        clearTimeout(timer);
        signal.removeEventListener('abort',fail);
        media.onerror=media.onload=media.onloadeddata=null;
        media.removeAttribute('src');
        if(video)media.load();
        if(result)resolve(result);else reject(new Error('Unavailable media'));
      }
      function ready(){
        const sourceWidth=video?media.videoWidth:media.naturalWidth;
        const sourceHeight=video?media.videoHeight:media.naturalHeight;
        const sourceDuration=video?media.duration:0;
        if(!sourceWidth||!sourceHeight||video&&!(Number.isFinite(sourceDuration)&&sourceDuration>0))return fail();
        const canvas=document.createElement('canvas');
        const scale=Math.min(1,192/sourceWidth,108/sourceHeight);
        canvas.width=Math.max(1,Math.round(sourceWidth*scale));canvas.height=Math.max(1,Math.round(sourceHeight*scale));
        let poster='';
        try{
          canvas.getContext('2d').drawImage(media,0,0,canvas.width,canvas.height);
          poster=canvas.toDataURL('image/jpeg',.78);
        }catch(_){/* A tainted canvas can still represent a playable local file. */}
        canvas.width=canvas.height=0;
        finish({sourceWidth,sourceHeight,sourceDuration,poster});
      }
      signal.addEventListener('abort',fail,{once:true});
      media.onerror=fail;
      if(video){media.muted=true;media.preload='auto';media.onloadeddata=ready;}
      else media.onload=ready;
      if(/^https?:/i.test(src))media.crossOrigin='anonymous';
      media.src=src;
    });
  }
  function current(session){return draft===session&&dialog.open&&!session.abort.signal.aborted;}
  function progress(session,file,index,count){
    session.busy=true;
    session.progress=label('Checking ','Provera ')+(index+1)+'/'+count+' · '+file.name;
    summary();
  }
  async function inspectList(session){
    for(const [i,item] of session.items.entries()){
      if(!current(session))return;
      if(session.posters.has(item.src)&&['video','image'].includes(item.type))continue;
      progress(session,item,i,session.items.length);
      try{
        if(!item.src||!['video','image'].includes(item.type))throw Error();
        const {poster}=await probe(mediaSrc(item.src),item.type,session.abort.signal);
        session.posters.set(item.src,poster);
      }catch(_){session.unavailable.add(item);}
    }
    if(current(session)){session.busy=false;paint();}
  }
  function pickFile(entry){
    if(!draft||draft.busy||!$('slideDefault').reportValidity())return;
    draft.replace=entry;
    $('slideFiles').multiple=!entry;
    $('slideFiles').click();
  }
  async function addFiles(files,replace){
    const session=draft;
    if(!files.length||!session||session.busy||!$('slideDefault').reportValidity())return;
    const imageSeconds=duration($('slideDefault'));
    const errors=[];
    session.warning='';
    try{
      for(const [i,file] of files.entries()){
        if(!current(session))return;
        progress(session,file,i,files.length);
        try{
          if(!accepted(file.name))throw Error();
          const type=fileLayerType(file);
          const url=URL.createObjectURL(file);
          let metadata;
          try{metadata=await probe(url,type,session.abort.signal);}finally{URL.revokeObjectURL(url);}
          if(!current(session))return;
          const {poster,...info}=metadata;
          const seconds=type==='video'?info.sourceDuration:imageSeconds;
          if(seconds<clock.MIN||seconds>clock.MAX)throw Error();
          const saved=await importLocalMediaFile(file);
          if(!current(session))return;
          if(!saved?.ok||!saved.src)throw Error();
          const entry={type,name:file.name,src:saved.src,bytes:saved.bytes,mime:saved.mime||file.type||'',
            storage:saved.storage,portable:saved.portable!==false,seconds,...info};
          if(!clock.valid(entry))throw Error();
          session.posters.set(entry.src,poster);
          if(replace){
            const index=session.items.indexOf(replace);
            if(index<0)return;
            if(replace.type===type&&clock.valid(replace)&&
              (type==='image'||replace.seconds!==replace.sourceDuration))entry.seconds=replace.seconds;
            session.items[index]=entry;
            session.unavailable.delete(replace);
            break;
          }
          session.items.push(entry);
        }catch(_){errors.push(file.name);}
      }
    }finally{
      if(current(session)){
        session.busy=false;
        session.warning=errors.length?label('Could not add · ','Nije dodato · ')+errors.join(', '):'';
        paint();
      }
    }
  }
  $('slideDefault').oninput=summary;
  $('slideTransitionMs').oninput=summary;
  for(const id of ['slidePlayback','slideTransition','slideMute','slideRepeat','slideHide'])$(id).onchange=summary;
  $('slideApply').onclick=()=>{
    const seconds=duration($('slideDefault'));
    if(!$('slideDefault').reportValidity())return;
    draft.items.forEach(item=>{if(item.type==='image')item.seconds=seconds;});
    paint();
  };
  $('slideSort').onclick=()=>{
    draft.items.sort(naturalOrder);
    paint();
  };
  $('slideAdd').onclick=()=>pickFile(null);
  $('slideFolder').onclick=()=>{
    if(!draft?.busy&&$('slideDefault').reportValidity())$('slideDirectory').click();
  };
  $('slideDirectory').onchange=event=>{
    const files=Array.from(event.target.files).filter(file=>!file.name.startsWith('.')&&accepted(file.name)).sort(naturalOrder);
    event.target.value='';
    if(!files.length&&draft){
      draft.warning=label('No supported images or videos in this folder.','U folderu nema podržanih slika ili videa.');
      summary();return;
    }
    return addFiles(files,null);
  };
  $('slideFiles').onchange=event=>{
    const files=Array.from(event.target.files);
    event.target.value='';
    return addFiles(files,draft?.replace);
  };
  dialog.addEventListener('dragover',event=>{
    event.preventDefault();
    if(!draft?.busy)dialog.classList.add('dragging');
  });
  dialog.addEventListener('dragleave',event=>{if(!dialog.contains(event.relatedTarget))dialog.classList.remove('dragging');});
  dialog.addEventListener('drop',event=>{
    event.preventDefault();event.stopPropagation();dialog.classList.remove('dragging');
    addFiles(Array.from(event.dataTransfer.files),null);
  });
  $('slideSave').onclick=()=>{
    if(!draft||draft.busy||draft.unavailable.size||!draft.items.length||
      !draft.items.every(clock.valid)||!Number.isFinite(duration($('slideDefault')))||!$('slideTransitionMs').checkValidity())return;
    const scene=currentScene();
    const previous=draft.layerId&&scene.layers.find(row=>row.id===draft.layerId);
    if(scene.id!==draft.sceneId||draft.layerId&&!previous?.slideList||draft.direct!==direct()){
      draft.warning=label('The scene or mode changed. Reopen this list.','Scena ili režim su promenjeni. Ponovo otvori listu.');
      summary();return;
    }
    const name=$('slideName').value.trim()||'Slideshow';
    if(draft.direct&&!confirm(label('DIRECT · Send “'+name+'” to Program now?','DIRECT · Pusti „'+name+'” na Program odmah?')+
      '\n'+($('slideMute').checked?label('Muted','Bez zvuka'):label('Audio enabled','Zvuk uključen'))))return;
    const layer=previous||{
      id:makeId('layer'),x:0,y:0,w:100,h:100,visible:true,fit:'contain',opacity:1,
      audioEnabled:true,volume:1,audioMonitoring:'off',videoAudioConfigured:true
    };
    layer.name=name;
    layer.muted=$('slideMute').checked;
    const repeat=$('slideRepeat').checked;
    layer.slideList={items:draft.items,repeat,defaultSeconds:duration($('slideDefault')),
      mode:$('slidePlayback').value,shuffle:$('slideShuffle').checked,hideAtEnd:!repeat&&$('slideHide').checked,
      transition:$('slideTransition').value,transitionMs:$('slideTransitionMs').disabled?300:$('slideTransitionMs').valueAsNumber};
    clock.start(layer,clock.now(),false);
    if(!previous)scene.layers.push(layer);
    selectedLayerId=layer.id;
    const sendNow=draft.direct;
    closeList();
    if(sendNow&&!conferenceLiveMode){
      // sceneDirty() in Studio Direct also broadcasts the stopped preview. Send
      // exactly one prepared layer and refresh the local panels separately.
      takeSelectedLayer({allowDirect:true});
      renderScenesUI();applyCanvasAspect();renderContentItems();
    }else{
      sceneDirty();
      if(sendNow)takeLiveModeClip();
    }
    renderInspector();
  };
  dialog.addEventListener('cancel',event=>{event.preventDefault();closeList();});
  dialog.addEventListener('close',()=>{if(!dialog.open)discard();});
  $('slideClose').onclick=$('slideCancel').onclick=closeList;
  // The Studio toolbar delegates to the source or inspector button. Retain
  // its focus even when activated from a keyboard or an accessibility tool.
  $('studioSequence').addEventListener('click',event=>event.currentTarget.focus({preventScroll:true}),true);
  $('newSequence').onclick=()=>{
    const fromPicker=$('sourceOverlay')?.classList.contains('open');
    if(fromPicker)closeSourceDialog();
    openList(null,fromPicker?$('btnAddSource'):$('studioSequence'));
  };
  $('editSequence').onclick=()=>openList(selectedLayer(),document.activeElement===$('studioSequence')?$('studioSequence'):$('editSequence'));
  $('deckSequence').onclick=()=>openList(selectedLayer()?.slideList?selectedLayer():null,$('deckSequence'));
  window.slideDeckRefresh=updateControls;
  setInterval(()=>{
    const now=clock.now();
    let changed=false;
    for(const layer of activeScene(programState)?.layers||[]){
      if(layer.visible!==false&&layer.slideList&&clock.tick(layer,now))changed=true;
    }
    if(changed)publishProgram();
    if(conferenceLiveMode&&selected?.slideList)displayClock(live());
  },40);
})();
