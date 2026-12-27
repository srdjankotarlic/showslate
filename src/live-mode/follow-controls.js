// Follow jobs are scoped to the take. The show stores only the operator's rules.
(()=>{
  'use strict';
  const model=window.ShowSlateFollow;
  const clock=ShowSlateSequence.now;
  const jobs=new Map();
  const labels={
    off:['Off','Isključeno'], next:['Next clip','Sledeći klip'],prev:['Previous clip','Prethodni klip'],
    random:['Random other clip','Nasumičan drugi klip'],first:['First clip','Prvi klip'],last:['Last clip','Poslednji klip'],
    jump:['Specific clip','Izabrani klip'], stop:['Clear this row','Skloni ovaj red']
  };
  const icons={next:'→',prev:'←',random:'⇄',first:'|◀',last:'▶|',jump:'↗',stop:'■'};
  const tr=(en,sr)=>lang==='sr'?sr:en;
  const panel=document.createElement('dialog');
  panel.id='followEditor';
  panel.setAttribute('aria-labelledby','followTitle');
  panel.innerHTML=`<form><header><h2 id="followTitle">Auto Follow</h2><span id="followName"></span><button id="followClose" type="button" aria-label="Close">✕</button></header>
    <section>
      <label><span id="scopeLabel"></span><select id="followScope"></select></label>
      <label><span id="actionLabel"></span><select id="followAction"></select></label>
      <label id="jumpLabel"><span id="jumpText"></span><select id="followTarget"></select></label>
      <label><span id="durationLabel"></span><input id="followDuration" type="text" inputmode="decimal" required></label>
      <label><span id="loopsLabel"></span><input type="number" id="followLoops" min="1" max="100" step="1" required></label>
      <label class="check"><input type="checkbox" id="followWrap"><span id="wrapLabel"></span></label>
      <p id="followPlan" role="status"></p>
      <p id="followHint"></p>
    </section>
    <footer><button id="followCancel" type="button"></button><button id="followSave" type="submit"></button></footer></form>`;
  document.body.append(panel);
  let draft=null;
  const rowOf=(scene,layer)=>scene.layers.length-1-scene.layers.indexOf(layer);
  function open(){
    const scene=activeScene(S),layer=scene?.layers.find(l=>l.id===selectedLayerId);
    if(!layer||!conferenceLiveMode||panel.open)return;
    const index=rowOf(scene,layer);
    draft={sceneId:scene.id,layerId:layer.id,index,layer,items:model.cells(S.scenes.filter(sc=>sc.compositionId===scene.compositionId),index)};
    const config=model.normalize(layer.liveFollow);
    $('followName').textContent=(index+1)+'  /  '+scene.name+' · '+layer.name;
    $('scopeLabel').textContent=tr('Apply to','Primeni na');
    $('followScope').replaceChildren(new Option(tr('Selected clip','Izabrani klip'),'clip'),
      new Option(tr('Entire row','Ceo red')+' · '+draft.items.length,'row'));
    $('actionLabel').textContent=tr('On finish','Na kraju');
    $('followAction').replaceChildren(...Object.entries(labels).map(([key,names])=>new Option(tr(...names),key)));
    $('followAction').value=config.action;
    $('jumpText').textContent=tr('Destination','Odredište');
    $('followTarget').replaceChildren(...draft.items.filter(c=>c.scene.id!==scene.id).map(c=>new Option(c.scene.name+' · '+c.layer.name,c.scene.id)));
    if(config.target&&draft.items.some(c=>c.scene.id===config.target))$('followTarget').value=config.target;
    $('durationLabel').textContent=tr('Seconds · 0 = Auto','Sekunde · 0 = Auto');
    $('loopsLabel').textContent=tr('Cycles before action','Broj ciklusa');
    $('wrapLabel').textContent=tr('Wrap around at the end of the row','Nastavi u krug na kraju reda');
    $('followDuration').value=config.seconds;
    $('followLoops').value=config.loops;
    $('followWrap').checked=config.wrap;
    $('followCancel').textContent=tr('Cancel','Otkaži');
    $('followSave').textContent=tr('Save for next TAKE','Sačuvaj za sledeći TAKE');
    describe();
    panel.showModal();
  }
  function read(){
    const raw=$('followDuration').value.trim().replace(',','.');
    const seconds=/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)?Number(raw):NaN;
    const ok=seconds===0||Number.isFinite(seconds)&&seconds>=.1&&seconds<=86400;
    $('followDuration').setCustomValidity(ok?'':tr('Use 0 for Auto or 0.1 to 86400 seconds.','Unesi 0 za Auto ili od 0,1 do 86400 sekundi.'));
    return model.normalize({action:$('followAction').value,seconds,loops:$('followLoops').valueAsNumber,wrap:$('followWrap').checked,target:$('followTarget').value});
  }
  function describe(){
    if(!draft)return;
    const config=read(),off=config.action==='off',jump=config.action==='jump',all=$('followScope').value==='row';
    $('jumpLabel').hidden=!jump;
    $('followTarget').required=jump;
    $('followTarget').disabled=!jump;
    $('followDuration').disabled=$('followLoops').disabled=off;
    $('followWrap').disabled=!['next','prev'].includes(config.action);
    const length=model.span(draft.layer,config);
    $('followHint').hidden=off||config.seconds>0;
    $('followHint').textContent=tr('Auto · Video In–Out / Slideshow ×1 / Still 5 s / Manual waits','Auto · Video In–Out / Lista ×1 / Slika 5 s / Ručno čeka');
    const target=model.destination(draft.items,draft.sceneId,config,()=>0);
    const when=Number.isFinite(length)?Number(length.toFixed(3))+' s':tr('Manual / waiting','Ručno / čekanje');
    const then=config.action==='stop'||config.action==='random'?tr(...labels[config.action]):target?target.scene.name+' · '+target.layer.name:tr('End of row · no change','Kraj reda · bez promene');
    $('followPlan').textContent=off?tr('No automatic change.','Bez automatske promene.'):
      (all?tr('Whole row · ','Ceo red · '):'')+when+'  →  '+then;
    $('followSave').disabled=!$('followDuration').checkValidity()||!$('followLoops').checkValidity()||jump&&!$('followTarget').value;
  }
  panel.addEventListener('input',describe);
  panel.addEventListener('change',describe);
  panel.addEventListener('keydown',event=>event.stopPropagation());
  panel.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    if(!draft||!conferenceLiveMode)return;
    const scene=activeScene(S),layer=scene?.layers.find(l=>l.id===draft.layerId);
    if(!layer||scene.id!==draft.sceneId||rowOf(scene,layer)!==draft.index){panel.close();return;}
    const config=read();
    if(!panel.querySelector('form').reportValidity())return;
    if(config.action!=='jump')delete config.target;
    const targets=$('followScope').value==='row'?S.scenes.filter(sc=>!sc.internal&&sc.compositionId===scene.compositionId).map(sc=>sc.layers.at(-1-draft.index)).filter(Boolean):[layer];
    for(const target of targets){
      if(config.action==='off')delete target.liveFollow;
      else target.liveFollow={...config};
    }
    panel.close();
    saveSettings();scheduleShowAutosave('auto-follow',100);
    renderLiveModeWorkspace();refreshLayerProgramIndicators();
  };
  $('followClose').onclick=$('followCancel').onclick=()=>panel.close();
  panel.addEventListener('close',()=>{if(!panel.open)draft=null;});
  $('liveModeFollow').onclick=open;
  $('followPanic').onclick=()=>cancel(true);
  function refresh(){
    const layer=activeScene(S)?.layers.find(l=>l.id===selectedLayerId);
    const config=model.normalize(layer?.liveFollow);
    const btn=$('liveModeFollow');
    btn.disabled=!layer;
    btn.classList.toggle('armed',config.action!=='off');
    btn.title=layer?'Auto Follow · '+tr(...labels[config.action]):tr('Select a clip first','Prvo izaberi klip');
    btn.textContent='Auto Follow'+(icons[config.action]?' '+icons[config.action]:'');
    paint();
  }
  function badge(box,layer){
    const action=model.normalize(layer?.liveFollow).action;
    if(action==='off')return;
    const tag=document.createElement('span');
    tag.className='follow-badge';
    tag.textContent='AUTO '+icons[action];
    tag.classList.toggle('running',[...jobs.values()].some(job=>job.sceneId===box.dataset.sceneId&&job.layerId===box.dataset.layerId));
    box.append(tag);
  }
  function paint(){
    const panic=$('followPanic');
    panic.hidden=!jobs.size;
    if(!jobs.size)return;
    const left=Math.min(...[...jobs.values()].map(job=>job.paused?Infinity:Math.max(0,(job.due-clock())/1000)));
    const value=tr('Stop Follow','Isključi Follow')+' · '+(Number.isFinite(left)?left.toFixed(1)+'s':'Ⅱ');
    if(panic.textContent!==value)panic.textContent=value;
    panic.title=tr('Cancel all automatic changes and keep the current clips.','Zaustavi sve automatske promene i zadrži trenutne klipove.');
  }
  function restore(job,layer){
    if(!layer)return;
    delete layer.programFollowId;
    if(job.videoOverride&&layer.endBehavior===job.videoOverride){
      layer.endBehavior=job.originalBehavior;
      layer.loop=job.originalLoop;
    }
    if(job.repeatOverride&&layer.slideList)layer.slideList.repeat=job.originalRepeat;
  }
  function cancel(publish=false){
    const pending=jobs.size>0;
    for(const job of jobs.values())restore(job,live(job));
    jobs.clear();paint();
    document.querySelectorAll('.follow-badge.running').forEach(node=>node.classList.remove('running'));
    if(publish&&pending){
      api.sendState(programState);
      renderStage('pg',programState,Date.now());syncProgramVideoAudio();
      refreshLayerProgramIndicators();
    }
  }
  function live(job){
    return activeScene(programState)?.layers?.find(layer=>layer.programFollowId===job.id&&layer.visible!==false);
  }
  function prune(){
    for(const job of jobs.values())if(!live(job))jobs.delete(job.id);
    paint();
  }
  function snapshot(){
    return {scenes:cloneState(S.scenes.filter(sc=>!sc.internal&&sc.compositionId===S.activeCompositionId)),inputs:cloneState(S.liveInputs||[])};
  }
  function arm(layer,chain){
    delete layer.programFollowId;
    if(!conferenceLiveMode||layer.visible===false)return;
    const config=model.normalize(layer.liveFollow);
    if(config.action==='off')return;
    const sceneId=layer.programSourceSceneId,layerId=layer.programSourceLayerId;
    chain=chain||snapshot();
    const items=model.cells(chain.scenes,layer.programLiveRow);
    if(!items.some(c=>c.scene.id===sceneId&&c.layer.id===layerId))return;
    const target=model.destination(items,sceneId,config);
    if(!target&&config.action!=='stop')return;
    if(layer.slideList?.mode==='manual'&&!config.seconds)return;
    const duration=model.span(layer,config);
    const overrides={};
    if(!config.seconds&&layer.type==='video'&&!layer.slideList){
      overrides.originalBehavior=layer.endBehavior;
      overrides.originalLoop=layer.loop;
      overrides.videoOverride=config.loops>1?'loop':'hold';
      layer.endBehavior=overrides.videoOverride;
      layer.loop=layer.endBehavior==='loop';
    }
    if(layer.slideList&&!config.seconds&&config.loops>1){
      overrides.originalRepeat=layer.slideList.repeat;
      overrides.repeatOverride=true;
      layer.slideList.repeat=true;
    }
    const id=makeId('follow');
    layer.programFollowId=id;
    const t=clock();
    const paused=layer.slideList?!layer.slideList.playing:layer.type==='video'&&layer.playbackState!=='playing';
    const offset=!config.seconds&&!layer.slideList&&layer.type==='video'?Math.max(0,(Number(layer.playbackPosition)||0)-(Number(layer.inPoint)||0))/(Number(layer.playbackRate)||1):0;
    const remaining=Math.max(.001,duration-offset)*1000;
    jobs.set(id,{id,sceneId,layerId,config,chain,target,started:t,paused,remaining,offset,total:duration*1000,due:t+remaining,...overrides});
  }
  function onCue(sceneOnAir){
    if(!sceneOnAir?.layers.some(l=>l.liveFollow?.action))return;
    const chain=snapshot();
    sceneOnAir.layers.forEach((layer,i)=>{
      if(!layer.liveFollow?.action)return;
      Object.assign(layer,{programSourceSceneId:sceneOnAir.id,programSourceLayerId:layer.id,programLiveRow:sceneOnAir.layers.length-1-i});
      arm(layer,chain);
    });
  }
  function scene(merged){
    let chain;
    for(const layer of merged.scene.layers){
      if(merged.retained.includes(layer))continue;
      if(layer.liveFollow?.action)chain=chain||snapshot();
      arm(layer,chain);
    }
  }
  function transport(layer,action){
    const job=jobs.get(layer?.programFollowId);
    if(!job)return;
    const now=clock();
    if(action==='stop'){restore(job,layer);jobs.delete(job.id);renderLiveModeWorkspace();return;}
    if(action==='pause'&&!job.paused){
      job.remaining=Math.max(0,job.due-now);job.paused=true;job.pausedAt=now;
    }else if(action==='play'&&job.paused){
      job.started+=now-(job.pausedAt??job.started);
      job.paused=false;job.due=now+job.remaining;
    }else if(['restart','seek','prev','next','rate','range'].includes(action)){
      if(job.config.seconds&&['rate','range'].includes(action))return;
      const duration=layer.type==='video'?PTMEDIA.mediaDuration(monitorVideoElement('pg',layer)):0;
      const total=model.span(layer,job.config,duration);
      // Recalculate from the new IN/OUT and the actual playhead. Already
      // completed cycles still count when editing a running clip.
      const left=job.paused?job.remaining:Math.max(0,job.due-now);
      const done=action==='restart'||!Number.isFinite(job.total)?0:
        Math.max(0,Math.min(job.config.loops-1,Math.floor((job.total-left)*job.config.loops/job.total)));
      let offset=0;
      if(!job.config.seconds&&layer.slideList){
        const list=layer.slideList;
        const order=list.order||list.items.map((_,index)=>index);
        for(const i of order){if(i===list.index)break;offset+=list.items[i].seconds;}
      }else if(!job.config.seconds&&layer.type==='video'){
        offset=Math.max(0,layer.playbackPosition-(layer.inPoint||0))/(layer.playbackRate||1);
      }
      const secs=total*(job.config.loops-done)/job.config.loops-offset;
      job.started=now;job.offset=offset;job.total=total*1000;
      job.remaining=Math.max(.001,secs)*1000;job.due=now+job.remaining;
      job.paused=layer.slideList?!layer.slideList.playing:layer.playbackState!=='playing';
      job.pausedAt=job.paused?now:null;
    }
  }
  function finish(job,layer){
    jobs.delete(job.id);
    if(job.config.action==='stop'){
      const next=cloneState(programState);
      activeScene(next).layers.find(l=>l.programFollowId===job.id).visible=false;
      if(layer.type==='lowerThird')next.lowerThird={...next.lowerThird,visible:false,until:0,runtime:null,runtimeVersion:null};
      pushProgramState(next);renderStage('pg',next,Date.now());syncProgramVideoAudio();publishControlStatus();
    }else if(job.target){
      launchDeckClip(job.target.scene,job.target.layer,job.chain);
    }
  }
  setInterval(()=>{
    if(!jobs.size)return;
    if(!conferenceLiveMode){cancel();return;}
    const now=clock();
    for(const job of [...jobs.values()]){
      const layer=live(job);
      if(!layer){jobs.delete(job.id);continue;}
      if(job.paused)continue;
      if(!Number.isFinite(job.due)&&layer.type==='video'&&!layer.slideList){
        const duration=PTMEDIA.mediaDuration(monitorVideoElement('pg',layer));
        if(duration>0){
          job.total=model.span(layer,job.config,duration)*1000;
          job.due=job.started+Math.max(1,job.total-job.offset*1000);
        }
      }
      if(now>=job.due)finish(job,layer);
    }
    paint();
  },25);
  function nextFollow(){
    let first;
    for(const job of jobs.values())if(!first||(!job.paused&&(first.paused||job.due<first.due)))first=job;
    if(!first)return null;
    const layer=live(first);
    if(!layer)return null;
    return {layer,next:first.target?.layer.name||tr(...labels[first.config.action]),paused:first.paused};
  }
  window.studioFollow={onCue,arm,scene,prune,transport,badge,cancel,refresh,nextFollow};
})();
