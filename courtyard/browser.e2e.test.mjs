import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {connect,createServer} from 'node:net';
import {createServer as httpsServer} from 'node:https';
import {createServer as tlsServer} from 'node:tls';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';

const folder=fileURLToPath(new URL('./.build/checks/',import.meta.url));
const game=fileURLToPath(new URL('../Giborei_Israel.html',import.meta.url));
const zip=fileURLToPath(new URL('../Giborei_Israel_Host.zip',import.meta.url));
const onlineZip=fileURLToPath(new URL('../Giborei_Israel_Online.zip',import.meta.url));
// Prefer the matched test binary: some desktop Chrome helpers keep launch pipes open after exit.
const channel=existsSync(chromium.executablePath())?'chromium':'chrome';
const launch=()=>chromium.launch({channel,headless:true,
  args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
await mkdir(folder,{recursive:true});

class Park {
  constructor(page,label) {
    this.page=page;
    this.label=label;
    this.chat=page.getByRole('log',{name:'Room chat'});
    this.message=page.getByRole('textbox',{name:'Room message'});
    this.errors=[];
    this.requests=[];
    this.frames=[];
    this.sockets=[];
    this.welcomes=0;
    page.on('pageerror',err=>{this.errors.push(err.message); console.error(label,err.message.slice(0,360));});
    page.on('console',msg=>{if(msg.type()==='error'){ console.error(label,msg.text().slice(0,380));this.errors.push(msg.text().slice(0,180)); }});
    page.on('request',req=>{if(/^https?:/.test(req.url()))this.requests.push(new URL(req.url()).origin);});
    page.on('websocket',ws=>{
      this.sockets.push(ws.url());
      ws.on('framereceived',({payload})=>{
        const msg=JSON.parse(payload);
        if(msg.type==='welcome'){this.id=msg.id;this.welcomes++;this.state=null;}
        if(msg.type==='state')this.state=msg;
        if(msg.type==='pulse')this.frames.push(msg);
      });
    });
    page.setDefaultTimeout(45000);
  }
  button(name) {return this.page.getByRole('button',{name,exact:true});}
  async open(url) {
    await this.page.goto(url,{waitUntil:'load',timeout:60000});
    await this.page.getByText('Preparing the courtyard',{exact:true}).waitFor({state:'hidden'});
    await this.page.getByRole('status').filter({hasText:/Preparing|Planting|Setting the light|could not start/}).waitFor({state:'hidden'});
    assert.deepEqual(this.errors,[]);
  }
  async snap(name) {
    await this.page.screenshot({path:join(folder,name+'.jpg'),quality:88,timeout:35000});
  }
  async join(name) {
    await this.page.getByLabel('Display name').fill(name);
    await this.page.getByRole('dialog').getByRole('button',{name:/room$/}).click();
  }
  async leave() {
    await this.page.keyboard.press('p');
    await this.button('Leave room').click();
    await this.button('Create room').waitFor();
  }
  async say(line) {
    await this.page.keyboard.press('t');
    await this.message.waitFor();
    await this.page.keyboard.type(line);
    assert.equal(await this.message.inputValue(),line);
    await this.page.keyboard.press('Enter');
    await this.message.waitFor({state:'hidden'});
  }
  async turn(dx,dy) {
    await this.page.getByLabel('Third-person view of the neighborhood park').dispatchEvent('pointermove',
      {pointerType:'mouse',movementX:dx,movementY:dy,buttons:4,bubbles:true});
  }
  async reached(predicate) {
    const deadline=Date.now()+15000;
    while(!predicate()) {
      if(Date.now()>deadline)throw new Error(`${this.label} did not receive the expected room state`);
      await this.page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(true))));
    }
  }
  async team() {
    await this.page.getByText('4 / 4',{exact:true}).waitFor();
    const roster=this.page.getByRole('listitem');
    assert.equal(await roster.count(),4);
    assert.equal(this.state.players.length,4);
    const names=['Earl','Victor','Noa','Rafi'];
    const cast=await roster.getByRole('img').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
    assert.deepEqual(cast,this.state.players.map(p=>names[p.slot]));
    assert.equal(new Set(cast).size,4);
    const mine=this.state.players.find(p=>p.id===this.id);
    const row=roster.filter({has:this.page.getByRole('img',{name:names[mine.slot],exact:true})});
    assert.ok((await row.innerText()).includes(`${mine.name} (you)`));
  }
  async approachCar() {
    const player=()=>this.state.players.find(p=>p.id===this.id);
    const face=angle=>this.turn(Math.round((angle-player().yaw)/.00268),0);
    const keys=this.page.keyboard;
    await face(3.92);
    await keys.down('w');
    await this.reached(()=>player().x<2.38);
    await keys.up('w');
    await this.reached(()=>player().speed<.03);
    await face(Math.PI);
    await keys.down('Shift');
    await keys.down('w');
    await this.reached(()=>player().y<-34.5);
    await keys.up('w');
    await keys.up('Shift');
    const drive=this.page.getByRole('button',{name:/Drive car/});
    await drive.waitFor({timeout:5000});
    return drive;
  }
  async resize(w,h) {
    await this.page.setViewportSize({width:w,height:h});
    await this.page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
    const boxes=await this.page.getByRole('button').evaluateAll(nodes=>nodes.map(el=>{
      const b=el.getBoundingClientRect();
      return [el.textContent,b.left>=-1&&b.right<=innerWidth+1&&b.top>=-1&&b.bottom<=innerHeight+1];
    }));
    assert.ok(boxes.every(([,fits])=>fits),JSON.stringify(boxes));
  }
}

