'use strict';

const assert = require('assert');
const liveMode = require('../src/live-mode/model.js');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`${name}=true`);
}

check('LIVE_MODE_DECK_MAPS_SCENES_TO_COLUMNS_AND_LAYERS_TO_ROWS_OK', () => {
  const deck = liveMode.buildDeck([
    { id: 'opening', name: 'Opening', layers: [
      { id: 'background', type: 'color', name: 'Background' },
      { id: 'logo', type: 'image', name: 'Logo', livePersistent: true }
    ] },
    { id: 'camera', name: 'Camera', layers: [
      { id: 'camera-card', type: 'capture', name: 'Camera 1' }
    ] }
  ], { previewSceneId: 'camera', programSceneId: 'opening' });
  assert.deepStrictEqual(deck.scenes.map(scene => scene.id), ['opening', 'camera']);
  assert.deepStrictEqual(deck.rows[0].cells.map(cell => cell && cell.id), ['logo', 'camera-card']);
  assert.deepStrictEqual(deck.rows[1].cells.map(cell => cell && cell.id), ['background', null]);
  assert.strictEqual(deck.scenes[0].activeProgram, true);
  assert.strictEqual(deck.scenes[1].activePreview, true);
  assert.strictEqual(deck.rows[0].cells[0].persistent, true);
});

check('LIVE_MODE_PIN_IGNORES_SCENE_LAUNCH_FOR_ITS_ROW_OK', () => {
  const result = liveMode.mergePersistentLayers(
    { id: 'camera', layers: [{ id: 'camera-card', type: 'capture' }, { id: 'new-overlay', type: 'text' }] },
    { id: 'opening', layers: [
      { id: 'background', type: 'color' },
      { id: 'logo-program', programSourceLayerId: 'logo', programSourceSceneId: 'opening', type: 'image', livePersistent: true }
    ] }
  );
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['camera-card', 'logo-program']);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.programLiveRow), [1, 0]);
  assert.strictEqual(result.retained.length, 1);
  const second = liveMode.mergePersistentLayers(result.scene, result.scene);
  assert.deepStrictEqual(second.scene, result.scene);
});

check('LIVE_MODE_PINNED_EXPLICIT_SLOT_IGNORES_COLUMN_REPLACEMENT_OK', () => {
  const result = liveMode.mergePersistentLayers(
    { id: 'sponsor-b', layers: [{ id: 'sponsor-b-logo', type: 'image', name: 'Sponsor B', liveSlot: 'sponsor' }] },
    { id: 'sponsor-a', layers: [{ id: 'sponsor-a-logo', type: 'image', name: 'Sponsor A', liveSlot: 'sponsor', livePersistent: true }] }
  );
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['sponsor-a-logo']);
  assert.strictEqual(result.retained.length, 1);
  assert.strictEqual(result.retained[0].programSourceSceneId, 'sponsor-a');
});

check('LIVE_MODE_PIN_NEVER_USES_DEFAULT_NAMES_AS_SLOT_IDS_OK', () => {
  const target = { id: 'next', layers: [{ id: 'background', type: 'image', name: 'Image' }, { id: 'top', type: 'text' }] };
  const current = { id: 'live', layers: [{ id: 'logo', type: 'image', name: 'Image', livePersistent: true }] };
  const result = liveMode.mergePersistentLayers(target, current);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['background', 'logo']);
  assert.strictEqual(liveMode.layerSlotKey({ type: 'image', name: 'Image' }, 0), 'row:0');
  assert.strictEqual(liveMode.layerSlotKey({ liveSlot: ' Sponsor ' }, 0), 'slot:sponsor');
});

check('LIVE_MODE_PIN_PRESERVES_RUNTIME_AND_DOES_NOT_MUTATE_PREVIEW_OK', () => {
  const target = { id: 'next', layers: [{ id: 'same-id', type: 'image' }, { id: 'top', type: 'text' }] };
  const current = { id: 'live', layers: [{ id: 'same-id', type: 'video', livePersistent: true, playbackPosition: 42, playbackState: 'playing' }] };
  const before = JSON.stringify({ target, current });
  const result = liveMode.mergePersistentLayers(target, current);
  assert.strictEqual(JSON.stringify({ target, current }), before);
  assert.strictEqual(new Set(result.scene.layers.map(layer => layer.id)).size, 2);
  const retained = result.retained[0];
  assert.strictEqual(retained.programSourceLayerId, 'same-id');
  assert.strictEqual(retained.programSourceSceneId, 'live');
  assert.strictEqual(retained.playbackPosition, 42);
  assert.strictEqual(retained.playbackState, 'playing');
  assert.strictEqual(result.scene.layers[0].programSourceSceneId, 'next');
});

