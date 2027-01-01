import ground from './.build/ground.json';
import {addPlayer, alignCar, ammoFor, areaFor, available, BLASTERS, BLASTER_SLOTS, CAPACITY, carAt, carCondition,
  CHARACTERS, CHAT_LIMIT, clamp, COLORS, createWorld, doorAt, drawProgress, ease, emptyInput, insideCharge,
  ITEM_COLORS, levelFrom, markerVisible, MAX_HEALTH, PROTOCOL, REJOIN_GRACE_MS,
  restart, RUN_SPEED, RUSH_TIME, SHELL, SHIELDS, STEP, target, TARGET_COUNT, tick, vehicleArmour, VERSUS_GOAL, WALK_SPEED,
  wrapAngle} from './world.mjs';
import {makeView,scopeProgress} from './view.mjs';
import {createMusic} from './music.mjs';

const $=id=>document.getElementById(id);
const show=(id,visible)=>{$(id).hidden=!visible;};
function text(id,s) {
  if ($(id).textContent!==s)$(id).textContent=s;
}
const canvas=$('view'),dialog=$('dialog');
const chatForm=$('chatForm'),chatInput=$('chatInput'),chatLog=$('chatLog');
chatInput.maxLength=CHAT_LIMIT;
const hosted=/^https?:$/.test(location.protocol);
const roomServer=document.querySelector('meta[name="room-server"]')?.content;
const roomInLink=()=>new URLSearchParams(location.hash.slice(1)).get('room');
const ruleInLink=()=>new URLSearchParams(location.hash.slice(1)).get('mode')==='versus'?'versus':'coop';
const level=levelFrom(ground);
const touch=matchMedia('(pointer:coarse)');
const keys=new Set();
const radar=$('radar').getContext('2d');
const cells=Array.from({length:SHIELDS},()=>document.createElement('i'));
$('cells').append(...cells);
$('shield').setAttribute('aria-valuemax',SHIELDS);
$('health').setAttribute('aria-valuemax',MAX_HEALTH);
let view,world,mode='menu',panel='',id='solo',socket,latest,previousRound=0;
let rejoin,retryTimer,rejoinUntil;
let input=emptyInput(),pending=0,lookPointer,walkPointer,padX=0,padY=0;
let mouseFire=false,mouseFocus=false,touchFocus=false,firePointer,onlineFrame=0,tipUntil=0,hitUntil=0,noticeUntil=0;
let roster='',inviteLink='',sound=true,audio=null,locked=false;
let music=true,score,preparingScore=false;
let footstep=0,previousZone='',lastRush=0,seenDone=false,finishTime=0;
let previousCar=-1,brakePointer,orbit=0,orbitUntil=0;
let lastCharge,damageUntil=0;
let restoreLock=false;
const me=()=>world.players.find(p=>p.id===id);
const active=()=>mode!=='menu'&&!dialog.open&&chatForm.hidden&&!world.done&&!me().respawnAt;
const trapKey=()=>mode==='online'?'B':'T';

function portrait(slot) {
  const image=document.createElement('i');
  image.className='portrait';
  image.style.backgroundPosition=`${slot*100/(CAPACITY-1)}% 0`;
  image.style.color=COLORS[slot];
  image.setAttribute('role','img');
  image.setAttribute('aria-label',CHARACTERS[slot]);
  image.title=CHARACTERS[slot];
  return image;
}

const album=$('album');
const cards=[
  ['ארל מלך היונים','Earl shares his popcorn with a crowned pigeon.'],
  ['ויקטור גרבוני','Victor meets a mischievous striped sock puppet.'],
  ['נועה, נוע!','General Noa marches with three ducklings.'],
  ['רפי קסטה','Rafi is tangled in his summer mixtape.'],
  ['נטי שקית שקל','A bubblegum bubble and a bursting one-shekel bag of sweets.']
];
let cardIndex=0;
const cardPosition=i=>`${i*100/(cards.length-1)}% 0`;

function viewCard(index) {
  cardIndex=(index+cards.length)%cards.length;
  const [nickname,description]=cards[cardIndex];
  $('cardFront').style.backgroundPosition=cardPosition(cardIndex);
  $('cardFront').setAttribute('aria-label',description);
  text('cardLabel',`${CHARACTERS[cardIndex]??'Bonus'} · ${cardIndex+1} / ${cards.length}`);
  text('cardNickname',nickname);
  if(!album.open)album.showModal();
}

for(const index of cards.keys()) {
  const card=document.createElement('button'),art=document.createElement('i');
  card.setAttribute('aria-label',`View ${CHARACTERS[index]??'bonus'} card`);
  card.setAttribute('aria-haspopup','dialog');
  art.className='cardArt';
  art.style.backgroundPosition=cardPosition(index);
  card.append(art,CHARACTERS[index]??'Bonus');
  card.onclick=()=>viewCard(index);
  $('cast').append(card);
}
$('cards').onclick=()=>viewCard(0);
$('prevCard').onclick=()=>viewCard(cardIndex-1);
$('nextCard').onclick=()=>viewCard(cardIndex+1);
$('closeCards').onclick=()=>album.close();
album.addEventListener('keydown',e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
    e.preventDefault();
    viewCard(cardIndex+(e.key==='ArrowLeft'?-1:1));
  }
});

function toast(message) {
  text('notice',message);
  show('notice',true);
  noticeUntil=performance.now()+2450;
}

function unlockSound() {
  if (!sound || !window.AudioContext)return;
  audio??=new AudioContext();
  if (audio.state==='suspended')audio.resume();
}

function updateMusic() {
  if(!sound||!music||mode==='menu'||dialog.open||world.done||document.hidden||audio?.state!=='running') {
    score?.(0);
    return;
  }
  if(!score) {
    if(preparingScore)return;
    preparingScore=true;
    createMusic(audio).then(play=>{
      score=play;
      updateMusic();
    },error=>{
      music=false;
      console.error('Could not render music:',error);
      $('soundtrack').disabled=true;
      $('soundtrack').setAttribute('aria-pressed','false');
      text('musicLabel','Music unavailable');
      toast('Music unavailable · Game sounds still work');
    });
    return;
  }
  const p=me();
  const danger=world.charge || p.shields===1 || p.health<=30 || p.speed>9 || p.rush>0;
  score(mode==='explore'?1:danger?3:2);
}

function chirp(start,end,time,volume) {
  if (!sound || audio?.state!=='running')return;
  const wave=audio.createOscillator(),gain=audio.createGain(),now=audio.currentTime;
  wave.type='sine';
  wave.frequency.setValueAtTime(start,now);
  wave.frequency.exponentialRampToValueAtTime(end,now+time);
  gain.gain.setValueAtTime(.001,now);
  gain.gain.linearRampToValueAtTime(volume,now+.012);
  gain.gain.exponentialRampToValueAtTime(.0001,now+time);
  wave.connect(gain).connect(audio.destination);
  wave.start();wave.stop(now+time+.01);
}

function flutter() {
  if (!sound || audio?.state!=='running')return;
  const now=audio.currentTime;
  const data=audio.createBuffer(1,Math.ceil(audio.sampleRate*.46),audio.sampleRate);
  const a=data.getChannelData(0);
  for (let i=0;i<a.length;i++) {
    const t=i/audio.sampleRate;
    a[i]=(Math.random()-.5)*.12*Math.sin(t*25)**6*Math.exp(-t*3.2);
  }
  const source=audio.createBufferSource(),filter=audio.createBiquadFilter();
  source.buffer=data;filter.type='bandpass';filter.frequency.value=960;
  source.connect(filter).connect(audio.destination);
  source.start(now);
}