async function participant(t,tag,{offline=false,localTLS=false,touch=false}={}) {
  const browser=await launch();
  t.after(async()=>{if(browser.isConnected())await browser.close();});
  const context=await browser.newContext({isMobile:touch,hasTouch:touch,
    viewport:touch?{width:844,height:390}:offline?{width:1366,height:768}:{width:900,height:555},
    offline,ignoreHTTPSErrors:localTLS});
  await context.tracing.start({screenshots:true,snapshots:false,sources:false});
  const p=new Park(await context.newPage(),tag);
  p.finish=async()=>{
    try {
      await context.tracing.stop({path:join(folder,tag+'.zip')});
      await context.close();
    } finally {await browser.close();}
  };
  return p;
}

async function extract(t,archive) {
  const dir=await mkdtemp(join(tmpdir(),'gi11-host-check-'));
  t.after(()=>rm(dir,{recursive:true,force:false}));
  execFileSync('unzip',['-q',archive,'-d',dir]);
  return dir;
}

async function startService(t,dir,publicOrigin='',hostCode) {
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=String(probe.address().port);
  await new Promise(resolve=>probe.close(resolve));
  const proc=spawn(publicOrigin?'npm':process.execPath,publicOrigin?['--silent','start']:['server.cjs'],{cwd:dir,
    env:{...process.env,HOST:'127.0.0.1',PORT:port,PUBLIC_ORIGIN:publicOrigin,ROOM_HOST_CODE:hostCode},
    stdio:['ignore','pipe','inherit']});
  t.after(()=>{if(proc.exitCode===null)proc.kill('SIGTERM');});
  const url=`http://127.0.0.1:${port}`;
  const result=await Promise.race([once(proc.stdout,'data'),once(proc,'exit')]);
  assert.ok(result[0]?.toString().includes(`127.0.0.1:${port}`),'Room server did not start.');
  assert.equal((await fetch(url+'/healthz')).status,200);
  return url;
}

async function startPackage(t) {
  const dir=await extract(t,zip);
  const [packed,standalone]=await Promise.all([readFile(join(dir,'Giborei_Israel.html')),readFile(game)]);
  assert.ok(packed.equals(standalone),'The same game must work in both modes.');
  return startService(t,dir);
}

async function startOnline(t) {
  const dir=await extract(t,onlineZip);
  const web=join(dir,'vercel'),hostCode=randomBytes(18).toString('hex');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-keyout','key.pem','-out','cert.pem'],{cwd:dir,stdio:'pipe'});
  const tls={key:await readFile(join(dir,'key.pem')),cert:await readFile(join(dir,'cert.pem'))};
  async function listen(server) {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{server.close();server.closeAllConnections?.();});
    return 'https://127.0.0.1:'+server.address().port;
  }
  let page;
  const url=await listen(httpsServer(tls,(_req,res)=>{
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(page);
  }));
  const backend=await startService(t,join(dir,'railway'),url,hostCode);
  assert.equal((await fetch(backend+'/')).status,404);
  // Terminate TLS on a separate origin just as Railway does for the Node process.
  const connections=new Set();
  const origin=await listen(tlsServer(tls,client=>{
    const upstream=connect(Number(new URL(backend).port),'127.0.0.1');
    connections.add(client);
    client.on('close',()=>{connections.delete(client);upstream.destroy();});
    upstream.on('close',()=>client.destroy());
    client.pipe(upstream).pipe(client);
  }));
  const drop=()=>{for(const client of connections)client.destroy();};
  t.after(drop);
  execFileSync(process.execPath,['web.mjs'],{cwd:web,env:{RAILWAY_ORIGIN:origin}});
  page=await readFile(join(web,'public','index.html'));
  return {url,hostCode,drop,endpoint:origin.replace('https:','wss:')+'/play'};
}

// AC: Browse the four character cards and the Hebrew bonus card without joining a room.
// Behavior: Open the album offline → page back to 005 → return to the cast and inspect a player's card.
// @category: e2e
// @dependency: full-system
// @complexity: medium
// ROI: 9
test('the Israeli card album shows four characters and a bonus offline',{timeout:90000},async t=>{
  const p=await participant(t,'cards',{offline:true,touch:true});
  try {
    await p.open(pathToFileURL(game).href);
    const album=p.page.getByRole('dialog',{name:'Character cards'});
    assert.ok(await p.button('Cards').isVisible(),'Open the album from the main menu');
    await p.button('Cards').tap();
    await album.getByText('ארל מלך היונים',{exact:true}).waitFor();
    await p.page.keyboard.press('ArrowLeft');
    await album.getByText('נטי שקית שקל',{exact:true}).waitFor();
    await album.getByRole('img',{name:/one-shekel/}).waitFor();
    await p.resize(320,656);
    await p.snap('bonus-card');
    await p.button('Next card').tap();
    await album.getByText('ארל מלך היונים',{exact:true}).waitFor();
    await p.button('Close cards').tap();
    await p.button('Multiplayer').tap();
    const cast=p.page.getByRole('group',{name:'Character cards'});
    assert.deepEqual(await cast.getByRole('button').allTextContents(),['Earl','Victor','Noa','Rafi','Bonus']);
    await p.button('View Victor card').tap();
    await album.getByText('ויקטור גרבוני',{exact:true}).waitFor();
    await p.page.keyboard.press('Escape');
    await p.button('View bonus card').tap();
    await album.getByText('נטי שקית שקל',{exact:true}).waitFor();
    await p.button('Close cards').tap();
    await p.button('Back').tap();
    await p.resize(320,568);
    await p.button('Explore the park').tap({trial:true});
    assert.deepEqual([...p.requests,...p.sockets,...p.errors],[]);
  } finally {await p.finish();}
});