check('LIVE_MODE_HIDDEN_PIN_DOES_NOT_SUPPRESS_NEXT_SCENE_OK', () => {
  const result = liveMode.mergePersistentLayers(
    { id: 'next', layers: [{ id: 'next-clip', type: 'video' }] },
    { id: 'live', layers: [{ id: 'hidden', type: 'image', livePersistent: true, visible: false }] }
  );
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['next-clip']);
  assert.strictEqual(result.retained.length, 0);
});

check('LIVE_MODE_MULTIPLE_PINS_FOLLOW_EXPLICIT_SLOTS_WITHOUT_DROPPING_EACH_OTHER_OK', () => {
  const current = { id: 'live', layers: [
    { id: 'back-pin', liveSlot: 'background', livePersistent: true },
    { id: 'front-pin', liveSlot: 'title', livePersistent: true }
  ] };
  const target = { id: 'next', layers: [
    { id: 'new-title', liveSlot: 'title' },
    { id: 'new-background', liveSlot: 'background' }
  ] };
  const result = liveMode.mergePersistentLayers(target, current);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['front-pin', 'back-pin']);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.programLiveRow), [1, 0]);
  assert.strictEqual(result.retained.length, 2);
});

check('LIVE_MODE_PINNED_BACK_ROW_DOES_NOT_JUMP_FORWARD_IN_A_SHORTER_SCENE_OK', () => {
  const current = { id: 'live', layers: [
    { id: 'background-pin', livePersistent: true, programLiveRow: 2 },
    { id: 'front', programLiveRow: 0 }
  ] };
  const target = { id: 'next', layers: [{ id: 'next-front' }] };
  const result = liveMode.mergePersistentLayers(target, current);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['background-pin', 'next-front']);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.programLiveRow), [2, 0]);
  const replacement = liveMode.takeClip(result.scene, { id: 'new-front', layers: [{ id: 'replacement' }] }, 'replacement');
  assert.deepStrictEqual(replacement.scene.layers.map(layer => layer.id), ['background-pin', 'replacement']);
  assert.deepStrictEqual(replacement.scene.layers.map(layer => layer.programLiveRow), [2, 0]);
});

check('LIVE_MODE_CLIP_TAKE_REPLACES_ONE_ROW_WITHOUT_CHANGING_SCENE_OK', () => {
  const program = { id: 'program', name: 'On air', layers: [{ id: 'bottom' }, { id: 'middle' }, { id: 'top', livePersistent: true }] };
  const source = { id: 'preview', layers: [{ id: 'replacement', type: 'video', visible: false }, { id: 'unused' }] };
  const before = JSON.stringify({ program, source });
  const result = liveMode.takeClip(program, source, 'replacement');
  assert.strictEqual(JSON.stringify({ program, source }), before);
  assert.strictEqual(result.scene.id, 'program');
  assert.strictEqual(result.scene.name, 'On air');
  assert.strictEqual(result.rowIndex, 1);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['bottom', 'replacement', 'top']);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.programLiveRow), [2, 1, 0]);
  assert.deepStrictEqual(result.replaced.map(layer => layer.id), ['middle']);
  assert.strictEqual(result.layer.visible, true);
  assert.strictEqual(result.layer.programSourceLayerId, 'replacement');
  assert.strictEqual(result.layer.programSourceSceneId, 'preview');
  assert.strictEqual(result.scene.layers[2].livePersistent, true);
});

check('LIVE_MODE_ALTERNATING_CLIPS_NEVER_ACCUMULATE_IN_A_ROW_OK', () => {
  const a = { id: 'a', layers: [{ id: 'a-background' }, { id: 'a-clip' }] };
  const b = { id: 'b', layers: [{ id: 'b-background' }, { id: 'b-clip' }] };
  let program = a;
  for (let index = 0; index < 20; index++) {
    const source = index % 2 ? a : b;
    const result = liveMode.takeClip(program, source, source.layers[1].id);
    assert.strictEqual(result.scene.layers.length, 2);
    assert.strictEqual(result.scene.layers[0].id, 'a-background');
    assert.strictEqual(result.layer.programLiveRow, 0);
    program = result.scene;
  }
  assert.deepStrictEqual(program.layers.map(layer => layer.id), ['a-background', 'a-clip']);
});