function boomSound(kind='blast',volume=1) {
  if(!sound||audio?.state!=='running')return;
  const snap=kind==='sniper',launch=kind==='bazooka',cannon=kind==='shell';
  const length=snap?.34:launch?.51:cannon?1.05:.69;
  chirp(snap?230:cannon?110:156,cannon?28:39,length*.74,(cannon?.14:.095)*volume);
  const buf=audio.createBuffer(1,Math.floor(audio.sampleRate*length),audio.sampleRate);
  const channel=buf.getChannelData(0);
  for(let j=0;j<channel.length;j++)channel[j]=(Math.random()-.5)*.49*volume*Math.exp(-(launch?4:cannon?5:7)*j/channel.length);
  const wave=audio.createBufferSource(),filter=audio.createBiquadFilter();
  wave.buffer=buf;
  filter.type='lowpass';
  filter.frequency.setValueAtTime(snap?4800:launch?930:cannon?3100:2250,audio.currentTime);
  filter.frequency.exponentialRampToValueAtTime(launch?2450:cannon?90:120,audio.currentTime+length*.62);
  wave.connect(filter).connect(audio.destination);
  wave.start();
}

const tankAt=p=>p.car>=0 && world.cars[p.car].model.kind==='tank';

function vehicleControls(p) {
  const driving=p.car>=0,tank=tankAt(p);
  previousCar=p.car;
  orbit=0;
  $('hud').classList.toggle('driving',driving);
  $('hud').classList.toggle('tank',tank);
  for(const key of ['equip','focus'])show(key,!driving&&mode!=='explore');
  show('fire',mode!=='explore');
  $('fire').setAttribute('aria-label',tank?'Fire shell':'Pulse');
  show('dash',driving);show('brake',driving);show('jump',!driving);
  const name=driving && world.cars[p.car].model.name;
  show('modelName',!!name);
  if(name)text('modelName',name);
}

function feedback(p,dt) {
  if(p.rush>lastRush+.12)chirp(320,1250,.23,.053);
  lastRush=p.rush;
  if(p.zone!==previousZone||p.car!==previousCar) {
    input=emptyInput(p.yaw,p.pitch);
    neutral();
    footstep=Math.floor(2*p.stride);
  }
  if(p.car!==previousCar) {
    vehicleControls(p);
    tipUntil=performance.now()+5400;
    chirp(160,p.car>=0?420:95,.16,.06);
  }
  if(p.car>=0) {
    // The view swings back behind a moving car unless the driver is aiming; a turret stays where it was laid.
    const aiming=mouseFire||!!firePointer||keys.has('KeyF')||performance.now()<orbitUntil;
    if(!tankAt(p) && p.speed>1 && !aiming)orbit*=Math.exp(-dt*5);
    input.aim=orbit;
    p.yaw=p.heading+orbit;
    p.pitch=input.pitch;
  }
  if(p.zone!==previousZone) {
    previousZone=p.zone;
    toast(p.zone==='sky'?'Sky Court  ·  Apartment gallery':'Back in the park');
    chirp(343,713,.23,.047);
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
      canvas.animate([{filter:'brightness(1.46)'},{filter:'brightness(1)'}],{duration:293,easing:'ease-out'});
  }
  const beat=Math.floor(2*p.stride);
  if(footstep!==beat) {
    footstep=beat;
    if(p.speed>.55 && p.grounded)chirp(beat%2?116:122,51,.091,.032+.002*p.speed);
  }
}

function neutral() {
  keys.clear();
  padX=padY=0;
  lookPointer=walkPointer=firePointer=brakePointer=null;
  mouseFire=mouseFocus=touchFocus=false;
  $('fire').classList.remove('held');
  $('brake').classList.remove('held');
  $('pad').classList.remove('sprint');
  input={...emptyInput(input.yaw,input.pitch),draw:input.draw};
  $('pad').firstElementChild.style.transform='';
  sendControls();
}

function release() {
  locked=false;
  if(document.pointerLockElement)document.exitPointerLock();
}

function capture() {
  canvas.focus({preventScroll:true});
  if(touch.matches||!canvas.requestPointerLock||document.pointerLockElement)return;
  const acquisition=canvas.requestPointerLock();
  acquisition?.catch(()=>toast('Drag to look, or use the arrow keys.'));
}

function openChat() {
  if(mode!=='online'||dialog.open||!latest||world.done)return;
  neutral();
  restoreLock=document.pointerLockElement===canvas;
  release();
  chatForm.hidden=false;
  $('chat').setAttribute('aria-expanded','true');
  chatLog.scrollTop=chatLog.scrollHeight;
  chatInput.focus({preventScroll:true});
}

function closeChat(returnToPlay=true) {
  if(chatForm.hidden)return;
  chatForm.hidden=true;
  chatInput.value='';
  $('chat').setAttribute('aria-expanded','false');
  if(!returnToPlay)return;
  if(restoreLock)capture();
  else canvas.focus({preventScroll:true});
}

function receiveChat(msg) {
  const follow=!chatForm.hidden&&chatLog.scrollTop+chatLog.clientHeight>=chatLog.scrollHeight-1;
  const line=document.createElement('div');
  const sender=document.createElement('bdi'),body=document.createElement('bdi');
  sender.textContent=msg.name;
  sender.style.color=COLORS[msg.slot];
  body.textContent=msg.text;
  line.append(sender,': ',body);
  chatLog.append(line);
  if(chatLog.childElementCount>24)chatLog.firstElementChild.remove();
  if(follow)chatLog.scrollTop=chatLog.scrollHeight;
}

function modal(which,title,description,items) {
  panel=which;
  closeChat(false);
  neutral();
  release();
  text('dialogTitle',title);
  text('message',description);
  show('cast',which==='enter'||which==='offline');
  for (const key of ['keymap','share','enter','offline','resume','again','problem'])show(key,items.includes(key));
  text('back',mode==='menu'?'Back':mode==='online'?'Leave room':'Main menu');
  for(const key of ['copyHint','copyKey','chatHint','chatKeys'])show(key,mode==='online');
  text('trapShortcut',trapKey());
  show('gearHint',mode!=='explore');
  $('keyboard').open=!touch.matches&&innerHeight>=760&&mode!=='online';
  if(!dialog.open)dialog.showModal();
  if(items.includes('enter')) {
    $('name').focus({preventScroll:true});
    dialog.scrollTop=0;
  }
  else if(items.includes('resume'))$('resume').focus();
  else if(items.includes('again'))$('again').focus();
  else $('back').focus();
}

function disconnect() {
  const previous=socket;
  closeChat(false);
  chatLog.replaceChildren();
  clearTimeout(retryTimer);
  rejoin=null;
  socket=null;
  latest=null;
  if(previous)previous.close(1000);
}

function home(clearRoom=false) {
  release();disconnect();
  if(dialog.open)dialog.close();
  if(clearRoom&&hosted)history.replaceState(null,'',location.pathname);
  mode='menu';panel='';id='solo';previousRound=0;
  input=emptyInput();world=createWorld(level);addPlayer(world,id,'Earl');
  show('menu',true);show('hud',false);show('homeError',false);show('notice',false);
  text('groupName',!hosted?'Multiplayer':roomInLink()?'Join room':'Create room');
  text('netMode',hosted?'Solo + private rooms':'Offline');
  inviteLink='';roster='';
  if(hosted&&roomInLink())enterRoom();
}

function begin() {
  if(album.open)album.close();
  if(dialog.open)dialog.close();
  closeChat(false);
  panel='';roster='';pending=0;hitUntil=0;seenDone=false;finishTime=0;
  previousZone=me().zone;
  footstep=0;lastRush=0;lastCharge=null;damageUntil=0;
  show('menu',false);show('hud',true);show('notice',false);
  for(const key of ['invite','team','players','chat','chatLog'])show(key,mode==='online');
  text('trapKey',trapKey());
  $('trap').title=`Drop Flux trap (${trapKey()})`;
  vehicleControls(me());
  $('taskSvg').setAttribute('href',mode==='explore'?'#walk':'#pulse');
  tipUntil=performance.now()+7400;
  hud(performance.now());
}

function solo(walkOnly) {
  unlockSound();
  disconnect();
  mode=walkOnly?'explore':'solo';
  world=createWorld(level,mode);id='solo';
  addPlayer(world,id,'Earl');
  input=emptyInput();
  begin();capture();
}

