(function(root){
  'use strict';
  const actions=['off','next','prev','random','first','last','jump','stop'];
  function normalize(raw={}){
    raw=raw||{};
    const seconds=Number(raw.seconds);
    return {action:actions.includes(raw.action)?raw.action:'off',
      seconds:Number.isFinite(seconds)&&seconds>=.1&&seconds<=86400?seconds:0,
      loops:Math.min(100,Math.max(1,Math.trunc(Number(raw.loops))||1)),
      wrap:raw.wrap===true,target:String(raw.target||'')};
  }
  function span(layer,config,duration=0){
    if(config.seconds)return config.seconds*config.loops;
    if(layer.slideList){
      if(layer.slideList.mode==='manual')return Infinity;
      const length=layer.slideList.items?.reduce((sum,item)=>sum+Number(item?.seconds),0);
      return length>0 ? length*config.loops : Infinity;
    }
    if(layer.type==='video'){
      const end=Number(layer.outPoint)||Number(layer.sourceDuration)||duration;
      const length=end-Math.max(0,Number(layer.inPoint)||0);
      return length>0?length*config.loops/(Number(layer.playbackRate)||1):Infinity;
    }
    return 5*config.loops;
  }
  function cells(scenes,index){
    return scenes.filter(scene=>scene&&!scene.internal).map(scene=>({scene,layer:scene.layers?.at(-1-index)}))
      .filter(cell=>cell.layer&&cell.layer.visible!==false);
  }
  function destination(items,sceneId,config,random=Math.random){
    const current=items.findIndex(entry=>entry.scene.id===sceneId);
    if(current<0||items.length<2)return null;
    let index=-1;
    switch(config.action){
      case 'next': index=current+1;break;
      case 'prev': index=current-1;break;
      case 'first':index=0;break;
      case 'last':index=items.length-1;break;
      case 'jump':index=items.findIndex(entry=>entry.scene.id===config.target);break;
      case 'random':
        index=Math.floor(random()*(items.length-1));
        if(index>=current)index++;
        break;
      default:return null;
    }
    if(config.wrap&&['next','prev'].includes(config.action))index=(index+items.length)%items.length;
    return index===current?null:items[index]||null;
  }
  const api={normalize,cells,span,destination};
  if(typeof module==='object')module.exports=api;
  else root.ShowSlateFollow=api;
})(globalThis);