// AC: Keep single-player available in a standalone offline browser game.
// Behavior: Load disconnected → play, draw and tag a bot → return for a quiet walk.
// @category: e2e
// @dependency: full-system
// @complexity: high
// ROI: 10
test('standalone file works without a network and exposes solo and free walk', {timeout:180000},async t=>{
  const p=await participant(t,'solo',{offline:true});
  try {
    await p.open(pathToFileURL(game).href);
    await p.button('Play solo').waitFor();
    assert.equal(await p.button('Create room').count(),0);
    await p.button('Multiplayer').click();
    await p.page.getByRole('heading',{name:'Play with friends'}).waitFor();
    await p.button('Back').click();
    await p.snap('home');
    for(const [w,h] of [[320,656],[768,1024],[1024,768],[1440,900]]) {
      await p.resize(w,h);
      if(w===320)await p.snap('mobile');
    }
    await p.button('Play solo').click();
    await p.page.getByText('0 / 10',{exact:true}).waitFor();
    await p.snap('solo');
    await p.page.keyboard.press('e');
    await p.page.getByText('Stow',{exact:true}).waitFor();
    await p.page.keyboard.down('f');
    await p.page.getByText(/^[1-9] \/ 10$/).waitFor();
    await p.page.keyboard.up('f');
    await p.snap('tag');
    await p.turn(8,79);
    await p.page.keyboard.press('f');
    await p.page.getByText('Pigeons 1 / 16',{exact:true}).waitFor();
    await p.snap('bird');
    await p.page.keyboard.press('p');
    await p.button('Main menu').click();
    await p.button('Explore the park').click();
    await p.page.getByText('Free walk',{exact:true}).waitFor();
    await p.page.getByText('Pigeons 1 / 16').waitFor({state:'hidden'});
    await p.page.keyboard.down('w');
    await p.page.keyboard.press('Space');
    await p.snap('walk');
    await p.page.keyboard.up('w');
    assert.deepEqual(p.requests,[]);
    assert.deepEqual(p.errors,[]);
  } finally {await p.finish();}
});

// AC: The Graphics switch runs the high-quality renderer in free walk and returns to low, without a network.
// Behavior: Select high whatever the device default → walk and pause in the park → switch back to low.
// @category: e2e
// @dependency: full-system
// @complexity: medium
// ROI: 7
test('the graphics switch renders the high pipeline offline and returns to low',{timeout:150000},async t=>{
  const p=await participant(t,'graphics',{offline:true});
  try {
    await p.open(pathToFileURL(game).href);
    await p.button('Controls').click();
    const toggle=p.page.getByRole('button',{name:/^Graphics (high|low)$/});
    if((await toggle.innerText()).trim()==='Graphics low')await toggle.click();
    await p.button('Graphics high').waitFor();
    await p.button('Back').click();
    await p.button('Explore the park').click();
    await p.page.getByText('Free walk',{exact:true}).waitFor();
    await p.page.keyboard.down('w');
    await p.turn(240,0);
    await p.reached(()=>true);
    await p.page.keyboard.up('w');
    await p.snap('graphics-high');
    await p.page.keyboard.press('p');
    await p.button('Graphics high').click();
    await p.button('Graphics low').waitFor();
    await p.button('Resume').click();
    await p.page.getByText('Free walk',{exact:true}).waitFor();
    await p.reached(()=>true);
    assert.deepEqual(p.requests,[]);
    assert.deepEqual(p.errors,[]);
  } finally {await p.finish();}
});

// AC: The suspense score plays offline during a match and can be muted independently of game sounds.
// Behavior: Start playing → pause and mute music → pulse with effects only → restore the score and leave.
// @category: e2e
// @dependency: full-system
// @complexity: medium
// ROI: 8
test('music follows play, pause and the sound switches without a network',{timeout:90000},async t=>{
  const p=await participant(t,'music',{offline:true,touch:true});
  try {
    const dev=await p.page.context().newCDPSession(p.page);
    const outputs=new Set(),sources=new Set(),audible=new Set();
    let effects=0;
    dev.on('WebAudio.contextCreated',({context})=>{
      if(context.contextType==='realtime')outputs.add(context.contextId);
    });
    dev.on('WebAudio.audioNodeCreated',({node})=>{
      if(!outputs.has(node.contextId))return;
      if(node.nodeType==='AudioBufferSource')sources.add(node.nodeId);
      if(node.nodeType==='Oscillator')effects++;
    });
    dev.on('WebAudio.nodesConnected',({sourceId})=>{if(sources.has(sourceId))audible.add(sourceId);});
    dev.on('WebAudio.nodesDisconnected',({sourceId})=>audible.delete(sourceId));
    await dev.send('WebAudio.enable');
    await p.open(pathToFileURL(game).href);
    assert.equal(audible.size,0);
    await p.button('Controls').tap();
    assert.equal(await p.button('Music on').count(),1);
    await p.button('Back').tap();
    await p.button('Play solo').tap();
    await p.reached(()=>audible.size===1);
    await p.button('Pause').tap();
    await p.reached(()=>audible.size===0);
    await p.button('Music on').tap();
    await p.button('Music off').waitFor();
    await p.button('Resume').tap();
    const before=effects;
    await p.button('Pulse').tap();
    await p.page.getByText('1 / 10',{exact:true}).waitFor();
    assert.ok(effects>before && audible.size===0);
    await p.button('Pause').tap();
    await p.button('Music off').tap();
    await p.button('Resume').tap();
    await p.reached(()=>audible.size===1);
    await p.button('Pause').tap();
    await p.button('Sound on').tap();
    await p.button('Resume').tap();
    await p.reached(()=>audible.size===0);
    await p.button('Pause').tap();
    await p.button('Main menu').tap();
    assert.deepEqual(p.requests,[]);
    assert.deepEqual(p.errors,[]);
  } finally {await p.finish();}
});