function controls() {
  if(panel==='complete'||panel==='lost')return;
  const online=mode==='online';
  text('resume','Resume');
  if(online)setInvite();
  modal('controls',mode==='menu'?'Controls':online?'Room menu':'Paused',
    mode!=='menu'&&me().car>=0?'Cross curbs, low obstacles and ramps. Reverse with S, or pull back on the pad. Use Q or Exit car to park.':
    online?'The room stays live. Use the mint lifts to travel between the park and the lofts.':
    mode==='explore'?'Follow the mint arrows out to the streets, or take a lift to the lofts.':
    'Solo: tag 10 bots to win. Dodge the red circle or tag the charging bot to restore a shield. Mint arrows boost speed.',
    ['keymap',...(mode!=='menu'?['resume']:[]),...(online?['share']:[])]);
}

function resume() {
  if(!dialog.open || mode==='menu' || world.done || panel==='reconnect')return;
  dialog.close();panel='';pending=0;capture();unlockSound();
}

function completed() {
  const host=mode!=='online'||world.host===id;
  const seconds=Math.ceil(world.time);
  const minutes=Math.floor(seconds/60),secs=String(seconds%60).padStart(2,'0');
  const mine=me().tags;
  if(mode==='solo' && me().shields===0) {
    chirp(265,69,.52,.06);
    modal('complete','Tagged out!',`You tagged ${mine} of ${TARGET_COUNT} bots in ${minutes}:${secs}. Dodge the red circle or tag the charging bot to restore a shield.`,['again']);
    return;
  }
  const label=world.mode==='versus'?`${world.winner.name} finished with ${VERSUS_GOAL} KOs. Your score: ${mine}.`:
    mode==='online'?`Your team tagged ${TARGET_COUNT} bots in ${minutes}:${secs}. You tagged ${mine}.`
    :`You tagged ${TARGET_COUNT} bots in ${minutes}:${secs}.`;
  if(panel!=='complete')chirp(415,1245,.56,.065);
  const title=world.mode!=='versus'?'Courtyard clear!':world.winner.id===id?'You won!':'Round over';
  modal('complete',title,label+(host?'':' Waiting for the host to play again.'),host?['again']:[]);
}

function enterRoom() {
  if(!hosted) {
    modal('offline','Play with friends','The offline file plays solo. Host a private room to give each player a different character.',['offline']);
    return;
  }
  const joining=!!roomInLink();
  show('rules',!joining);
  show('hostCodeField',false);
  $('hostCode').value='';
  text('connect',joining?'Join room':'Create room');
  $('connect').disabled=false;
  const vs=ruleInLink()==='versus';
  modal('enter',joining?(vs?'Join Versus':'Join co-op'):'Private room',
    joining?(vs?'First to seven KOs wins. Your character is assigned when you join.':
      'Tag ten bots together. Your character is assigned when you join.'):
    'Invite up to three friends. Each player gets a different character automatically.',['enter']);
}

function setInvite() {
  $('address').value=inviteLink;
  const local=['localhost','127.0.0.1','[::1]'].includes(new URL(inviteLink).hostname);
  text('scope',local?'This link only works here. For trusted Wi-Fi, restart with node server.cjs --lan and create the room at the address it prints.':
    'Anyone with this link can join while the room is open. Share it privately.');
  text('copy','Copy link');
  show('nativeShare',!local&&typeof navigator.share==='function');
}

function showInvite() {
  if(mode!=='online'||!inviteLink||world.done)return;
  setInvite();
  const title=world.mode==='versus'?'Versus · Players only':'Courtyard · Co-op';
  modal('invite','Invite friends',`${title}. You’re playing as ${CHARACTERS[me().slot]}. Send this link to up to three friends.`,['share','resume']);
  text('resume','Enter park');
}

async function shareInvite() {
  try {
    await navigator.share({title:'Courtyard Tag',text:world.mode==='versus'?'Join my Versus room':'Join my co-op room',url:inviteLink});
  } catch(e) {
    if(e.name!=='AbortError')text('scope','Sharing was unavailable. Use Copy link instead.');
  }
}

async function copyInvite() {
  if(!inviteLink)return;
  try {
    await navigator.clipboard.writeText(inviteLink);
    if(dialog.open)text('copy','Copied');
    else toast('Invitation copied');
  } catch {
    if(!dialog.open)showInvite();
    $('address').select();
    text('scope','The browser blocked clipboard access. Copy the selected link manually.');
  }
}

function errorRoom(message,code) {
  disconnect();
  if(mode==='menu'){
    $('connect').disabled=false;
    text('connect',roomInLink()?'Try joining again':'Try again');
    show('problem',true);text('problem',message);
  } else {
    const hint=code==='NOT_FOUND'?'Start a new room or ask for a new invitation.':
      'Return to the menu and open your invitation again to rejoin.';
    modal('lost','Connection lost',`${message} ${hint}`,[]);
  }
}

function sendControls() {
  if(mode==='online' && latest && socket?.readyState===WebSocket.OPEN && !world.done) {
    socket.send(JSON.stringify({type:'input',input}));
    input.tap=input.jump=input.use=input.trap=input.toss=false;
    input.select=0;
    input.stance='';
    onlineFrame=performance.now();
  }
}

function networkCars(poses,k) {
  world.cars.forEach((car,i)=>{
    const state=poses[i],factor=!!state.hp!==!!car.hp?1:k;
    carCondition(world,car,state.hp,state.returnAt);
    for(const key of ['x','y','z','yaw','tilt','bank','speed','steer','travel'])
      car[key]+=(state[key]-car[key])*factor;
    car.turret+=wrapAngle(state.turret-car.turret)*factor;
    car.course=car.yaw-state.drift;
    alignCar(car);
  });
}

function applyState(msg,joining) {
  const previousHost=world.host;
  const first=mode!=='online',fresh=!latest||msg.round!==previousRound;
  if(first||fresh) {
    previousRound=msg.round;
    const {level:map,cars}=createWorld(level,msg.mode);
    world={...structuredClone(msg),level:map,cars};
    networkCars(msg.cars,1);
    input=emptyInput(me().yaw,me().pitch);mode='online';
    begin();
    if(first&&!joining&&!msg.done)showInvite();
    else {
      canvas.focus({preventScroll:true});
      if(!msg.done) {
        const character=CHARACTERS[me().slot];
        toast(touch.matches?`You’re playing as ${character}`:`Playing as ${character} · Click the park or use the arrow keys`);
      }
    }
    setInvite();
  } else {
    world.players=msg.players.map(p=>{
      const prior=world.players.find(q=>q.id===p.id);
      if(!prior||prior.zone!==p.zone||prior.car!==p.car||prior.respawnAt!==p.respawnAt){
        if(p.id===id) {
          input=emptyInput(p.yaw,p.pitch);
          if(prior?.respawnAt!==p.respawnAt) {
            neutral();
            if(!p.respawnAt)toast('Back in play · Shielded');
          }
        }
        return {...p};
      }
      for (const k of ['name','tags','slot','grounded','shieldUntil','travelUntil','away','rush','health',
        'blaster','ammo','reserve','hasTrap','hasBoom','cooldown','slowCycle','stance'])prior[k]=p[k];
      return prior;
    });
    for (const b of msg.bots)world.bots[b.id].tagged=b.tagged;
    world.flights=msg.flights;
    world.itemTimes=msg.itemTimes;
    world.traps=msg.traps;
    world.missiles=msg.missiles;
    world.booms=msg.booms.map(b=>world.booms.find(o=>o.owner===b.owner&&o.start===b.start)??{...b});
    world.done=msg.done;world.host=msg.host;world.winner=msg.winner;
  }
  latest=msg;
  if(msg.done&&seenDone&&previousHost!==msg.host)completed();
}

function connect(ev) {
  ev.preventDefault();
  unlockSound();
  disconnect();
  $('connect').disabled=true;show('problem',false);
  text('connect','Connecting…');
  const room=roomInLink();
  const rules=room?ruleInLink():$('enter').querySelector('input[name="rules"]:checked').value;
  const hello={type:room?'join':'create',room,mode:rules,name:$('name').value,version:PROTOCOL};
  if(!room && !$('hostCodeField').hidden)hello.hostCode=$('hostCode').value;
  $('hostCode').value='';
  openRoom(hello);
}

