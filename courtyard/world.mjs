// Coordinates are shared with Blender: x/y on the ground, z above it. Angles in radians.
export const PROTOCOL = 11;
export const CHAT_LIMIT = 160;
export const CHARACTERS = ['Earl','Victor','Noa','Rafi'];
export const CAPACITY = CHARACTERS.length;
export const REJOIN_GRACE_MS = 20000;
export const STEP = 1 / 60;
export const COLORS = ['#60ebdc', '#ffb056', '#fc7793', '#90baff'];
export const VERSUS_GOAL = 7;
export const MAX_HEALTH = 100;
export const CAR_HP = 150;
export const WALK_SPEED = 2.19;
export const RUN_SPEED = 7.2;
export const RUSH_TIME = 3.2;
const DRAW_TIME = .215;
const QUICK_DRAW = .082;
export const BLASTERS = {
  pulse:{name:'Pulse',interval:.16,damage:25,reach:45,capacity:24},
  volt:{name:'Volt-16',interval:.095,damage:20,reach:58,capacity:36,color:'#48d5ff'},
  nova:{name:'Nova',interval:.37,damage:55,reach:36,capacity:12,color:'#ff983e'},
  sniper:{name:'Barrett M107A1',interval:1.65,damage:MAX_HEALTH,reach:175,capacity:5,color:'#bcd8fa',zoom:5},
  bazooka:{name:'Bazooka',interval:1.9,damage:CAR_HP,reach:88,capacity:3,color:'#c1d789',speed:17,burst:4.6}
};
export const BLASTER_SLOTS=Object.keys(BLASTERS);
// The tank's cannon reloads slowly and traverses its turret toward the driver's aim before each shot.
export const SHELL={name:'120 mm shell',interval:2.7,speed:46,reach:130,burst:4.4,traverse:1.85,color:'#ffcf7a'};
// Only bazooka missiles breach the tank, and it takes five of them.
export const TANK_HP=5*BLASTERS.bazooka.damage;
export const vehicleArmour=model=>model?.kind==='tank'?TANK_HP:CAR_HP;
// Road cars fade their torque toward the top speed; tanks creep off briskly but top out at a walk-run pace.
const CAR_DRIVE={power:13.2,top:16.5,reverse:6.3,back:10.5,brake:28,counter:18,coast:2.9,drag:.009,
  wheelbase:2.72,lock:.62,grip:15,steer:10};
const TANK_DRIVE={power:6,top:5.6,reverse:2.8,back:4.2,brake:9,counter:8,coast:3.6,drag:.02,turn:.74,steer:5};
export const wrapAngle=a=>Math.atan2(Math.sin(a),Math.cos(a));
// Front-wheel angle: full lock when parking, less at speed. Tanks steer with their tracks instead.
export const steerAngle=car=>car.model.kind==='tank'?0:car.steer*CAR_DRIVE.lock/(1+car.speed*car.speed/260);
export const ITEM_COLORS={
  volt:BLASTERS.volt.color,nova:BLASTERS.nova.color,sniper:BLASTERS.sniper.color,bazooka:BLASTERS.bazooka.color,
  health:'#5bffbc',trap:'#ff6597',ammo:'#ffe253',boom:'#fffdf2'
};
export const TRAP_RADIUS=1.35;
export const BOOM_RADIUS=3.2;
export const BIRD_FLIGHT = 4.8;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function ease(t) {
  t=clamp(t,0,1);
  return t*t*(3-2*t);
}
const {cos, sin, abs, hypot, min, max, sqrt, atan2} = Math;
const radius = .315;
const footClearance=.061;
const crawlReach=.55;
// low moves continuously between the three stance depths, including on room clients.
const stances={stand:0,crouch:1,crawl:2};
const heightScale=low=>1-.29*ease(low)-.33*ease(low-1);
export const bodyZ=(p,height)=>p.z+height*heightScale(p.low);
const slots = [
  [10.54, -2.57, 1.25, .89], [14.73, 1.72, 1.41, .95], [-5.15, 1.85, 1.26, 1.64],
  [-12.1, -3.75, 1.71, 1.38], [-19.7, 2.4, 1.41, 2.41], [-24.2, -4.5, 1.17, 1.19],
  [-16, 9.5, 1.5, 1.23], [-6.96, -10.27, 1.26, 1.88],
  [17.55, 9.81, 1.57, .93], [8.1, 5.16, 1.27, .68],
  [-54,14.7,1.58,1.19], [-27.7,28.2,1.53,2.03], [12.6,28.4,1.46,2.55],
  [57.4,10.3,1.55,1.7], [29.75,-28.7,1.36,1.92], [-8.7,-28.1,1.58,2.65],
];
export const TARGET_COUNT = 10;
export const SHIELDS = 4;

const sites={
  park:{
    volt:[[.7,-24],[12,-4],[-17,6],[53,23],[-41,-39]],
    nova:[[-8,-9],[25,16],[32,-12],[-54,7],[15,39]],
    sniper:[[7.05,-4.55],[-10,7],[39,-13],[-52,24],[44,-42]],
    bazooka:[[10.4,-9.5],[21.3,6.7],[-37,6],[-24,-36],[30,37]],
    health:[[0,1],[18,0],[-29,0],[14,-41],[53,-8],[-24,39]],
    trap:[[2.2,-13.3],[-38,-15],[-15,-40],[-54,-16],[-46,39]],
    ammo:[[6,-12],[1.8,-17],[16,-8.4],[23,11.8],[-5,5],[-50,-14],[-51,15],[7,38],[-35,-40],[0,-41.9],[29,-42],[54,15]],
    boom:[[1.8,-28],[4,7],[-23,-5],[53,0],[-35,38],[51,-31]]
  },
  sky:{
    volt:[[-9.28,11.96],[-1.72,-11.96],[-13,0]],
    nova:[[12.72,11.96],[-12.72,-11.96],[13,0]],
    sniper:[[-11.95,13.86],[11.95,-13.86],[7.8,9.25],[-7.8,-9.25]],
    bazooka:[[11,13.86],[-11,-13.86],[-14.7,4.6],[14.7,-4.6]],
    health:[[0,9.35],[0,-9.35],[0,0]],
    trap:[[-10.05,15.64],[10.05,-15.64],[8,0],[-8,0]],
    ammo:[[-7.35,13.8],[7.35,-13.8],[9,13],[-9,-13],[2.55,9.2],[-2.55,-9.2],[0,5.1],[0,-5.1]],
    boom:[[-13.5,12],[13.5,-12],[3.7,0],[-3.7,0]]
  }
};

function orient([x,y,w,d,a,top,bottom,kind]) {
  return {x,y,w,d,c:cos(a),s:sin(a),top,bottom,span:hypot(w,d),brush:kind==='brush'};
}

function polygon(points) {
  return points.map(([x,y],i) => {
    const [xx,yy] = points[(i+1)%points.length], l=hypot(xx-x,yy-y);
    return {x,y,nx:(y-yy)/l,ny:(xx-x)/l};
  });
}
function edgeDistance(sides,x,y) {
  let edge=Infinity;
  for(const p of sides) {
    edge=min(edge,(x-p.x)*p.nx+(y-p.y)*p.ny);
    if(edge<0)break;
  }
  return edge;
}

export function levelFrom(data) {
  const surfaces = data.surfaces.map(([x,y,h,w,d,a,slope]) => ({x,y,h,w,d,c:cos(a),s:sin(a),slope}));
  const {bounds,scale,doors,starts}=data;
  const level={blocks:data.blocks.map(orient),bounds,scale,doors,starts,surfaces,pads:(data.pads??[]).map(orient)};
  if (data.court) {
    level.sides=polygon(data.lawn);
    level.plaza=polygon(data.plaza);
    level.mound=data.mound;
    // Measure from local ground, but don't mistake a tall railing beside a landing for a step.
    for(const block of level.blocks) {
      const floor=elevation(level,block.x,block.y);
      block.rideable=!block.brush && block.bottom<=floor+.1 && block.top<=floor+1 && block.top-block.bottom<=1.3;
    }
    level.low=level.blocks.filter(o=>o.rideable);
    level.parking=data.cars;
    level.pigeons=data.pigeons.map(([x,y,z,angle],id)=>({id,x,y,z,yaw:Math.PI-angle}));
    level.court=levelFrom(data.court);
    level.items=[];
    for(const [zone,kinds] of Object.entries(sites)) {
      const area=zone==='sky'?level.court:level;
      for(const [kind,points] of Object.entries(kinds))for(const [x,y] of points)
        level.items.push({id:level.items.length,kind,zone,x,y,z:elevation(area,x,y)});
    }
  }
  return level;
}

export const areaFor=(level,p)=>p.zone==='sky'?level.court:level;