check('LIVE_MODE_CLIP_TAKE_PRESERVES_EMPTY_ROW_POSITIONS_OK', () => {
  const program = { id: 'live', layers: [{ id: 'top' }] };
  const source = { id: 'source', layers: [{ id: 'bottom' }, { id: 'middle' }, { id: 'top-other' }] };
  const first = liveMode.takeClip(program, source, 'bottom');
  assert.deepStrictEqual(first.scene.layers.map(layer => layer.programLiveRow), [2, 0]);
  first.layer.visible = false;
  const second = liveMode.takeClip(first.scene, source, 'middle');
  assert.deepStrictEqual(second.scene.layers.map(layer => layer.id), ['bottom', 'middle', 'top']);
  assert.deepStrictEqual(second.scene.layers.map(layer => layer.programLiveRow), [2, 1, 0]);
  assert.strictEqual(second.scene.layers[0].visible, false);
});

check('LIVE_MODE_EXPLICIT_CLIP_TAKE_REPLACES_PIN_AND_MATCHES_NAMED_SLOT_OK', () => {
  const program = { id: 'live', layers: [{ id: 'pinned', liveSlot: 'sponsor', livePersistent: true }, { id: 'top' }] };
  const source = { id: 'preview', layers: [{ id: 'new', liveSlot: 'Sponsor' }] };
  const result = liveMode.takeClip(program, source, 'new');
  assert.strictEqual(result.rowIndex, 1);
  assert.deepStrictEqual(result.scene.layers.map(layer => layer.id), ['new', 'top']);
  assert.notStrictEqual(result.layer.livePersistent, true);
  assert.deepStrictEqual(result.replaced.map(layer => layer.id), ['pinned']);
});

check('LIVE_MODE_CLIP_IDS_ARE_UNIQUE_WITH_SCENE_SCOPED_PROVENANCE_OK', () => {
  const program = { id: 'live', layers: [{ id: 'shared' }, { id: 'top' }] };
  const source = { id: 'preview', layers: [{ id: 'shared' }] };
  const first = liveMode.takeClip(program, source, 'shared');
  assert.strictEqual(first.scene.layers.length, 2);
  assert.notStrictEqual(first.layer.id, 'shared');
  assert.strictEqual(first.layer.programSourceLayerId, 'shared');
  assert.strictEqual(first.layer.programSourceSceneId, 'preview');
  const second = liveMode.takeClip(first.scene, source, 'shared');
  assert.strictEqual(second.scene.layers.length, 2);
  assert.strictEqual(second.layer.id, first.layer.id);
  assert.strictEqual(new Set(second.scene.layers.map(layer => layer.id)).size, 2);
});

check('LIVE_MODE_INVALID_CLIP_TAKE_IS_A_NOOP_OK', () => {
  const program = { id: 'live', layers: [{ id: 'top' }] };
  const before = JSON.stringify(program);
  assert.strictEqual(liveMode.takeClip(program, { id: 'preview', layers: [] }, 'missing'), null);
  assert.strictEqual(liveMode.takeClip(null, { layers: [{ id: 'clip' }] }, 'clip'), null);
  assert.strictEqual(JSON.stringify(program), before);
});

check('LIVE_MODE_NAVIGATION_AND_PREFERENCES_ARE_BOUNDED_OK', () => {
  const scenes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.strictEqual(liveMode.sceneAtOffset(scenes, 'b', -1).id, 'a');
  assert.strictEqual(liveMode.sceneAtOffset(scenes, 'b', 1).id, 'c');
  assert.strictEqual(liveMode.sceneAtOffset(scenes, 'a', -1).id, 'a');
  assert.deepStrictEqual(liveMode.normalizePreferences({ triggerMode: 'invalid', transition: 'cut' }), { triggerMode: 'preview', transition: 'cut' });
});