function openRoom(hello,attempt=0) {
  const ws=new WebSocket(roomServer??`${location.protocol==='https:'?'wss':'ws'}://${location.host}/play`);
  let pendingPlayer;
  socket=ws;
  function retry() {
    const now=performance.now(),delay=Math.min(4000,500*2**attempt);
    if(!attempt)rejoinUntil=now+REJOIN_GRACE_MS;
    if(now+delay>=rejoinUntil)return errorRoom('Could not reconnect to this room.');
    socket=null;
    latest=null;
    if(!attempt)modal('reconnect','Reconnecting…','Trying to recover your place in the room.',[]);
    retryTimer=setTimeout(()=>openRoom(rejoin,attempt+1),delay);
  }
  const deadline=setTimeout(()=>{
    if(socket!==ws)return;
    if(!attempt)return errorRoom('The server did not respond. Check the host address.');
    retry();
    ws.close();
  },attempt?2500:12000);
  ws.onopen=()=>{
    if(socket===ws)ws.send(JSON.stringify(hello));
    delete hello.hostCode;
  };
  ws.onmessage=event=>{
    if(socket!==ws)return;
    const msg=JSON.parse(event.data);
    if(msg.type==='welcome') {
      pendingPlayer=msg.id;
      if(msg.resumeKey)rejoin={type:'join',room:msg.room,mode:hello.mode,version:PROTOCOL,resumeKey:msg.resumeKey};
      const fragment='#room='+msg.room+(hello.mode==='versus'?'&mode=versus':'');
      inviteLink=(msg.origin||location.origin)+'/'+fragment;
      history.replaceState(null,'',fragment);
    } else if(msg.type==='state') {
      if(!pendingPlayer||!msg.players.some(p=>p.id===pendingPlayer)) {
        errorRoom('The game server did not assign a player.');
        return;
      }
      // Keep the menu's Earl active until both messages have arrived.
      id=pendingPlayer;
      clearTimeout(deadline);
      applyState(msg,!!hello.room);
      if(attempt) {attempt=0;toast('Reconnected');}
    } else if (msg.type==='error') {
      errorRoom(msg.message,msg.code);
      if(msg.code==='HOST_CODE' && hello.type==='create') {
        show('hostCodeField',true);
        text('connect','Create room');
        $('hostCode').focus();
      }
    } else if(msg.type==='chat')receiveChat(msg);
    else gameEvent(msg);
  };
  ws.onclose=event=>{
    clearTimeout(deadline);
    if(socket!==ws)return;
    if(event.code===1006 && mode==='online' && rejoin)retry();
    else errorRoom('The game server is unavailable.');
  };
}

function networkStep(dt) {
  if (!latest)return;
  const k=1-Math.exp(-dt*25);
  world.time=world.done?latest.time:Math.min(world.time+dt,latest.time+.079);
  if(latest.time-world.time>.11)world.time=latest.time;
  networkCars(latest.cars,k);
  world.booms.forEach((bag,j)=>{
    const next=latest.booms[j];
    bag.landed=next.landed;
    for(const key of ['x','y','z'])bag[key]+=(next[key]-bag[key])*(next.landed?1:k);
  });
  for (const p of world.players) {
    const update=latest.players.find(q=>q.id===p.id);
    if(!update)continue;
    for(const a of ['x','y','z','viewZ','vx','vy','vz','air','turn','land','focus','stride','speed','stepX','stepY','heading','pitch','yaw','low'])
      p[a]+=(update[a]-p[a])*k;
    if(p.car>=0) {
      const car=world.cars[p.car];
      p.x=car.x;p.y=car.y;p.z=car.z;p.heading=car.yaw;
    } else if (p.id===id) {
      p.pitch=input.pitch;p.yaw=input.yaw;
      // Pose the local hands immediately; the server alone awards tags.
      p.draw=drawProgress(p,input,dt,update.cooldown);
    } else p.draw+=(update.draw-p.draw)*k;
  }
  for(const b of world.bots) {
    const update=latest.bots[b.id];
    for (const a of ['x','y','z'])b[a]+=(update[a]-b[a])*k;
  }
}

function gameEvent(e) {
  if(e.type==='notice')return toast(e.message);
  if(e.type==='rival')return rivalPulse(e);
  if(e.round!==world.round)return;
  if(e.type==='blast') {
    if(e.zone!==me().zone)return;
    view.blast(e);
    boomSound();
    if(e.player===id && (e.source==='boom'||e.source==='wreck'))
      toast(e.source==='boom'?'ChasquiBoom!':e.radius>5?'Tank destroyed':'Car destroyed');
    return;
  }
  if(e.type==='pickup') {
    if(e.player!==id)return;
    chirp(480,1100,.23,.059);
    if(e.kind==='health')toast(mode==='solo'?'Shield +1':'Health restored');
    else if(e.kind==='ammo')toast('Ammo refilled');
    else if(e.kind==='boom')toast(touch.matches?'ChasquiBoom · Tap Toss':'ChasquiBoom · G to throw');
    else if(e.kind==='trap')toast(touch.matches?'Flux ready · Tap Trap':`Flux ready · ${trapKey()} to drop`);
    else {
      const name=BLASTERS[e.kind].name,slot=BLASTER_SLOTS.indexOf(e.kind)+1;
      toast(e.refill?`${name} refilled`:`${name} added · ${touch.matches?'Tap its slot':`Press ${slot}`} to select`);
    }
  } else if(e.type==='botTag'||e.type==='damage')damageFeedback(e);
  else if(e.type==='pulse')pulse(e);
}

function pulse(e) {
  if(e.round!==world.round||e.zone!==me().zone)return;
  const p=world.players.find(a=>a.id===e.player);
  if(!p)return;
  p.draw=1;
  view.pulse(e,p);
  if(e.blaster==='sniper'||e.blaster==='bazooka'||e.blaster==='shell')boomSound(e.blaster,p.id===id?.81:.25);
  else {
    const pitch=e.blaster==='volt'?1210:e.blaster==='nova'?405:860;
    chirp(pitch,pitch*.2,e.blaster==='nova'?.21:.128,p.id===id?.055:.016);
  }
  if(e.hit!==null){
    if(e.kind==='bird') {
      world.flights[e.hit]=e.time;
      flutter();
    } else chirp(710,1190,.18,.041);
    if(p.id===id)hitUntil=performance.now()+194;
    const who=p.id===id?'You':p.name;
    if(e.kind==='player'||e.kind==='car')return;
    if(e.kind==='bird')toast(p.id===id?'Pigeon tagged!':`${who} sent a pigeon flying`);
    else toast(p.id===id?'Bot tagged':`${who} tagged a bot`);
  }
}

function damageFeedback(e) {
  if(e.round!==world.round||e.zone!==me().zone)return;
  const from=world.players.find(p=>p.id===e.player),to=world.players.find(p=>p.id===e.hit);
  if(!from)return;
  if(e.type==='botTag') {
    view.knockout(e);
    chirp(710,1190,.18,.041);
    toast(e.player===id?'Bot tagged · +1':`${from.name} tagged a bot`);
    return;
  }
  if(!to)return;
  const source={car:'Car KO',wreck:'Car KO',trap:'Flux KO',boom:'ChasquiBoom KO',
    missile:'Bazooka KO',sniper:'Barrett KO',shell:'Tank shell KO'}[e.source]??'KO';
  if(e.hit===id) {
    damageUntil=performance.now()+280;
    chirp(215,72,.235,.07);
    toast(e.health?`${from.name} · −${e.amount} HP`:`${source} by ${from.name}`);
  } else if(e.player===id) {
    hitUntil=performance.now()+195;
    toast(e.health?`${to.name} · ${e.health} HP`:`${source} · ${to.name}  +1`);
    if(!e.health)chirp(540,1370,.38,.064);
  }
  if(!e.health||e.source==='trap')view.knockout(e);
}

function rivalPulse(e) {
  view.rivalPulse(e);
  if(e.hit===id) {
    damageUntil=performance.now()+335;
    chirp(247,64,.3,.082);
    if(!world.done)toast(me().shields===1?'Last shield!':'Shield lost');
  } else chirp(368,183,.135,.021);
}