export function elevation(level,x,y) {
  const edge=level.sides?edgeDistance(level.sides,x,y):-1;
  if (edge>=0) {
    const [cx,cy,rx,ry,height,run]=level.mound;
    const t=min(1,edge/run);
    const hill=Math.exp(-(((x-cx)/rx)**2+((y-cy)/ry)**2));
    return .127+(height*hill+.086+.036*cos((.55*x+.29*y)/level.scale))*t*(1.81-.81*t);
  }
  if (level.plaza && edgeDistance(level.plaza,x,y)>=0)return .042;
  let height=0;
  for (const p of level.surfaces) {
    const dx=x-p.x,dy=y-p.y;
    if (abs(dx*p.c+dy*p.s)>p.w+.001) continue;
    const v=dy*p.c-dx*p.s;
    if (abs(v)<=p.d+.001) height=max(height,p.h+v*p.slope);
  }
  return height;
}

function overlapsCircle(o,x,y,r) {
  const dx=x-o.x,dy=y-o.y;
  if(abs(dx)>o.span+r || abs(dy)>o.span+r)return false;
  if(!o.d)return dx*dx+dy*dy < (o.w+r)**2;
  const a=max(0,abs(dx*o.c+dy*o.s)-o.w);
  const b=max(0,abs(dy*o.c-dx*o.s)-o.d);
  return a*a+b*b<r*r;
}

function obstructed(level,x,y,z,r,up) {
  return level.blocks.some(o=>z<=o.top && z+up>=o.bottom && overlapsCircle(o,x,y,r));
}

export function emptyInput(yaw=.98,pitch=-.057) {
  return {forward:0,right:0,yaw,pitch,aim:0,run:false,jump:false,draw:false,focus:false,fire:false,tap:false,use:false,brake:false,
    trap:false,toss:false,touch:false,select:0,stance:''};
}

export function validInput(data) {
  return !!data && typeof data==='object' && !Array.isArray(data)
    && ['forward','right','yaw','pitch','aim'].every(k=>Number.isFinite(data[k]))
    && abs(data.forward)<=1 && abs(data.right)<=1 && abs(data.yaw)<1e5 && abs(data.pitch)<=1.31 && abs(data.aim)<=3.15
    && Number.isInteger(data.select) && data.select>=0 && data.select<=BLASTER_SLOTS.length
    && typeof data.stance==='string' && (!data.stance||Object.hasOwn(stances,data.stance))
    && ['run','jump','draw','focus','fire','tap','use','brake','trap','toss','touch'].every(k=>typeof data[k]==='boolean');
}

export function drawProgress(p,input,dt,cooldown=p.cooldown) {
  if(!input.draw)return max(0,p.draw-dt/DRAW_TIME);
  if(input.tap||input.fire)return min(1,p.draw+dt/QUICK_DRAW);
  const tuck=input.focus||cooldown ? 0 : .31*ease((p.speed-WALK_SPEED)/3);
  return p.draw+clamp(1-tuck-p.draw,-dt/DRAW_TIME,dt/DRAW_TIME);
}

function position(zone,x,y,z,yaw,pitch) {
  return {zone,x,y,z,viewZ:z,vx:0,vy:0,vz:0,grounded:true,yaw,pitch,heading:yaw,turn:0,car:-1,stance:'stand',low:0,
    stride:0,stepX:0,stepY:0,speed:0,draw:0,focus:0,land:0,air:0,rush:0,onPad:false};
}

function player(world,id,name,slot) {
  const versus=world.mode==='versus';
  const area=versus?world.level.court:world.level;
  const [x,y,angle]=area.starts[slot];
  const {yaw,pitch}=emptyInput(angle,versus?-.022:undefined);
  return {id,name,slot,...position(versus?'sky':'park',x,y,elevation(area,x,y),yaw,pitch),
    tags:0,shieldUntil:0,travelUntil:0,cooldown:0,slowCycle:0,hintAt:0,blaster:'pulse',ammo:BLASTERS.pulse.capacity,
    reserve:{},hasTrap:false,hasBoom:false,...(versus?{health:MAX_HEALTH,respawnAt:0}:{})};
}

export function doorAt(level,p) {
  if (!p.grounded||p.car>=0||p.respawnAt)return -1;
  return areaFor(level,p).doors.findIndex(([x,y,z])=>abs(z-p.z)<.28&&hypot(x-p.x,y-p.y)<1.65);
}

function changeArea(world,p,input) {
  const index=doorAt(world.level,p);
  if (index<0||world.time<p.travelUntil)return;
  const entering=p.zone==='park';
  const level=entering?world.level.court:world.level;
  const [x,y,z,yaw]=level.doors[index];
  Object.assign(p,position(entering?'sky':'park',x,y,z,yaw,-.105));
  p.travelUntil=world.time+.52;
  p.shieldUntil=world.time+1.12;
  Object.assign(input,emptyInput(yaw,p.pitch));
}

function fitsStance(level,x,y,z,heading,stance,low=stances[stance]) {
  const up=1.951*heightScale(min(stances[stance],low))-footClearance;
  if(obstructed(level,x,y,z+footClearance,radius,up))return false;
  if(stance!=='crawl')return true;
  // Reserve the full footprint while lowering so the pose cannot grow into a wall.
  const dx=crawlReach*sin(heading),dy=crawlReach*cos(heading);
  const [left,near,right,far]=level.bounds;
  for(const sign of [-1,1]) {
    const a=x+dx*sign,b=y+dy*sign;
    if(a<left+radius||a>right-radius||b<near+radius||b>far-radius)return false;
    if(obstructed(level,a,b,elevation(level,a,b)+footClearance,radius,up))return false;
  }
  return true;
}

function changeStance(level,p,input,events) {
  if(!p.grounded)return;
  if(input.jump) {
    if(!p.low && p.stance==='stand')return;
    input.stance='stand';
    input.jump=false;
  }
  if(!input.stance || input.stance===p.stance)return;
  if(!fitsStance(level,p.x,p.y,p.z,p.heading,input.stance)) {
    events.push({type:'notice',player:p.id,message:input.stance==='crawl'?'Make room to crawl':'Not enough headroom'});
    return;
  }
  p.stance=input.stance;
  p.rush=0;
}

function walkAxis(level,p,axis,amount) {
  if (abs(amount)<1e-7) return;
  const [left,near,right,far]=level.bounds;
  const x=clamp(p.x+(axis==='x'?amount:0),left+radius,right-radius);
  const y=clamp(p.y+(axis==='y'?amount:0),near+radius,far-radius);
  const h=elevation(level,x,y);
  if (h>p.z+.219 || !fitsStance(level,x,y,max(h,p.z),p.heading,p.stance,p.low))return;
  p.x=x; p.y=y;
}

function floorBelow(level,{x,y,z}) {
  let floor=elevation(level,x,y);
  if(floor>=z)return floor;
  // A block cleared by fitsStance can stop a fall, even at the edge of the footprint, but never lift the player.
  for(const b of level.blocks) {
    if(b.top>floor && b.top<z+footClearance && overlapsCircle(b,x,y,radius))floor=min(z,b.top);
  }
  return floor;
}

// One full left/right cycle, measured in metres rather than frames.
export function gait(speed,side,low=0) {
  const run=ease((speed-2.05)/3.45);
  // Gain speed by covering more ground between contacts, not by spinning the legs faster.
  const upright=1.19+.39*ease(speed/WALK_SPEED)+max(0,speed-WALK_SPEED)*.46;
  const length=upright+(1.08-upright)*ease(low)-.19*ease(low-1);
  const stance=(.774-.034*run-.18*ease(low))*(1-.52*side*side)/length;
  return {run,length,stance};
}

