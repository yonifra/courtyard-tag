import {once,EventEmitter} from 'node:events';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import ground from './.build/ground.json' with {type:'json'};
import {gameServer} from './rooms.mjs';
import {levelFrom, addPlayer, emptyInput, move, createWorld, elevation, target, tick, STEP, PROTOCOL, BLASTER_SLOTS,
  doorAt, markerVisible, restart, snapshot, VERSUS_GOAL, flying, BIRD_FLIGHT, RUN_SPEED, TARGET_COUNT, viewpoint,
  BLASTERS, CAR_HP, MAX_HEALTH, SHELL, TANK_HP, validInput} from './world.mjs';
import {pigeonPose} from './motion.mjs';

const level=levelFrom(ground);

// AC: Earl can walk up the lawn, stairs and ramp without going through the walls.
// Behavior: Hold forward → cross changes of grade → stop at the building.
// @category: core-functionality
// @dependency: exported geometry
// @complexity: medium
// ROI: 9
test('paths, mound, stairs, landing, solid walls and access ramp share the walk model',()=>{
  const p=addPlayer(createWorld(level),'p','Earl');
  function walk(x,y,angle,seconds) {
    x*=1.4;y*=1.4;
    Object.assign(p,{x,y,z:elevation(level,x,y),vx:0,vy:0,vz:0,grounded:true});
    for (let i=0;i<seconds*60;i++)move(level,p,{...emptyInput(angle),forward:1},STEP);
  }
  walk(9.875,-9.76,Math.PI,3);
  assert.ok(p.z>.62 && p.y< -13*1.4 && p.y> -14*1.4);
  assert.equal(doorAt(level,p),4);
  walk(19.76,-4.59,Math.PI/2,4.3);
  assert.ok(p.z>1.04 && p.x>26*1.4);
  walk(28.75,-8.18,0,2.04);
  assert.ok(p.z>1 && p.y> -5.7*1.4);
  walk(-1,-.46,-Math.PI/2,6.49);
  assert.ok(p.z>1.51);
  walk(5,-10.56,Math.PI,.9);
  assert.ok(p.y> -11.77*1.4);
});

// AC: The retaining wall between buildings 11 and 13 must not trap players who land on it.
// Behavior: Land with only part of the footprint over the wall, step off and walk back against it.
// @category: edge-case
// @dependency: exported geometry, shared movement
// @complexity: medium
// ROI: 9
test('players can jump onto either edge of the parking wall between 11 and 13 and walk off',()=>{
  for(const [x,side] of [[-28.3,-1],[-27.5,1]]) {
    const w=createWorld(level,'explore'),p=addPlayer(w,'p','Earl');
    const y=-30,z=elevation(w.level,x,y);
    Object.assign(p,{x,y,z,viewZ:z});
    const input={...emptyInput(Math.PI/2),jump:true},inputs=new Map([[p.id,input]]);
    function advance(forward,frames) {
      input.forward=forward;
      for(let j=0;j<frames;j++)tick(w,inputs);
    }
    advance(1,40);
    advance(0,30);
    assert.ok(p.grounded && p.z>z,`Fell into the wall from x=${x}`);
    const edge=p.x;
    advance(side,60);
    assert.ok(p.grounded && side*(p.x-edge)>.3,`Stuck on the wall from x=${x}`);
    assert.equal(p.z,elevation(w.level,p.x,p.y));
    advance(-side,90);
    assert.ok(side*(p.x-edge)>0,'Walking must not pass through the wall');
  }
});

// AC: Descending a flight of stairs should not jolt the player or the camera at each riser.
// Behavior: Walk down the outdoor and gallery steps → stay grounded with a smooth descent to street level.
// @category: core-functionality
// @dependency: exported geometry, camera, shared simulation
// @complexity: medium
// ROI: 10
test('descending stair flights does not introduce vertical steps or repeated camera jolts',()=>{
  for(const [area,x,y,yaw,seconds] of [
    [level,40.25,-7,Math.PI,1.95],[level,13.825,-17.1,0,1.65],
    [level.court,18.335,9,Math.PI,3.9],[level.court,-18.335,-9,0,3.9]
  ]) {
    const p=addPlayer(createWorld(level),'p','Earl'),input={...emptyInput(yaw),forward:1};
    const z=elevation(area,x,y);
    assert.ok(z>.6);
    Object.assign(p,{x,y,yaw,heading:yaw,z,viewZ:z,zone:area===level?'park':'sky'});
    let last=0;
    for(let j=0;j<seconds/STEP;j++){
      const eye=viewpoint(area,p).eye[2],height=p.z;
      move(area,p,input,STEP);
      const delta=viewpoint(area,p).eye[2]-eye;
      assert.ok(p.grounded && !p.land);
      assert.ok(Math.abs(delta-last)<.008,`Camera jolted at ${x},${p.y}: ${delta-last}`);
      assert.ok(Math.abs(height-p.z)<.025,`Abrupt height change: ${height-p.z}`);
      last=delta;
    }
    assert.equal(p.z,0);
  }
});

// AC: Crouching and crawling lower the player and camera and limit movement even while sprint is held.
// Behavior: Toggle each stance on a flat stretch → move and stop → stand before jumping.
// @category: core-functionality
// @dependency: shared movement, camera
// @complexity: medium
// ROI: 10
test('low stances persist, reduce movement and smoothly lower the camera',()=>{
  for(const mode of ['explore','solo','coop','versus']) {
    const w=createWorld(level,mode),p=addPlayer(w,'one','One');
    Object.assign(p,{zone:'park',x:0,y:-39,z:0,viewZ:0,pitch:0,yaw:Math.PI/2});
    const input=emptyInput(p.yaw,0),inputs=new Map([[p.id,input]]);
    const eye=()=>viewpoint(w.level,p).eye[2];
    const height=eye();
    for(const stance of ['crouch','crawl']) {
      Object.assign(input,{stance,forward:1,run:true});
      const start=p.x,before=eye();
      for(let j=0;j<60;j++) {
        const previous=eye();
        tick(w,inputs);
        assert.ok(Math.abs(previous-eye())<.1,'Camera snapped');
      }
      assert.ok(eye()<before-.4);
      assert.equal(snapshot(w).players[0].stance,stance);
      const distance=p.x-start;
      assert.ok(stance==='crawl'?distance>.45&&distance<1:distance>1&&distance<1.8,`${stance} moved ${distance}`);
      input.forward=0;
      for(let j=0;j<15;j++)tick(w,inputs);
      assert.equal(p.stance,stance);
    }
    input.jump=true;
    for(let j=0;j<40;j++)tick(w,inputs);
    assert.equal(p.stance,'stand');
    assert.ok(p.grounded && Math.abs(eye()-height)<.01);
    input.jump=true;input.stance='crawl';
    tick(w,inputs);
    assert.ok(!p.grounded && p.stance==='stand');
  }
});

// AC: A low opening permits crawling but must not let players rise into solid scenery.
// Behavior: Approach the gap → crawl underneath → try to stand → emerge and stand clear.
// @category: edge-case
// @dependency: shared movement, collision
// @complexity: medium
// ROI: 9
test('players must fit under cover before entering, getting up or jumping',()=>{
  const map=levelFrom({...ground,cars:[],surfaces:[],blocks:[[4,-39,1.8,2,0,1.5,.87],[10,-39,.06,2,0,2.1,-.3]]});
  const w=createWorld(map,'explore'),p=addPlayer(w,'one','One');
  Object.assign(p,{x:0,y:-39,z:0,viewZ:0,yaw:Math.PI/2,heading:Math.PI/2});
  const input={...emptyInput(p.yaw,0),forward:1},inputs=new Map([[p.id,input]]);
  const advance=steps=>{for(let j=0;j<steps;j++)tick(w,inputs);};
  advance(80);
  assert.ok(p.x>1 && p.x<2);
  input.stance='crouch';advance(45);
  assert.ok(p.x<2);
  input.stance='crawl';advance(165);
  assert.ok(p.x>3 && p.x<5);
  for(const attempt of [{stance:'stand'},{stance:'crouch'},{jump:true}]) {
    Object.assign(input,attempt);
    assert.ok(tick(w,inputs).some(e=>e.type==='notice'&&e.player===p.id));
    assert.ok(p.grounded && p.stance==='crawl');
  }
  advance(240);
  assert.ok(p.x>6.5);
  input.stance='stand';advance(40);
  assert.equal(p.stance,'stand');
  Object.assign(p,{x:9,vx:0});
  input.stance='crawl';advance(75);
  input.forward=-1;advance(75);
  assert.ok(p.stance==='crawl' && p.x<8.5,'Lowering near a wall must leave room to back away');
});

// AC: Low stances change the actual space occupied by a player, not just the rendered pose.
// Behavior: Duck behind a low screen → clear the old tag line → move out where the lower pose is visible.
// @category: core-functionality
// @dependency: shared simulation, visibility
// @complexity: medium
// ROI: 10
test('low players fit behind cover without becoming invisible in the open',()=>{
  const map=levelFrom({...ground,cars:[],surfaces:[],blocks:[[5,-39,.1,2,0,1.43,-.3]]});
  const w=createWorld(map,'versus'),p=addPlayer(w,'a','One'),q=addPlayer(w,'b','Two');
  Object.assign(p,{zone:'park',x:0,y:-39,z:0,viewZ:0,yaw:Math.PI/2,pitch:-.025,draw:1});
  Object.assign(q,{zone:'park',x:6,y:-39.73,z:0,viewZ:0});
  const input=emptyInput(0,0),inputs=new Map([[q.id,input]]);
  assert.equal(target(w,p).id,q.id);
  assert.ok(markerVisible(w,p,q));
  for(const stance of ['crouch','crawl']) {
    input.stance=stance;
    for(let j=0;j<35;j++)tick(w,inputs);
    assert.equal(target(w,p).id,null);
    assert.ok(!markerVisible(w,p,q));
    assert.ok(markerVisible({...w,mode:'coop'},p,q));
    q.x=4;
    assert.ok(markerVisible(w,p,q));
    assert.equal(target(w,p).id,null,'Still occupies the old standing position');
    p.pitch=stance==='crawl'?-.32:-.16;
    assert.equal(target(w,p).id,q.id,'The exposed low player should still be reachable');
    q.x=6;
    assert.equal(target(w,p).id,null);
    p.pitch=-.025;
  }
});

// AC: The mapped park stays open without invented obstacles.
// Behavior: Walk upright across the plaza, garden path, lawn and side passages without detours.
// @category: integration
// @dependency: exported geometry, shared movement
// @complexity: low
// ROI: 9
test('the original park routes are clear for upright walking',()=>{
  for(const [x,y,yaw=0] of [
    [15,5],[22,2.4],[-19,-14],[-33.4,2.6],[.35,7.6],[-46,-28,Math.PI/2],[45.7,-27.4,Math.PI/2]
  ]) {
    const p=addPlayer(createWorld(level,'explore'),'a','One');
    const input={...emptyInput(yaw),forward:1};
    const startX=x-2*Math.sin(yaw),startY=y-2*Math.cos(yaw);
    p.x=startX;p.y=startY;p.z=p.viewZ=elevation(level,startX,startY);
    for(let j=0;j<2/STEP;j++)move(level,p,input,STEP);
    assert.ok(Math.hypot(p.x-startX,p.y-startY)>4,`Blocked near ${x}, ${y}`);
  }
});

