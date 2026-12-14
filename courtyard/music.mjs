// After Hours: a 16-bar score in D minor. Render once, off the game clock.
export function renderScore() {
  const beat=.6,bar=4*beat,duration=16*bar,rate=24000;
  const ctx=new OfflineAudioContext(2,Math.round(rate*duration),rate);
  const hz=note=>440*2**((note-69)/12);
  const pan=position=>{
    const bus=ctx.createStereoPanner();
    bus.pan.value=position;
    bus.connect(ctx.destination);
    return bus;
  };
  const left=pan(-.54),right=pan(.54),center=ctx.destination;
  function voice(bus,type,pitch,start,length,peak,rise=.009,endPitch=pitch) {
    const end=Math.min(duration-.005,start+length);
    if(end<=start+rise)return;
    const tone=ctx.createOscillator(),env=ctx.createGain();
    tone.type=type;
    tone.frequency.setValueAtTime(hz(pitch),start);
    if(endPitch!==pitch)tone.frequency.exponentialRampToValueAtTime(hz(endPitch),end);
    env.gain.setValueAtTime(0,start);
    env.gain.linearRampToValueAtTime(peak,start+rise);
    env.gain.exponentialRampToValueAtTime(.0001,end);
    tone.connect(env).connect(bus);
    tone.start(start);tone.stop(end);
  }

  const chords=[[38,45,53],[38,46,52],[34,41,50],[36,43,51],
    [31,38,46],[34,41,52],[33,40,53],[33,40,49]];
  const motif=[74,75,69,72,70,67,65,69];
  for(let n=0;n<16;n++) {
    const start=n*bar,[root,fifth,high]=chords[n%8];
    const swell=n>=8 && n<15;
    voice(left,'triangle',fifth+.06,start,bar*1.45,.064,.77);
    voice(right,'sine',high-.09,start,bar*1.65,.096,1.13);
    voice(center,'sine',root,start,bar*1.32,.13,.3);

    // A heartbeat under a 3+3+2 ostinato, with a breath before the loop returns.
    for(const step of [0,3,6,8,11,14]) {
      if(n===15 && step>=8)break;
      const t=start+step*beat/4;
      if(step%8===0) {
        voice(center,'sine',48,t,.33,.32,.007,27);
        voice(center,'sine',43,t+.16,.22,.14,.006,32);
      }
      const accent=step%8===6;
      voice(accent?right:left,'triangle',accent?fifth:root+12,t,.48,accent?.084:.112);
      voice(center,'triangle',(accent?fifth:root)+24,t+.018,.36,accent?.078:.053,.018);
      if(swell || accent)voice(right,'triangle',88+(step%5),t+beat/4,.075,.031,.002,62);
    }
    if(n%2 || swell) {
      const key=motif[n%8],at=start+beat*(n%2?.5:1);
      voice(right,'sine',key,at,1.75,.089,.026);
      voice(left,'triangle',key-12,at+beat*.75,1.6,.039,.035);
      voice(left,'sine',key+(n%2?-5:1),at+beat*1.5,1.39,.046,.019);
    }
  }
  return ctx.startRendering();
}

export async function createMusic(audio) {
  const buffer=await renderScore();
  let source,gain,filter,start,offset=0,level=0;
  return next=>{
    if(level===next)return;
    level=next;
    const now=audio.currentTime;
    if(!next) {
      offset=(offset+now-start)%buffer.duration;
      gain.gain.setTargetAtTime(0,now,.028);
      source.stop(now+.16);
      source=null;
      return;
    }
    if(!source) {
      source=audio.createBufferSource();
      source.buffer=buffer;
      source.loop=true;
      gain=audio.createGain();gain.gain.value=0;
      filter=audio.createBiquadFilter();
      filter.type='lowpass';filter.Q.value=.35;
      source.connect(filter).connect(gain).connect(audio.destination);
      const nodes=[source,filter,gain];
      source.onended=()=>nodes.forEach(n=>n.disconnect());
      start=now;
      source.start(now,offset);
    }
    filter.frequency.setTargetAtTime([0,730,1650,4900][level],now,.25);
    gain.gain.setTargetAtTime([0,.155,.285,.365][level],now,.18);
  };
}