export function move(level,p,input,dt) {
  p.yaw=input.yaw; p.pitch=input.pitch;
  const depth=stances[p.stance];
  p.low+=clamp(depth-p.low,-4.5*dt,4.5*dt);
  p.draw=drawProgress(p,input,dt);
  p.focus=clamp(p.focus+(input.focus&&input.draw?1:-1)*dt*6,0,1);
  p.cooldown=max(0,p.cooldown-dt);
  const onPad=level.pads.some(pad=>{
    const x=p.x-pad.x,y=p.y-pad.y;
    return abs(x*pad.c+y*pad.s)<=pad.w && abs(y*pad.c-x*pad.s)<=pad.d;
  });
  p.rush=onPad && !p.onPad && p.grounded && !depth ? RUSH_TIME : max(0,p.rush-dt);
  if(!onPad||p.grounded)p.onPad=onPad;
  const speed=p.stance==='crawl'?.82:p.stance==='crouch'?1.42:
    input.focus?1.85:(input.run?RUN_SPEED:WALK_SPEED)*(1+.46*ease(p.rush/.46));
  const magnitude=hypot(input.right,input.forward);
  const scale=speed/max(1,magnitude);
  const desiredX=(sin(p.yaw)*input.forward+cos(p.yaw)*input.right)*scale;
  const desiredY=(cos(p.yaw)*input.forward-sin(p.yaw)*input.right)*scale;
  const response=1-Math.exp(-dt*(!p.grounded?8:magnitude?22:29));
  p.vx+=(desiredX-p.vx)*response;
  p.vy+=(desiredY-p.vy)*response;
  const x0=p.x,y0=p.y;
  walkAxis(level,p,'x',p.vx*dt);
  walkAxis(level,p,'y',p.vy*dt);
  const dx=p.x-x0,dy=p.y-y0;
  p.vx=dx/dt;p.vy=dy/dt;
  const distance=hypot(dx,dy);
  const desired=input.draw||depth===2?p.yaw:magnitude>.05?atan2(desiredX,desiredY):p.heading;
  const delta=Math.atan2(sin(desired-p.heading),cos(desired-p.heading));
  let swivel=clamp(delta*(1-Math.exp(-dt*(input.draw?22:15))),-dt*12,dt*12);
  if(depth===2 && abs(swivel)>.0001 && !fitsStance(level,p.x,p.y,p.z,p.heading+swivel,p.stance,p.low))swivel=0;
  p.heading+=swivel;
  p.turn+=(clamp(swivel/dt,-5,5)-p.turn)*(1-Math.exp(-dt*12));
  // Filter the stride direction as well as speed so a wall contact doesn't flip a boot mid-step.
  const weight=1-Math.exp(-dt*14);
  p.stepX+=(p.vx-p.stepX)*weight;
  p.stepY+=(p.vy-p.stepY)*weight;
  p.speed=hypot(p.stepX,p.stepY);
  if(p.grounded)p.stride+=distance/gait(p.speed,0,p.low).length;
  const h=floorBelow(level,p);
  p.land=max(0,p.land-dt);
  if (input.jump && p.grounded) {p.vz=5.45;p.grounded=false;}
  if (p.grounded && h>=p.z-.228) {
    p.z=h;
  } else {
    p.vz-=15.6*dt;
    const clearance=p.z+1.951;
    let z=p.z+p.vz*dt;
    if (p.vz>0) {
      for (const b of level.blocks) {
        if (b.bottom<clearance-.01 || b.bottom>z+1.951)continue;
        const x=p.x-b.x,y=p.y-b.y;
        if (abs(x*b.c+y*b.s)<b.w+radius && abs(y*b.c-x*b.s)<b.d+radius) {
          z=b.bottom-1.951;p.vz=0;
        }
      }
    }
    p.z=z;
    p.grounded=p.z<=h;
    if (p.grounded) {p.land=.25;p.vz=0;p.z=h;}
  }
  p.air=clamp(p.air+(p.grounded?-1:1)*dt*8,0,1);
  p.viewZ+=(p.z-p.viewZ)*(1-Math.exp(-dt*(p.grounded?16:25)));
}

// Distance to the first piece of solid scenery along a view or light ray. ignore may be one block or a pair.
export function trace(level,o,d,length,margin=.035,ignore=null,contact=null,throughBrush=false) {
  let limit=length,other=null;
  if(Array.isArray(ignore))[ignore,other]=ignore;
  for (const b of level.blocks) {
    if(b===ignore || b===other || (throughBrush && b.brush))continue;
    const x=o[0]-b.x,y=o[1]-b.y;
    if (abs(x)>b.span+margin+limit || abs(y)>b.span+margin+limit) continue;
    let enter=0,exit=limit;
    if (!b.d) {
      const a=d[0]*d[0]+d[1]*d[1], k=x*d[0]+y*d[1], c=x*x+y*y-(b.w+margin)**2;
      const disc=k*k-a*c;
      if (disc<0 || (a<1e-9 && c>0)) continue;
      if (a>1e-9) {
        enter=max(enter,(-k-sqrt(disc))/a);
        exit=min(exit,(-k+sqrt(disc))/a);
      }
    } else {
      const ax=x*b.c+y*b.s,ay=y*b.c-x*b.s;
      const vx=d[0]*b.c+d[1]*b.s,vy=d[1]*b.c-d[0]*b.s;
      const w=b.w+margin,h=b.d+margin;
      if (abs(vx)<1e-8) { if (abs(ax)>w)continue; }
      else {
        const lo=(-w-ax)/vx,hi=(w-ax)/vx;
        enter=max(enter,min(lo,hi));exit=min(exit,max(lo,hi));
      }
      if (abs(vy)<1e-8) { if(abs(ay)>h)continue; }
      else {
        const lo=(-h-ay)/vy,hi=(h-ay)/vy;
        enter=max(enter,min(lo,hi));exit=min(exit,max(lo,hi));
      }
    }
    if (abs(d[2])<1e-8) {
      if(o[2]>b.top+margin||o[2]<b.bottom-margin)continue;
    } else {
      const low=(b.bottom-margin-o[2])/d[2],high=(b.top+margin-o[2])/d[2];
      enter=max(enter,min(low,high));exit=min(exit,max(low,high));
    }
    if (exit>=enter) {
      limit=enter;
      if(contact)contact.block=b;
    }
  }
  for (let t=.13;t<limit;t+=.18) {
    if (o[2]+t*d[2] < elevation(level,o[0]+t*d[0],o[1]+t*d[1])+margin) {
      if(contact)contact.block=null;
      return t;
    }
  }
  return limit;
}

export function viewpoint(level,p) {
  const s=sin(p.yaw),c=cos(p.yaw),vert=sin(p.pitch);
  const dir=[s*cos(p.pitch),c*cos(p.pitch),vert];
  const lift=ease(p.draw),zoom=ease(p.focus)*lift;
  const vehicle=level.cars?.[p.car],driving=p.car>=0,tank=vehicle?.model.kind==='tank';
  const side=driving?0:.61+.12*lift+.046*zoom;
  const range=driving?(tank?8.6:6.65)+.049*p.speed:(p.zone==='sky'?3.49-.38*lift:4.35-.64*lift)-1.43*zoom;
  const focus=[p.x,p.y,p.viewZ+(driving?(tank?2.75:1.65):(1.8-.06*lift)*heightScale(p.low))];
  const arm=[-dir[0]*range+c*side,-dir[1]*range-s*side,-dir[2]*range];
  const len=hypot(...arm);
  const dist=max(.12,trace(level,focus,arm.map(v=>v/len),len,.136,vehicle,null,driving)-.032);
  const eye=focus.map((v,i)=>v+arm[i]*(dist/len));
  return {eye,dir,dist};
}

function animateDrones(world) {
  for (const bot of world.bots) {
    if (bot.tagged)continue;
    const i=bot.id,[x,y,h,a]=slots[i];
    const t=world.time*(.57+i*.018)+i*1.032;
    bot.x=world.level.scale*x+a*sin(t);
    bot.y=world.level.scale*y+a*.44*sin(2*t);
    bot.z=elevation(world.level,bot.x,bot.y)+h+.136*sin(t*3.46);
  }
}

function inSight(level,b,x,y,z,margin=.085,ignore=null) {
  const delta=[x-b.x,y-b.y,z-b.z],range=hypot(...delta);
  return range<.01 || trace(level,[b.x,b.y,b.z],delta.map(v=>v/range),range,margin,ignore)===range;
}

export function markerVisible(world,viewer,other) {
  if(other.zone!==viewer.zone||other.id===viewer.id||other.respawnAt||other.away)return false;
  if(world.mode!=='versus'||other.car>=0)return true;
  const eye={x:viewer.x,y:viewer.y,z:bodyZ(viewer,1.75)};
  return inSight(areaFor(world.level,viewer),eye,other.x,other.y,bodyZ(other,1.72),.035,world.cars[viewer.car]);
}

function openFlight(level,x,y,z) {
  const [left,near,right,far]=level.bounds;
  return x>left+.6 && x<right-.6 && y>near+.6 && y<far-.6 &&
    z>elevation(level,x,y)+.43 && !obstructed(level,x,y,z-.34,.45,.68);
}

function steerRival(level,b,dx,dy,speed) {
  b.aimX=b.aimY=0;
  const distance=hypot(dx,dy),lookAhead=min(1.22,distance);
  if(distance<.09)return;
  const angle=atan2(dx,dy),side=b.id%2?1:-1;
  for(const turn of [0,.65,-.65,1.31,-1.31,1.82,-1.82]) {
    const x=sin(angle+side*turn),y=cos(angle+side*turn);
    if(!openFlight(level,b.x+x*lookAhead,b.y+y*lookAhead,b.z))continue;
    b.aimX=x*min(distance*1.85,speed);
    b.aimY=y*min(distance*1.85,speed);
    break;
  }
}