// AC: The fictional street loop and Sky Court have usable hiding spots.
// Behavior: Enter the open ends of the raised planters → stay low inside → get out and stand.
// @category: integration
// @dependency: exported geometry, shared movement
// @complexity: medium
// ROI: 9
test('street and Sky Court passages allow the right stance through both openings',()=>{
  for(const [zone,x,y,stance] of [
    ['park',-14.5,46.5,'crawl'],['park',27,-46.65,'crawl'],
    ['sky',-8,5.65,'crawl'],['sky',8,-5.65,'crawl'],['sky',13,5.65,'crouch'],['sky',-13,-5.65,'crouch']
  ]) {
    const w=createWorld(level,'explore'),p=addPlayer(w,'a','One');
    const dir=Math.sign(y),yaw=dir>0?0:Math.PI,start=y-dir*2;
    const z=elevation(zone==='park'?level:level.court,x,start);
    Object.assign(p,{x,y:start,zone,z,viewZ:z,yaw,heading:yaw});
    const input={...emptyInput(yaw,0),forward:1},inputs=new Map([[p.id,input]]);
    const progress=()=>dir*(p.y-y);
    const step=()=>tick(w,inputs);
    for(let j=0;j<65;j++)step();
    assert.ok(progress()< -1,`No cover at ${zone} ${x}, ${y}`);
    if(stance==='crawl') {
      input.stance='crouch';
      for(let j=0;j<40;j++)step();
      assert.ok(progress()< -1);
    }
    input.stance=stance;
    for(let j=0;j<150&&progress()<0;j++)step();
    assert.ok(progress()>=0,`Blocked entering ${zone} ${x}, ${y}`);
    input.stance='stand';
    step();
    assert.equal(p.stance,stance);
    for(let j=0;j<130&&progress()<1.2;j++)step();
    assert.ok(progress()>=1.2,`Blocked leaving ${zone} ${x}, ${y}`);
    input.stance='stand';
    step();
    assert.equal(p.stance,'stand');
  }
});

// AC: The new streets form an unbroken circuit, including the raised shortcuts.
// Behavior: Sprint from spawn → cross a speed pad → circle the buildings and return to the park.
// @category: integration
// @dependency: exported geometry, shared simulation
// @complexity: medium
// ROI: 10
test('a continuous street lap reaches every corner and returns without a teleport',()=>{
  const p=addPlayer(createWorld(level),'runner','Earl');
  const input={...emptyInput(),forward:1,run:true};
  let fastest=0,highest=0;
  const [[,north],[,south],[west],[east]]=ground.streets;
  const gate=.5*level.scale;
  for(const [x,y] of [[gate,-9.85*level.scale],[gate,south],[east,south],[east,north],
                       [west,north],[west,south],[gate,south],[gate,-10*level.scale]]) {
    const dx=()=>x-p.x,dy=()=>y-p.y;
    const limit=Math.hypot(dx(),dy())/RUN_SPEED+2;
    for(let frame=0;frame<limit/STEP && Math.hypot(dx(),dy())>.29;frame++) {
      input.yaw=Math.atan2(dx(),dy());
      move(level,p,input,STEP);
      fastest=Math.max(p.speed,fastest);
      highest=Math.max(p.z,highest);
    }
    assert.ok(Math.hypot(dx(),dy())<=.29,`Blocked before ${x},${y}`);
  }
  assert.ok(fastest>RUN_SPEED*1.35 && highest>1.2);
  for(let j=0;j<4/STEP;j++)move(level,p,emptyInput(),STEP);
  assert.equal(p.rush,0);
});

// AC: The new models replace parked cars without displacing the BX or misaligning the driving rig.
// Behavior: Load both exports → match each named car to its bay and its wheels to the road contacts.
// @category: integration
// @dependency: exported geometry, shared simulation
// @complexity: medium
// ROI: 9
test('named street cars use the same parking slots and wheel pivots in the scene and simulation',async()=>{
  const glb=await readFile(new URL('./.build/park.glb',import.meta.url));
  const {nodes}=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
  const {cars}=createWorld(level);
  const roots=nodes.filter(n=>n.extras?.carIndex!==undefined);
  assert.equal(roots.length,cars.length);
  assert.ok(cars.some(car=>car.z>.9),'The upper parking court should have playable cars');
  for(const root of roots) {
    const {x,y,z}=cars[root.extras.carIndex];
    const [east,up,south]=root.translation;
    assert.ok(Math.hypot(east-x,up-z-.008,south+y)<.001,`Misaligned bay: ${root.name}`);
  }
  for(const name of ['1985 Citroën BX','1988 SEAT Málaga','Peugeot 206','1999 Hyundai Accent']) {
    const [root,...duplicates]=roots.filter(n=>n.extras.model===name);
    assert.ok(root && !duplicates.length,`Expected one ${name}`);
    const {model}=cars[root.extras.carIndex];
    assert.equal(model.name,name);
    const parts=root.children.map(i=>nodes[i]);
    for(const axle of ['front','rear'])for(const side of [-1,1]) {
      const wheel=parts.find(n=>n.extras.piece===axle+(side<0?'Left':'Right'));
      const [across,up,back]=wheel.translation;
      const [track,along]=model[axle];
      assert.ok(up>0 && Math.hypot(across-side*track,back+along)<.001,`${name} ${wheel.name}`);
    }
  }
});

// AC: The street cars can be entered, driven and left in place for another player.
// Behavior: Enter each car → accelerate and turn → brake, reverse, get out and restart.
// @category: core-functionality
// @dependency: exported geometry, shared simulation
// @complexity: high
// ROI: 10
test('street cars move independently of their parking spaces and reset between rounds',()=>{
  const w=createWorld(level,'explore'),p=addPlayer(w,'a','Earl');
  const i=emptyInput(),inputs=new Map([[p.id,i]]);
  const drive=(frames,held)=>{Object.assign(i,held);for(let j=0;j<frames;j++)tick(w,inputs);};
  const parking=structuredClone(snapshot(w).cars);
  assert.equal(parking.length,ground.cars.length,'Every parked car should be playable');
  for (const [index,{x,y,yaw}] of parking.entries()) {
    const z=elevation(level,x,y);
    assert.equal(w.cars[index].bottom,z);
    Object.assign(p,{x:x+1.57*Math.cos(yaw),y:y-1.57*Math.sin(yaw),z});
    drive(1,{use:true});
    assert.equal(p.car,index);
    assert.ok(viewpoint(w.level,p).dist>3,'The camera must clear the roof');
    drive(28,{forward:1});
    assert.ok(Math.hypot(p.x-x,p.y-y)>.5,`Car ${index} is stuck at its spawn`);
    drive(1,{use:true});
    assert.equal(p.car,-1);
    restart(w);
  }
  const car=parking.findIndex(c=>c.y<-35 && c.x>0 && c.x<8);
  const {x,y,yaw}=parking[car];
  Object.assign(p,{x,y:y+1.6,z:0});
  drive(1,{use:true});
  drive(72,{forward:1});
  drive(10,{right:.65});
  const moving=snapshot(w).cars[car];
  assert.ok(moving.speed>RUN_SPEED && moving.yaw>yaw+.03 && moving.x>x+5);
  assert.equal(p.x,moving.x);
  drive(35,{right:0,brake:true});
  const stopped=p.x;
  assert.equal(w.cars[car].speed,0);
  drive(30,{brake:false,forward:-1});
  assert.ok(p.x<stopped-.55 && w.cars[car].speed<0);
  drive(1,{use:true});
  const parked=w.cars[car];
  assert.ok(p.grounded && Math.hypot(p.x-parked.x,p.y-parked.y)>1.3);
  assert.equal(parked.speed,0);
  Object.assign(p,{x,y:y+1.7,z:0});
  drive(55,{yaw:Math.PI,forward:1});
  assert.ok(p.y<y,'The original parking spot must not leave an invisible wall');
  const other=createWorld(level);
  addPlayer(other,'b','Other');
  assert.deepEqual(snapshot(other).cars,parking);
  restart(w);
  assert.deepEqual(snapshot(w).cars,parking);
});

// AC: A car cannot be shared, driven through obstacles or used to displace a pedestrian.
// Behavior: Race for the same seat → drive up to another player, a car or a wall → exit on the clear side.
// @category: edge-case
// @dependency: shared simulation
// @complexity: medium
// ROI: 9
test('driving respects occupied seats, solid scenery, parked cars and people on foot',()=>{
  for(const obstacle of ['wall','car','player']){
    const cars=[[0,-39,Math.PI/2]],blocks=[];
    if(obstacle==='wall')blocks.push([7,-39,.08,4,0,2,0]);
    if(obstacle==='car')cars.push([7,-39,Math.PI/2]);
    const road=levelFrom({...ground,blocks,surfaces:[],cars});
    const w=createWorld(road),p=addPlayer(w,'a','A'),q=addPlayer(w,'b','B');
    Object.assign(p,{x:0,y:-37.4,z:0});
    Object.assign(q,{x:0,y:-40.6,z:0});
    const i={...emptyInput(),use:true},j={...emptyInput(),use:true};
    const inputs=new Map([[p.id,i],[q.id,j]]);
    tick(w,inputs);
    assert.equal(p.car,0);
    assert.equal(q.car,-1);
    Object.assign(q,{x:7,y:obstacle==='player'?-39:-42,z:0});
    Object.assign(i,{forward:1});
    for(let k=0;k<140;k++)assert.deepEqual(tick(w,inputs),[]);
    assert.ok(p.x>2 && p.x<=(obstacle==='car'?2.7:4.85),`${obstacle} collision at ${p.x}`);
    assert.equal(q.x,7);
    assert.equal(p.tags,0);
    Object.assign(q,{x:p.x,y:-37.45});
    i.use=true;
    tick(w,inputs);
    assert.equal(p.car,-1);
    assert.ok(p.y<-40.3 && p.grounded);
    j.use=true;
    tick(w,inputs);
    assert.equal(q.car,0);
  }
});

function streetDrive(x,y,yaw,mode='explore') {
  const w=createWorld(levelFrom({...ground,cars:[[x,y,yaw]]}),mode);
  const p=addPlayer(w,'driver','Earl'),input={...emptyInput(),use:true};
  const inputs=new Map([[p.id,input]]);
  Object.assign(p,{zone:'park',x:x+1.53*Math.cos(yaw),y:y-1.53*Math.sin(yaw),z:0});
  tick(w,inputs);
  assert.equal(p.car,0);
  input.forward=1;
  return {w,p,input,inputs,step:()=>tick(w,inputs)};
}

// AC: Cars can leave the road and ride over low obstacles on the actual map.
// Behavior: Cross a curb, hurdle, raised bank and south path → settle smoothly and respect the outer wall.
// @category: core-functionality
// @dependency: exported geometry, shared simulation
// @complexity: high
// ROI: 10
test('cars traverse pavement, hurdles, skate banks and park paths without an invisible road fence',()=>{
  const curb=streetDrive(-8,-41,Math.PI);
  for(let k=0;k<62;k++)curb.step();
  assert.ok(curb.p.y< -45 && curb.p.z>.05 && curb.p.speed>8,'stopped before reaching the pavement');
  for(let k=0;k<90;k++)curb.step();
  assert.ok(curb.p.y> -48.1 && curb.p.speed===0,'crossed the outer wall');
  for(const [x,y,yaw,frames,rise] of [[0,-36.204,-Math.PI/2,90,.5],[13,-39.2,Math.PI/2,141,1.2]]) {
    const {p,step}=streetDrive(x,y,yaw);
    let peak=0;
    for(let k=0;k<frames;k++){
      const last=p.z;
      step();
      peak=Math.max(p.z,peak);
      assert.ok(Math.abs(p.z-last)<.13,'the chassis snapped up or down');
    }
    assert.ok(peak>rise && p.z<.1 && p.speed>10 && Math.abs(p.x-x)>10,`blocked at ${p.x}, peak ${peak}`);
  }
  const park=streetDrive(.7,-39,0,'coop');
  for(let k=0;k<150;k++)park.step();
  assert.ok(park.p.y> -13 && park.p.speed>10);
  park.w.level.starts=[ground.starts[0],[park.p.x,park.p.y]];
  const guest=addPlayer(park.w,'late','Guest');
  assert.ok(Math.hypot(guest.x-park.p.x,guest.y-park.p.y)>1.3,'Guest spawned inside a car');
});