// AC: Solo shows warnings and shield loss, then offers another round when tagged out.
// Behavior: Play offline and stand still → get tagged out → restart with a full shield.
// @category: e2e
// @dependency: full-system
// @complexity: medium
// ROI: 9
test('offline solo rivals give visible warnings, tag Earl out and allow a clean replay',{timeout:125000},async t=>{
  const p=await participant(t,'rivals',{touch:true,offline:true});
  try {
    await p.open(pathToFileURL(game).href);
    await p.button('Play solo').tap();
    const shield=p.page.getByRole('meter',{name:'Shield'});
    assert.equal(await shield.count(),1,'Solo needs a visible shield meter');
    const full=await shield.getAttribute('aria-valuemax');
    assert.equal(await shield.getAttribute('aria-valuenow'),full);
    await p.page.getByText('Dodge!',{exact:true}).waitFor();
    await p.snap('warning');
    await p.page.getByRole('meter',{name:'Shield'}).and(p.page.locator(`[aria-valuenow="${Number(full)-1}"]`)).waitFor();
    await p.resize(390,844);
    await p.page.getByText('Dodge!',{exact:true}).waitFor();
    await p.snap('warning-portrait');
    await p.page.getByRole('heading',{name:'Tagged out!'}).waitFor({timeout:70000});
    await p.snap('tagged-out');
    await p.button('Play again').tap();
    await p.page.getByText('0 / 10',{exact:true}).waitFor();
    assert.equal(await shield.getAttribute('aria-valuenow'),full);
    assert.ok(await p.page.getByText('Dodge!',{exact:true}).isHidden());
    assert.deepEqual(p.errors,[]);
    assert.deepEqual(p.requests,[]);
  } finally {await p.finish();}
});

// AC: Players can crouch and crawl using keyboard or touch, and the other player sees the same stance.
// Behavior: Crouch and type → crawl past a teammate → stand again and enter a new game.
// @category: e2e
// @dependency: full-system
// @complexity: medium
// ROI: 10
test('keyboard and touch stances reach both room players and stay independent of chat',{timeout:120000},async t=>{
  const [a,b]=await Promise.all([participant(t,'stance',{touch:true}),participant(t,'observer')]);
  const both=(index,stance)=>Promise.all([a,b].map(p=>p.reached(()=>p.state?.players[index]?.stance===stance)));
  try {
    await a.open(await startPackage(t));
    await a.button('Create room').tap();
    await a.join('One');
    await a.button('Enter park').waitFor();
    const link=await a.page.getByLabel('Private invitation').inputValue();
    await a.button('Enter park').tap();
    await b.open(link);
    await b.join('Two');
    await b.page.getByText('2 / 4',{exact:true}).waitFor();
    await b.page.keyboard.press('x');
    await both(1,'crouch');
    await a.button('Crawl').tap();
    await both(0,'crawl');
    await b.say('exit via the park');
    await a.chat.getByText('Two: exit via the park',{exact:true}).waitFor();
    assert.equal(b.state.players[1].stance,'crouch');
    await b.snap('crouch');
    await a.page.keyboard.down('w');
    await b.reached(()=>b.state.players[0].speed>.5);
    await a.snap('crawl');
    await a.page.keyboard.up('w');
    await a.resize(320,656);
    await a.button('Crouch').tap();
    await both(0,'crouch');
    await b.page.keyboard.press('v');
    await both(1,'crawl');
    await a.snap('stances-portrait');
    await b.page.keyboard.press('v');
    await a.button('Crouch').tap();
    await Promise.all([both(0,'stand'),both(1,'stand')]);
    await Promise.all([a.leave(),b.leave()]);
    await a.button('Explore the park').tap();
    await a.page.keyboard.press('v');
    await a.page.getByRole('button',{name:'Crawl',pressed:true}).waitFor();
    await a.button('Jump').tap();
    await a.page.getByRole('button',{name:'Crawl',pressed:false}).waitFor();
    assert.deepEqual([...a.errors,...b.errors],[]);
  } finally {await Promise.all([a.finish(),b.finish()]);}
});

// AC: Players can type without triggering game actions and send from touch screens.
// Behavior: Cancel a draft → send plain text by touch → leave the room and play solo without chat.
// @category: e2e
// @dependency: full-system
// @complexity: medium
// ROI: 9
test('room chat keeps typing separate from play and supports touch',{timeout:90000},async t=>{
  const p=await participant(t,'chat',{touch:true});
  try {
    await p.open(await startPackage(t));
    await p.button('Create room').tap();
    await p.join('Ari');
    await p.button('Enter park').tap();
    const keys=p.page.keyboard;
    await keys.press('t');
    assert.ok(await p.message.isVisible(),'T opens room chat');
    await keys.type('wasd fepiqb');
    assert.equal(await p.message.inputValue(),'wasd fepiqb');
    await keys.press('Escape');
    assert.ok(!await p.message.isVisible());
    assert.equal(await p.chat.textContent(),'');
    assert.equal(p.frames.length,0);
    await p.resize(320,656);
    await p.button('Chat').tap();
    assert.equal(await p.message.inputValue(),'');
    const line='שלום <b>Meet at the lift</b>';
    await p.message.fill(line);
    await p.snap('chat-portrait');
    await p.button('Send').tap();
    await p.chat.getByText(`Ari: ${line}`,{exact:true}).waitFor();
    await p.resize(844,390);
    await p.snap('chat-landscape');
    await p.leave();
    await p.button('Play solo').tap();
    await keys.press('t');
    assert.equal(await p.message.count(),0);
    assert.equal(await p.chat.count(),0);
    assert.equal(await p.button('Chat').count(),0);
    assert.deepEqual(p.errors,[]);
  } finally {await p.finish();}
});