const sequence=require('../src/live-mode/sequence.js');
function fixture(repeat=true){
  return {id:'mixed',slideList:{repeat,items:[
    {type:'image',src:'media://a.jpg',seconds:2},
    {type:'video',src:'media://b.mp4',sourceDuration:1,seconds:4},
    {type:'image',src:'media://c.png',seconds:3}
  ]}};
}
check('SLIDESHOW_CLOCK_ADVANCES_WITHOUT_DRIFT_OK',()=>{
  const row=fixture();
  sequence.start(row,1000);
  assert.equal(sequence.tick(row,2999),false);
  assert.equal(sequence.tick(row,3150),true);
  assert.equal(row.src,'media://b.mp4');
  assert.equal(row.playbackState,'playing');
  assert.equal(row.playbackUpdatedAt,3000);
  assert.equal(row.loop,true);
  assert.equal(sequence.tick(row,7000),true);
  assert.equal(row.src,'media://c.png');
  sequence.tick(row,10000+9000*50);
  assert.equal(row.src,'media://a.jpg');
});
check('SLIDESHOW_PAUSE_RESUME_MANUAL_AND_HOLD_OK',()=>{
  const row=fixture(false);
  sequence.start(row,1000);
  sequence.command(row,'pause',3500);
  assert.equal(sequence.tick(row,99999),false);
  assert.equal(row.playbackPosition,.5);
  sequence.command(row,'play',100000);
  assert.equal(sequence.tick(row,103499),false);
  assert.equal(sequence.tick(row,103500),true);
  sequence.tick(row,106500);
  assert.equal(row.slideList.playing,false);
  assert.equal(row.slideList.index,2);
  sequence.command(row,'prev',107000);
  assert.equal(row.playbackState,'paused');
  sequence.command(row,'restart',108000);
  assert.equal(row.slideList.playing,true);
  sequence.command(row,'next',108001);
  assert.equal(row.type,'video');
  sequence.command(row,'stop',108200);
  assert.equal(row.slideList.index,0);
  assert.equal(row.slideList.playing,false);
});
check('SLIDESHOW_INVALID_DURATION_CANNOT_STALL_DECK_OK',()=>{
  for(const bad of [0,-1,Infinity,NaN,0.05,86401]){
    const row=fixture();
    sequence.start(row,1000);
    row.slideList.items[1].seconds=bad;
    assert.equal(sequence.tick(row,3000),false);
    assert.equal(row.slideList.playing,false);
  }
});

check('SLIDESHOW_SINGLE_VIDEO_HOLDS_AT_CUSTOM_CUT_OK',()=>{
  const layer=fixture(false);
  layer.slideList.items=[{type:'video',src:'media://demo.mp4',seconds:2.5,sourceDuration:1}];
  sequence.start(layer,1000);
  sequence.command(layer,'play',2000);
  assert.equal(layer.playbackUpdatedAt,1000);
  assert.equal(sequence.tick(layer,3500),true);
  assert.equal(layer.playbackState,'paused');
  assert.equal(layer.playbackPosition,0.499);
});

check('SLIDESHOW_HOLD_KEEPS_CUE_TIME_SEPARATE_FROM_DECODER_PHASE_OK',()=>{
  for(const [seconds,sourceDuration,frame] of [[2.5,6,2.499],[4,4,3.999],[10,4,1.999],[.9,.3,.299]]){
    const layer=fixture(false);
    layer.slideList.items=[{type:'video',src:'media://end.mp4',seconds,sourceDuration}];
    sequence.start(layer,1000);
    assert.equal(sequence.tick(layer,1000+seconds*1000),true);
    for(const action of ['pause','play','play']){
      assert.equal(sequence.elapsed(layer.slideList,12000),seconds);
      assert.ok(Math.abs(layer.playbackPosition-frame)<1e-6);
      assert.equal(layer.playbackState,'paused');
      assert.equal(layer.slideList.ended,true);
      sequence.command(layer,action,12000);
    }
    sequence.command(layer,'restart',13000);
    assert.equal(layer.slideList.ended,false);
    assert.equal(layer.playbackPosition,0);
  }
});

check('SLIDESHOW_EXACT_FRACTIONAL_AND_DUPLICATE_CUE_BOUNDARIES_OK',()=>{
  const layer=fixture();
  layer.slideList.items=[.1,.2].map(seconds=>({type:'video',src:'media://repeat.mp4',seconds,sourceDuration:1}));
  sequence.start(layer,1000);
  for(const cycle of [1,10,1000,10000]){
    const now=1000+cycle*300;
    sequence.tick(layer,now);
    assert.equal(layer.slideList.index,0);
    assert.equal(layer.playbackUpdatedAt,now);
    sequence.tick(layer,now+100);
    assert.equal(layer.slideList.index,1);
    assert.equal(layer.playbackUpdatedAt,now+100);
  }
});

check('SLIDESHOW_TWO_DECKS_KEEP_DEMO_BOUNDARIES_AND_PAUSE_INDEPENDENT_OK',()=>{
  const a=fixture(), b=fixture();
  a.slideList.items=[3,4,3,6,3].map((seconds,i)=>({
    type:i%2?'video':'image',src:'media://'+i,seconds,sourceDuration:i%2?seconds:0
  }));
  sequence.start(a,1000);
  sequence.start(b,1000);
  sequence.command(b,'pause',3500);
  for(let cycle=0;cycle<30;cycle++){
    [0,3,7,10,16].forEach((start,i)=>{
      const now=1000+19000*cycle+1000*start;
      sequence.tick(a,now+17);
      assert.equal(a.slideList.index,i);
      assert.equal(a.playbackUpdatedAt,now);
      assert.equal(sequence.tick(b,now),false);
    });
  }
  assert.equal(b.playbackPosition,.5);
  sequence.command(b,'next',570000);
  assert.equal(b.playbackState,'paused');
  assert.equal(b.slideList.index,2);
  sequence.command(b,'next',570001);
  assert.equal(b.slideList.index,0);
  assert.equal(b.playbackState,'paused');
});