// AC: Grass, small rocks and bushes should not bring a moving car to a dead stop.
// Behavior: Cross a hillside seat and the garden hedge in both directions → keep rolling without a chassis jump.
// @category: integration
// @dependency: exported geometry, vehicle movement
// @complexity: medium
// ROI: 10
test('cars ride over the lawn stones and through the west hedge without stalling',()=>{
  for(const [x,y,yaw,frames] of [[6,-6.64,-Math.PI/2,116],[-55,-5,Math.PI/2,110]]) {
    const {w,p,step,input}=streetDrive(x,y,yaw);
    let rise=0;
    for(let j=0;j<frames;j++) {
      const z=p.z;
      step();
      if(x>0 || p.x< -44)rise=Math.max(rise,p.z-elevation(w.level,p.x,p.y));
      assert.ok(Math.abs(p.z-z)<.11,'Abrupt change in height');
      if(j>60)assert.ok(p.speed>10,`Stalled at ${p.x}, ${p.y}`);
    }
    assert.ok(Math.abs(p.x-x)>16);
    if(x>0)assert.ok(rise>.21,'The car went through the stone instead of over it');
    else {
      assert.ok(rise<.15,'Soft foliage lifted the car off the ground');
      input.forward=-1;
      for(let j=0;j<285;j++)step();
      assert.ok(p.x< -50 && w.cars[0].speed< -5);
    }
  }
});

// AC: A moving car can knock out an opposing player in Versus but cannot score twice.
// Behavior: Drive through an opponent → check the shared KO and score → verify spawn protection and a winning impact.
// @category: integration
// @dependency: vehicle movement, Versus, room snapshots
// @complexity: medium
// ROI: 10
test('a Versus car can drive through a rival for one knockout without bypassing protection',()=>{
  for(const scenario of ['normal','shielded','winning']) {
    const {w,p,step}=streetDrive(0,-39.2,Math.PI/2,'versus');
    const q=addPlayer(w,'b','Rival');
    Object.assign(q,{zone:'park',x:7,y:-39.2,z:0,viewZ:0});
    if(scenario==='shielded')q.shieldUntil=10;
    if(scenario==='winning')p.tags=VERSUS_GOAL-1;
    const events=[];
    for(let k=0;k<95;k++)events.push(...step());
    if(scenario==='shielded') {
      assert.equal(q.health,100);
      assert.equal(p.tags,0);
      continue;
    }
    const state=snapshot(w);
    assert.equal(state.players[1].health,0);
    assert.equal(events.filter(e=>e.source==='car' && e.hit===q.id).length,1);
    if(scenario==='winning')assert.equal(state.winner.id,p.id);
    else assert.ok(state.cars[0].x>q.x+2 && p.tags===1);
  }
});

// AC: Driving through a street rival also counts toward the bot objective outside Versus.
// Behavior: Cross a hovering bot's path → earn a single tag while retaining control of the car.
// @category: core-functionality
// @dependency: shared simulation, exported geometry
// @complexity: low
// ROI: 8
test('street bots can be tagged by car in solo and Co-op',()=>{
  for(const mode of ['solo','coop']) {
    const {w,p,step}=streetDrive(-5,-39.4,-Math.PI/2,mode);
    for(let k=0;k<98;k++)step();
    assert.ok(w.bots[15].tagged);
    assert.equal(p.tags,1);
    assert.ok(p.x< -17);
  }
});

// AC: A driver is still a Versus opponent and a car eventually bursts from repeated hits.
// Behavior: Hit an occupied car → driver is knocked out → continued hits destroy the unoccupied car.
// @category: core-functionality
// @dependency: shared simulation, vehicle collision
// @complexity: medium
// ROI: 9
test('a driver takes Versus damage and the same car can then be destroyed without scoring twice',()=>{
  const {w,p,input,inputs,step}=streetDrive(8,-39.2,Math.PI/2,'versus');
  input.forward=0;
  const q=addPlayer(w,'b','Rival');
  Object.assign(q,{zone:'park',x:0,y:-38.47,z:0,viewZ:0});
  inputs.set(q.id,{...emptyInput(Math.PI/2,-.07),draw:true,fire:true});
  const events=[];
  for(let k=0;k<80;k++)events.push(...step());
  assert.equal(q.tags,1);
  assert.equal(p.health,0);
  assert.equal(p.car,-1);
  assert.equal(w.cars[0].speed,0);
  assert.equal(w.cars[0].hp,0);
  assert.equal(events.filter(e=>e.type==='blast'&&e.source==='wreck').length,1);
  assert.equal(target(w,q).id,null);
});

// AC: Any parked vehicle can explode, disappear as cover and return when its bay is empty.
// Behavior: Hit the south car → walk into the cleared space → step away and see the car return.
// @category: core-functionality
// @dependency: exported vehicles, collision, room snapshots
// @complexity: high
// ROI: 10
test('parked cars take damage, lose their collision and only return in a clear parking space',()=>{
  const w=createWorld(level),p=addPlayer(w,'a','A'),car=w.cars[3],full=car.hp;
  const i={...emptyInput(Math.PI/2,-.12),draw:true,tap:true},inputs=new Map([[p.id,i]]);
  Object.assign(p,{x:-2,y:-35.5,z:0,viewZ:0});
  for(let j=0;j<9;j++)tick(w,inputs);
  assert.ok(car.hp>0 && car.hp<full);
  assert.equal(snapshot(w).cars[3].hp,car.hp);
  i.fire=true;
  const events=[];
  for(let j=0;j<90;j++)events.push(...tick(w,inputs));
  assert.equal(events.filter(e=>e.type==='blast').length,1);
  assert.equal(car.hp,0);
  assert.ok(snapshot(w).cars[3].returnAt>w.time);
  assert.notEqual(target(w,p).kind,'car');
  i.fire=false;i.forward=1;i.run=true;
  for(let j=0;j<48;j++)tick(w,inputs);
  assert.ok(Math.abs(p.x-car.x)<.7);
  w.time=car.returnAt;
  i.forward=0;i.use=true;
  tick(w,inputs);
  assert.equal(p.car,-1);
  assert.equal(car.hp,0);
  p.x=-2;p.vx=0;
  for(let j=0;j<65;j++)tick(w,inputs);
  assert.equal(car.hp,full);
  assert.equal(target(w,p).kind,'car');
  restart(w);
  assert.equal(w.cars[3].hp,full);
  assert.equal(w.cars[3].returnAt,0);
});

// AC: A car burst affects nearby exposed rivals but never teammates, other zones or players behind cover.
// Behavior: Destroy a parked car close to two rivals → check cover, knockout attribution and rematch.
// @category: core-functionality
// @dependency: shared simulation, visibility
// @complexity: medium
// ROI: 9
test('vehicle bursts respect cover, zones and team rules',()=>{
  for(const mode of ['versus','coop']) {
    const l=levelFrom({...ground,cars:[[6,-39,0]],blocks:[[6,-41.5,2,.1,0,4,-1]],surfaces:[]});
    const w=createWorld(l,mode);
    const [p,q,r,s]=['a','b','c','d'].map(id=>addPlayer(w,id,id));
    for(const [person,x,y] of [[p,0,-38.27],[q,7.6,-39],[r,6,-42],[s,4.4,-39]])
      Object.assign(person,{zone:person===s?'sky':'park',x,y,z:0,viewZ:0});
    const input={...emptyInput(Math.PI/2,-.09),draw:true,fire:true};
    const inputs=new Map([[p.id,input]]);
    for(let j=0;j<100 && w.cars[0].hp!==0;j++)tick(w,inputs);
    assert.equal(w.cars[0].hp,0);
    assert.equal(p.tags,mode==='versus'?1:0);
    assert.equal(!!q.respawnAt,mode==='versus');
    assert.ok(!r.respawnAt && !s.respawnAt && !p.respawnAt);
    restart(w);
    assert.ok(w.cars[0].hp>0);
  }
});

const tankModel=ground.cars.find(c=>c[3]?.kind==='tank')?.[3];

// AC: Drivers can shoot their current blaster and aim across their heading; their own car never absorbs the shot.
// Behavior: Shoot a parked car ahead through the bonnet line → swing the aim sideways → knock out a rival.
// @category: core-functionality
// @dependency: shared simulation, vehicle collision
// @complexity: medium
// ROI: 10
test('drivers shoot from the seat and aim across their heading without hitting their own car',()=>{
  assert.ok(validInput({...emptyInput(),aim:-3}));
  assert.ok(!validInput({...emptyInput(),aim:4}));
  const {aim:_,...legacy}=emptyInput();
  assert.ok(!validInput(legacy),'Protocol 11 input carries the vehicle aim');
  const road=levelFrom({...ground,blocks:[],surfaces:[],cars:[[0,-39,Math.PI/2],[7.6,-39,Math.PI/2]]});
  const w=createWorld(road,'versus'),p=addPlayer(w,'a','A'),q=addPlayer(w,'b','B');
  for(const person of [p,q])Object.assign(person,{zone:'park',z:0,viewZ:0});
  Object.assign(p,{x:0,y:-37.4});
  Object.assign(q,{x:-3,y:-24});
  const input={...emptyInput(),use:true},inputs=new Map([[p.id,input]]);
  tick(w,inputs);
  assert.equal(p.car,0);
  Object.assign(input,{use:false,pitch:-.2});
  tick(w,inputs);
  const ahead=target(w,p);
  assert.equal(ahead.kind,'car');
  assert.equal(ahead.id,1);
  input.fire=true;
  const events=[];
  for(let k=0;k<90 && w.cars[1].hp;k++)events.push(...tick(w,inputs));
  assert.equal(w.cars[1].hp,0);
  assert.equal(w.cars[0].hp,CAR_HP);
  assert.equal(p.ammo,BLASTERS.pulse.capacity-6);
  assert.ok(events.some(e=>e.type==='pulse' && e.player===p.id && e.kind==='car'));
  Object.assign(input,{fire:false,aim:Math.atan2(-3,15)-Math.PI/2,pitch:-.05});
  tick(w,inputs);
  assert.equal(p.heading,w.cars[0].yaw);
  assert.ok(Math.abs(p.yaw-w.cars[0].yaw-input.aim)<1e-9);
  assert.equal(target(w,p).kind,'player');
  input.fire=true;
  for(let k=0;k<45 && !q.respawnAt;k++)tick(w,inputs);
  assert.ok(q.respawnAt>0);
  assert.equal(p.tags,1);
  assert.equal(p.car,0);
});

function tankDuel(mode='versus',extra=[]) {
  assert.ok(tankModel,'The street loop should park a tank');
  const road=levelFrom({...ground,blocks:[],surfaces:[],cars:[[0,-39,Math.PI/2,tankModel],...extra]});
  const w=createWorld(road,mode),driver=addPlayer(w,'tank','Tank');
  Object.assign(driver,{zone:'park',x:0,y:-37.05,z:0,viewZ:0});
  const input={...emptyInput(),use:true},inputs=new Map([[driver.id,input]]);
  tick(w,inputs);
  assert.equal(driver.car,0);
  return {w,driver,input,inputs,tank:w.cars[0]};
}