function back() {
  if(mode!=='menu'){home(true);return;}
  if(panel==='enter') {
    disconnect();
    $('hostCode').value='';
    if(roomInLink())history.replaceState(null,'',location.pathname);
    text('groupName','Create room');
  }
  dialog.close();panel='';
}
$('connect').disabled=false;
$('enter').addEventListener('submit',connect);
$('solo').onclick=()=>solo(false);
$('explore').onclick=()=>solo(true);
$('controls').onclick=controls;
$('group').onclick=enterRoom;
window.addEventListener('hashchange',()=>{
  if(hosted && view && roomInLink() && mode==='menu' && !dialog.open)enterRoom();
});
$('invite').onclick=showInvite;
$('chat').onclick=()=>chatForm.hidden?openChat():closeChat();
$('cancelChat').onclick=()=>closeChat();
chatForm.onsubmit=e=>{
  e.preventDefault();
  const line=chatInput.value.trim();
  if(line) {
    if(socket?.readyState!==WebSocket.OPEN)return toast('Not connected. Message not sent.');
    socket.send(JSON.stringify({type:'chat',text:line}));
  }
  closeChat();
};
canvas.addEventListener('click',()=>closeChat());
$('copy').onclick=copyInvite;
$('nativeShare').onclick=shareInvite;
$('pause').onclick=controls;
$('resume').onclick=resume;
$('back').onclick=back;
$('audio').onclick=()=>{
  sound=!sound;unlockSound();
  $('audio').setAttribute('aria-pressed',String(sound));
  $('audio').querySelector('span').textContent=sound?'Sound on':'Sound off';
  if(sound)chirp(615,880,.17,.05);
};
$('soundtrack').onclick=()=>{
  music=!music;
  $('soundtrack').setAttribute('aria-pressed',String(music));
  text('musicLabel',music?'Music on':'Music off');
  unlockSound();
};
function showGraphics() {
  const high=view?.graphics.level==='high';
  $('graphics').setAttribute('aria-pressed',String(high));
  text('graphicsLabel',high?'Graphics high':'Graphics low');
}
$('graphics').onclick=()=>{
  if(!view)return;
  view.graphics.set(view.graphics.level==='high'?'low':'high');
  showGraphics();
};
$('again').onclick=()=>{
  if(mode==='online') {
    if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'restart'}));
  } else {
    restart(world);input=emptyInput();begin();capture();
  }
};
dialog.addEventListener('cancel',e=>{
  e.preventDefault();
  if(mode==='menu')back();
  else if (panel!=='lost'&&!world.done)resume();
});

function equip() {
  if(!active()||mode==='explore'||me().car>=0)return;
  mouseFocus=touchFocus=false;
  input.draw=!input.draw;input.tap=input.fire=input.focus=false;
  chirp(377,input.draw?664:168,.144,.04);
  sendControls();
}

function selectSlot(slot) {
  if(!active()||mode==='explore'||tankAt(me()))return;
  const kind=BLASTER_SLOTS[slot-1];
  if(ammoFor(me(),kind)===undefined)return toast(`Collect ${BLASTERS[kind].name} first`);
  input.select=slot;
  input.tap=false;
  sendControls();
  canvas.focus({preventScroll:true});
}

function toggleStance(stance) {
  if(!active()||me().car>=0)return;
  input.stance=me().stance===stance?'stand':stance;
  sendControls();
}

function updateFocus() {
  if(!active()||mode==='explore'||me().car>=0)return;
  input.focus=mouseFocus||touchFocus||keys.has('KeyZ');
  if(input.focus)input.draw=true;
  sendControls();
}

// A second thumb gets pointer events but no click while the movement pad is held.
function actionButton(key,press) {
  const button=$(key);
  button.onpointerdown=e=>{
    if(!active()||e.button!==0)return;
    e.preventDefault();
    press();
  };
  button.onclick=e=>{if(active()&&e.detail===0&&!e.pointerType)press();};
}

actionButton('use',interact);
actionButton('crouch',()=>toggleStance('crouch'));
actionButton('crawl',()=>toggleStance('crawl'));
actionButton('trap',dropTrap);
actionButton('toss',toss);
actionButton('focus',()=>{
  touchFocus=!touchFocus;
  updateFocus();
});

const slots=BLASTER_SLOTS.map((kind,index)=>{
  const slot=index+1,name=BLASTERS[kind].name;
  const button=document.createElement('button'),key=document.createElement('kbd');
  const label=document.createElement('span'),count=document.createElement('b');
  button.id=`slot${slot}`;
  button.setAttribute('aria-label',`Select ${name}`);
  button.setAttribute('aria-keyshortcuts',String(slot));
  key.textContent=String(slot);
  label.textContent=kind==='sniper'?'Barrett':name;
  button.append(key,label,count);
  $('inventory').append(button);
  actionButton(button.id,()=>selectSlot(slot));
  return {button,count,kind};
});

function inventoryHud(p) {
  show('inventory',!tankAt(p) && !p.respawnAt && Object.keys(p.reserve).length>0);
  if($('inventory').hidden)return;
  for(const {button,count,kind} of slots) {
    const ammo=ammoFor(p,kind),missing=ammo===undefined;
    if(button.hidden!==missing)button.hidden=missing;
    if(missing)continue;
    const chosen=String(kind===p.blaster);
    if(button.getAttribute('aria-pressed')!==chosen)button.setAttribute('aria-pressed',chosen);
    if(count.textContent!==String(ammo)) {
      count.textContent=String(ammo);
      button.setAttribute('aria-description',`${ammo} remaining`);
      button.classList.toggle('empty',!ammo);
    }
  }
}

function emptyHint() {
  toast(Object.values(me().reserve).some(n=>n>0)?'Empty · Select another slot':'Empty · Find a yellow case or another blaster');
}

function trigger() {
  if(!active()||mode==='explore')return;
  const p=me(),driving=p.car>=0;
  if(!tankAt(p) && !p.ammo)return emptyHint();
  // Drivers fire from the seat; keep their aim off-centre while the trigger is in use.
  if(driving)orbitUntil=performance.now()+2600;
  else input.draw=true;
  input.tap=true;
  input.touch=!!firePointer||touch.matches;
  input.fire=!!firePointer||mouseFire||keys.has('KeyF');
  if(input.touch)tipUntil=0;
  sendControls();
}

function toss() {
  if(!active()||!me().hasBoom||me().car>=0)return;
  input.toss=true;
  chirp(210,520,.17,.04);
  sendControls();
}

function dropTrap() {
  if(!active()||!me().hasTrap||me().car>=0)return;
  if(!me().grounded)return toast('Land to drop a trap');
  input.trap=true;
  sendControls();
}

function interact() {
  if(!active())return;
  const p=me();
  if(p.car<0&&doorAt(level,p)<0&&carAt(world,p)<0)return;
  input.use=true;
  canvas.focus({preventScroll:true});
  sendControls();
}

function look(x,y,amount) {
  const p=me();
  if(p.car>=0) {
    if(x) {
      orbit=wrapAngle(orbit+x*amount);
      orbitUntil=Math.max(orbitUntil,performance.now()+750);
    }
    input.pitch=clamp(input.pitch-y*amount,-.78,tankAt(p)?.22:.14);
    input.aim=orbit;
    return;
  }
  if(input.focus && me().blaster==='sniper')amount*=.39;
  input.yaw+=x*amount;
  input.pitch=clamp(input.pitch-y*amount,-1.12,1.09);
}

