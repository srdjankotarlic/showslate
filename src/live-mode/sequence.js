(function(root){
  'use strict';
  const MIN = 0.1, MAX = 86400;
  // Epoch-based anchors survive IPC between renderers. performance.now keeps
  // running at the same rate even if Windows corrects its wall clock.
  function now(){
    const clock=root.performance;
    return Number.isFinite(clock?.timeOrigin) ? clock.timeOrigin+clock.now() : Date.now();
  }
  // Integer microseconds prevent .1 + .2 skipping an exact .3-second cut.
  const us=seconds=>Math.round(seconds*1e6);
  function deadline(list){
    const item=list?.items?.[list.index];
    if(!list?.playing||!valid(item)||!Number.isFinite(list.anchor)||!Number.isFinite(list.position))return Infinity;
    if(list.mode==='manual'&&item.type==='image')return Infinity;
    return list.anchor+(us(item.seconds)-us(list.position))/1000;
  }
  function valid(item) {
    return item && ['image','video'].includes(item.type) && typeof item.src==='string' && item.src &&
      Number.isFinite(item.seconds) && item.seconds>=MIN && item.seconds<=MAX;
  }
  // Only the operator's TAKE creates an order. IPC carries the seed and
  // permutation with the Program snapshot; late outputs never draw again.
  function shuffledOrder(count,seed){
    const order=Array.from({length:count},(_,index)=>index);
    let state=seed>>>0||1;
    for(let i=count-1;i>0;i--){
      state^=state<<13;state^=state>>>17;state^=state<<5;
      const j=Math.floor((state>>>0)/4294967296*(i+1));
      [order[i],order[j]]=[order[j],order[i]];
    }
    return order;
  }
  function ordinal(list){
    if(list.shuffle&&Array.isArray(list.order)){
      const position=list.order.indexOf(list.index);
      if(position>=0)return position;
    }
    return list.index;
  }
  function indexAt(list,position){
    return list.shuffle&&Array.isArray(list.order)?list.order[position]:position;
  }
  function nextIndex(list){
    const count=list?.items?.length;
    if(!count)return -1;
    const next=ordinal(list)+1;
    return next===count&&!list.repeat?-1:indexAt(list,next%count);
  }
  function hidden(list){
    return list?.ended===true&&list.hideAtEnd===true;
  }
  function apply(layer,index,anchor,position=0,playing=true,ended=false,waiting=false){
    const list=layer?.slideList;
    const item=list?.items?.[index];
    if(!valid(item))return false;
    Object.assign(list,{index,anchor,position,playing,ended,waiting});
    // A 10s cue on a 4s video finishes at 10s on the desk and holds the
    // frame just before 2s in the decoder. Never resume from that frame.
    let playbackPosition=position;
    if((ended||waiting)&&item.type==='video'){
      const duration=us(item.sourceDuration);
      const end=us(position);
      const phase=duration>0 ? (end%duration || duration) : end;
      playbackPosition=Math.max(0,phase-1000)/1e6;
    }
    Object.assign(layer,{
      type:item.type,src:item.src,mime:item.mime,sourceBytes:item.bytes,
      sourceStorage:item.storage,sourcePortable:item.portable,sourceWidth:item.sourceWidth,
      sourceHeight:item.sourceHeight,sourceDuration:item.sourceDuration||0,
      playbackState:playing?'playing':'paused',playbackPosition,playbackUpdatedAt:anchor,
      inPoint:0,outPoint:0,playbackRate:1,loop:true,endBehavior:'loop',restartOnTake:true
    });
    return true;
  }
  function start(layer,at=now(),playing=true,seed){
    const list=layer?.slideList;
    if(!Array.isArray(list?.items)||!list.items.length)return false;
    if(list.shuffle&&playing){
      list.shuffleSeed=(seed??Math.floor(Math.random()*4294967296))>>>0||1;
      list.order=shuffledOrder(list.items.length,list.shuffleSeed);
    }else{
      delete list.shuffleSeed;
      delete list.order;
    }
    return apply(layer,indexAt(list,0),at,0,playing);
  }
  function elapsed(list,at=now()){
    if(list.mode==='manual'&&list.items?.[list.index]?.type==='image')return list.position;
    return list.position+(list.playing?Math.max(0,at-list.anchor)/1000:0);
  }
  function tick(layer,at=now()){
    const list=layer?.slideList;
    if(!list?.playing||!Array.isArray(list.items))return false;
    const current=list.items[list.index];
    if(!valid(current)||!Number.isFinite(list.anchor)||!Number.isFinite(list.position)){
      list.playing=false;
      return false;
    }
    if(list.mode==='manual'&&current.type==='image')return false;
    // All outputs must compute exactly the same new anchor independently.
    // Otherwise the controller's later update would spuriously seek the video.
    const atUs=Math.round(at*1000);
    let time=us(list.position)+Math.max(0,atUs-Math.round(list.anchor*1000));
    if(!Number.isFinite(time)||time<us(current.seconds))return false;
    if(list.mode==='manual'){
      return apply(layer,list.index,deadline(list),current.seconds,false,false,true);
    }
    const items=list.items;
    if(!items.every(valid)){list.playing=false;return false;}
    if(list.shuffle&&list.order&&(!Array.isArray(list.order)||list.order.length!==items.length||
        list.order.some(index=>!Number.isInteger(index)||!items[index]))){list.playing=false;return false;}
    let index=list.index;
    let position=ordinal(list);
    if(list.repeat)time%=items.reduce((sum,item)=>sum+us(item.seconds),0);
    while(time>=us(items[index].seconds)){
      time-=us(items[index].seconds);
      if(++position===items.length){
        if(!list.repeat){
          return apply(layer,index,(atUs-time)/1000,items[index].seconds,false,true);
        }
        position=0;
      }
      index=indexAt(list,position);
    }
    return apply(layer,index,(atUs-time)/1000);
  }
  function command(layer,action,at=now()){
    const list=layer?.slideList;
    if(!Array.isArray(list?.items)||!list.items.length)return false;
    tick(layer,at);
    const n=list.items.length;
    const position=ordinal(list);
    switch(action){
      case 'restart':return apply(layer,indexAt(list,0),at);
      case 'stop':return apply(layer,indexAt(list,0),at,0,false);
      case 'next':
        if(list.mode==='manual'&&position===n-1&&!list.repeat){
          return apply(layer,list.index,at,list.items[list.index].seconds,false,true);
        }
        return apply(layer,indexAt(list,(position+1)%n),at,0,!!(list.playing||list.waiting));
      case 'prev':return apply(layer,indexAt(list,(position+n-1)%n),at,0,!!(list.playing||list.waiting));
      case 'pause':return !list.playing||apply(layer,list.index,at,elapsed(list,at),false);
      case 'play':
        if(list.playing||list.ended)return true;
        return apply(layer,list.index,at,list.waiting?0:list.position,true);
      default:return false;
    }
  }
  const api={start,command,tick,elapsed,deadline,now,valid,ordinal,nextIndex,hidden,MIN,MAX};
  if(typeof module==='object')module.exports=api;
  else root.ShowSlateSequence=api;
})(globalThis);
