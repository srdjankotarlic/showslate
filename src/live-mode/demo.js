// Guided playback is opt-in, in a fresh local profile. An operator command ends the tour.
(async()=>{
  if(new URLSearchParams(location.search).get('studioDemo')!=='1')return;
  document.title='ShowSlate Studio  /  DEMO';
  for(let n=0;n<120&&!showAutosaveReady;n++)await new Promise(r=>setTimeout(r,60));
  if(!showAutosaveReady)return;
  const result=await importPortableShow({confirmed:true,silent:true,testPath:':studio-demo:'});
  if(!result.ok){console.error(result.error);return;}
  const tour=document.createElement('button');
  tour.id='studioTour';
  tour.style.cssText='flex:none;color:#ffcd75!important;font:600 13px Bahnschrift!important;border:1px solid #806439!important;background:#302a20!important;max-width:32vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
  document.querySelector('.topbar .studio-space').before(tour);
  tour.style.order='-1';
  tour.setAttribute('aria-label','Zaustavi ili ponovi demo');
  let timer,active=false;
  const step=(name,delay,next)=>{
    if(!active)return;
    tour.textContent='■   '+name;
    tour.title='Zaustavi demonstraciju';
    console.info('STUDIO_DEMO',name);
    timer=setTimeout(next,delay);
  };
  function play(scene,layer){
    if(!conferenceLiveMode||!active||!liveModeScenes().find(s=>s.id===scene)){stop();return false;}
    selectLiveModeClip(scene,layer,{previewOnly:true});
    takeLiveModeScene(scene);
    slideDeckRefresh();
    return true;
  }
  function begin(){
    active=true;
    if(!liveModeScenes().some(s=>s.id==='auto-A')){stop();return;}
    setConferenceLiveMode(true);
    liveModePreferences.triggerMode='preview';liveModePreferences.transition='cut';
    if(play('auto-A','clip-A'))step('Auto Follow   /   A → B → C',11500,fade);
  }
  function fade(){
    studioFollow.cancel(true);
    if(play('fade','fade-list'))step('Slideshow   /   Fade 350 ms',19200,manual);
  }
  function manual(){
    if(!play('manual','manual-list'))return;
    let n=1;
    function next(){
      if(!active)return;
      if(n>1)document.querySelector('#slideTransport [data-slide="next"]')?.click();
      step('Manual   /   '+(n===1?'Page Down':'Next   '+n+'/3'),3500,n++<3?next:begin);
    }
    next();
  }
  function stop(){
    if(!active)return;
    active=false;clearTimeout(timer);
    studioFollow.cancel(true);
    tour.textContent='▶   Ponovi demo';
    tour.title='Pokreni Auto Follow i Slideshow';
  }
  tour.onclick=()=>active?stop():begin();
  for(const type of ['pointerdown','keydown'])window.addEventListener(type,e=>{
    if(!active||!e.isTrusted||tour.contains(e.target))return;
    if(type==='keydown'&&['Control','Shift','Alt','Meta','Tab'].includes(e.key))return;
    stop();
  },true);
  begin();
})().catch(error=>console.error('STUDIO_DEMO_ERROR',error));