// AC: The tank is super tough: five bazooka missiles destroy it and nothing else damages it or its crew.
// Behavior: Hammer it with pulses → fire four missiles → crew is safe → the fifth wrecks the tank.
// @category: core-functionality
// @dependency: shared simulation, vehicle damage
// @complexity: high
// ROI: 10
test('the tank shrugs off pulses and needs exactly five bazooka missiles',()=>{
  const {w,driver,inputs,tank}=tankDuel();
  assert.equal(tank.hp,TANK_HP);
  assert.equal(TANK_HP,5*BLASTERS.bazooka.damage);
  const p=addPlayer(w,'a','Shooter');
  Object.assign(p,{zone:'park',x:-16,y:-39,z:0,viewZ:0});
  const aim={...emptyInput(Math.PI/2,-.03),draw:true,fire:true};
  inputs.set(p.id,aim);
  const events=[];
  for(let k=0;k<70;k++)events.push(...tick(w,inputs));
  assert.ok(p.ammo<BLASTERS.pulse.capacity);
  assert.equal(tank.hp,TANK_HP);
  assert.equal(driver.health,MAX_HEALTH);
  assert.ok(events.some(e=>e.type==='notice' && e.player===p.id && /bazooka/.test(e.message)));
  Object.assign(p,{blaster:'bazooka',ammo:5,cooldown:0,slowCycle:0});
  let hits=0;
  for(let k=0;k<60*12 && tank.hp;k++) {
    const before=tank.hp;
    events.push(...tick(w,inputs));
    if(tank.hp<before) {
      hits++;
      if(tank.hp)assert.ok(driver.car===0 && driver.health===MAX_HEALTH,'The crew is hurt before the breach');
    }
  }
  assert.equal(hits,5);
  assert.equal(tank.hp,0);
  assert.equal(driver.car,-1);
  assert.ok(driver.respawnAt>0);
  assert.equal(p.tags,1);
  assert.equal(events.filter(e=>e.type==='blast'&&e.source==='wreck').length,1);
  assert.ok(tank.returnAt>w.time+15);
});

// AC: Mounted tanks fire shells that wreck cars, but only after the turret lines up and the gun reloads.
// Behavior: Aim sideways and tap → shell waits for the traverse → car explodes → reload blocks a quick second shot.
// @category: core-functionality
// @dependency: shared simulation, projectiles
// @complexity: high
// ROI: 10
test('the tank cannon traverses onto the aim, wrecks a car and reloads slowly',()=>{
  const {w,input,inputs,tank}=tankDuel('coop',[[0,-25,0]]);
  Object.assign(input,{aim:-Math.PI/2,pitch:-.15,tap:true});
  const events=[];
  let shotAt=-1;
  for(let k=0;k<80 && shotAt<0;k++) {
    events.push(...tick(w,inputs));
    if(w.missiles.length)shotAt=k;
  }
  assert.ok(shotAt>40,`Fired before the turret turned (${shotAt})`);
  assert.ok(Math.abs(tank.turret+Math.PI/2)<.07);
  assert.equal(w.missiles[0].kind,'shell');
  assert.ok(events.some(e=>e.type==='pulse' && e.kind==='shell'));
  input.tap=true;
  for(let k=0;k<100;k++)events.push(...tick(w,inputs));
  assert.equal(events.filter(e=>e.kind==='shell').length,1,'Fired again before reloading');
  assert.equal(w.cars[1].hp,0);
  assert.ok(events.some(e=>e.type==='blast' && e.source==='shell'));
  assert.equal(tank.hp,TANK_HP);
  for(let k=0;k<SHELL.interval*60;k++)tick(w,inputs);
  input.tap=true;
  tick(w,inputs);
  assert.equal(w.missiles.filter(m=>m.kind==='shell').length,1);
});

// AC: The tank is slow and cumbersome, pivots on its tracks and rolls over parked cars.
// Behavior: Full throttle for five seconds → spin in place → crush the car in its path.
// @category: core-functionality
// @dependency: vehicle movement, vehicle damage
// @complexity: medium
// ROI: 9
test('the tank is slow, pivots in place and crushes parked cars',()=>{
  const {w,driver,input,inputs,tank}=tankDuel('coop',[[12,-39,Math.PI/2]]);
  input.forward=1;
  for(let k=0;k<5*60;k++)tick(w,inputs);
  assert.ok(tank.speed>4.5 && tank.speed<=5.6,`Tank speed ${tank.speed}`);
  assert.equal(w.cars[1].hp,0,'The tank should crush the parked car');
  assert.ok(driver.x>14);
  Object.assign(input,{forward:0,brake:true});
  for(let k=0;k<60;k++)tick(w,inputs);
  assert.equal(tank.speed,0);
  const {x,y,yaw}=tank;
  Object.assign(input,{brake:false,right:1});
  for(let k=0;k<90;k++)tick(w,inputs);
  assert.ok(tank.yaw-yaw>.6 && Math.hypot(tank.x-x,tank.y-y)<.01,'The tank should pivot on its tracks');
});

// AC: Cars corner within their tyre grip and the handbrake swings the tail into a recoverable slide.
// Behavior: Full lock at speed → lateral acceleration stays bounded → handbrake turn drifts → grip recovers.
// @category: core-functionality
// @dependency: vehicle movement
// @complexity: medium
// ROI: 8
test('cars corner within their grip and drift on the handbrake',()=>{
  const road=levelFrom({...ground,blocks:[],surfaces:[],cars:[[-60,-39,Math.PI/2]]});
  const run=brake=>{
    const w=createWorld(road,'explore'),p=addPlayer(w,'a','A');
    Object.assign(p,{zone:'park',x:-60,y:-37.4,z:0,viewZ:0});
    const input={...emptyInput(),use:true},inputs=new Map([[p.id,input]]);
    tick(w,inputs);
    input.forward=1;
    for(let k=0;k<100;k++)tick(w,inputs);
    const car=w.cars[0],speed=car.speed,yaw=car.yaw;
    Object.assign(input,{forward:brake?0:1,right:1,brake});
    let drift=0,lateral=0;
    for(let k=0;k<24;k++) {
      const before=car.yaw;
      tick(w,inputs);
      lateral=Math.max(lateral,Math.abs(car.yaw-before)/STEP*car.speed);
      drift=Math.max(drift,Math.abs(snapshot(w).cars[0].drift));
    }
    Object.assign(input,{brake:false,right:0,forward:1});
    for(let k=0;k<60;k++)tick(w,inputs);
    return {speed,turn:car.yaw-yaw,drift,lateral,after:Math.abs(snapshot(w).cars[0].drift)};
  };
  const grip=run(false),slide=run(true);
  assert.ok(grip.speed>13,`Only reached ${grip.speed}`);
  assert.ok(grip.lateral<=15.5 && grip.drift<.12,`Cornering ${grip.lateral} m/s², drift ${grip.drift}`);
  assert.ok(slide.drift>.2 && slide.turn>grip.turn,`Handbrake drift ${slide.drift}`);
  assert.ok(slide.after<.02,'The car should regain grip');
});

function standOnItem(w,p,kind,zone='park') {
  const item=w.level.items?.find(o=>o.zone===zone && o.kind===kind);
  assert.ok(item,`Missing ${kind} in ${zone}`);
  const {x,y,z}=item;
  Object.assign(p,{x,y,z,viewZ:z,zone,vx:0,vy:0,grounded:true});
  return item.id;
}

function selectSlot(w,p,inputs,kind) {
  inputs.get(p.id).select=BLASTER_SLOTS.indexOf(kind)+1;
  tick(w,inputs);
  assert.equal(p.blaster,kind);
}

// AC: Collect multiple blasters without an automatic swap or losing the supply in another slot.
// Behavior: Collect two items → switch and return → refill an inactive slot → restart with only Pulse.
// @category: core-functionality
// @dependency: shared simulation, pickups
// @complexity: medium
// ROI: 10
test('picking up gear keeps the active selection and independent supplies until a new life',()=>{
  for(const mode of ['solo','coop','versus']) {
    const w=createWorld(level,mode),p=addPlayer(w,'one','One');
    const input=emptyInput(0,.8),inputs=new Map([[p.id,input]]);
    p.ammo=7;
    for(const kind of ['volt','nova']) {
      standOnItem(w,p,kind);
      tick(w,inputs);
      assert.equal(p.blaster,'pulse');
      assert.equal(p.ammo,7);
    }
    input.select=5;
    assert.ok(tick(w,inputs).some(e=>e.type==='notice'&&e.player===p.id));
    assert.equal(p.blaster,'pulse');
    selectSlot(w,p,inputs,'volt');
    const full=p.ammo;
    input.draw=input.tap=true;
    for(let j=0;j<10;j++)tick(w,inputs);
    assert.equal(p.ammo,full-1);
    selectSlot(w,p,inputs,'nova');
    const nova=p.ammo;
    selectSlot(w,p,inputs,'pulse');
    assert.equal(p.ammo,7);
    selectSlot(w,p,inputs,'volt');
    assert.equal(p.ammo,full-1);
    selectSlot(w,p,inputs,'nova');
    const refill=standOnItem(w,p,'volt','sky');
    tick(w,inputs);
    assert.equal(p.blaster,'nova');
    assert.equal(p.ammo,nova);
    assert.ok(w.itemTimes[refill]>w.time);
    selectSlot(w,p,inputs,'volt');
    assert.equal(p.ammo,full);
    selectSlot(w,p,inputs,'pulse');
    w.time=w.itemTimes[refill];
    assert.ok(!tick(w,inputs).some(e=>e.type==='pickup'),'A full reserve should leave the item for a friend');
    restart(w);
    input.select=2;
    tick(w,inputs);
    assert.equal(p.blaster,'pulse');
  }
});

// AC: Both levels contain shared blaster upgrades that change gameplay.
// Behavior: Reach the same pickup together → only the collector can select it → compare the results.
// @category: core-functionality
// @dependency: exported geometry, shared simulation
// @complexity: medium
// ROI: 9
test('blaster pickups are exclusive, respawn and give distinct results in Versus',()=>{
  const hits=[];
  for(const kind of ['volt','nova']){
    const w=createWorld(level,'versus'),p=addPlayer(w,'p','One'),q=addPlayer(w,'q','Two');
    const i=emptyInput(),j=emptyInput(),inputs=new Map([[p.id,i],[q.id,j]]);
    const id=standOnItem(w,p,kind,'sky');
    standOnItem(w,q,kind,'sky');
    tick(w,inputs);
    j.select=BLASTER_SLOTS.indexOf(kind)+1;
    selectSlot(w,p,inputs,kind);
    assert.equal(q.blaster,'pulse');
    const ready=snapshot(w).itemTimes[id];
    assert.ok(ready>w.time);
    Object.assign(p,{zone:'park',x:0,y:-39.2,z:0,viewZ:0});
    Object.assign(q,{zone:'park',x:6,y:-39.93,z:0,viewZ:0});
    Object.assign(i,{...emptyInput(Math.PI/2,-.035),draw:true,fire:true});
    const events=[];
    for(let n=0;n<45;n++)events.push(...tick(w,inputs));
    const pulses=events.filter(e=>e.type==='pulse');
    assert.ok(pulses.every(e=>e.blaster===kind));
    hits.push({count:pulses.length,damage:events.find(e=>e.type==='damage').amount});
    assert.equal(q.health,0);
    assert.equal(p.tags,1);
    i.fire=false;
    w.time=ready;
    tick(w,inputs);
    standOnItem(w,q,kind,'sky');
    tick(w,inputs);
    selectSlot(w,q,inputs,kind);
    restart(w);
    assert.equal(p.blaster,'pulse');
    assert.equal(w.itemTimes[id],0);
  }
  assert.ok(hits[0].count>hits[1].count && hits[0].damage<hits[1].damage);
});

