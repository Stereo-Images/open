const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./support/harness.cjs');

test('music playback is requested before opening the device and retained for Replay',async()=>{
  const h=harness();
  const events=[];
  let type='auto';
  h.sandbox.navigator.audioSession={
    get type(){return type;},
    set type(value){type=value;events.push(value);}
  };
  const Context=h.sandbox.AudioContext;
  h.sandbox.AudioContext=class extends Context{
    constructor(){events.push('context');super();}
  };
  h.sandbox.document.getElementById('songDuration').value='short';
  await h.api.startFromUI();
  assert.deepEqual(events,['playback','context']);
  assert.equal(h.api.state().isPlaying,true);
  const {audioContext,bus}=h.api.state();
  assert.deepEqual(bus.masterGain.connections,[audioContext.destination,bus.streamDest]);
  h.api.stopAllManual(false);
  h.advance(0.2);
  assert.equal(bus.streamDest.stream.getTracks()[0].stopped,true);
  await h.api.replayLastPerformance();
  assert.equal(h.api.state().isPlaying,true);
  assert.equal(h.api.state().audioContext,audioContext);
  assert.equal(type,'playback');
  assert.deepEqual(events,['playback','context']);
  h.sandbox.__OPEN_PLAYER_KILL__();
});

for(const support of ['missing','rejected type','unavailable session']){
  test(`Play works when AudioSession has ${support}`,async()=>{
    const h=harness();
    if(support==='rejected type'){
      h.sandbox.navigator.audioSession={set type(value){throw new Error('unsupported session type');}};
    }else if(support==='unavailable session'){
      Object.defineProperty(h.sandbox.navigator,'audioSession',{get(){throw new Error('unavailable');}});
    }
    h.sandbox.document.getElementById('songDuration').value='short';
    await h.api.startFromUI();
    assert.equal(h.api.state().isPlaying,true);
    assert.equal(h.contexts.length,1);
    const {audioContext,bus}=h.api.state();
    assert.ok(bus.masterGain.connections.includes(audioContext.destination));
    h.sandbox.__OPEN_PLAYER_KILL__();
  });
}