function planRivals(world,p,exposed) {
  const {level,time}=world;
  const awake=world.bots.filter(b=>!b.tagged);
  const pressure=p.tags/TARGET_COUNT;
  const nearby=[];
  for(const b of awake) {
    const range=hypot(b.x-p.x,b.y-p.y);
    if(exposed && range<24 && inSight(level,b,p.x,p.y,bodyZ(p,1.1))) {
      b.lastX=p.x;b.lastY=p.y;b.rememberUntil=time+2.3;
      nearby.push({b,range});
    }
  }
  nearby.sort((a,b)=>a.range-b.range);
  // Only one marked area at once. A bot that just pulsed drops back for the next turn.
  if(!world.charge && time>=world.chargeAt && time>=p.shieldUntil) {
    const next=nearby.find(({b,range})=>range<18 && time>=b.restUntil);
    if(next) {
      const {b}=next;
      const lead=[.12,.42,.26][b.id%3];
      let x=p.x+p.vx*lead,y=p.y+p.vy*lead,z=elevation(level,x,y);
      if(abs(z-p.z)>.6 || obstructed(level,x,y,z+.2,.4,1) || !inSight(level,b,x,y,z+.8)) {
        x=p.x;y=p.y;z=elevation(level,x,y);
      }
      const wide=b.id%3===2;
      world.charge={bot:b.id,x,y,z,radius:wide?1.86:1.37,start:time,
        end:time+(wide?1.73:1.48)-.31*pressure};
    }
  }
  const group=nearby.slice(0,3).map(entry=>entry.b);
  for(const b of awake) {
    if(world.charge?.bot===b.id)continue;
    const [x,y,,a]=slots[b.id],t=time*(.57+b.id*.018)+b.id*1.032;
    let dx=x*level.scale+a*sin(t)-b.x,dy=y*level.scale+a*.44*sin(2*t)-b.y;
    let speed=1.75;
    const rank=group.indexOf(b);
    if(rank>=0) {
      const d=max(.1,hypot(p.x-b.x,p.y-b.y));
      const nx=(b.x-p.x)/d,ny=(b.y-p.y)/d;
      const range=time<b.restUntil?12:6.3+rank*1.9;
      const sweep=(rank===1?-1:1)*(2.6+1.4*sin(t));
      dx=nx*(range-d)-ny*sweep+.32*p.vx;
      dy=ny*(range-d)+nx*sweep+.32*p.vy;
      speed=3.2+pressure+rank*.31;
    } else if(exposed && time<b.rememberUntil && !nearby.some(q=>q.b===b)) {
      dx=b.lastX-b.x;dy=b.lastY-b.y;speed=2.9;
    }
    for(const other of awake) {
      if(other===b)continue;
      const sx=b.x-other.x,sy=b.y-other.y,d=hypot(sx,sy);
      if(d<2.7 && d>.001) {
        dx+=sx*(2.7-d)/d;dy+=sy*(2.7-d)/d;
      }
    }
    steerRival(level,b,dx,dy,speed);
  }
}

function moveRivals(world,dt) {
  const {level,time}=world,p=world.players[0];
  const exposed=p.zone==='park' && p.car<0;
  if(!exposed) {
    world.charge=null;
    world.chargeAt=max(world.chargeAt,time+2);
  }
  if(time>=world.planAt) {
    planRivals(world,p,exposed);
    world.planAt=time+.2;
  }
  const response=1-Math.exp(-dt*8);
  for(const b of world.bots) {
    if(b.tagged)continue;
    if(world.charge?.bot===b.id)b.vx=b.vy=0;
    else {
      b.vx+=(b.aimX-b.vx)*response;
      b.vy+=(b.aimY-b.vy)*response;
      const x=b.x+b.vx*dt,y=b.y+b.vy*dt;
      if(openFlight(level,x,y,b.z)) {b.x=x;b.y=y;}
      else b.vx=b.vy=0;
    }
    let h=elevation(level,b.x,b.y)+slots[b.id][2]+.12*sin(time*2.3+b.id);
    for(const car of world.cars)if(car.hp && overlapsCircle(car,b.x,b.y,.65))h=max(h,car.top+.65);
    b.z+=clamp((h-b.z)*response,-dt*3,dt*3);
  }
}

export function insideCharge({x,y,z,radius},p) {
  return hypot(p.x-x,p.y-y)<=radius && abs(p.z-z)<.56;
}

function resolveCharge(world,events) {
  const {charge,level,time}=world;
  if(!charge)return;
  const b=world.bots[charge.bot],p=world.players[0];
  if(!b.tagged && !world.done && time<charge.end)return;
  world.charge=null;
  world.chargeAt=time+2.85-1.21*p.tags/TARGET_COUNT;
  if(b.tagged) {
    if(p.shields<SHIELDS) {
      p.shields++;
      events.push({type:'notice',message:'Charge stopped · Shield +1'});
    }
    return;
  }
  if(world.done)return;
  b.restUntil=time+5.2;
  const {x,y,z}=charge;
  if(!inSight(level,b,x,y,z+.8))return;
  const hit=insideCharge(charge,p) && time>=p.shieldUntil &&
    inSight(level,b,p.x,p.y,bodyZ(p,1.1));
  events.push({type:'rival',zone:'park',from:[b.x,b.y,b.z],hit:hit?p.id:null,
    end:hit?[p.x,p.y,bodyZ(p,1.1)]:[x,y,z+.06]});
  if(hit) {
    p.shields--;
    world.done=p.shields===0;
    if(!world.done)p.shieldUntil=time+1.55;
  }
}

export const flying=(world,id)=>world.flights[id]>=0 && world.time-world.flights[id]<BIRD_FLIGHT;

function opponent(world,p,q,zone=p.zone) {
  return world.mode==='versus' && q.id!==p.id && q.zone===zone && !q.away && !q.respawnAt && world.time>=q.shieldUntil;
}

function damage(world,p,q,amount,source,events) {
  const lost=min(q.health,amount);
  q.health-=lost;
  events.push({type:'damage',round:world.round,zone:q.zone,player:p.id,hit:q.id,
    amount:lost,health:q.health,source,end:[q.x,q.y,bodyZ(q,1)]});
  if(q.health)return;
  stopCar(world,q);
  q.car=-1;
  q.respawnAt=world.time+2.5;
  q.blaster='pulse';q.ammo=0;q.reserve={};q.hasTrap=q.hasBoom=false;
  q.draw=q.focus=q.speed=q.rush=q.cooldown=q.slowCycle=0;
  if(++p.tags===VERSUS_GOAL) {
    world.done=true;
    world.winner={id:p.id,name:p.name,slot:p.slot};
  }
}

function tagBot(world,p,bot,source,events) {
  bot.tagged=true;
  p.tags++;
  world.done=world.bots.filter(b=>b.tagged).length>=TARGET_COUNT;
  if(source!=='pulse')events.push({type:'botTag',source,player:p.id,round:world.round,
    zone:'park',hit:bot.id,end:[bot.x,bot.y,bot.z]});
}

function freeSpawn(world,p) {
  const area=areaFor(world.level,p);
  const starts=p.zone==='sky'?area.starts:[...area.starts,[-30,-10,1.3],[-21,12,2.1],[20,-7,-1.2],
    [26,22,Math.PI],[0,-31,0],[35,38,-1.9],[-38,-39,.7],[-54,8,0],[53,18,Math.PI]];
  let best=-1,spawn;
  for(const [x,y,yaw=.98] of starts) {
    const z=elevation(area,x,y);
    if(obstructed(area,x,y,z+.06,radius,1.8))continue;
    let gap=Infinity;
    for(const q of world.players)if(q!==p && !q.respawnAt && !q.away && q.zone===p.zone)
      gap=min(gap,hypot(x-q.x,y-q.y));
    if(gap>best) {
      best=gap;
      spawn=position(p.zone,x,y,z,yaw,-.045);
      if(world.mode==='coop' && gap>1)return spawn;
    }
  }
  if(!spawn)throw new Error(`No clear spawn in ${p.zone}`);
  return spawn;
}

function visitTargets(world,p,zone,consider) {
  if(world.mode==='versus') {
    for(const q of world.players) {
      if(q.car>=0||!opponent(world,p,q,zone))continue;
      const prone=ease(q.low-1),dx=crawlReach*prone*sin(q.heading),dy=crawlReach*prone*cos(q.heading);
      const r=.35-.095*prone;
      consider('player',q.id,q.x-dx,q.y-dy,bodyZ(q,.39),r);
      consider('player',q.id,q.x,q.y,bodyZ(q,1.02),r);
      consider('player',q.id,q.x+dx,q.y+dy,bodyZ(q,1.59),r);
    }
  } else if(zone==='park') {
    for(const b of world.bots)if(!b.tagged)consider('bot',b.id,b.x,b.y,b.z,.43);
    for(const b of world.level.pigeons)if(!flying(world,b.id))consider('bird',b.id,b.x,b.y,b.z+.158,.196);
  }
}