// AC: A slow scoped pickup can knock out an exposed opponent across the street circuit.
// Behavior: Collect it in a loft → focus at long range → respect cover, immunity and the full recovery period.
// @category: core-functionality
// @dependency: shared simulation, camera, exported geometry
// @complexity: medium
// ROI: 10
test('the scoped rifle reaches across the park and never queues a released tap during recovery',()=>{
  const w=createWorld(level,'versus'),p=addPlayer(w,'a','A'),q=addPlayer(w,'b','B');
  const i=emptyInput(Math.PI/2,-.006),inputs=new Map([[p.id,i]]);
  const step=()=>tick(w,inputs);
  standOnItem(w,p,'sniper','sky');
  step();
  selectSlot(w,p,inputs,'sniper');
  Object.assign(p,{zone:'park',x:-42,y:39.2,z:0,viewZ:0});
  Object.assign(q,{zone:'park',x:42,y:38.46,z:0,viewZ:0});
  i.draw=i.focus=true;
  for(let k=0;k<20;k++)step();
  assert.equal(target(w,{...p,blaster:'pulse'}).id,null);
  const wall=levelFrom({...ground,blocks:[[0,39,.2,3,0,4,-1]]});
  assert.equal(target({...w,level:wall},p).id,null);
  q.shieldUntil=w.time+.05;
  assert.equal(target(w,p).id,null);
  for(let k=0;k<4;k++)step();
  const full=p.ammo;
  i.tap=true;
  assert.ok(step().some(e=>e.type==='damage'&&e.hit===q.id));
  assert.equal(q.health,0);
  assert.equal(p.tags,1);
  assert.equal(p.focus,1);
  assert.ok(p.cooldown>1);
  i.tap=true;
  for(let k=0;k<3/STEP;k++)assert.ok(!step().some(e=>e.type==='pulse'));
  assert.equal(p.ammo,full-1);
  i.fire=true;
  const shots=[];
  for(let k=0;k<4/STEP;k++)shots.push(...step().filter(e=>e.type==='pulse'));
  assert.ok(shots.length>=2 && shots.length<=3);
  assert.ok(shots[1].time-shots[0].time>1);
});

// AC: Bazooka missiles travel slowly and can be dodged after launch.
// Behavior: Fire at a group → see the moving missile before any damage → resolve one blast at the first collision.
// @category: core-functionality
// @dependency: shared simulation, room snapshots
// @complexity: high
// ROI: 10
test('a bazooka missile has travel time, can miss a moving rival and cannot blast through walls',()=>{
  for(const scenario of ['impact','dodge','wall','restart']) {
    const map=levelFrom({...ground,blocks:scenario==='wall'?[[0,39,.1,4,0,5,-1]]:[],cars:[]});
    const w=createWorld(map,'versus'),p=addPlayer(w,'p','P'),q=addPlayer(w,'q','Q'),r=addPlayer(w,'r','R');
    const i=emptyInput(Math.PI/2,-.025),inputs=new Map([[p.id,i]]);
    const step=()=>tick(w,inputs);
    standOnItem(w,p,'bazooka');
    step();
    selectSlot(w,p,inputs,'bazooka');
    Object.assign(p,{x:-20,y:39.2,z:0,viewZ:0});
    Object.assign(q,{zone:'park',x:1.1,y:38.47,z:0,viewZ:0});
    Object.assign(r,{zone:'park',x:1.4,y:41.2,z:0,viewZ:0});
    const full=p.ammo;
    i.draw=i.tap=true;
    const events=[];
    for(let k=0;k<30;k++)events.push(...step());
    const flight=snapshot(w).missiles;
    assert.equal(flight.length,1);
    assert.equal(flight[0].owner,p.id);
    assert.ok(q.health===100 && r.health===100 && !p.tags && p.ammo===full-1);
    assert.ok(p.cooldown>1);
    assert.ok(!events.some(e=>e.type==='blast'||e.type==='damage'));
    if(scenario==='restart'){
      restart(w);
      assert.deepEqual(snapshot(w).missiles,[]);
      continue;
    }
    if(scenario==='dodge') {
      q.y=46;r.y=32;
    }
    i.yaw=0;
    for(let k=0;k<7/STEP;k++)events.push(...step());
    const impacts=events.filter(e=>e.type==='blast'&&e.source==='missile');
    assert.equal(impacts.length,1);
    assert.equal(snapshot(w).missiles.length,0);
    assert.equal(p.health,100);
    assert.equal(p.tags,scenario==='impact'?2:0);
    if(scenario==='wall')assert.ok(impacts[0].end[0]<0);
    if(scenario==='dodge')assert.ok(impacts[0].end[0]>q.x+5);
    if(scenario==='impact')assert.equal(events.filter(e=>e.type==='damage'&&e.health===0).length,2);
  }
});

// AC: Missiles share vehicle and Co-op rules rather than acting like instant light pulses.
// Behavior: Launch toward a parked car → see it intact during flight → destroy it without hitting a teammate.
// @category: integration
// @dependency: shared simulation, vehicle collision
// @complexity: medium
// ROI: 9
test('bazooka impacts destroy a car only on contact and spare Co-op teammates',()=>{
  const w=createWorld(levelFrom({...ground,cars:[[12,-39,0]]}));
  const p=addPlayer(w,'p','P'),q=addPlayer(w,'q','Q');
  const i=emptyInput(Math.PI/2,-.066),inputs=new Map([[p.id,i]]);
  standOnItem(w,p,'bazooka','sky');
  tick(w,inputs);
  selectSlot(w,p,inputs,'bazooka');
  Object.assign(p,{zone:'park',x:0,y:-38.27,z:0,viewZ:0});
  Object.assign(q,{x:10,y:-39,z:0});
  i.draw=i.tap=true;
  const start=w.cars[0].hp,events=[];
  for(let k=0;k<18;k++)events.push(...tick(w,inputs));
  assert.equal(w.cars[0].hp,start);
  for(let k=0;k<70;k++)events.push(...tick(w,inputs));
  assert.equal(w.cars[0].hp,0);
  assert.equal(events.filter(e=>e.source==='wreck'&&e.type==='blast').length,1);
  assert.ok(!events.some(e=>e.type==='damage'));
});

// AC: Every blaster runs dry. Only a pickup or a fresh life restores ammo.
// Behavior: Hold fire and miss → run out → wait, stow, re-equip → collect ammo or switch blasters.
// @category: core-functionality
// @dependency: shared simulation, pickups
// @complexity: medium
// ROI: 10
test('ammo limits hits and misses, never regenerates and refills from shared pickups',()=>{
  for(const kind of ['pulse','volt','nova','sniper','bazooka']){
    const w=createWorld(level),p=addPlayer(w,'p','Earl'),q=addPlayer(w,'q','Other');
    const i=emptyInput(0,.9),j=emptyInput(),inputs=new Map([[p.id,i],[q.id,j]]);
    const step=()=>tick(w,inputs);
    if(kind!=='pulse') {standOnItem(w,p,kind);step();selectSlot(w,p,inputs,kind);}
    const full=p.ammo;
    assert.ok(Number.isInteger(full)&&full>0,'Expected a finite starting supply');
    Object.assign(p,{x:0,y:-39,z:0});
    Object.assign(i,{draw:true,fire:true});
    let count=0;
    for(let k=0;k<12/STEP;k++)count+=step().filter(e=>e.type==='pulse').length;
    assert.equal(count,full);
    assert.equal(p.ammo,0);
    i.draw=i.fire=false;
    for(let k=0;k<4/STEP;k++)step();
    i.draw=i.tap=true;
    for(let k=0;k<20;k++)assert.ok(!step().some(e=>e.type==='pulse'));
    assert.equal(p.ammo,0);
    const id=standOnItem(w,p,'ammo');
    step();
    assert.equal(snapshot(w).players[0].ammo,full);
    assert.ok(w.itemTimes[id]>w.time);
    q.ammo=0;standOnItem(w,q,'ammo');step();
    assert.equal(q.ammo,0);
    i.tap=true;
    assert.equal(step().filter(e=>e.type==='pulse').length,1);
    assert.equal(p.ammo,full-1);
    p.ammo=0;
    const replacement=kind==='nova'?'volt':'nova';
    standOnItem(w,p,replacement,'sky');step();
    assert.equal(p.blaster,kind);
    assert.equal(p.ammo,0);
    selectSlot(w,p,inputs,replacement);
    assert.ok(p.ammo>0);
    if(kind==='sniper'||kind==='bazooka') {
      const supply=p.ammo;
      i.tap=true;
      for(let k=0;k<2.2/STEP;k++)step();
      assert.equal(p.ammo,supply,'A tap during recovery must not fire the replacement blaster later');
    }
    selectSlot(w,p,inputs,kind);
    assert.equal(p.ammo,0);
    restart(w);
    assert.ok(p.ammo>0 && p.ammo===q.ammo && p.blaster==='pulse');
  }
});

// AC: Health packs restore missing Versus health or a solo shield, without wasting a full-health pickup.
// Behavior: Walk over one at full and low health → recover once → stay within the cap.
// @category: core-functionality
// @dependency: shared simulation, room snapshots
// @complexity: low
// ROI: 9
test('health packs heal in the correct zone without being consumed at full health',()=>{
  for(const [mode,stat] of [['solo','shields'],['versus','health']]){
    const w=createWorld(level,mode),p=addPlayer(w,'p','One');
    const inputs=new Map([[p.id,emptyInput()]]);
    const full=p[stat],id=standOnItem(w,p,'health');
    tick(w,inputs);
    assert.equal(w.itemTimes[id],0);
    p[stat]--;
    tick(w,inputs);
    assert.equal(p[stat],full);
    assert.ok(snapshot(w).itemTimes[id]>w.time);
    p[stat]--;
    tick(w,inputs);
    assert.equal(p[stat],full-1);
    standOnItem(w,p,'health','sky');
    tick(w,inputs);
    assert.equal(p[stat],full);
  }
  const w=createWorld(level,'explore'),p=addPlayer(w,'p','One');
  standOnItem(w,p,'volt');
  assert.deepEqual(tick(w,new Map([[p.id,emptyInput()]])),[]);
  assert.equal(p.blaster,'pulse');
});

// AC: A collected Flux trap works once against a rival, not its owner, a protected player or another floor.
// Behavior: Collect and deploy → walk over it while protected → trigger once → check credit, expiry and restart.
// @category: integration
// @dependency: shared simulation, room snapshots
// @complexity: medium
// ROI: 9
test('Flux traps consume a pickup, respect zones and shields, and award one knockout',()=>{
  const w=createWorld(level,'versus'),p=addPlayer(w,'a','Earl'),q=addPlayer(w,'b','Two');
  const i={...emptyInput(),trap:true},inputs=new Map([[p.id,i],[q.id,emptyInput()]]);
  tick(w,inputs);
  assert.equal(w.traps?.length,0);
  standOnItem(w,p,'trap');
  tick(w,inputs);
  assert.ok(p.hasTrap);
  Object.assign(p,{x:0,y:-39,z:0});
  i.trap=true;
  tick(w,inputs);
  assert.ok(!p.hasTrap);
  assert.equal(snapshot(w).traps[0].owner,p.id);
  Object.assign(q,{x:p.x,y:p.y,z:p.z,health:40});
  for(let n=0;n<65;n++)tick(w,inputs);
  assert.equal(p.health,100);
  assert.equal(q.health,40);
  Object.assign(q,{zone:'park',shieldUntil:w.time+.5});
  tick(w,inputs);
  assert.equal(w.traps.length,1);
  const hits=[];
  for(let n=0;n<80;n++)hits.push(...tick(w,inputs));
  assert.equal(hits.filter(e=>e.source==='trap').length,1);
  assert.equal(p.tags,1);
  assert.equal(q.health,0);
  assert.equal(w.traps.length,0);
  standOnItem(w,p,'trap','sky');
  tick(w,inputs);
  i.trap=true;tick(w,inputs);
  assert.equal(w.traps.length,1);
  w.time+=60;tick(w,inputs);
  assert.deepEqual(w.traps,[]);
  restart(w);
  assert.ok(!p.hasTrap && w.itemTimes.every(t=>t===0));
});