// AC: Four friends join by a private invitation and play and chat together in real time.
// Behavior: Host and three guests join → play and talk in both modes → all see the same tags and chat.
// @category: e2e
// @dependency: full-system
// @complexity: high
// ROI: 10
test('the unzipped private host synchronizes four separate Chrome players', {timeout:240000},async t=>{
  const url=await startPackage(t);
  const all=await Promise.all(['host','p2','p3','p4'].map(name=>participant(t,name)));
  const [host,...guests]=all;
  try {
    await host.open(url);
    await host.button('Create room').click();
    await host.join('Ari');
    await host.button('Enter park').waitFor();
    const link=await host.page.getByLabel('Private invitation').inputValue();
    assert.ok(link.startsWith(url+'/#room=')&&link.length===url.length+39);
    await host.snap('invite');
    await host.button('Enter park').click();
    await host.page.keyboard.press('i');
    await host.page.getByRole('heading',{name:'Invite friends'}).waitFor();
    assert.equal(await host.page.getByLabel('Private invitation').inputValue(),link);
    await host.button('Enter park').click();
    await Promise.all(guests.map(async (p,i)=>{
      await p.open(link);
      await p.join(['Noa','Lee','Gali'][i]);
    }));
    await Promise.all(all.map(p=>p.team()));
    await host.snap('four');
    const start=host.state.players.find(p=>p.id===guests[0].id);
    await Promise.all(all.map(p=>p.page.keyboard.down('f')));
    await guests[0].page.keyboard.down('w');
    await Promise.all(all.map(p=>p.page.getByText(/^[1-9] \/ 10$/).waitFor()));
    await Promise.all(all.map(p=>p.reached(()=>new Set(p.frames.map(e=>e.player)).size===4)));
    await guests[0].page.keyboard.up('w');
    await Promise.all(all.map(p=>p.page.keyboard.up('f')));
    await Promise.all(all.map(p=>p.snap(p.label+'-in-game')));
    for(const p of all) {
      assert.ok(p.frames.some(event=>event.hit!==null));
      assert.equal(new Set(p.frames.map(event=>event.player)).size,4);
      assert.deepEqual(p.state.bots.map(b=>b.tagged),host.state.bots.map(b=>b.tagged));
      const end=p.state.players.find(a=>a.id===guests[0].id);
      assert.ok(Math.hypot(end.x-start.x,end.y-start.y)>.1);
      assert.deepEqual(p.errors,[]);
      assert.ok(p.requests.every(origin=>origin===url));
    }
    await host.turn(8,79);
    await host.page.keyboard.press('f');
    await Promise.all(all.map(p=>p.reached(()=>p.frames.some(e=>e.kind==='bird'&&e.player===host.id))));
    await Promise.all(all.map(p=>p.page.getByText('Pigeons 1 / 16',{exact:true}).waitFor()));
    console.log('Four browser processes received each player’s pulses and the same pigeon tag.');
    await host.approachCar();
    await host.button('Drop trap').waitFor();
    await host.say('Meet by the car');
    await Promise.all(all.map(p=>p.chat.getByText('Ari: Meet by the car',{exact:true}).waitFor()));
    assert.ok(host.state.players[0].hasTrap);
    await host.page.keyboard.press('b');
    await host.reached(()=>host.state.traps.some(trap=>trap.owner===host.id));
    await host.button('Throw ChasquiBoom').waitFor();
    await host.page.keyboard.press('g');
    await Promise.all(all.map(p=>p.reached(()=>p.state.booms.some(b=>b.owner===host.id))));
    await Promise.all(all.map(p=>p.reached(()=>!p.state.booms.length && !p.state.players[0].hasBoom)));
    assert.equal(new Set(all.map(p=>p.state.players[0].ammo)).size,1);
    await host.page.keyboard.press('q');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players[0].car>=0)));
    const car=host.state.players[0].car;
    const startX=host.state.cars[car].x;
    await host.page.keyboard.down('w');
    await host.reached(()=>host.state.cars[car].x>startX+3);
    await host.page.keyboard.down('Space');
    await Promise.all(all.map(p=>p.reached(()=>p.state.cars[car].x>startX+3 && p.state.cars[car].speed===0)));
    assert.equal(new Set(all.map(p=>p.state.cars[car].x)).size,1);
    await host.page.keyboard.up('w');
    await host.page.keyboard.up('Space');
    await host.snap('drive');
    await host.page.keyboard.press('q');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players[0].car===-1)));
    await Promise.all(all.map(p=>p.leave()));
    await host.button('Create room').click();
    await host.page.getByRole('radio',{name:/Versus/}).check();
    await host.join('Ari');
    await host.button('Enter park').waitFor();
    const invite=await host.page.getByLabel('Private invitation').inputValue();
    assert.ok(invite.endsWith('&mode=versus'));
    await host.button('Enter park').click();
    assert.equal(await host.chat.textContent(),'');
    await Promise.all(guests.map(async(p,i)=>{
      await p.open(invite);
      await p.page.getByRole('heading',{name:'Join Versus'}).waitFor();
      await p.join(['Noa','Lee','Gali'][i]);
    }));
    await Promise.all(all.map(p=>p.team()));
    for(const p of all) {
      assert.equal(p.state.mode,'versus');
      assert.deepEqual(p.state.bots,[]);
      assert.equal(await p.page.getByRole('meter',{name:'Health'}).count(),1);
    }
    await host.snap('loft');
    await host.turn(-109,-2);
    await host.page.keyboard.press('f');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players.some(q=>q.health<100))));
    const victim=all.find(p=>p.id===host.state.players.find(q=>q.health<100).id);
    const hp=victim.page.getByRole('meter',{name:'Health'});
    await hp.and(victim.page.locator('[aria-valuenow]:not([aria-valuenow="100"])')).waitFor();
    assert.equal(host.state.players[0].tags,0);
    await host.page.keyboard.down('f');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players.some(q=>q.id===victim.id && q.health===0))));
    await host.page.keyboard.up('f');
    await victim.page.getByText('Knocked out',{exact:true}).waitFor();
    await victim.snap('knockout');
    await host.page.getByText('1 / 7',{exact:true}).waitFor();
    await host.snap('versus');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players.every(q=>q.health===100))));
    await victim.page.getByText('Knocked out',{exact:true}).waitFor({state:'hidden'});
    assert.equal(await hp.getAttribute('aria-valuenow'),'100');
    await host.page.keyboard.down('w');
    await host.button('Select Volt-16').waitFor();
    await host.page.keyboard.up('w');
    assert.equal(host.state.players[0].blaster,'pulse');
    await host.page.keyboard.press('2');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players[0].blaster==='volt')));
    assert.ok(all.every(p=>p.state.itemTimes.some(t=>t>p.state.time)));
    await host.snap('upgrade');
    await host.page.keyboard.down('s');
    await host.page.getByRole('button',{name:/Return to park/}).waitFor();
    await host.page.keyboard.up('s');
    await host.page.keyboard.press('q');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players.some(q=>q.id===host.id&&q.zone==='park'))));
    assert.ok(all.every(p=>p.state.bots.length===0 && p.state.players[0].tags===1));
    await guests[0].say('See you in the park!');
    await Promise.all(all.map(p=>p.chat.getByText('Noa: See you in the park!',{exact:true}).waitFor()));
    await host.snap('chat-versus');
    await host.page.getByRole('button',{name:/Enter loft/}).waitFor();
    await host.reached(()=>host.state.time>host.state.players.find(p=>p.id===host.id).travelUntil);
    await host.page.keyboard.press('q');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players.every(q=>q.zone==='sky'))));
    await Promise.all(all.map(p=>p.leave()));
    for (const p of all)assert.deepEqual(p.errors,[]);
    console.log('Versus health, knockout, respawn and lift travel reached all four browsers.');
  } finally {await Promise.all(all.map(p=>p.finish()));}
});