check('SLIDESHOW_CLOCK_IGNORES_SYSTEM_TIME_ADJUSTMENTS_OK',()=>{
  const layer=fixture();
  const original=Date.now;
  try{
    sequence.start(layer);
    for(const offset of [60000,-60000]){
      Date.now=()=>original()+offset;
      assert.equal(sequence.tick(layer),false);
      assert.ok(sequence.elapsed(layer.slideList,sequence.now())<1);
      assert.equal(layer.slideList.index,0);
    }
  }finally{Date.now=original;}
});

check('SLIDESHOW_MANUAL_WAITS_FOR_OPERATOR_AND_FREEZES_VIDEO_AT_OUT_OK',()=>{
  const layer=fixture(false);
  const list=layer.slideList;
  list.mode='manual';
  list.hideAtEnd=true;
  sequence.start(layer,1000);
  assert.equal(sequence.deadline(list),Infinity);
  assert.equal(sequence.tick(layer,90000),false);
  assert.equal(sequence.elapsed(list,90000),0);
  sequence.command(layer,'next',90000);
  assert.equal(layer.playbackState,'playing');
  assert.equal(sequence.deadline(list),94000);
  sequence.tick(layer,98000);
  assert.equal(list.index,1);
  assert.equal(list.waiting,true);
  assert.equal(layer.playbackPosition,.999);
  assert.equal(layer.playbackState,'paused');
  assert.equal(sequence.hidden(list),false);
  sequence.command(layer,'play',100000);
  assert.equal(layer.playbackPosition,0);
  sequence.tick(layer,106000);
  sequence.command(layer,'next',106001);
  assert.equal(list.index,2);
  assert.equal(list.playing,true);
  assert.equal(sequence.tick(layer,150000),false);
  sequence.command(layer,'next',150001);
  assert.equal(sequence.hidden(list),true);
  sequence.command(layer,'restart',150002);
  assert.equal(sequence.hidden(list),false);
  sequence.command(layer,'pause',150003);
  sequence.command(layer,'next',150004);
  assert.equal(layer.playbackState,'paused');
  assert.equal(list.index,1);
});

check('SLIDESHOW_SHUFFLE_KEEPS_ONE_ORDER_ACROSS_IPC_RESTART_AND_LATE_OUTPUT_OK',()=>{
  const layer=fixture();
  const list=layer.slideList;
  list.shuffle=true;
  const items=JSON.stringify(list.items);
  sequence.start(layer,1,false);
  assert.equal(list.index,0);
  sequence.start(layer,1000,true,12345);
  assert.deepEqual([...list.order].sort(),[0,1,2]);
  assert.notDeepEqual(list.order,[0,1,2]);
  const late=JSON.parse(JSON.stringify(layer));
  const order=list.order.slice();
  let at=1000;
  for(let i=0;i<20;i++){
    assert.equal(list.index,order[i%3]);
    assert.equal(sequence.ordinal(list),i%3);
    assert.equal(sequence.nextIndex(list),order[(i+1)%3]);
    at+=list.items[list.index].seconds*1000;
    sequence.tick(layer,at+13);
  }
  sequence.tick(late,at+31);
  assert.deepEqual(late,layer);
  sequence.command(layer,'restart',at+100);
  assert.equal(list.index,order[0]);
  sequence.command(layer,'prev',at+101);
  assert.equal(list.index,order[2]);
  sequence.command(layer,'next',at+102);
  assert.equal(list.index,order[0]);
  sequence.command(layer,'stop',at+103);
  assert.equal(list.index,order[0]);
  list.repeat=false;
  list.hideAtEnd=true;
  sequence.start(layer,1000,true,12345);
  assert.deepEqual(list.order,order);
  sequence.tick(layer,12000);
  assert.equal(list.index,order[2]);
  assert.equal(list.ended,true);
  assert.equal(sequence.hidden(list),true);
  assert.equal(layer.playbackState,'paused');
  assert.equal(sequence.nextIndex(list),-1);
  assert.equal(JSON.stringify(list.items),items);
});

console.log(`LIVE_MODE_MODEL_TESTS_OK count=${passed}`);