// AC: ChasquiBoom is a one-use thrown pickup with a visible flight and a delayed burst.
// Behavior: Pick up a white pouch → throw with no ammo → see it travel → score once on nearby rivals only.
// @category: core-functionality
// @dependency: shared simulation, pickups, room snapshots
// @complexity: high
// ROI: 10
test('ChasquiBoom travels, gives time to dodge and scores once without consuming blaster ammo',()=>{
  const w=createWorld(level,'versus');
  const [p,q,r,s]=['p','q','r','s'].map(id=>addPlayer(w,id,id));
  const i={...emptyInput(Math.PI/2,-.04),toss:true},inputs=new Map([[p.id,i]]);
  const step=()=>tick(w,inputs);
  step();
  assert.equal(snapshot(w).booms?.length,0,'Cannot throw without a pickup');
  const id=standOnItem(w,p,'boom','sky');
  step();
  assert.ok(p.hasBoom && w.itemTimes[id]>w.time);
  Object.assign(p,{zone:'park',x:0,y:-39.2,z:0,viewZ:0,ammo:0});
  Object.assign(q,{zone:'park',x:8,y:-39.93,z:0,viewZ:0});
  Object.assign(r,{zone:'park',x:8,y:-38.8,z:0,shieldUntil:100});
  Object.assign(s,{zone:'park',x:8,y:-39.2,z:0});
  i.toss=true;
  const all=step();
  const initial=snapshot(w).booms[0];
  assert.ok(initial && !p.hasBoom && p.ammo===0);
  assert.equal(initial.owner,p.id);
  assert.equal(initial.zone,'park');
  i.toss=true;
  for(let j=0;j<20;j++)all.push(...step());
  const flight=snapshot(w).booms;
  assert.ok(flight.length===1 && flight[0].x>initial.x+1 && flight[0].z>initial.z);
  assert.equal(q.health,100);
  s.x=16;
  for(let j=0;j<90;j++)all.push(...step());
  assert.equal(all.filter(e=>e.type==='blast' && e.source==='boom').length,1);
  assert.equal(q.health,0);
  assert.ok(p.tags===1 && p.health===100 && r.health===100 && s.health===100);
  assert.equal(w.booms.length,0);
  assert.equal(p.ammo,0);
  standOnItem(w,p,'boom','park');step();
  i.toss=true;step();
  assert.equal(w.booms.length,1);
  restart(w);
  assert.ok(!p.hasBoom && !w.booms.length);
});

// AC: ChasquiBoom uses the same game-world cover as other tags and respects team rules.
// Behavior: Throw across a wall or toward a Co-op teammate → burst on the correct side without a friendly knockout.
// @category: edge-case
// @dependency: shared simulation, map collision
// @complexity: medium
// ROI: 9
test('ChasquiBoom stops at walls, stays in its zone and cannot tag a teammate',()=>{
  for(const mode of ['versus','coop']) {
    const w=createWorld(levelFrom({...ground,blocks:[[5,-39.2,.13,5,0,8,-1]],cars:[]}),mode);
    const p=addPlayer(w,'p','Earl'),q=addPlayer(w,'q','Guest'),r=addPlayer(w,'r','Other');
    const i=emptyInput(Math.PI/2,-.04),inputs=new Map([[p.id,i]]);
    standOnItem(w,p,'boom');
    tick(w,inputs);
    assert.ok(p.hasBoom);
    Object.assign(p,{x:0,y:-39.2,z:0,viewZ:0});
    Object.assign(q,{x:mode==='versus'?5.7:4.3,y:-39.2,z:0,zone:'park'});
    Object.assign(r,{x:4.2,y:-39.2,z:0,zone:'sky'});
    i.toss=true;
    const events=[];
    for(let k=0;k<110;k++)events.push(...tick(w,inputs));
    const blast=events.find(e=>e.type==='blast');
    assert.ok(blast && blast.end[0]<5 && blast.end[0]>2);
    assert.ok(!q.respawnAt && !r.respawnAt && !p.tags);
  }
});

// AC: The market hurdles are solid but can be jumped.
// Behavior: Run at a striped barrier → stop at it, or jump across and land beyond it.
// @category: core-functionality
// @dependency: exported geometry, shared simulation
// @complexity: medium
// ROI: 9
test('the striped market hurdle rewards a timed hop',()=>{
  for(const jump of [false,true]) {
    const p=addPlayer(createWorld(level),'runner','Earl');
    Object.assign(p,{x:1.2*level.scale,y:29.36*level.scale,z:0});
    const i={...emptyInput(Math.PI/2),forward:1,run:true};
    for(let j=0;j<60;j++) {
      i.jump=jump && j===16;
      move(level,p,i,STEP);
    }
    assert.ok(jump?p.x>5*level.scale:p.x<4*level.scale);
    assert.ok(p.grounded);
  }
});

// AC: The extra bots offer alternate routes instead of making a round longer.
// Behavior: Nine tags in the park → tag a market bot → victory with park bots still in play.
// @category: core-functionality
// @dependency: shared simulation, exported geometry
// @complexity: medium
// ROI: 9
test('a street tag can complete a round without clearing every bot',()=>{
  const w=createWorld(level),p=addPlayer(w,'runner','Earl');
  for(const bot of w.bots.slice(1,TARGET_COUNT))bot.tagged=true;
  const market=w.bots.find(b=>b.y>26*level.scale&&b.x>0);
  assert.ok(market);
  Object.assign(p,{x:market.x-7,y:market.y+.73,draw:1,z:0,viewZ:0});
  const input={...emptyInput(Math.PI/2,0),draw:true,tap:true};
  const [tag]=tick(w,new Map([[p.id,input]]));
  assert.equal(tag.hit,market.id);
  assert.ok(w.done && !w.bots[0].tagged);
  restart(w);
  assert.ok(!w.done && w.bots.every(b=>!b.tagged));
});

function soloGame() {
  const world=createWorld(level,'solo'),p=addPlayer(world,'p','Earl');
  const input=emptyInput(),inputs=new Map([[p.id,input]]);
  const step=()=>tick(world,inputs);
  function nextWarning() {
    for(let j=0;j<10/STEP&&!world.charge;j++)step();
    assert.ok(world.charge,'No visible warning from an active opponent');
    return world.charge;
  }
  return {world,p,input,step,nextWarning};
}

// AC: In solo the opponents can tag the player out, with a fair chance to respond.
// Behavior: Stand still → see alternating warnings and lose one shield at a time → replay a fresh round.
// @category: core-functionality
// @dependency: shared simulation, exported geometry
// @complexity: high
// ROI: 10
test('solo rivals take turns, give advance warning and can end and restart a round',()=>{
  const {world,p,step,nextWarning}=soloGame();
  const full=p.shields,attackers=new Set();
  assert.ok(full>1 && world.bots.length>=TARGET_COUNT);
  const starts=world.bots.map(b=>[b.x,b.y]);
  for(let left=full;left>0;left--){
    const mark=nextWarning();
    attackers.add(mark.bot);
    const start=world.time;
    assert.equal(p.shields,left);
    const events=[];
    while(world.charge && world.time-start<3)events.push(...step());
    assert.ok(world.time-start>.85,'Each tag must give time to dodge');
    assert.equal(events.filter(e=>e.type==='rival' && e.hit===p.id).length,1);
    assert.equal(p.shields,left-1);
    assert.equal(world.done,left===1);
  }
  assert.ok(attackers.size>=2);
  assert.ok(world.bots.some((b,j)=>Math.hypot(b.x-starts[j][0],b.y-starts[j][1])>3));
  const end=world.time;
  assert.deepEqual(step(),[]);
  assert.equal(world.time,end);
  restart(world);
  assert.ok(!world.done && !world.charge && world.bots.every(b=>!b.tagged));
  assert.equal(p.shields,full);
  assert.equal(p.tags,0);
});

// AC: The player can dodge, use cover, or tag a charging rival to regain a shield.
// Behavior: Respond during the warning → escape without a hit or interrupt with a real tag.
// @category: core-functionality
// @dependency: shared simulation, visibility, movement
// @complexity: high
// ROI: 10
test('solo warning circles stay put, respect cover and can be interrupted',()=>{
  for(const response of ['dodge','cover','tag']) {
    const {world,p,input,step,nextWarning}=soloGame();
    const full=p.shields,mark=nextWarning(),bot=world.bots[mark.bot];
    const {x,y}=mark;
    const dx=bot.x-p.x,dy=bot.y-p.y,angle=Math.atan2(dx,dy);
    if(response==='dodge')Object.assign(input,{run:true,forward:1});
    if(response==='cover') {
      const wall=[p.x+dx/2,p.y+dy/2,6,.14,-angle,8,-1];
      world.level.blocks.push(levelFrom({...ground,blocks:[wall]}).blocks[0]);
    }
    if(response==='tag') {
      p.shields--;
      const d=Math.hypot(dx,dy);
      Object.assign(input,{yaw:angle-Math.asin(.73/d),pitch:Math.atan2(bot.z-p.z-1.74,d),draw:true,tap:true});
    }
    const events=[];
    for(let j=0;j<2/STEP;j++) {
      events.push(...step());
      if(world.charge)assert.deepEqual([world.charge.x,world.charge.y],[x,y]);
    }
    if(response==='dodge')assert.ok(Math.hypot(p.x-x,p.y-y)>mark.radius);
    if(response==='tag')assert.ok(bot.tagged && p.tags===1);
    assert.equal(p.shields,full,response);
    assert.ok(!world.charge && !events.some(e=>e.type==='rival' && e.hit===p.id));
  }
});

// AC: Solo opponents don't attack through walls, follow players to the lofts or intrude on other modes.
// Behavior: Block sight, enter a car or travel by lift → no attacks; other modes remain unchanged.
// @category: edge-case
// @dependency: shared simulation, exported geometry
// @complexity: medium
// ROI: 9
test('rival pressure is confined to exposed solo players in the park and streets',()=>{
  for(const mode of ['coop','versus','explore','cover','lift','car']){
    const solo=['cover','car','lift'].includes(mode);
    const w=createWorld(level,solo?'solo':mode),p=addPlayer(w,'p','Earl');
    const i=emptyInput(p.yaw,p.pitch),inputs=new Map([[p.id,i]]);
    if(mode==='cover'){
      const walls=[[-2,0,.1,2],[2,0,.1,2],[0,-2,2,.1],[0,2,2,.1]].map(([x,y,a,b])=>[p.x+x,p.y+y,a,b,0,9,-1]);
      w.level.blocks.push(...levelFrom({...ground,blocks:walls}).blocks);
    } else if(mode==='lift') {
      const [x,y,z]=level.doors[0];
      Object.assign(p,{x,y,z});i.use=true;
    } else if(mode==='car') {
      Object.assign(p,{x:2.2,y:-34.94,z:0});i.use=true;
    }
    for(let j=0;j<12/STEP;j++) {
      assert.deepEqual(tick(w,inputs),[]);
      assert.ok(!w.charge && !w.done);
    }
    if(solo)assert.ok(p.shields>0);
    if(mode==='lift')assert.equal(p.zone,'sky');
    if(mode==='car')assert.ok(p.car>=0);
    if(mode==='cover')assert.ok(w.bots.every(b=>Math.max(Math.abs(b.x-p.x),Math.abs(b.y-p.y))>2));
  }
});