// AC: Both new pickups work with the existing controls and are visible to other room members.
// Behavior: Collect without switching → choose slots by touch and key → switch back with independent ammo.
// @category: e2e
// @dependency: full-system
// @complexity: high
// ROI: 10
test('room players share both specialist pickups, a scoped shot and a slow missile',{timeout:120000},async t=>{
  const url=await startPackage(t);
  const [a,b]=await Promise.all([participant(t,'optic',{touch:true}),participant(t,'launcher')]);
  const both=condition=>Promise.all([a,b].map(p=>p.reached(()=>condition(p))));
  try {
    await a.open(url);
    await a.button('Create room').tap();
    await a.join('One');
    await a.button('Enter park').waitFor();
    const invite=await a.page.getByLabel('Private invitation').inputValue();
    await a.button('Enter park').tap();
    await b.open(invite);
    await b.join('Two');
    await both(p=>p.state?.players.length===2);
    const left=a.page.keyboard,right=b.page.keyboard;
    await b.turn(140,-50);
    await left.down('a');
    await left.down('w');
    await right.down('w');
    await b.reached(()=>b.state.players[1].x>10);
    await right.up('w');
    await a.reached(()=>a.state.players[0].y> -4.99);
    await left.up('w');await left.up('a');
    await both(p=>p.state.players.every(q=>q.speed<.1));
    for(const p of [a,b])assert.deepEqual(p.state.players.map(q=>q.blaster),['pulse','pulse']);
    const startAmmo=a.state.players[0].ammo;
    await a.button('Select Barrett M107A1').tap();
    await right.press('5');
    await both(p=>p.state.players[0].blaster==='sniper' && p.state.players[1].blaster==='bazooka');
    const collected=a.state.players[0].ammo;
    await right.press('e');
    await b.reached(()=>b.state.players[1].draw===1);
    await b.snap('bazooka');
    const scope=a.page.getByRole('img',{name:'5× scope'});
    await a.button('Focus').tap();
    await scope.waitFor();
    await both(p=>p.state.players[0].focus===1);
    await a.snap('scope');
    await a.resize(390,844);
    await a.button('Pulse').tap();
    await both(p=>p.frames.some(e=>e.blaster==='sniper'&&e.player===a.id));
    assert.ok(await scope.isVisible());
    await a.snap('scope-phone');
    await a.button('Focus').tap();
    await both(p=>p.state.players[0].focus===0);
    await scope.waitFor({state:'hidden'});
    await a.resize(844,390);
    await a.snap('rifle');
    await a.button('Select Pulse').tap();
    await both(p=>p.state.players[0].blaster==='pulse' && p.state.players[0].ammo===startAmmo);
    await left.press('4');
    await both(p=>p.state.players[0].blaster==='sniper' && p.state.players[0].ammo===collected-1);
    const ammo=b.state.players[1].ammo;
    await right.press('f');
    await both(p=>p.state.missiles?.length===1 && p.state.time-p.state.missiles[0].start>=.4 &&
      p.state.players[1].ammo===ammo-1);
    assert.equal(a.state.missiles[0].owner,b.id);
    assert.equal(a.state.missiles[0].start,b.state.missiles[0].start);
    await b.snap('missile');
    await both(p=>p.state.missiles.length===0);
    assert.ok([a,b].every(p=>p.state.players[1].ammo===ammo-1));
    await Promise.all([a.leave(),b.leave()]);
    for(const p of [a,b])assert.deepEqual(p.errors,[]);
  } finally {await Promise.all([a.finish(),b.finish()]);}
});