export function target(world,p,touch=false) {
  const level=areaFor(world.level,p);
  const {eye,dir}=viewpoint(level,p);
  // Drivers aim over their own roof; their vehicle never blocks or absorbs their shots.
  const vehicle=p.car>=0?world.cars[p.car]:null;
  const reach=vehicle?.model.kind==='tank'?SHELL.reach:BLASTERS[p.blaster].reach;
  const contact={},origin={x:p.x,y:p.y,z:vehicle?vehicle.top+.15:bodyZ(p,1.49)};
  let distance=trace(level,eye,dir,reach,.035,vehicle,contact);
  let picked,nearby,bestOffset=Infinity;
  function consider(kind,id,x,y,z,radius) {
    const dx=x-eye[0],dy=y-eye[1],dz=z-eye[2];
    const along=dx*dir[0]+dy*dir[1]+dz*dir[2];
    if (along<.1 || along>=distance || (x-p.x)*dir[0]+(y-p.y)*dir[1]<0)return;
    const error=dx*dx+dy*dy+dz*dz-along*along;
    const width=radius+min(.172,.011*along);
    const direct=error<=width*width;
    // Only arcade targets get a small touch margin. Never override a direct tag.
    if(!direct && (!touch || kind==='player' || picked ||
        error>(width+min(kind==='bird'?.23:.48,.031*along))**2 || error>=bestOffset*along*along))return;
    if(!inSight(level,origin,x,y,z,.035,vehicle))return;
    if(direct) {
      distance=along;
      picked={kind,id,end:[x,y,z]};
    } else {
      bestOffset=error/(along*along);
      nearby={kind,id,end:[x,y,z]};
    }
  }
  visitTargets(world,p,p.zone,consider);
  if(picked)return picked;
  const end=eye.map((v,i)=>v+dir[i]*distance);
  const index=p.zone==='park'?world.cars.indexOf(contact.block):-1;
  if(index>=0) {
    const driver=world.players.find(q=>q.car===index);
    if((!driver||opponent(world,p,driver)) && (end[0]-p.x)*dir[0]+(end[1]-p.y)*dir[1]>0 &&
       inSight(level,origin,...end,.035,vehicle?[contact.block,vehicle]:contact.block))return {kind:'car',id:index,end};
  }
  return nearby??{kind:'miss',id:null,end};
}

const standardCar={width:1.9,length:4.44,height:1.54,front:[.8,1.36],rear:[.8,-1.36]};
function parkedCar(level,[x,y,yaw,model=standardCar]) {
  const z=elevation(level,x,y);
  return {...orient([x,y,model.width/2,model.length/2,-yaw,z+model.height,z]),model,
    yaw,course:yaw,z,tilt:0,bank:0,speed:0,steer:0,travel:0,turret:0,hp:vehicleArmour(model),returnAt:0};
}

// Keep car indices stable for the rigs and drivers, but remove destroyed boxes from all traces.
export function carCondition(world,car,hp,returnAt) {
  if(car.hp && !hp)world.level.blocks=world.level.blocks.filter(b=>b!==car);
  if(!car.hp && hp)world.level.blocks.push(car);
  car.hp=hp;
  car.returnAt=returnAt;
}

function returnCars(world) {
  for(const [id,car] of world.cars.entries()) {
    if(!car.returnAt||world.time<car.returnAt)continue;
    const bay=parkedCar(world.level,world.level.parking[id]);
    if(world.players.some(p=>p.zone==='park' && !p.respawnAt && overlapsCircle(bay,p.x,p.y,.55)) ||
       world.cars.some(other=>other.hp && overlapsBox(bay,other)))continue;
    carCondition(world,car,bay.hp,0);
    Object.assign(car,bay);
  }
}

function blast(world,owner,center,source,radius,events) {
  const {zone,x,y,z}=center,area=areaFor(world.level,center);
  events.push({type:'blast',source,round:world.round,player:owner.id,zone,end:[x,y,z],radius});
  if(world.done)return;
  function reaches(q,h) {
    return hypot(q.x-x,q.y-y,h-z)<=radius && inSight(area,center,q.x,q.y,h,.04);
  }
  if(world.mode==='versus') {
    for(const q of world.players) {
      if(q.car<0 && opponent(world,owner,q,zone) && reaches(q,bodyZ(q,1)))
        damage(world,owner,q,MAX_HEALTH,source,events);
      if(world.done)break;
    }
  } else if(zone==='park') {
    for(const b of world.bots) {
      if(!b.tagged && reaches(b,b.z))tagBot(world,owner,b,source,events);
      if(world.done)break;
    }
  }
  if((source==='boom'||source==='missile'||source==='shell') && zone==='park' && !world.done) {
    const amount=source==='missile'?BLASTERS.bazooka.damage:source==='shell'?CAR_HP:80;
    for(const [id,car] of world.cars.entries()) {
      if(!car.hp || !overlapsCircle(car,x,y,radius) || abs(z-car.z)>radius)continue;
      if(inSight(area,center,car.x,car.y,car.z+.75,.04,car))hitCar(world,owner,id,amount,events,source);
      if(world.done)break;
    }
  }
}

function hitCar(world,p,id,amount,events,source='pulse') {
  const car=world.cars[id],driver=world.players.find(q=>q.car===id),tank=car.model.kind==='tank';
  if(!car.hp || (driver && !opponent(world,p,driver,'park')))return;
  if(tank && source!=='missile') {
    if(world.time>=p.hintAt) {
      p.hintAt=world.time+3;
      events.push({type:'notice',player:p.id,message:'The armour holds · only bazooka missiles breach a tank'});
    }
    return;
  }
  const hp=max(0,car.hp-amount);
  carCondition(world,car,hp,hp?0:world.time+(tank?20:12));
  // A tank shields its crew until the fifth missile breaches it.
  if(driver && (!tank || !hp))damage(world,p,driver,hp?amount:MAX_HEALTH,hp?'pulse':'wreck',events);
  if(!hp) {
    car.speed=car.steer=0;
    blast(world,p,{zone:'park',x:car.x,y:car.y,z:car.z+.82},'wreck',tank?6:4,events);
  } else if(tank) {
    const left=Math.ceil(hp/BLASTERS.bazooka.damage);
    events.push({type:'notice',player:p.id,message:`Tank armour · ${left} missile${left===1?'':'s'} left`});
    if(driver)events.push({type:'notice',player:driver.id,message:`Armour breached · ${left} hit${left===1?'':'s'} left`});
  } else if(!driver) {
    events.push({type:'notice',player:p.id,message:`Car · ${Math.ceil(100*hp/CAR_HP)}%`});
  }
}

// Cars are also the moving collision boxes used by walking, the camera and light tags.
export function alignCar(car) {
  car.c=cos(car.yaw);car.s=-sin(car.yaw);
  const slope=car.d*abs(sin(car.tilt))+car.w*abs(sin(car.bank));
  car.bottom=car.z-slope;
  car.top=car.z+car.model.height+slope;
}

function clearDoor(level,car,x,y,z) {
  const delta=[x-car.x,y-car.y,z-car.z],length=hypot(...delta);
  return length>.01 && trace(level,[car.x,car.y,car.z+1],delta.map(v=>v/length),length,.08,car,null,true)===length;
}

export function carAt(world,p) {
  if(p.zone!=='park'||!p.grounded||p.car>=0||p.respawnAt)return -1;
  let best=-1,range=Infinity;
  for(const [id,car] of world.cars.entries()) {
    if(!car.hp||abs(car.z-p.z)>1.4||!overlapsCircle(car,p.x,p.y,1.45)||world.players.some(q=>q.car===id))continue;
    const distance=hypot(p.x-car.x,p.y-car.y);
    if(distance<range && clearDoor(world.level,car,p.x,p.y,p.z)) {
      best=id;range=distance;
    }
  }
  return best;
}

function pedestrianAt(world,x,y,except) {
  return world.players.some(q=>q!==except && !q.respawnAt && q.zone==='park' && q.car<0 && hypot(q.x-x,q.y-y)<2*radius);
}

function exitCar(world,p) {
  const car=world.cars[p.car],level=world.level;
  // Doors sit 60 cm outside any hull; a standard car keeps its original exit points.
  const across=car.w+.6,along=car.d+.63,rear=-1.3*car.d/2.22;
  for(const [a,b] of [[-across,0],[across,0],[-across,rear],[across,rear],[0,-along],[0,along]]) {
    const x=car.x+a*car.c-b*car.s,y=car.y+a*car.s+b*car.c;
    const z=elevation(level,x,y);
    if(z>car.z+.35 || obstructed(level,x,y,z+.06,radius,1.8) ||
       pedestrianAt(world,x,y,p) || !clearDoor(level,car,x,y,z))continue;
    Object.assign(p,position('park',x,y,z,car.yaw,-.1));
    return true;
  }
  return false;
}