actionButton('equip',()=>{
  equip();
  canvas.focus({preventScroll:true});
});
window.addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||e.isComposing||mode==='menu')return;
  if(!chatForm.hidden) {
    if(e.code==='Escape'){e.preventDefault();closeChat();}
    return;
  }
  if(e.code==='KeyT'&&mode==='online'&&!dialog.open) {
    e.preventDefault();
    if(!e.repeat)openChat();
    return;
  }
  if(e.code==='KeyP'&&!e.repeat){
    if(dialog.open&&panel==='controls')resume();
    else if (active())controls();
    return;
  }
  if(!active())return;
  if(e.code==='Escape'){controls();return;}
  if(e.code==='Space'&&e.target.tagName==='BUTTON')return;
  if(['Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.code))e.preventDefault();
  keys.add(e.code);
  if(e.repeat)return;
  if(e.code==='Space') {
    if(me().car>=0)readControls(0,true);
    else input.jump=true;
  }
  if(e.code==='KeyE')equip();
  if(e.code==='KeyX')toggleStance('crouch');
  if(e.code==='KeyV')toggleStance('crawl');
  if(/^Digit[1-5]$/.test(e.code))selectSlot(Number(e.code.at(-1)));
  if(e.code==='KeyF')trigger();
  if(e.code==='KeyC')copyInvite();
  if(e.code==='KeyI')showInvite();
  if(e.code==='KeyQ')interact();
  if(e.code===`Key${trapKey()}`)dropTrap();
  if(e.code==='KeyG')toss();
  if(e.code==='KeyZ')updateFocus();
});
window.addEventListener('keyup',e=>{
  keys.delete(e.code);
  if(e.code==='KeyZ')updateFocus();
  if(active()&&(e.code==='KeyF'||e.code==='Space'&&me().car>=0))readControls(0,true);
});
window.addEventListener('blur',()=>{if(active())neutral();});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && active()) {
    if(mode==='online')neutral();
    else controls();
  }
  updateMusic();
});
document.addEventListener('pointerlockchange',()=>{
  const was=locked;
  locked=document.pointerLockElement===canvas;
  if(was&&!locked&&active())controls();
});
canvas.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('pointerdown',e=>{
  if(!active()||e.pointerType==='mouse')return;
  e.preventDefault();
  unlockSound();
  canvas.setPointerCapture(e.pointerId);
  lookPointer={id:e.pointerId,x:e.clientX,y:e.clientY};
});
// Pointer events report only the first button down and the last one up on a mouse.
canvas.addEventListener('mousedown',e=>{
  if(!active()||e.sourceCapabilities?.firesTouchEvents)return;
  unlockSound();
  if(!locked)capture();
  if(e.button===2){mouseFocus=true;updateFocus();}
  if(e.button===0){mouseFire=true;trigger();}
});
window.addEventListener('mouseup',e=>{
  if(e.button===2&&mouseFocus){mouseFocus=false;updateFocus();}
  if(e.button===0&&mouseFire){mouseFire=false;if(active())readControls(0,true);}
});
window.addEventListener('pointermove',e=>{
  if(!active())return;
  const pointer=e.pointerId===firePointer?.id?firePointer:lookPointer;
  if(pointer && e.pointerId===pointer.id) {
    const turning=pointer===firePointer ? .0048 : .0064;
    look(e.clientX-pointer.x,e.clientY-pointer.y,turning*(input.focus?.57:1));
    pointer.x=e.clientX;pointer.y=e.clientY;
  } else if(e.pointerType==='mouse'&&(locked||(e.buttons&&e.target===canvas))) {
    look(e.movementX,e.movementY,input.focus?.0015:.00268);
  }
});
function stick(e) {
  const box=$('pad').getBoundingClientRect();
  const x=e.clientX-box.x-box.width/2,y=e.clientY-box.y-box.height/2;
  const len=Math.hypot(x,y);
  const pressure=clamp((len-4)/(box.width*.29),0,1);
  padX=x/Math.max(len,1)*pressure;padY=-y/Math.max(len,1)*pressure;
  $('pad').classList.toggle('sprint',pressure>.68);
  $('pad').firstElementChild.style.transform=`translate(${padX*32}px,${-padY*32}px)`;
}
$('pad').onpointerdown=e=>{
  if(!active()||walkPointer!=null)return;
  walkPointer=e.pointerId;$('pad').setPointerCapture(e.pointerId);stick(e);
  readControls(0,true);
};
$('pad').onpointermove=e=>{if(walkPointer===e.pointerId)stick(e);};
$('fire').onpointerdown=e=>{
  if(!active()||firePointer)return;
  $('fire').setPointerCapture(e.pointerId);
  firePointer={id:e.pointerId,x:e.clientX,y:e.clientY};
  $('fire').classList.add('held');
  trigger();
};
$('fire').onclick=e=>{if(e.detail===0 && !e.pointerType)trigger();};
$('brake').onpointerdown=e=>{
  if(!active()||me().car<0||brakePointer!=null)return;
  brakePointer=e.pointerId;
  $('brake').setPointerCapture(e.pointerId);
  readControls(0,true);
};
actionButton('jump',()=>{
  input.jump=true;sendControls();
});
function lift(e) {
  if(e.pointerId===lookPointer?.id)lookPointer=null;
  const stickUp=e.pointerId===walkPointer,fireUp=e.pointerId===firePointer?.id,brakeUp=e.pointerId===brakePointer;
  if(stickUp){
    padX=padY=0;walkPointer=null;
    $('pad').firstElementChild.style.transform='';
    $('pad').classList.remove('sprint');
  }
  if(fireUp){firePointer=null;$('fire').classList.remove('held');}
  if(brakeUp)brakePointer=null;
  if(e.pointerType==='mouse' && e.type==='pointercancel')neutral();
  if((stickUp||fireUp||brakeUp)&&active())readControls(0,true);
}
window.addEventListener('pointerup',lift);
window.addEventListener('pointercancel',lift);
window.addEventListener('lostpointercapture',lift);
function readControls(dt,immediate=false) {
  const axis=(plus,minus)=>Number(keys.has(plus))-Number(keys.has(minus));
  look(axis('ArrowRight','ArrowLeft'),axis('ArrowDown','ArrowUp')*.62,dt*(input.focus?.67:1.8));
  const pressure=Math.hypot(padX,padY);
  const driving=me().car>=0;
  // Remap the outer half to a continuous walk-to-sprint range instead of an on/off switch.
  const gain=driving?1:pressure<=.5?2:(WALK_SPEED+(RUN_SPEED-WALK_SPEED)*ease(2*pressure-1))/(RUN_SPEED*pressure);
  input.forward=clamp(axis('KeyW','KeyS')+padY*gain,-1,1);
  input.right=clamp(axis('KeyD','KeyA')+padX*gain,-1,1);
  input.run=keys.has('ShiftLeft')||keys.has('ShiftRight')||pressure>.5;
  input.brake=driving&&(brakePointer!=null||keys.has('Space'));
  $('brake').classList.toggle('held',input.brake);
  input.touch=!!firePointer||touch.matches;
  input.fire=(input.draw||driving&&mode!=='explore')&&(mouseFire||!!firePointer||keys.has('KeyF'));
  if(driving)input.aim=orbit;
  if(mode==='online'&&(immediate||performance.now()-onlineFrame>32))sendControls();
}