// AC: Players can hold focus while firing and release the buttons in either order.
// Behavior: Hold either mouse button → press the other → pulse without dropping focus or sticking on.
// @category: e2e
// @dependency: full-system
// @complexity: medium
// ROI: 10
test('mouse focus and pulse are independent, including the second held button',{timeout:90000},async t=>{
  const p=await participant(t,'focused');
  try {
    await p.open(await startPackage(t));
    await p.button('Create room').click();
    await p.join('Earl');
    await p.button('Enter park').click();
    const mouse=p.page.mouse;
    await mouse.move(450,278);
    await mouse.down({button:'right'});
    await p.reached(()=>p.state.players[0].focus===1);
    const start=p.state.time;
    await mouse.down({button:'left'});
    await p.reached(()=>p.state.time>start+.55);
    assert.ok(p.frames.length>=2,'No sustained pulses while holding right click');
    assert.equal(p.state.players[0].focus,1);
    await mouse.up({button:'left'});
    await p.reached(()=>p.state.players[0].cooldown===0);
    const count=p.frames.length,stop=p.state.time;
    await p.reached(()=>p.state.time>stop+.3);
    assert.equal(p.frames.length,count);
    assert.equal(p.state.players[0].focus,1);
    await mouse.up({button:'right'});
    await p.reached(()=>p.state.players[0].focus===0);
    await mouse.down({button:'left'});
    await mouse.down({button:'right'});
    await p.reached(()=>p.state.players[0].focus===1 && p.frames.length>count);
    await mouse.up({button:'right'});
    await p.reached(()=>p.state.players[0].focus===0);
    const unzoomed=p.frames.length;
    await p.reached(()=>p.frames.length>unzoomed);
    await mouse.up({button:'left'});
    await p.page.keyboard.down('z');
    await p.reached(()=>p.state.players[0].focus===1);
    const before=p.frames.length;
    await p.page.keyboard.down('f');
    await p.reached(()=>p.frames.length>before+1);
    await p.page.keyboard.up('f');
    assert.equal(p.state.players[0].focus,1);
    await p.page.keyboard.up('z');
    await p.reached(()=>p.state.players[0].focus===0);
    const ammo=p.page.getByRole('meter',{name:'Ammo'});
    assert.equal(await ammo.count(),1);
    await p.page.keyboard.down('f');
    await p.reached(()=>p.state.players[0].ammo===0);
    await ammo.and(p.page.locator('[aria-valuenow="0"]')).waitFor();
    const last=p.frames.length,dry=p.state.time;
    await p.reached(()=>p.state.time>dry+.45);
    await p.page.keyboard.up('f');
    assert.equal(p.frames.length,last);
    await p.snap('empty');
    await p.approachCar();
    await p.reached(()=>p.state.players[0].ammo>0);
    await p.page.keyboard.press('f');
    await p.reached(()=>p.frames.length===last+1);
    await p.page.keyboard.down('s');
    await p.reached(()=>p.state.players[0].y> -30.4);
    await p.page.keyboard.up('s');
    await p.reached(()=>p.state.players[0].speed<.05);
    const player=p.state.players[0],car=p.state.cars[3];
    const dx=car.x-player.x,dy=car.y-player.y,range=Math.hypot(dx,dy);
    await p.turn(Math.round((Math.atan2(dx,dy)-Math.asin(.73/range)-player.yaw)/.00268),
      Math.round((player.pitch-Math.atan2(car.z+.7-player.z-1.74,range))/.00268));
    await p.page.keyboard.down('f');
    await p.reached(()=>p.state.cars[3].hp===0);
    await p.page.keyboard.up('f');
    await p.page.getByText('Car destroyed',{exact:true}).waitFor();
    await p.snap('car-burst');
    assert.deepEqual(p.errors,[]);
  } finally {await p.finish();}
});