// AC: A quick tap tags within 100 ms, still requires a clear view, and counts once.
// Behavior: Tap from stowed → finish the quick draw → hit an unobstructed drone.
// @category: core-functionality
// @dependency: shared simulation
// @complexity: medium
// ROI: 8
test('draw, tag, and obstruction are resolved by the simulation',()=>{
  const w=createWorld(level),p=addPlayer(w,'p','Earl');
  const input={...emptyInput(),draw:true,tap:true};
  const inputs=new Map([[p.id,input]]);
  assert.equal(tick(w,inputs).length,0);
  const hits=[];
  for(let i=0;i<30;i++)hits.push(...tick(w,inputs));
  assert.equal(hits.length,1);
  assert.ok(hits[0].time<=.1);
  assert.equal(hits[0].hit,0);
  assert.equal(p.tags,1);
  assert.equal(target(w,p).id,null);
  const wall=levelFrom({...ground,blocks:[[9.8,-5.6,.2,3,0,5,-1]]});
  w.bots[0].tagged=false;
  assert.equal(target({...w,level:wall},p).id,null);
  assert.equal(target({...w,level:wall},p,true).id,null);
});

// AC: Touch forgives near misses on bots; lifting off ends a sustained stream immediately.
// Behavior: Hold slightly off center → tag and repeat → release and stop.
// @category: core-functionality
// @dependency: shared simulation
// @complexity: medium
// ROI: 9
test('touch pulses repeat at arcade pace without continuing on release',()=>{
  const w=createWorld(level),p=addPlayer(w,'p','Earl');
  const input={...emptyInput(1.06),draw:true,touch:true,fire:true};
  const inputs=new Map([[p.id,input]]),events=[];
  for(let j=0;j<60;j++)events.push(...tick(w,inputs));
  assert.equal(events[0].kind,'bot');
  assert.ok(events.length>=5&&events.length<=7);
  input.fire=false;
  for(let j=0;j<30;j++)assert.deepEqual(tick(w,inputs),[]);
  assert.equal(p.tags,1);
});

// AC: Tagging a pigeon starts a flight without taking a bot objective.
// Behavior: Draw, pulse, wait → winged takeoff and landing → tag again.
// @category: core-functionality
// @dependency: shared simulation, motion
// @complexity: medium
// ROI: 9
test('pigeons take off once, return to their own position and do not end the round',()=>{
  const w=createWorld(level),p=addPlayer(w,'p','Earl');
  const input={...emptyInput(1.0024,-.2686),draw:true,tap:true};
  const inputs=new Map([[p.id,input]]);
  const events=[];
  for(let i=0;i<22;i++)events.push(...tick(w,inputs));
  assert.equal(events[0].kind,'bird');
  const id=events[0].hit,bird=level.pigeons[id];
  assert.ok(flying(w,id));
  assert.equal(p.tags,0);
  assert.equal(w.bots.some(b=>b.tagged),false);
  assert.notEqual(target(w,p).id,id);
  const flight=pigeonPose(bird,w.time+1.23,w.flights[id],level.scale);
  assert.ok(flight.open>.99&&flight.z>2);
  for(let i=0;i<Math.ceil(BIRD_FLIGHT/STEP);i++)tick(w,inputs);
  const landed=pigeonPose(bird,w.time,w.flights[id],level.scale);
  assert.ok(Math.hypot(landed.x-bird.x,landed.y-bird.y,landed.z-bird.z)<.001);
  assert.equal(target(w,p).id,id);
  restart(w);
  assert.ok(w.flights.every(t=>t===-1));
});

// AC: Enter a furnished loft using any residential lift and return to the correct building.
// Behavior: Use a lift on each side → switch collision worlds → return to the approach.
// @category: core-functionality
// @dependency: exported geometry
// @complexity: medium
// ROI: 9
test('six exterior lifts reach distinct playable rooms with stairs and return links',()=>{
  const w=createWorld(level,'explore'),p=addPlayer(w,'p','Earl');
  const i=emptyInput(),inputs=new Map([[p.id,i]]);
  assert.equal(level.doors.length,6);
  const rooms=new Set();
  for(const [j,[x,y,z]] of level.doors.entries()){
    Object.assign(p,{x,y,z,travelUntil:0});
    i.use=true;tick(w,inputs);
    assert.equal(p.zone,'sky');
    assert.equal(doorAt(level,p),j);
    rooms.add(`${p.x}/${p.y}`);
    assert.ok(p.z>3);
    i.forward=1;
    const start=p.y;
    for(let k=0;k<40;k++)tick(w,inputs);
    assert.ok(Math.abs(p.y)<Math.abs(start)-1);
    i.forward=0;i.use=true;tick(w,inputs);
    assert.equal(p.zone,'park');
    assert.equal(doorAt(level,p),j);
  }
  assert.equal(rooms.size,6);
  Object.assign(p,{x:18.335,y:1.23,z:0,vy:0,vx:0,zone:'sky'});
  for(let n=0;n<210;n++)move(level.court,p,{...emptyInput(0),forward:1},STEP);
  assert.ok(p.z>3.23&&p.y>8);
});

// AC: Versus hits reduce health in both zones, with one point per knockout.
// Behavior: Hit across the lofts → finish a knockout → wait for a protected respawn → win and restart.
// @category: core-functionality
// @dependency: shared simulation
// @complexity: medium
// ROI: 10
test('Versus awards one KO, disables play while out and respawns with protection',()=>{
  const w=createWorld(level,'versus');
  const p=addPlayer(w,'a','A'),other=addPlayer(w,'b','B');
  const i={...emptyInput(2.85,-.015),draw:true,tap:true};
  const j=emptyInput(other.yaw,other.pitch),inputs=new Map([[p.id,i],[other.id,j]]);
  for(let k=0;k<10;k++)tick(w,inputs);
  assert.ok(other.health>0 && other.health<100,'One pulse should visibly reduce health');
  assert.equal(p.tags,0);
  assert.equal(target({...w,mode:'coop'},p).id,null);
  assert.equal(target(w,p).id,other.id);
  const wall=levelFrom({...ground,court:{...ground.court,blocks:[[0,0,20,.3,0,10,0]]}});
  assert.equal(target({...w,level:wall},p).id,null);
  other.zone='park';
  assert.equal(target(w,p).id,null);
  other.zone='sky';
  i.fire=true;
  for(let k=0;k<90;k++)tick(w,inputs);
  assert.equal(other.health,0);
  assert.equal(p.tags,1);
  assert.equal(target(w,p).id,null);
  const out=[other.x,other.y,other.z];
  Object.assign(j,{forward:1,draw:true,fire:true,tap:true,use:true,jump:true});
  for(let k=0;k<20;k++)assert.ok(!tick(w,inputs).some(e=>e.player===other.id));
  assert.deepEqual([other.x,other.y,other.z],out);
  assert.equal(p.tags,1);
  i.fire=false;
  for(let k=0;k<220 && other.respawnAt;k++)tick(w,inputs);
  assert.equal(other.health,100);
  assert.ok(other.shieldUntil>w.time);
  assert.equal(other.zone,'sky');
  assert.ok(!j.fire && !j.use && !j.tap);
  Object.assign(other,{x:-1.72,y:-13.86,z:3.24});
  assert.equal(target(w,p).id,null);
  while(w.time<other.shieldUntil)tick(w,inputs);
  p.tags=VERSUS_GOAL-1;
  i.fire=true;
  for(let k=0;k<90&&!w.done;k++)tick(w,inputs);
  assert.equal(w.winner.id,p.id);
  assert.equal(p.tags,VERSUS_GOAL);
  restart(w);
  assert.equal(w.done,false);
  assert.equal(w.winner,null);
  assert.equal(other.shieldUntil,0);
  assert.equal(other.health,100);
  assert.equal(other.respawnAt,0);
  assert.equal(p.tags,0);
  assert.deepEqual(w.bots,[]);
});

// AC: Leaving Sky Court keeps Versus player-only and allows outdoor damage.
// Behavior: Fire outdoors → only an exposed opponent in this zone loses health.
// @category: core-functionality
// @dependency: shared simulation, lifts, room snapshots
// @complexity: medium
// ROI: 10
test('Versus hits work in the outdoor park without bots, friendly fire or cross-zone damage',()=>{
  for(const mode of ['versus','coop']){
    const w=createWorld(level,mode);
    const p=addPlayer(w,'a','A'),q=addPlayer(w,'b','B');
    const i={...emptyInput(Math.PI/2,-.035),draw:true,fire:true},inputs=new Map([[p.id,i]]);
    Object.assign(p,{zone:'park',x:0,y:-39.2,z:0,viewZ:0});
    Object.assign(q,{zone:'park',x:6,y:-39.93,z:0,viewZ:0});
    const events=[];
    for(let k=0;k<10;k++)events.push(...tick(w,inputs));
    const state=snapshot(w);
    if(mode==='coop') {
      assert.ok(!events.some(e=>e.kind==='player'));
      assert.equal(p.tags,0);
      assert.ok(w.bots.length>=TARGET_COUNT);
      continue;
    }
    assert.equal(events.find(e=>e.type==='pulse')?.hit,q.id);
    assert.deepEqual(state.bots,[]);
    assert.ok(state.players[1].health<100 && state.players[1].health>0);
    const health=q.health;
    q.zone='sky';
    for(let k=0;k<30;k++)tick(w,inputs);
    q.zone='park';q.away=true;
    for(let k=0;k<30;k++)tick(w,inputs);
    assert.equal(q.health,health);
    delete q.away;
    for(let k=0;k<90;k++)tick(w,inputs);
    assert.equal(p.tags,1);
    for(let k=0;k<200 && q.respawnAt;k++)tick(w,inputs);
    assert.ok(q.zone==='park' && q.health===100 && q.shieldUntil>w.time);
  }
});

function wait(peer,check) {
  const match=peer.messages.find(check);
  if(match)return Promise.resolve(match);
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{peer.events.off('message',on);reject(new Error('Timed out waiting for the room.'));},5000);
    const on=m=>{if(check(m)){clearTimeout(timeout);peer.events.off('message',on);resolve(m);}};
    peer.events.on('message',on);
  });
}

async function roomPeer(host,origin,hello) {
  const ws=new WebSocket('ws://'+host+'/play',{origin});
  const peer={messages:[],events:new EventEmitter(),send:m=>ws.send(JSON.stringify(m)),ws};
  ws.on('message',data=>{const msg=JSON.parse(data); peer.messages.push(msg);peer.events.emit('message',msg);});
  await once(ws,'open');
  peer.send({version:PROTOCOL,...hello});
  peer.hello=await wait(peer,m=>m.type==='welcome'||m.type==='error');
  return peer;
}

// AC: Everyone connected to the same Co-op or Versus room sees the sender and message.
// Behavior: A guest sends a line → all four peers get one copy with the guest's real name, nobody outside does.
// @category: integration
// @dependency: rooms, WebSocket
// @complexity: medium
// ROI: 10
test('room chat reaches all four peers, including the sender, and stays in the joined room',async t=>{
  const server=gameServer({level,html:Buffer.from('local')});
  t.after(()=>server.stop());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  for(const mode of ['coop','versus']) {
    const connect=msg=>roomPeer(host,'http://'+host,{mode,...msg});
    const owner=await connect({type:'create'}),outside=await connect({type:'create'});
    const join=name=>connect({type:'join',room:owner.hello.room,name});
    const guest=await join('Sam');
    const team=[owner,guest,await join('Jo'),await join('Eli')];
    const text='שלום 👋 <b>Meet by the lift</b>';
    guest.send({type:'chat',text:`  ${text}  `,name:'Not Sam',slot:3,player:owner.hello.id,room:outside.hello.room});
    const echo=await wait(guest,m=>m.type==='chat'||m.type==='error');
    assert.deepEqual(echo,{type:'chat',text,player:guest.hello.id,name:'Sam',slot:1});
    owner.send({type:'chat',text:'On my way'});
    await Promise.all(team.map(peer=>wait(peer,m=>m.type==='chat'&&m.player===owner.hello.id)));
    for(const peer of team) {
      const lines=peer.messages.filter(m=>m.type==='chat');
      assert.deepEqual(lines.map(m=>m.text),[text,'On my way']);
      assert.deepEqual(lines[0],echo);
    }
    outside.send({type:'chat',text:'Other room'});
    await wait(outside,m=>m.type==='chat'&&m.text==='Other room');
    assert.deepEqual(outside.messages.filter(m=>m.type==='chat').map(m=>m.text),['Other room']);
  }
});