export function stopCar(world,p) {
  if(p.car<0)return;
  const car=world.cars[p.car];
  car.speed=car.steer=p.speed=0;
}

function interact(world,p,input,events) {
  if(p.car>=0) {
    stopCar(world,p);
    if(!exitCar(world,p))events.push({type:'notice',player:p.id,message:'No room to exit. Move the car first.'});
  } else {
    const index=carAt(world,p);
    if(index<0)return changeArea(world,p,input);
    const {x,y,z,yaw}=world.cars[index];
    Object.assign(p,position('park',x,y,z,yaw,-.32),{car:index});
    // Look under low carports rather than starting the chase camera inside the roof.
    if(viewpoint(world.level,p).dist<3)p.pitch=-.08;
  }
  Object.assign(input,emptyInput(p.yaw,p.pitch));
}

function overlapsBox(a,b) {
  const x=a.x-b.x,y=a.y-b.y;
  if(abs(x)>a.span+b.span || abs(y)>a.span+b.span)return false;
  if(!b.d)return overlapsCircle(a,b.x,b.y,b.w);
  // Separating axes of both rectangles, including when turning past a corner.
  const c=abs(a.c*b.c+a.s*b.s),s=abs(a.c*b.s-a.s*b.c);
  return abs(x*a.c+y*a.s)<a.w+c*b.w+s*b.d && abs(y*a.c-x*a.s)<a.d+c*b.d+s*b.w &&
    abs(x*b.c+y*b.s)<b.w+c*a.w+s*a.d && abs(y*b.c-x*b.s)<b.d+c*a.d+s*a.w;
}

function rideHeight(level,x,y) {
  const floor=elevation(level,x,y);
  let h=floor;
  // Round the edges of narrow contacts so a wheel doesn't pop on and off a single tread.
  for(const o of level.low) {
    const dx=x-o.x,dy=y-o.y;
    if(o.top<=h || abs(dx)>o.span+1.4 || abs(dy)>o.span+1.4)continue;
    const gap=o.d?hypot(max(0,abs(dx*o.c+dy*o.s)-o.w),max(0,abs(dy*o.c-dx*o.s)-o.d))
      :max(0,hypot(dx,dy)-o.w);
    h=max(h,floor+(o.top-floor)*ease(1-gap/1.4));
  }
  return h;
}

function canDrive(level,car,next,dt) {
  const {x,y,c,s,w,d}=next;
  const [left,near,right,far]=level.bounds,extentX=w*abs(c)+d*abs(s),extentY=w*abs(s)+d*abs(c);
  if(x-extentX<left||x+extentX>right||y-extentY<near||y+extentY>far)return false;
  const wheel=(a,b)=>rideHeight(level,x+c*a-s*b,y+s*a+c*b);
  const {front:[fx,fy],rear:[rx,ry]}=car.model;
  const fl=wheel(-fx,fy),fr=wheel(fx,fy),rl=wheel(-rx,ry),rr=wheel(rx,ry);
  const front=(fl+fr)/2,rear=(rl+rr)/2;
  const height=max((front+rear)/2,rideHeight(level,x,y)-.07);
  next.z+=clamp(height-car.z,-dt*6,dt*6);
  next.tilt+=clamp(atan2(front-rear,fy-ry)-car.tilt,-dt*2,dt*2);
  const bank=clamp(atan2(fr+rr-fl-rl,2*(fx+rx)),-.35,.35);
  next.bank+=clamp(bank-car.bank,-dt*2,dt*2);
  alignCar(next);
  return !level.blocks.some(o=>o!==car && !o.brush && !o.rideable && next.top>=o.bottom && next.bottom<=o.top && overlapsBox(next,o))
    && !level.doors.some(([x,y])=>overlapsCircle(next,x,y,radius));
}

// Longitudinal speed: torque fading toward the top speed, engine braking, drag, slope and tyre scrub.
function throttle(car,spec,input,dt) {
  const v=car.speed,f=input.forward,scrub=6*abs(sin(wrapAngle(car.yaw-car.course)));
  let push=-5.9*sin(car.tilt),stop=spec.drag*v*v+scrub;
  if(input.brake)stop+=abs(car.steer)>.35&&abs(v)>5&&spec===CAR_DRIVE?9:spec.brake;
  else if(f*v<0)stop+=spec.counter;
  else if(f>0)push+=f*spec.power*max(0,1-(v/spec.top)**3);
  else if(f<0)push+=f*spec.back*max(0,1-(-v/spec.reverse)**4);
  stop+=f&&!input.brake?.25:spec.coast;
  const next=v+push*dt;
  return next>0?max(0,next-stop*dt):min(0,next+stop*dt);
}

function turnToward(angle,goal,step) {
  return wrapAngle(angle+clamp(wrapAngle(goal-angle),-step,step));
}

function drive(world,p,input,dt,events) {
  const car=world.cars[p.car],tank=car.model.kind==='tank',spec=tank?TANK_DRIVE:CAR_DRIVE;
  p.cooldown=max(0,p.cooldown-dt);
  const aim=clamp(input.aim,-Math.PI,Math.PI);
  if(tank)car.turret=turnToward(car.turret,aim,SHELL.traverse*dt);
  car.speed=throttle(car,spec,input,dt);
  car.steer+=(input.right-car.steer)*(1-Math.exp(-dt*spec.steer));
  const v=car.speed;
  // Tracks pivot in place. Wheels follow a bicycle model: less lock at speed, capped by tyre grip,
  // and the handbrake lets the tail swing wide while the car keeps sliding along its old course.
  let spin,grip=30;
  if(tank)spin=car.steer*spec.turn*(1-.3*abs(v)/spec.top)*(v<-.3?-1:1);
  else {
    const slide=input.brake && abs(v)>5;
    const want=v*Math.tan(steerAngle(car))/spec.wheelbase*(slide?1.6:1);
    const limit=spec.grip*(slide?1.8:1)/max(1,abs(v));
    spin=clamp(want,-limit,limit);
    grip=slide?2.4:13;
  }
  if(v||abs(spin)>1e-4) {
    const distance=v*dt;
    const yaw=car.yaw+spin*dt;
    const course=yaw-wrapAngle(yaw-car.course)*Math.exp(-dt*grip);
    const next={...car,yaw,course,c:cos(yaw),s:-sin(yaw),travel:car.travel+distance};
    next.x+=sin(course)*distance;next.y+=cos(course)*distance;
    const contacts=world.players.filter(q=>q.zone==='park' && !q.respawnAt && !q.away && q.car<0 &&
      q.z<next.top && bodyZ(q,1.76)>next.bottom && overlapsCircle(next,q.x,q.y,radius));
    // A moving tank rolls over parked cars instead of stopping at them.
    if(tank && abs(v)>.8)for(const [id,other] of world.cars.entries()) {
      if(other===car || !other.hp || !overlapsBox(next,other) || next.bottom>other.top || next.top<other.bottom)continue;
      hitCar(world,p,id,CAR_HP,events,'crush');
      if(world.done)return;
    }
    if(canDrive(world.level,car,next,dt) && contacts.every(q=>opponent(world,p,q))) {
      Object.assign(car,next);
      for(const q of contacts) {
        p.shieldUntil=0;
        damage(world,p,q,MAX_HEALTH,'car',events);
        if(world.done)break;
      }
      for(const bot of world.bots) {
        if(!bot.tagged && bot.z<=car.top+.42 && bot.z>=car.bottom && overlapsCircle(car,bot.x,bot.y,.39))
          tagBot(world,p,bot,'car',events);
        if(world.done)break;
      }
    } else {
      car.speed=0;
      car.course=car.yaw;
    }
  }
  p.x=car.x;p.y=car.y;p.z=car.z;
  p.viewZ+=(p.z-p.viewZ)*(1-Math.exp(-dt*12));
  p.heading=car.yaw;p.yaw=car.yaw+aim;p.speed=abs(car.speed);
  p.pitch=clamp(input.pitch,-.78,tank?.22:.14);
}

// The muzzle follows the hull, the turret traverse and the barrel elevation.
export function muzzle(car,pitch=0) {
  const {turret:[ry],gun:[gy,gz],barrel}=car.model;
  const yaw=car.yaw+car.turret,e=clamp(pitch,-.14,.32);
  const fx=sin(car.yaw),fy=cos(car.yaw),tx=sin(yaw),ty=cos(yaw);
  const dir=[tx*cos(e),ty*cos(e),sin(e)];
  const x=car.x+fx*ry+tx*(gy-ry),y=car.y+fy*ry+ty*(gy-ry),z=car.z+gz;
  return {origin:[x+dir[0]*barrel,y+dir[1]*barrel,z+dir[2]*barrel],dir,yaw,elevation:e};
}

