// The desk owns Program audio. Snapshot only the outgoing pixels and leave
// the actual media elements, routing and cleanup to renderMonitorScene.
(function(root){
  'use strict';
  const effects={
    fade:[[{opacity:0},{opacity:1}],[{opacity:1},{opacity:0}]],
    slide:[[{transform:'translateX(100%)'},{transform:'translateX(0)'}],
      [{transform:'translateX(0)'},{transform:'translateX(-100%)'}]],
    swipe:[[{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0)'}]]
  };
  function boxes(container){
    return new Map([...container.querySelectorAll('.pv-scene-layer[data-layer-id]')]
      .map(box=>[box.dataset.layerId,box]));
  }
  function snapshot(media){
    if(!media)return null;
    const width=media.videoWidth||media.naturalWidth,height=media.videoHeight||media.naturalHeight;
    if(!width||!height||media.readyState<2)return null;
    const scale=Math.min(1,1280/width,720/height);
    const frame=document.createElement('canvas');
    frame.width=Math.max(1,Math.round(width*scale));
    frame.height=Math.max(1,Math.round(height*scale));
    try{frame.getContext('2d').drawImage(media,0,0,frame.width,frame.height);}
    catch(_){return null;}
    const style=getComputedStyle(media);
    frame.dataset.monitorStill='true';
    Object.assign(frame.style,{position:'absolute',inset:'0',width:'100%',height:'100%',
      objectFit:style.objectFit,objectPosition:style.objectPosition,imageRendering:style.imageRendering,pointerEvents:'none'});
    return frame;
  }
  function animate(box,frame,effect,duration){
    const media=box.querySelector('img,video');
    if(!media)return;
    const content=media.parentElement;
    const readyEvent=media.tagName==='VIDEO'?'loadeddata':'load';
    const original={visibility:media.style.visibility,zIndex:media.style.zIndex,
      blend:media.style.mixBlendMode,isolation:content.style.isolation};
    const animations=[];
    let timer;
    function clear(){
      clearTimeout(timer);
      media.removeEventListener(readyEvent,play);
      media.removeEventListener('error',clear);
      animations.forEach(animation=>animation.cancel());
      media.style.visibility=original.visibility;
      media.style.zIndex=original.zIndex;
      media.style.mixBlendMode=original.blend;
      content.style.isolation=original.isolation;
      frame.remove();
      delete box.__cancelSlideEffect;
    }
    function play(){
      if(!box.isConnected||box.__cancelSlideEffect!==clear){clear();return;}
      clearTimeout(timer);
      media.style.visibility=original.visibility;
      const [enter,leave]=effects[effect];
      if(effect==='fade'){
        content.style.isolation='isolate';
        media.style.mixBlendMode=frame.style.mixBlendMode='plus-lighter';
      }
      const options={duration,easing:'linear',fill:'both'};
      animations.push(media.animate(enter,options));
      if(leave)animations.push(frame.animate(leave,options));
      // Do not depend on animationend when Chromium is minimized.
      timer=setTimeout(clear,duration+20);
    }
    box.__cancelSlideEffect=clear;
    content.appendChild(frame);
    media.style.zIndex='1';
    media.style.visibility='hidden';
    if(media.readyState>=2||media.complete&&media.naturalWidth>0)play();
    else{
      media.addEventListener(readyEvent,play,{once:true});
      media.addEventListener('error',clear,{once:true});
      timer=setTimeout(clear,2000);
    }
  }
  function prepare(container,layers){
    const previous=boxes(container);
    previous.forEach(box=>box.__cancelSlideEffect?.());
    const updates=[];
    for(const layer of layers){
      const list=layer.slideList;
      if(!list)continue;
      const id=String(layer.id||'');
      const old=previous.get(id),prior=old?.__monitorSlide;
      const current={src:layer.src,index:list.index,scene:layer.programSourceSceneId||''};
      const effect=list.transition;
      const raw=Number(list.transitionMs??300);
      const duration=Number.isFinite(raw)?Math.min(10000,Math.max(0,raw)):300;
      const changed=prior&&prior.scene===current.scene&&(prior.src!==current.src||prior.index!==current.index);
      const frame=changed&&duration&&Object.hasOwn(effects,effect)?snapshot(old.querySelector('img,video')):null;
      updates.push({id,current,frame,effect,duration});
    }
    if(!updates.length)return null;
    return ()=>{
      const next=boxes(container);
      for(const update of updates){
        const box=next.get(update.id);
        if(!box)continue;
        box.__monitorSlide=update.current;
        if(update.frame)animate(box,update.frame,update.effect,update.duration);
      }
    };
  }
  root.ShowSlateMonitorTransition={prepare};
})(globalThis);