function dot(x,y,r,color) {
  radar.fillStyle=color;radar.beginPath();radar.arc(x,y,r,0,Math.PI*2);radar.fill();
}
function drawRadar(p) {
  const area=areaFor(level,p);
  const k=p.zone==='sky'?4.6:3.15/area.scale;
  radar.clearRect(0,0,260,260);
  radar.save();radar.translate(130,130);
  dot(0,0,125,'rgba(12,33,31,.87)');
  radar.lineWidth=3;radar.strokeStyle='#f0f5dcaf';radar.stroke();
  radar.clip();
  radar.save();radar.rotate(-p.yaw);
  function footprint(poly,fill) {
    radar.fillStyle=fill;radar.beginPath();
    for(const [x,y] of poly)radar.lineTo((x-p.x)*k,(p.y-y)*k);
    radar.closePath();radar.fill();
  }
  if(p.zone==='park'){
    footprint(ground.lawn,'#466946');footprint(ground.plaza,'#885e42');
    for(const [x,y,w,d,a] of ground.streets) {
      radar.save();radar.translate((x-p.x)*k,(p.y-y)*k);radar.rotate(-a);
      radar.fillStyle='#536c70';
      radar.fillRect(-(w+d)*k,-d*k,2*(w+d)*k,2*d*k);
      radar.restore();
    }
  } else {
    for(const s of area.surfaces) {
      radar.fillStyle='#42616a';
      radar.fillRect((s.x-p.x-s.w)*k,(p.y-s.y-s.d)*k,k*s.w*2,k*s.d*2);
    }
  }
  for (const b of area.blocks) {
    if(!b.d || b.span<3 || b.bottom>p.z+1.9 || Math.abs(b.x-p.x)>b.span+125/k ||
       Math.abs(b.y-p.y)>b.span+125/k)continue;
    radar.save();
    radar.translate((b.x-p.x)*k,(p.y-b.y)*k);radar.rotate(-Math.atan2(b.s,b.c));
    radar.fillStyle='#78908a';radar.fillRect(-k*b.w,-k*b.d,k*b.w*2,k*b.d*2);radar.restore();
  }
  for(const [x,y] of area.doors){
    radar.save();radar.translate((x-p.x)*k,(p.y-y)*k);radar.rotate(Math.PI*.25);
    radar.fillStyle='#91ffe7';radar.fillRect(-5,-5,10,10);radar.restore();
  }
  if(p.zone==='park')for(const [x,y,,,a] of ground.pads){
    radar.save();radar.translate((x-p.x)*k,(p.y-y)*k);radar.rotate(-a);
    radar.strokeStyle='#72ffe7';radar.lineWidth=3.5;
    radar.beginPath();radar.moveTo(-6,3);radar.lineTo(0,-3);radar.lineTo(6,3);radar.stroke();radar.restore();
  }
  if(p.zone==='park')for(const [i,car] of world.cars.entries()){
    if(!car.hp||world.players.some(q=>q.car===i))continue;
    radar.save();radar.translate((car.x-p.x)*k,(p.y-car.y)*k);radar.rotate(car.yaw);
    if(car.model.kind==='tank') {
      radar.fillStyle='#d9d3a6';radar.beginPath();radar.roundRect(-8,-12,16,24,2);radar.fill();
      radar.fillStyle='#173033';radar.beginPath();radar.arc(0,1,4.5,0,Math.PI*2);radar.fill();
      radar.rotate(car.turret);radar.fillRect(-1.5,-15,3,14);
    } else {
      radar.fillStyle='#fff9e4';radar.beginPath();radar.roundRect(-5,-9,10,18,3);radar.fill();
      radar.fillStyle='#173033';radar.fillRect(-4,-5,8,4);radar.fillRect(-4,4,8,2);
    }
    radar.restore();
  }
  for(const item of level.items)if(item.zone===p.zone && available(world,item)){
    const x=(item.x-p.x)*k,y=(p.y-item.y)*k;
    radar.fillStyle=ITEM_COLORS[item.kind];
    if(item.kind==='health') {
      radar.fillRect(x-5,y-1.6,10,3.2);radar.fillRect(x-1.6,y-5,3.2,10);
    } else if(item.kind==='ammo') {
      for(const dx of [-4,0,4])radar.fillRect(x+dx-1,y-4,2.5,8);
    } else if(item.kind==='boom') {
      dot(x,y,5,ITEM_COLORS.boom);
      dot(x,y,2.4,'#ef6737');
    } else if(item.kind==='sniper') {
      dot(x,y,6,ITEM_COLORS.sniper);dot(x,y,3.6,'#142525');
      radar.fillStyle=ITEM_COLORS.sniper;
      radar.fillRect(x-1,y-8,2,16);radar.fillRect(x-8,y-1,16,2);
    } else if(item.kind==='bazooka') {
      radar.beginPath();radar.moveTo(x,y-7);radar.lineTo(x+6,y+6);
      radar.lineTo(x,y+3);radar.lineTo(x-6,y+6);radar.closePath();radar.fill();
    } else {
      radar.save();radar.translate(x,y);radar.rotate(Math.PI/4);radar.fillRect(-3,-3,6,6);radar.restore();
    }
  }
  for(const b of world.bots)if(p.zone==='park'&&!b.tagged) {
    const dx=(b.x-p.x)*k,dy=(p.y-b.y)*k;
    const s=Math.max(1,Math.hypot(dx,dy)/113);
    if(world.charge?.bot===b.id) {
      dot(dx/s,dy/s,11,'#fff9e4');dot(dx/s,dy/s,8,'#fa4939');
    } else dot(dx/s,dy/s,6.1,'#ffc74f');
  }
  for(const friend of world.players)if(markerVisible(world,p,friend))
    dot((friend.x-p.x)*k,(p.y-friend.y)*k,7.1,COLORS[friend.slot]);
  radar.restore();
  radar.fillStyle='#ffffff30';radar.beginPath();radar.moveTo(0,0);
  radar.lineTo(-43,-62);radar.lineTo(43,-62);radar.fill();
  radar.fillStyle=COLORS[p.slot];radar.beginPath();
  radar.moveTo(0,-17);radar.lineTo(12,12);radar.lineTo(0,7);radar.lineTo(-12,12);radar.fill();radar.restore();
}

function shieldHud(p,now) {
  show('shield',mode==='solo'&&p.zone==='park'&&p.car<0);
  show('warning',!!world.charge);
  $('shade').classList.toggle('hit',now<damageUntil);
  if(mode!=='solo')return;
  if($('shield').getAttribute('aria-valuenow')!==String(p.shields)) {
    $('shield').setAttribute('aria-valuenow',p.shields);
    cells.forEach((cell,i)=>cell.classList.toggle('empty',i>=p.shields));
  }
  const mark=world.charge;
  if(!mark)return;
  if(mark!==lastCharge) {
    lastCharge=mark;
    chirp(385,764,.25,.059);
  }
  const bot=world.bots[mark.bot];
  const safe=!insideCharge(mark,p);
  text('alertText',safe?'Clear':'Dodge!');
  $('warning').classList.toggle('clear',safe);
  $('direction').style.transform=`rotate(${Math.atan2(bot.x-p.x,bot.y-p.y)-p.yaw}rad)`;
  $('countdown').style.transform=`scaleX(${(mark.end-world.time)/(mark.end-mark.start)})`;
}