// AC: A player can sprint, aim and pulse with two thumbs, then release outside the button.
// Behavior: Hold both touch pads → drag across the viewport → release and confirm the room stops firing.
// @category: e2e
// @dependency: full-system
// @complexity: high
// ROI: 10
test('touch players steer pulses without giving up the movement pad', {timeout:120000},async t=>{
  const p=await participant(t,'touch',{touch:true});
  const url=await startPackage(t);
  try {
    await p.open(url);
    await p.button('Create room').tap();
    await p.join('Mobile');
    await p.button('Enter park').tap();
    await p.button('Pulse').tap();
    await p.reached(()=>p.frames.length>0);
    assert.equal(p.frames[0].kind,'bot');
    const first=p.state.players[0];
    const session=await p.page.context().newCDPSession(p.page);
    const dispatch=(type,...touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
    const stick=await p.page.locator('#pad').boundingBox();
    const pulse=await p.button('Pulse').boundingBox();
    const left={id:1,x:stick.x+stick.width/2,y:stick.y+10};
    const right={id:2,x:pulse.x+pulse.width/2,y:pulse.y+pulse.height/2};
    await dispatch('touchStart',left,right);
    await dispatch('touchMove',left,{...right,x:right.x-98,y:right.y-53});
    await p.reached(()=>p.frames.length>=3);
    const moving=p.state.players[0];
    assert.ok(moving.speed>5 && moving.yaw<first.yaw-.25 && moving.pitch>first.pitch+.12);
    await dispatch('touchEnd');
    await p.reached(()=>p.state.players[0].speed<.05);
    const stopped=p.state.time,count=p.frames.length;
    await p.reached(()=>p.state.time>stopped+.4);
    assert.equal(p.frames.length,count);
    const focus=p.button('Focus');
    assert.equal(await focus.count(),1,'A touch player needs a focus control');
    const box=await focus.boundingBox();
    await dispatch('touchStart',left);
    await dispatch('touchStart',left,{id:2,x:box.x+box.width/2,y:box.y+box.height/2});
    await p.reached(()=>p.state.players[0].focus===1 && p.state.players[0].speed>.1);
    await dispatch('touchEnd');
    await focus.tap();
    await p.reached(()=>p.state.players[0].focus===0);
    await p.resize(390,844);
    await focus.tap();
    await p.reached(()=>p.state.players[0].focus===1);
    await p.button('Pulse').tap();
    await p.reached(()=>p.frames.length===count+1);
    assert.equal(p.state.players[0].focus,1);
    await focus.tap();
    await p.reached(()=>p.state.players[0].focus===0);
    assert.deepEqual(p.errors,[]);
  } finally {await p.finish();}
});

// AC: Touch players can drive with the existing movement pad.
// Behavior: Tap Drive → accelerate and steer → brake while holding the stick → exit back to walking.
// @category: e2e
// @dependency: full-system
// @complexity: high
// ROI: 9
test('touch driving adds a brake beside the pulse and restores walking on exit',{timeout:90000},async t=>{
  const p=await participant(t,'touch-car',{touch:true});
  try {
    await p.open(await startPackage(t));
    await p.button('Create room').tap();
    await p.join('Earl');
    await p.button('Enter park').tap();
    const drive=await p.approachCar();
    await p.snap('approach');
    const toss=p.button('Throw ChasquiBoom');
    assert.equal(await toss.count(),1,'Missing white pouch on the south path');
    const ammo=p.state.players[0].ammo;
    await toss.tap();
    await p.reached(()=>p.state.booms.length===1 && !p.state.players[0].hasBoom);
    await toss.waitFor({state:'hidden'});
    await p.snap('toss');
    await p.reached(()=>p.state.booms.length===0);
    assert.equal(p.state.players[0].ammo,ammo);
    await p.page.getByText('ChasquiBoom!',{exact:true}).waitFor();
    const trap=p.button('Drop trap');
    assert.equal(await trap.count(),1,'The south path should offer a touch-accessible trap');
    await trap.tap();
    await p.reached(()=>p.state.traps.length===1 && !p.state.players[0].hasTrap);
    await trap.waitFor({state:'hidden'});
    const session=await p.page.context().newCDPSession(p.page);
    const dispatch=(type,...touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
    const stick=await p.page.locator('#pad').boundingBox(),door=await drive.boundingBox();
    const left={id:1,x:stick.x+stick.width/2+8,y:stick.y+10};
    await dispatch('touchStart',left);
    await dispatch('touchStart',left,{id:2,x:door.x+door.width/2,y:door.y+door.height/2});
    await dispatch('touchEnd');
    await p.reached(()=>p.state.players[0].car>=0);
    const index=p.state.players[0].car,car=()=>p.state.cars[index],heading=car().yaw;
    await p.button('Brake').waitFor();
    await p.page.getByText('1985 Citroën BX',{exact:true}).waitFor({timeout:4000});
    await p.button('Pulse').waitFor();
    assert.equal(await p.button('Jump').count(),0);
    const brake=await p.button('Brake').boundingBox();
    await dispatch('touchStart',left);
    await p.reached(()=>car().speed>5 && car().yaw>heading+.02);
    await dispatch('touchStart',left,{id:2,x:brake.x+brake.width/2,y:brake.y+brake.height/2});
    await p.reached(()=>car().speed===0);
    await dispatch('touchEnd');
    assert.equal(p.frames.length,0);
    await p.snap('touch-driving');
    await p.resize(320,656);
    await p.snap('touch-driving-portrait');
    await p.button('Exit car').tap();
    await p.reached(()=>p.state.players[0].car===-1);
    await p.button('Jump').waitFor();
    await p.button('Pulse').tap();
    await p.reached(()=>p.frames.length>0);
    assert.deepEqual(p.errors,[]);
  } finally {await p.finish();}
});

// AC: Vercel invitations reach the same four-player Railway room after a network interruption.
// Behavior: Host a protected game → three guests follow the HTTPS link → reconnect over WSS with scores intact.
// @category: e2e
// @dependency: full-system
// @complexity: high
// ROI: 10
test('the split release keeps invitations on the website and recovers four WSS players', {timeout:240000},async t=>{
  const all=await Promise.all(['online-host','guest1','guest2','guest3'].map(name=>participant(t,name,{localTLS:true})));
  const {url,hostCode,drop,endpoint}=await startOnline(t);
  const [host,...guests]=all;
  try {
    await host.open(url);
    assert.equal(host.sockets.length,0);
    await host.button('Create room').click();
    await host.join('Ari');
    await host.page.getByLabel('Host code').fill(hostCode);
    await host.page.getByRole('dialog').getByRole('button',{name:'Create room'}).click();
    await host.button('Enter park').waitFor();
    const link=await host.page.getByLabel('Private invitation').inputValue();
    assert.equal(new URL(link).origin,url);
    assert.match(link.slice(url.length),/^\/#room=[A-Za-z0-9_-]{32}$/);
    await host.button('Enter park').click();
    await Promise.all(guests.map(async p=>{await p.open(link);await p.join(p.label);}));
    await Promise.all(all.map(p=>p.team()));
    const ids=all.map(p=>p.id);
    // The first drone can move off the reticle while the three browsers are loading.
    await host.page.keyboard.down('f');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players[0].tags===1)));
    await host.page.keyboard.up('f');
    drop();
    await Promise.all(all.map(p=>p.reached(()=>p.welcomes===2&&p.state?.players.every(q=>!q.away))));
    await Promise.all(all.map(p=>p.team()));
    assert.deepEqual(all.map(p=>p.id),ids);
    await host.turn(263,0);
    await host.page.keyboard.down('Shift');
    await host.page.keyboard.down('w');
    await Promise.all(all.map(p=>p.reached(()=>p.state.players[0].rush>0 && p.state.players[0].speed>9)));
    await host.page.getByText('Rush',{exact:true}).waitFor();
    await host.page.keyboard.up('w');
    await host.page.keyboard.up('Shift');
    for(const p of all) {
      assert.equal(p.state.host,host.id);
      assert.equal(p.state.players[0].tags,1);
      assert.ok(p.state.players.slice(1).every(guest=>!guest.rush));
      assert.equal(p.page.url(),link);
      assert.ok(p.sockets.every(socket=>socket===endpoint));
    }
    await Promise.all(all.map(p=>p.leave()));
    for(const p of all) {
      assert.equal(p.page.url(),url+'/');
      assert.deepEqual(p.errors,[]);
    }
  } finally {await Promise.all(all.map(p=>p.finish()));}
});