function fireCannon(world,p,input,events) {
  const car=world.cars[p.car];
  if(!(input.tap||input.fire))return;
  if(p.cooldown>0){input.tap=false;return;}
  // Keep a tap queued while the turret is still swinging onto the aim.
  if(abs(wrapAngle(p.yaw-car.yaw-car.turret))>.06)return;
  input.tap=false;
  p.cooldown=SHELL.interval;
  if(world.mode==='versus')p.shieldUntil=0;
  const hit=target(world,p,input.touch);
  const barrel=muzzle(car,p.pitch),[ox,oy,oz]=barrel.origin;
  const dx=hit.end[0]-ox,dy=hit.end[1]-oy,dz=hit.end[2]-oz,flat=hypot(dx,dy);
  // Aim at the reticle's point when the barrel can reach it; otherwise fly straight down the bore.
  const bearing=abs(wrapAngle(atan2(dx,dy)-barrel.yaw));
  const e=clamp(atan2(dz,flat),-.2,.34);
  const dir=flat>2&&bearing<.12?[dx/flat*cos(e),dy/flat*cos(e),sin(e)]:barrel.dir;
  world.missiles.push({owner:p.id,zone:'park',origin:barrel.origin,dir,start:world.time,kind:'shell',vehicle:p.car});
  events.push({type:'pulse',round:world.round,player:p.id,zone:'park',kind:'shell',
    hit:null,time:world.time,blaster:'shell'});
}

export function available(world,item) {
  return world.mode!=='explore' && !(item.kind==='health'&&world.mode==='coop') &&
    world.time>=world.itemTimes[item.id];
}

export const ammoFor=(p,kind)=>kind===p.blaster?p.ammo:p.reserve[kind];

function selectBlaster(p,input,events) {
  const kind=BLASTER_SLOTS[input.select-1];
  if(kind===p.blaster)return;
  if(!Object.hasOwn(p.reserve,kind)) {
    events.push({type:'notice',player:p.id,message:`Collect ${BLASTERS[kind].name} first`});
    return;
  }
  p.reserve[p.blaster]=p.ammo;
  p.blaster=kind;
  p.ammo=p.reserve[kind];
  delete p.reserve[kind];
  input.tap=false;
}

function collect(world,p,events) {
  for(const item of world.level.items) {
    const {id,kind,zone,x,y,z}=item;
    if(zone!==p.zone || !available(world,item) || abs(p.z-z)>.55 || hypot(x-p.x,y-p.y)>1.04)continue;
    if(!inSight(areaFor(world.level,p),{x,y,z:z+.72},p.x,p.y,bodyZ(p,.85)))continue;
    let refill=false;
    if(kind==='health') {
      if(world.mode==='solo') {
        if(p.shields===SHIELDS)continue;
        p.shields++;
      } else {
        if(p.health===MAX_HEALTH)continue;
        p.health=min(MAX_HEALTH,p.health+50);
      }
    } else if(kind==='trap') {
      if(p.hasTrap)continue;
      p.hasTrap=true;
    } else if(kind==='boom') {
      if(p.hasBoom)continue;
      p.hasBoom=true;
    } else {
      const next=kind==='ammo'?p.blaster:kind;
      const amount=ammoFor(p,next),full=BLASTERS[next].capacity;
      if(amount===full)continue;
      refill=amount!==undefined;
      if(next===p.blaster)p.ammo=full;
      else p.reserve[next]=full;
    }
    world.itemTimes[id]=world.time+12;
    events.push({type:'pickup',round:world.round,player:p.id,kind,refill});
  }
}

function launchMissile(world,p,end) {
  const car=p.car>=0?world.cars[p.car]:null;
  const origin=car?[p.x,p.y,car.top+.32]:[p.x+.28*cos(p.yaw),p.y-.28*sin(p.yaw),bodyZ(p,1.55)];
  const delta=end.map((v,i)=>v-origin[i]);
  const length=hypot(...delta);
  const dir=length>.01?delta.map(v=>v/length):viewpoint(areaFor(world.level,p),p).dir;
  world.missiles.push({owner:p.id,zone:p.zone,origin,dir,start:world.time,kind:'missile',vehicle:p.car});
}

const flight=m=>m.kind==='shell'?SHELL:BLASTERS.bazooka;
// The snapshot contains a fixed flight path, never a chosen victim. Only the simulation resolves contact.
export function missilePoint(m,time) {
  const {speed,reach}=flight(m);
  const distance=clamp((time-m.start)*speed,0,reach);
  return m.origin.map((v,i)=>v+m.dir[i]*distance);
}

function moveMissiles(world,events,dt) {
  for(let j=world.missiles.length-1;j>=0;j--) {
    const m=world.missiles[j],area=areaFor(world.level,m),{speed,reach,burst}=flight(m);
    const owner=world.players.find(q=>q.id===m.owner);
    if(!owner){world.missiles.splice(j,1);continue;}
    const start=missilePoint(m,world.time-dt);
    const remaining=reach-(world.time-dt-m.start)*speed;
    const step=min(remaining,speed*dt);
    let distance=trace(area,start,m.dir,step,.12,m.vehicle>=0?world.cars[m.vehicle]:null),bird=null;
    visitTargets(world,owner,m.zone,(kind,id,x,y,z,r)=>{
      const dx=x-start[0],dy=y-start[1],dz=z-start[2];
      const along=dx*m.dir[0]+dy*m.dir[1]+dz*m.dir[2];
      const gap=(r+.1)**2-(dx*dx+dy*dy+dz*dz-along*along);
      if(gap<0)return;
      const half=sqrt(gap);
      if(along+half<0||along-half>=distance)return;
      distance=max(0,along-half);
      bird=kind==='bird'?id:null;
    });
    const [x,y,z]=start.map((v,i)=>v+m.dir[i]*distance);
    const [left,near,right,far]=area.bounds;
    const floor=elevation(area,x,y)+.12;
    if(distance===step && step<remaining && x>left && x<right && y>near && y<far && z>floor)continue;
    world.missiles.splice(j,1);
    if(bird!==null)world.flights[bird]=world.time;
    blast(world,owner,{zone:m.zone,x,y,z:max(floor,z)},m.kind==='shell'?'shell':'missile',burst,events);
    if(world.done)break;
  }
}

function tossBoom(world,p) {
  const aim=target(world,p);
  const dx=aim.end[0]-p.x,dy=aim.end[1]-p.y,d=hypot(dx,dy);
  const reach=min(d,aim.id===null?clamp(9+9*p.pitch,2,15):15);
  const x=p.x,y=p.y,z=bodyZ(p,1.51);
  p.hasBoom=false;
  if(world.mode==='versus')p.shieldUntil=0;
  world.booms.push({owner:p.id,zone:p.zone,x,y,z,start:world.time,burstAt:world.time+1.26,
    origin:[x,y,z],end:[x+dx*reach/max(.01,d),y+dy*reach/max(.01,d)],landed:false});
}

function moveBooms(world,events,dt) {
  for(let j=world.booms.length-1;j>=0;j--) {
    const bag=world.booms[j],area=areaFor(world.level,bag);
    if(world.time>=bag.burstAt) {
      world.booms.splice(j,1);
      const owner=world.players.find(p=>p.id===bag.owner);
      if(owner)blast(world,owner,bag,'boom',BOOM_RADIUS,events);
      if(world.done)return;
      continue;
    }
    if(bag.landed)continue;
    const t=clamp((world.time-bag.start-.12)/.71,0,1);
    const [x0,y0,z0]=bag.origin,[x1,y1]=bag.end;
    const x=x0+(x1-x0)*t,y=y0+(y1-y0)*t;
    const floor=elevation(area,x,y)+.15;
    const z=z0+(elevation(area,x1,y1)+.15-z0)*t+5.6*t*(1-t);
    const [left,near,right,far]=area.bounds;
    if(bag.blocked || x<left||x>right||y<near||y>far || !inSight(area,bag,x,y,max(z,floor),.11)) {
      bag.blocked=true;
      const down=max(elevation(area,bag.x,bag.y)+.15,bag.z-dt*8);
      if(down>=bag.z||!inSight(area,bag,bag.x,bag.y,down,.09))bag.landed=true;
      else bag.z=down;
    } else {
      bag.x=x;bag.y=y;bag.z=max(z,floor);
      bag.landed=t>=1||z<=floor;
    }
  }
}