// AC: Invalid or rapid chat is refused privately without interrupting the game.
// Behavior: Send invalid lines and a burst → get notices → another player can still reply.
// @category: edge-case
// @dependency: rooms, WebSocket
// @complexity: medium
// ROI: 9
test('room chat rejects empty, invalid, oversized and excessive messages without closing the room',async t=>{
  const server=gameServer({level,html:Buffer.from('local')});
  t.after(()=>server.stop());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  const connect=msg=>roomPeer(host,'http://'+host,msg);
  const a=await connect({type:'create'}),b=await connect({type:'join',room:a.hello.room});
  for(const text of [' \n\t ',42,'x'.repeat(161)])a.send({type:'chat',text});
  for(let i=0;i<6;i++)a.send({type:'chat',text:`Line\n${i}`});
  const warning=await wait(a,m=>m.type==='error'||(m.type==='notice'&&/slow down/i.test(m.message)));
  assert.equal(warning.type,'notice');
  assert.equal(a.messages.filter(m=>m.type==='notice').length,4);
  b.send({type:'chat',text:'Thanks'});
  await Promise.all([a,b].map(peer=>wait(peer,m=>m.type==='chat'&&m.text==='Thanks')));
  assert.ok(!b.messages.some(m=>m.type==='notice'));
  assert.deepEqual(b.messages.filter(m=>m.type==='chat').map(m=>m.text),
    ['Line 0','Line 1','Line 2','Line 3','Line 4','Thanks']);
});

// AC: Every room seat has its own character, even when a player leaves.
// Behavior: Join without names → replace the second player → keep everyone else's identity.
// @category: integration
// @dependency: rooms, WebSocket, shared simulation
// @complexity: medium
// ROI: 9
test('Co-op and Versus use the seat character for blank names and reuse only the vacant seat',async t=>{
  const server=gameServer({level,html:Buffer.from('local')});
  t.after(()=>server.stop());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  for(const mode of ['coop','versus']) {
    const owner=await roomPeer(host,'http://'+host,{type:'create',mode});
    const join=name=>roomPeer(host,'http://'+host,{type:'join',room:owner.hello.room,mode,name});
    const second=await join('  ');
    await join();
    await join();
    const full=await wait(owner,m=>m.players?.length===4);
    assert.deepEqual(full.players.map(p=>p.name),['Earl','Victor','Noa','Rafi']);
    second.ws.close(1000);
    await wait(owner,m=>m.players?.length===3 && m.players[2].slot===3);
    const replacement=await join('Sam');
    const after=await wait(replacement,m=>m.players?.length===4);
    assert.deepEqual(after.players.map(p=>[p.slot,p.name]),[[0,'Earl'],[2,'Noa'],[3,'Rafi'],[1,'Sam']]);
  }
});

// AC: Only the configured game website can open Railway rooms.
// Behavior: Start without HTML → check readiness and browser origins → receive the website for invitations.
// @category: integration
// @dependency: rooms, WebSocket
// @complexity: medium
// ROI: 10
test('the room service requires a single HTTPS website and never serves the game',async t=>{
  const origin='https://game.example.com';
  for(const publicOrigin of [undefined,'http://game.example.com','https://*.example.com',origin+'/path',origin+'?room=abc'])
    assert.throws(()=>gameServer({level,publicOrigin}),/PUBLIC_ORIGIN/);
  const server=gameServer({level,publicOrigin:origin+'/'});
  t.after(()=>server.stop());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  assert.equal(await (await fetch(`http://${host}/healthz`)).text(),'ok');
  assert.equal((await fetch(`http://${host}/`)).status,404);
  for(const other of [undefined,origin+'.other.example',`https://${host}`])
    await assert.rejects(roomPeer(host,other,{type:'create'}),/403/);
  const owner=await roomPeer(host,origin,{type:'create'});
  assert.equal(owner.hello.origin,origin);
  const friend=await roomPeer(host,origin,{type:'join',room:owner.hello.room});
  assert.equal(friend.hello.room,owner.hello.room);
  await wait(owner,m=>m.players?.length===2);
});

// AC: A host can restrict creation while guests join by private link, including after a drop.
// Behavior: Fill a protected room → interrupt the host → recover their original seat and score.
// @category: integration
// @dependency: rooms, WebSocket, shared simulation
// @complexity: high
// ROI: 10
test('a private host can resume a full online room without sharing the host code or recovery key',async t=>{
  const origin='https://game.example.com',hostCode=randomBytes(20).toString('hex');
  const server=gameServer({level,publicOrigin:origin,hostCode});
  t.after(()=>server.stop());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const connect=msg=>roomPeer('127.0.0.1:'+server.address().port,origin,msg);
  assert.equal((await connect({type:'create'})).hello.code,'HOST_CODE');
  assert.equal((await connect({type:'create',hostCode:hostCode.slice(1)})).hello.code,'HOST_CODE');
  const owner=await connect({type:'create',name:'Host',hostCode});
  const {room,id,resumeKey}=owner.hello;
  assert.ok(resumeKey);
  const join={type:'join',room};
  const guests=await Promise.all(['A','B','C'].map(name=>connect({...join,name})));
  await wait(owner,m=>m.players?.length===4);
  owner.send({type:'input',input:{...emptyInput(),draw:true,tap:true}});
  const before=await wait(owner,m=>m.players?.find(p=>p.id===id)?.tags===1);
  assert.ok(before.players[0].ammo<before.players[1].ammo);
  owner.ws.terminate();
  await wait(guests[0],m=>m.players?.some(p=>p.id===id&&p.away));
  assert.equal((await connect(join)).hello.code,'FULL');
  assert.equal((await connect({...join,resumeKey:room})).hello.code,'EXPIRED');
  const back=await connect({...join,resumeKey});
  assert.equal(back.hello.id,id);
  const after=await wait(back,m=>m.players?.length===4);
  assert.equal(after.host,id);
  assert.equal(after.players[0].tags,1);
  assert.equal(after.players[0].ammo,before.players[0].ammo);
  assert.equal(after.players[0].slot,before.players[0].slot);
  assert.equal(after.players[0].name,'Host');
  assert.ok(!after.players[0].away);
  for(const guest of guests) {
    const messages=JSON.stringify(guest.messages);
    assert.ok(!messages.includes(hostCode)&&!messages.includes(resumeKey));
  }
  back.ws.close(1000);
  await wait(guests[0],m=>m.host===before.players[1].id&&m.players?.length===3);
});

// AC: Friends see the same car, including late arrivals and reconnecting drivers.
// Behavior: Drive → join mid-ride → lose connection and resume → leave normally and release the seat.
// @category: integration
// @dependency: rooms, WebSocket, shared simulation
// @complexity: high
// ROI: 10
test('room cars stop on disconnect, reserve the seat on reconnect and release it on leave',async t=>{
  const road=levelFrom({...ground,starts:[[0,-37.5],[0,-40.5]],cars:[[0,-39,Math.PI/2]],blocks:[],surfaces:[]});
  const origin='https://game.example.com',server=gameServer({level:road,publicOrigin:origin});
  t.after(()=>server.stop());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const connect=hello=>roomPeer('127.0.0.1:'+server.address().port,origin,hello);
  const host=await connect({type:'create'}),{room,resumeKey,id}=host.hello;
  const send=(peer,controls)=>peer.send({type:'input',input:{...emptyInput(),...controls}});
  send(host,{use:true});
  await wait(host,m=>m.players?.[0].car===0);
  send(host,{forward:1});
  await wait(host,m=>m.cars?.[0].speed>1);
  const guest=await connect({type:'join',room});
  await wait(guest,m=>m.players?.[0].car===0 && m.cars[0].x>0);
  host.ws.terminate();
  const parked=await wait(guest,m=>m.players?.[0].away && !m.cars[0].speed);
  send(guest,{use:true});
  const waiting=await wait(guest,m=>m.time>parked.time+.12);
  assert.equal(waiting.players[1].car,-1);
  assert.equal(waiting.cars[0].x,parked.cars[0].x);
  const resumed=await connect({type:'join',room,resumeKey});
  assert.equal(resumed.hello.id,id);
  await wait(resumed,m=>m.players?.[0].car===0 && !m.players[0].away);
  resumed.ws.close(1000);
  await wait(guest,m=>m.players?.length===1 && m.host===guest.hello.id);
  send(guest,{use:true});
  await wait(guest,m=>m.players?.length===1 && m.players[0].car===0);
});

// AC: Four browsers share one invite-only game, with other rooms independent.
// Behavior: Create, join, move and tag → all four receive one result → owner can leave.
// @category: integration
// @dependency: rooms, WebSocket, shared simulation
// @complexity: high
// ROI: 10
test('an invitation admits four participants to one simulation and no other room',async t=>{
  const server=gameServer({level,html:Buffer.from('local')});
  t.after(()=>server.stop());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  function connect(room,name) {
    return roomPeer(host,'http://'+host,{type:room?'join':'create',room,name});
  }
  const a=await connect(null,'One');
  const room=a.hello.room;
  assert.ok(room);
  const guests=await Promise.all(['Two','Three','Four'].map(n=>connect(room,n)));
  const team=[a,...guests];
  await Promise.all(team.map(c=>wait(c,m=>m.players?.length===4)));
  const other=await connect(null,'Other');
  assert.notEqual(other.hello.room,room);
  assert.equal((await connect(room,'Fifth')).hello.code,'FULL');
  assert.equal((await connect('a'.repeat(32),'Unknown')).hello.code,'NOT_FOUND');
  for (const [i,c] of team.entries())c.send({type:'input',input:{...emptyInput(),draw:true,tap:true,forward:i?1:0}});
  const reports=await Promise.all(team.map(c=>wait(c,m=>m.type==='pulse'&&m.hit===0)));
  assert.ok(reports.every(m=>m.player===reports[0].player));
  const all=await Promise.all(team.map(c=>wait(c,m=>m.type==='state'&&m.bots[0].tagged&&m.players.filter(p=>p.speed>.1).length>=3)));
  for (const state of all) {
    const total=state.players.reduce((n,p)=>n+p.tags,0);
    assert.equal(total,state.bots.filter(bot=>bot.tagged).length);
    assert.equal(state.players.find(p=>p.id===reports[0].player).tags,1);
  }
  assert.ok(other.messages.every(m=>m.type!=='pulse'&&(!m.players||m.players.length===1)));
  a.send({type:'input',input:{...emptyInput(1.0024,-.2686),draw:true,tap:true}});
  const flights=await Promise.all(team.map(c=>wait(c,m=>m.type==='pulse'&&m.kind==='bird')));
  const bird=flights[0].hit;
  assert.ok(flights.every(e=>e.hit===bird&&e.player===a.hello.id));
  const times=await Promise.all(team.map(c=>wait(c,m=>m.flights?.[bird]>0)));
  assert.equal(new Set(times.map(s=>s.flights[bird])).size,1);
  a.ws.close();
  const after=await wait(guests[0],m=>m.players?.length===3 && m.host!==a.hello.id);
  assert.ok(after.bots[0].tagged);
  const returning=await connect(room,'Newcomer');
  const state=await wait(returning,m=>m.players?.length===4);
  assert.equal(state.bots[0].tagged,true);
  assert.equal(state.flights[bird],times[0].flights[bird]);
  assert.equal(new Set(state.players.map(p=>p.slot)).size,4);
});