function hud(now) {
  const p=me();
  if (!p)return;
  const sky=p.zone==='sky', versus=world.mode==='versus',driving=p.car>=0;
  const sceneName=sky?'Sky Court':'Kfar Saba';
  shieldHud(p,now);
  show('health',versus);
  const cannon=tankAt(p);
  show('ammo',mode!=='explore'&&!p.respawnAt);
  inventoryHud(p);
  for(const name of ['crouch','crawl']) {
    const pressed=String(p.stance===name);
    if($(name).getAttribute('aria-pressed')!==pressed)$(name).setAttribute('aria-pressed',pressed);
  }
  const capacity=BLASTERS[p.blaster].capacity;
  text('ammoLabel',cannon?'Cannon':'Ammo');
  if(cannon) {
    // Shells are unlimited; the meter shows the slow reload instead.
    const loading=p.cooldown>0;
    show('cycle',loading);
    if(loading)$('cycle').style.transform=`scaleX(${clamp(1-p.cooldown/SHELL.interval,0,1)})`;
    text('supply',loading?'Loading':'Ready');
    $('ammo').removeAttribute('aria-valuenow');
    $('ammo').setAttribute('aria-valuetext',loading?'Cannon loading':'Cannon ready');
    $('ammo').classList.toggle('low',loading);
    $('fire').classList.toggle('empty',loading);
  } else {
    show('cycle',p.slowCycle && p.cooldown>0 && p.ammo>0);
    if(!$('cycle').hidden)$('cycle').style.transform=`scaleX(${clamp(1-p.cooldown/p.slowCycle,0,1)})`;
  }
  if(!cannon && ($('ammo').getAttribute('aria-valuenow')!==String(p.ammo) || $('ammo').getAttribute('aria-valuemax')!==String(capacity))) {
    $('ammo').setAttribute('aria-valuenow',p.ammo);
    $('ammo').removeAttribute('aria-valuetext');
    $('ammo').setAttribute('aria-valuemax',capacity);
    $('ammo').classList.toggle('low',p.ammo<=capacity/4);
    $('fire').classList.toggle('empty',!p.ammo);
    text('supply',`${p.ammo}/${capacity}`);
    if(!p.ammo&&!p.respawnAt)emptyHint();
  }
  if(versus && $('health').getAttribute('aria-valuenow')!==String(p.health)) {
    text('hp',String(p.health));
    $('health').setAttribute('aria-valuenow',p.health);
    $('health').classList.toggle('low',p.health<=30);
    $('hpFill').style.transform=`scaleX(${p.health/MAX_HEALTH})`;
  }
  $('hud').classList.toggle('out',!!p.respawnAt);
  show('out',p.respawnAt&&!world.done);
  if(p.respawnAt)text('respawn',`Back in ${Math.max(1,Math.ceil(p.respawnAt-world.time))}s`);
  text('objective',mode==='explore'?sceneName:versus?'Versus · KOs':'Bots tagged');
  text('score',mode==='explore'?(driving?'Free drive':'Free walk'):versus?`${p.tags} / ${VERSUS_GOAL}`:
    `${world.bots.filter(b=>b.tagged).length} / ${TARGET_COUNT}`);
  const birdCount=world.flights.filter(t=>t>=0).length;
  show('flock',!sky && !driving && birdCount>0 && mode!=='explore');
  text('birdCount',`Pigeons ${birdCount} / ${world.flights.length}`);
  show('rush',p.rush>0);
  if(p.rush>0)$('rushTime').style.transform=`scaleX(${p.rush/RUSH_TIME})`;
  const atDoor=doorAt(level,p)>=0;
  const nearCar=driving||carAt(world,p)>=0;
  text('useLabel',driving?'Exit car':nearCar?'Drive car':sky?'Return to park':'Enter loft');
  const icon=nearCar?'#carIcon':'#lift';
  if($('useIcon').getAttribute('href')!==icon)$('useIcon').setAttribute('href',icon);
  show('use',atDoor||nearCar);
  if(driving) {
    const {speed,hp,model}=world.cars[p.car];
    text('speed',String(Math.round(Math.abs(speed)*3.6)));
    text('gear',Math.abs(speed)<.14?'P':speed>0?'D':'R');
    const condition=Math.ceil(100*hp/vehicleArmour(model));
    if($('condition').getAttribute('aria-valuenow')!==String(condition)) {
      $('condition').setAttribute('aria-valuenow',condition);
      $('condition').classList.toggle('low',condition<=35);
      text('repair',`${condition}%`);
    }
  }
  show('radar',mode!=='explore'||sky||driving);
  text('equipLabel',input.draw?'Stow':'Draw');
  $('equip').classList.toggle('longName',p.blaster==='sniper');
  show('trap',p.hasTrap&&!driving);
  show('toss',p.hasBoom&&!driving);
  show('loadout',p.blaster!=='pulse');
  if(p.blaster!=='pulse') {
    text('loadout',BLASTERS[p.blaster].name);
    $('loadout').style.color=ITEM_COLORS[p.blaster];
  }
  if($('focus').getAttribute('aria-pressed')!==String(input.focus))$('focus').setAttribute('aria-pressed',String(input.focus));
  const reticle=!p.respawnAt && mode!=='explore' && (driving||p.hasBoom||touch.matches||input.draw||p.draw>.3);
  const optic=active()?scopeProgress(p):0,scoped=optic>.01;
  show('optic',scoped);
  if(scoped)$('optic').style.opacity=String(optic);
  show('cross',reticle&&optic<.25);
  if(reticle) {
    const hit=target(world,p,input.touch||touch.matches);
    if(scoped)$('optic').classList.toggle('locked',hit.id!==null);
    // In the tank the reticle stays small until the turret is laid on it and the gun is loaded.
    const car=driving&&world.cars[p.car];
    const laying=cannon&&(p.cooldown>0||Math.abs(wrapAngle(p.yaw-car.yaw-car.turret))>.06);
    $('cross').classList.toggle('ready',driving?laying:!input.draw);
    $('cross').classList.toggle('locked',hit.id!==null);
    $('cross').classList.toggle('bird',hit.kind==='bird');
  }
  show('hit',now<hitUntil);
  const waiting=versus&&world.players.length<2;
  show('tip',!p.respawnAt && !scoped && (touch.matches?now>=noticeUntil && (waiting||now<tipUntil&&!p.rush)&&
    (mode!=='online'||innerWidth>innerHeight):now<tipUntil||waiting||sky&&!versus));
  text('tip',driving?(cannon?(touch.matches?'Pivot with the pad. Drag to lay the turret, tap gold to fire.':
      'W / S  Drive   ·   A / D  Pivot   ·   Mouse  Turret   ·   Click  Fire shell'):
    touch.matches?'Steer with the pad. Drag to aim, tap gold to shoot.':
      'W / S  Drive   ·   A / D  Steer   ·   Space  Brake / drift   ·   Click  Shoot'):
    world.charge?'Move out of the ring or tag the charging bot':
    touch.matches?(waiting?'Invite a friend to start':mode==='explore'?'Push farther to sprint':'Hold and drag the gold button to aim and tag'):
    waiting?'Invite a friend to start  ·  I':sky&&!versus?'Q at any lift to return to the park':
    versus?'First to 7 KOs   ·   Q  Car / lift   ·   P  Menu':
    mode==='explore'?'WASD  Move   ·   Shift  Run   ·   Space  Jump   ·   Q  Car / lift':
    input.draw?'Click / F  Pulse   ·   Right click  Focus   ·   P  Menu':'WASD  Move   ·   E  Draw   ·   Q  Car / lift   ·   P  Menu');
  if(!$('radar').hidden)drawRadar(p);
  if(mode!=='online')return;
  const list=world.players.map(p=>`${p.id}-${p.tags}-${p.zone}-${p.car}-${p.health}-${!!p.away}`).join(',');
  if(roster===list)return;
  roster=list;
  text('team',`${world.players.length} / ${CAPACITY}`);
  $('players').replaceChildren(...world.players.map(p=>{
    const item=document.createElement('li');
    const total=document.createElement('b');total.textContent=String(p.tags);
    const place=p.away?'rejoining':p.respawnAt?'out':p.car>=0?'driving':p.zone==='park'?'park':'loft';
    const label=document.createElement('span');
    label.textContent=`${p.slot+1} · ${p.name}${p.id===id?' (you)':''} · ${place}`;
    item.append(portrait(p.slot),label);
    if(versus) {
      const hp=document.createElement('small');
      hp.classList.toggle('low',p.health<=30);
      hp.textContent=`${p.health} HP`;
      item.append(hp);
    }
    item.append(total);
    return item;
  }));
}

let previous=0;
function frame(now) {
  const dt=clamp((now-previous)*.001,0,.115);
  previous=now;
  if(now>=noticeUntil)show('notice',false);
  if(mode==='menu')world.time+=dt;
  else {
    if(active())readControls(dt);
    if(mode==='online')networkStep(dt);
    else if(active()){
      pending+=dt;
      const inputs=new Map([[id,input]]);
      while(pending>=STEP) {
        for(const e of tick(world,inputs))gameEvent(e);
        pending-=STEP;
        if(world.done)break;
      }
    }
    if(world.done&&!seenDone&&panel!=='reconnect'&&panel!=='lost') {
      if(!finishTime)finishTime=now+415;
      if(now>=finishTime){seenDone=true;completed();}
    }
    feedback(me(),dt);
    hud(now);
  }
  updateMusic();
  view.draw(world,me(),dt,mode==='menu',mode==='explore');
  requestAnimationFrame(frame);
}

async function boot() {
  if (!window.DecompressionStream)throw new Error('Use a recent Chrome, Edge, Safari or Firefox with WebGL 2.');
  view=await makeView(canvas,level,(s,n)=>{
    text('loadingText',s);$('progress').style.transform=`scaleX(${n})`;
  },hosted);
  $('graphics').hidden=!view.graphics.available;
  view.graphics.onChange=()=>{
    showGraphics();
    toast('Graphics set to low to keep the game smooth');
  };
  showGraphics();
  home();
  frame(performance.now());
  show('loading',false);
}
boot().catch(error=>{
  console.error(error);
  text('loadingText',`The game could not start: ${error.message} Check that hardware acceleration and WebGL 2 are available, then reload.`);
  $('progress').style.background='#ff8f73';
});