function dropTrap(world,p,events) {
  const {zone,x,y,z}=p;
  if(zone==='sky' && world.mode!=='versus') {
    events.push({type:'notice',player:p.id,message:'Use your Flux trap near park bots'});
    return;
  }
  p.hasTrap=false;
  if(world.mode==='versus')p.shieldUntil=0;
  world.traps=world.traps.filter(t=>t.owner!==p.id);
  world.traps.push({owner:p.id,zone,x,y,z,expires:world.time+20});
  events.push({type:'notice',player:p.id,message:'Flux trap active'});
}

function triggerTraps(world,events) {
  for(let i=world.traps.length-1;i>=0;i--) {
    const trap=world.traps[i],owner=world.players.find(p=>p.id===trap.owner);
    if(!owner||trap.expires<=world.time) {
      world.traps.splice(i,1);
      continue;
    }
    if(owner.away)continue;
    const area=areaFor(world.level,trap);
    const center={x:trap.x,y:trap.y,z:trap.z+.25};
    const inside=q=>hypot(q.x-trap.x,q.y-trap.y)<=TRAP_RADIUS;
    if(world.mode==='versus') {
      const victim=world.players.find(q=>opponent(world,owner,q,trap.zone) && abs(q.z-trap.z)<.6 &&
        (q.car<0 || world.cars[q.car].model.kind!=='tank') &&
        (q.car>=0?overlapsCircle(world.cars[q.car],trap.x,trap.y,TRAP_RADIUS):inside(q)) &&
        inSight(area,center,q.x,q.y,bodyZ(q,.8),.05,world.cars[q.car]));
      if(!victim)continue;
      damage(world,owner,victim,65,'trap',events);
    } else {
      if(trap.zone!=='park')continue;
      const bot=world.bots.find(b=>!b.tagged && inside(b) && abs(b.z-trap.z)<2.3 && inSight(area,center,b.x,b.y,b.z));
      if(!bot)continue;
      tagBot(world,owner,bot,'trap',events);
    }
    world.traps.splice(i,1);
    if(world.done)break;
  }
}

export function createWorld(level,mode='coop') {
  const cars=level.parking.map(bay=>parkedCar(level,bay));
  // Never append moving obstacles to the level shared by all rooms.
  const map={...level,cars,blocks:level.blocks.concat(cars)};
  return {level:map,mode,cars,players:[],bots:[],flights:[],itemTimes:[],traps:[],booms:[],missiles:[],
    time:0,round:0,done:false,winner:null};
}

export function addPlayer(world,id,name) {
  const slot=world.level.starts.findIndex((_,i)=>!world.players.some(p=>p.slot===i));
  if (slot<0)throw new Error('The room is full.');
  const p=player(world,id,name||CHARACTERS[slot],slot);
  if(p.zone==='park' && world.cars.some(c=>c.hp && overlapsCircle(c,p.x,p.y,radius)))
    Object.assign(p,freeSpawn(world,p));
  world.players.push(p);
  if (!world.round) restart(world);
  return p;
}

export function restart(world) {
  world.cars.forEach((c,i)=>{
    const bay=parkedCar(world.level,world.level.parking[i]);
    carCondition(world,c,bay.hp,0);
    Object.assign(c,bay);
  });
  world.bots=world.mode==='coop'||world.mode==='solo'?slots.map((_,id)=>({id,tagged:false})):[];
  world.flights=world.level.pigeons.map(()=>-1);
  world.itemTimes=world.level.items.map(()=>0);
  world.traps=[];
  world.booms=[];
  world.missiles=[];
  world.time=0; world.done=false; world.winner=null;world.round++;
  for (const p of world.players) Object.assign(p,player(world,p.id,p.name,p.slot));
  animateDrones(world);
  if(world.mode==='solo') {
    world.players[0].shields=SHIELDS;
    world.planAt=2.2;world.chargeAt=4;world.charge=null;
    for(const b of world.bots)Object.assign(b,{vx:0,vy:0,aimX:0,aimY:0,restUntil:0,rememberUntil:0});
  }
}

export function tick(world,inputs,dt=STEP) {
  const events=[];
  if (world.done)return events;
  world.time+=dt;
  returnCars(world);
  if(world.mode==='coop')animateDrones(world);
  for (const p of world.players) {
    const input=inputs.get(p.id);
    if(p.respawnAt) {
      if(world.time>=p.respawnAt && !p.away)
        Object.assign(p,freeSpawn(world,p),{health:MAX_HEALTH,ammo:BLASTERS.pulse.capacity,respawnAt:0,shieldUntil:world.time+2});
      if(input)Object.assign(input,emptyInput(p.yaw,p.pitch));
      continue;
    }
    if (!input||p.away)continue;
    if(input.use)interact(world,p,input,events);
    if(p.car>=0) {
      drive(world,p,input,dt,events);
      if(input.select && p.car>=0 && world.mode!=='explore' && world.cars[p.car].model.kind!=='tank')selectBlaster(p,input,events);
    } else {
      const area=areaFor(world.level,p);
      if(input.stance||input.jump)changeStance(area,p,input,events);
      move(area,p,input,dt);
      if(input.toss && p.hasBoom && world.mode!=='explore')tossBoom(world,p);
      if(p.grounded && world.mode!=='explore') {
        if(input.trap && p.hasTrap)dropTrap(world,p,events);
        collect(world,p,events);
      }
      if(input.select && world.mode!=='explore')selectBlaster(p,input,events);
    }
    input.select=0;
    input.stance='';
    input.jump=input.use=input.trap=input.toss=false;
    if(world.done)return events;
  }
  if(world.mode==='solo')moveRivals(world,dt);
  if(world.traps.length)triggerTraps(world,events);
  if(world.booms.length&&!world.done)moveBooms(world,events,dt);
  if(world.missiles.length&&!world.done)moveMissiles(world,events,dt);
  if(world.done)return events;
  for (const p of world.players) {
    const input=inputs.get(p.id);
    if (!input||p.away||p.respawnAt||world.mode==='explore')continue;
    if(p.car>=0 && world.cars[p.car].model.kind==='tank') {
      fireCannon(world,p,input,events);
      if(world.done)break;
      continue;
    }
    if(!p.ammo || (p.cooldown>0 && p.slowCycle)){input.tap=false;continue;}
    // Drivers shoot from the hip through the open window; on foot the blaster must be raised first.
    const driving=p.car>=0;
    if (!input.draw && !driving) input.tap=false;
    if ((!driving && p.draw<1) || p.cooldown>0 || !(input.tap||input.fire))continue;
    input.tap=false;
    const blaster=BLASTERS[p.blaster];
    p.ammo--;
    p.cooldown=blaster.interval;
    // Recovery belongs to the last shot, even if the player walks over different gear.
    p.slowCycle=blaster.interval>=1?blaster.interval:0;
    if(world.mode==='versus')p.shieldUntil=0;
    const hit=target(world,p,input.touch);
    if(p.blaster==='bazooka') {
      launchMissile(world,p,hit.end);
      events.push({type:'pulse',round:world.round,player:p.id,zone:p.zone,kind:'missile',
        hit:null,time:world.time,blaster:p.blaster});
      continue;
    }
    events.push({type:'pulse',round:world.round,player:p.id,zone:p.zone,kind:hit.kind,
      hit:hit.id,end:hit.end,time:world.time,blaster:p.blaster});
    if (hit.kind==='bird') {
      world.flights[hit.id]=world.time;
    } else if(hit.kind==='car') {
      hitCar(world,p,hit.id,blaster.damage,events,'pulse');
    } else if (hit.kind==='player') {
      const other=world.players.find(q=>q.id===hit.id);
      damage(world,p,other,blaster.damage,p.blaster==='sniper'?'sniper':'pulse',events);
    } else if (hit.kind==='bot') {
      tagBot(world,p,world.bots[hit.id],'pulse',events);
    }
    if(world.done)break;
  }
  // Resolve after player pulses, so a tag on the last warning frame still interrupts.
  if(world.mode==='solo')resolveCharge(world,events);
  return events;
}

export function snapshot({players,cars,bots,flights,itemTimes,traps,booms,missiles,time,done,round,mode,winner}) {
  const poses=cars.map(({x,y,z,yaw,course,tilt,bank,speed,steer,travel,turret,hp,returnAt})=>
    ({x,y,z,yaw,tilt,bank,speed,steer,travel,turret,drift:wrapAngle(yaw-course),hp,returnAt}));
  const bags=booms.map(({owner,zone,x,y,z,start,burstAt,landed})=>({owner,zone,x,y,z,start,burstAt,landed}));
  return {type:'state',players,cars:poses,bots,flights,itemTimes,traps,booms:bags,missiles,
    time,done,round,mode,winner,host:players[0]?.id};
}
