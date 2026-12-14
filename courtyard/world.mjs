// Coordinates are shared with Blender: x/y on the ground, z above it. Angles in radians.
export const PROTOCOL = 4;
export const CAPACITY = 4;
export const REJOIN_GRACE_MS = 20000;
export const STEP = 1 / 60;
export const COLORS = ['#60ebdc', '#ffb056', '#fc7793', '#90baff'];
export const VERSUS_GOAL = 7;
export const WALK_SPEED = 2.19;
export const RUN_SPEED = 7.2;
export const RUSH_TIME = 3.2;
const DRAW_TIME = .215;
const QUICK_DRAW = .082;
const PULSE_INTERVAL = .16;
export const BIRD_FLIGHT = 4.8;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function ease(t) {
  t=clamp(t,0,1);
  return t*t*(3-2*t);
}
const {cos, sin, abs, hypot, min, max, sqrt, atan2} = Math;
const radius = .315;
const slots = [
  [10.54, -2.57, 1.25, .89], [14.73, 1.72, 1.41, .95], [-5.15, 1.85, 1.26, 1.64],
  [-12.1, -3.75, 1.71, 1.38], [-19.7, 2.4, 1.41, 2.41], [-24.2, -4.5, 1.17, 1.19],
  [-16, 9.5, 1.5, 1.23], [-6.96, -10.27, 1.26, 1.88],
  [17.55, 9.81, 1.57, .93], [8.1, 5.16, 1.27, .68],
  [-39,-4.7,1.58,1.19], [-27.7,28.2,1.53,2.03], [12.6,28.4,1.46,2.55],
  [37.4,10.3,1.55,1.7], [29.75,-28.7,1.36,1.92], [-8.7,-28.1,1.58,2.65],
];
export const TARGET_COUNT = 10;

function orient([x,y,w,d,a,top,bottom]) {
  return {x,y,w,d,c:cos(a),s:sin(a),top,bottom,span:hypot(w,d)};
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
    level.streets=data.streets.map(orient);
    level.parking=data.cars;
    level.pigeons=data.pigeons.map(([x,y,z,angle],id)=>({id,x,y,z,yaw:Math.PI-angle}));
    level.court=levelFrom(data.court);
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
  return {forward:0,right:0,yaw,pitch,run:false,jump:false,draw:false,focus:false,fire:false,tap:false,use:false,brake:false,touch:false};
}

export function validInput(data) {
  return !!data && typeof data==='object' && !Array.isArray(data)
    && ['forward','right','yaw','pitch'].every(k=>Number.isFinite(data[k]))
    && abs(data.forward)<=1 && abs(data.right)<=1 && abs(data.yaw)<1e5 && abs(data.pitch)<=1.31
    && ['run','jump','draw','focus','fire','tap','use','brake','touch'].every(k=>typeof data[k]==='boolean');
}

export function drawProgress(p,input,dt,cooldown=p.cooldown) {
  if(!input.draw)return max(0,p.draw-dt/DRAW_TIME);
  if(input.tap||input.fire)return min(1,p.draw+dt/QUICK_DRAW);
  const tuck=input.focus||cooldown ? 0 : .31*ease((p.speed-WALK_SPEED)/3);
  return p.draw+clamp(1-tuck-p.draw,-dt/DRAW_TIME,dt/DRAW_TIME);
}

function position(zone,x,y,z,yaw,pitch) {
  return {zone,x,y,z,viewZ:z,vx:0,vy:0,vz:0,grounded:true,yaw,pitch,heading:yaw,turn:0,car:-1,
    stride:0,stepX:0,stepY:0,speed:0,draw:0,focus:0,cooldown:0,land:0,air:0,rush:0,onPad:false};
}

function player(world,id,name,slot) {
  const versus=world.mode==='versus';
  const area=versus?world.level.court:world.level;
  const [x,y,angle]=area.starts[slot];
  const {yaw,pitch}=emptyInput(angle,versus?-.022:undefined);
  return {id,name,slot,...position(versus?'sky':'park',x,y,elevation(area,x,y),yaw,pitch),
    tags:0,shieldUntil:0,travelUntil:0};
}

export function doorAt(level,p) {
  if (!p.grounded||p.car>=0)return -1;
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

function walkAxis(level,p,axis,amount) {
  if (abs(amount)<1e-7) return;
  const [left,near,right,far]=level.bounds;
  const x=clamp(p.x+(axis==='x'?amount:0),left+radius,right-radius);
  const y=clamp(p.y+(axis==='y'?amount:0),near+radius,far-radius);
  const h=elevation(level,x,y);
  if (h>p.z+.219 || obstructed(level,x,y,max(h,p.z)+.061,radius,1.76)) return;
  p.x=x; p.y=y;
}

// One full left/right cycle, measured in metres rather than frames.
export function gait(speed,side) {
  const run=ease((speed-2.05)/3.45);
  // Gain speed by covering more ground between contacts, not by spinning the legs faster.
  const length=1.19+.39*ease(speed/WALK_SPEED)+max(0,speed-WALK_SPEED)*.46;
  const stance=(.774-.034*run)*(1-.52*side*side)/length;
  return {run,length,stance};
}

export function move(level,p,input,dt) {
  p.yaw=input.yaw; p.pitch=input.pitch;
  p.draw=drawProgress(p,input,dt);
  p.focus=clamp(p.focus+(input.focus&&input.draw?1:-1)*dt*6,0,1);
  p.cooldown=max(0,p.cooldown-dt);
  const onPad=level.pads.some(pad=>{
    const x=p.x-pad.x,y=p.y-pad.y;
    return abs(x*pad.c+y*pad.s)<=pad.w && abs(y*pad.c-x*pad.s)<=pad.d;
  });
  p.rush=onPad && !p.onPad && p.grounded ? RUSH_TIME : max(0,p.rush-dt);
  if(!onPad||p.grounded)p.onPad=onPad;
  const speed=input.focus?1.85:(input.run?RUN_SPEED:WALK_SPEED)*(1+.46*ease(p.rush/.46));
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
  const desired=input.draw?p.yaw:magnitude>.05?atan2(desiredX,desiredY):p.heading;
  const delta=Math.atan2(sin(desired-p.heading),cos(desired-p.heading));
  const swivel=clamp(delta*(1-Math.exp(-dt*(input.draw?22:15))),-dt*12,dt*12);
  p.heading+=swivel;
  p.turn+=(clamp(swivel/dt,-5,5)-p.turn)*(1-Math.exp(-dt*12));
  // Filter the stride direction as well as speed so a wall contact doesn't flip a boot mid-step.
  const weight=1-Math.exp(-dt*14);
  p.stepX+=(p.vx-p.stepX)*weight;
  p.stepY+=(p.vy-p.stepY)*weight;
  p.speed=hypot(p.stepX,p.stepY);
  if(p.grounded)p.stride+=distance/gait(p.speed,0).length;
  const h=elevation(level,p.x,p.y);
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

// Distance to the first piece of solid scenery along a view or light ray.
export function trace(level,o,d,length,margin=.035,ignore=null) {
  let limit=length;
  for (const b of level.blocks) {
    if(b===ignore)continue;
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
    if (exit>=enter)limit=enter;
  }
  for (let t=.13;t<limit;t+=.18) {
    if (o[2]+t*d[2] < elevation(level,o[0]+t*d[0],o[1]+t*d[1])+margin) return t;
  }
  return limit;
}

export function viewpoint(level,p) {
  const s=sin(p.yaw),c=cos(p.yaw),vert=sin(p.pitch);
  const dir=[s*cos(p.pitch),c*cos(p.pitch),vert];
  const lift=ease(p.draw),zoom=ease(p.focus)*lift;
  const driving=p.car>=0;
  const side=driving?0:.61+.12*lift+.046*zoom;
  const range=driving?6.65+.049*p.speed:(p.zone==='sky'?3.49-.38*lift:4.35-.64*lift)-1.43*zoom;
  const focus=[p.x,p.y,p.viewZ+(driving?1.65:1.8-.06*lift)];
  const arm=[-dir[0]*range+c*side,-dir[1]*range-s*side,-dir[2]*range];
  const len=hypot(...arm);
  const dist=max(.12,trace(level,focus,arm.map(v=>v/len),len,.136,level.cars?.[p.car])-.032);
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

export const flying=(world,id)=>world.flights[id]>=0 && world.time-world.flights[id]<BIRD_FLIGHT;

export function target(world,p,touch=false) {
  const level=areaFor(world.level,p);
  const {eye,dir}=viewpoint(level,p);
  let distance=trace(level,eye,dir,45);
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
    const c=[p.x,p.y,p.z+1.49],diff=[x-c[0],y-c[1],z-c[2]];
    const len=hypot(...diff);
    if (len>.01 && trace(level,c,diff.map(v=>v/len),len)<len-.02)return;
    if(direct) {
      distance=along;
      picked={kind,id,end:[x,y,z]};
    } else {
      bestOffset=error/(along*along);
      nearby={kind,id,end:[x,y,z]};
    }
  }
  if (p.zone==='park') {
    for(const b of world.bots)if(!b.tagged)consider('bot',b.id,b.x,b.y,b.z,.43);
    for(const b of level.pigeons)if(!flying(world,b.id))consider('bird',b.id,b.x,b.y,b.z+.158,.196);
  } else if(world.mode==='versus') {
    for (const q of world.players) {
      if(q===p || q.away || q.zone!=='sky'||world.time<q.shieldUntil)continue;
      for(const h of [.46,1.02,1.49])consider('player',q.id,q.x,q.y,q.z+h,.32);
    }
  }
  return picked??nearby??{kind:'miss',id:null,end:eye.map((v,i)=>v+dir[i]*distance)};
}

function parkedCar([x,y,yaw]) {
  return {...orient([x,y,.95,2.22,-yaw,1.54,0]),yaw,z:0,tilt:0,speed:0,steer:0,travel:0};
}

// Cars are also the moving collision boxes used by walking, the camera and light tags.
export function alignCar(car) {
  car.c=cos(car.yaw);car.s=-sin(car.yaw);
  const slope=car.d*abs(sin(car.tilt));
  car.bottom=car.z-slope;
  car.top=car.z+1.54+slope;
}

function clearDoor(level,car,x,y,z) {
  const delta=[x-car.x,y-car.y,z-car.z],length=hypot(...delta);
  return length>.01 && trace(level,[car.x,car.y,car.z+1],delta.map(v=>v/length),length,.08,car)===length;
}

export function carAt(world,p) {
  if(p.zone!=='park'||!p.grounded||p.car>=0)return -1;
  let best=-1,range=Infinity;
  for(const [id,car] of world.cars.entries()) {
    if(abs(car.z-p.z)>.85||!overlapsCircle(car,p.x,p.y,1.45)||world.players.some(q=>q.car===id))continue;
    const distance=hypot(p.x-car.x,p.y-car.y);
    if(distance<range && clearDoor(world.level,car,p.x,p.y,p.z)) {
      best=id;range=distance;
    }
  }
  return best;
}

function pedestrianAt(world,x,y,except) {
  return world.players.some(q=>q!==except && q.zone==='park' && q.car<0 && hypot(q.x-x,q.y-y)<2*radius);
}

function exitCar(world,p) {
  const car=world.cars[p.car],level=world.level;
  for(const [across,along] of [[-1.55,0],[1.55,0],[-1.55,-1.3],[1.55,-1.3],[0,-2.85],[0,2.85]]) {
    const x=car.x+across*car.c-along*car.s,y=car.y+across*car.s+along*car.c;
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

function onRoad(streets,x,y) {
  return streets.some(r=>abs((x-r.x)*r.c+(y-r.y)*r.s)<=r.w+r.d &&
    abs((y-r.y)*r.c-(x-r.x)*r.s)<=r.d);
}

function canDrive(world,car,next) {
  const level=world.level;
  const {x,y,c,s,w,d}=next;
  let front=0,rear=0;
  for(const end of [-1,1]) {
    for(const side of [-1,1]) {
      if(!onRoad(level.streets,x+side*w*c-end*d*s,y+side*w*s+end*d*c))return false;
    }
    // Sample both tires on each axle to climb the banks, but not their vertical sides.
    const ax=x-end*1.36*s,ay=y+end*1.36*c;
    const a=elevation(level,ax+.8*c,ay+.8*s),b=elevation(level,ax-.8*c,ay-.8*s);
    if(abs(a-b)>.34)return false;
    if(end>0)front=(a+b)/2;else rear=(a+b)/2;
  }
  next.z=(front+rear)/2;
  if(abs(next.z-car.z)>.16)return false;
  next.tilt=atan2(front-rear,2.72);
  alignCar(next);
  return !level.blocks.some(o=>o!==car && next.top>=o.bottom && next.bottom<=o.top && overlapsBox(next,o))
    && !world.players.some(q=>q.zone==='park' && q.car<0 && overlapsCircle(next,q.x,q.y,radius));
}

function drive(world,p,input,dt) {
  const car=world.cars[p.car];
  const goal=input.brake?0:input.forward*(input.forward<0?6:16);
  const rate=input.brake?28:!goal?6.8:goal*car.speed<0?18:10.5;
  car.speed+=clamp(goal-car.speed,-rate*dt,rate*dt);
  car.steer+=(input.right-car.steer)*(1-Math.exp(-dt*10));
  if(car.speed) {
    const distance=car.speed*dt;
    const yaw=car.yaw+car.steer*clamp(car.speed*.31,-2.28,2.28)*dt;
    const next={...car,yaw,c:cos(yaw),s:-sin(yaw),travel:car.travel+distance};
    next.x-=next.s*distance;next.y+=next.c*distance;
    if(canDrive(world,car,next))Object.assign(car,next);
    else car.speed=0;
  }
  p.x=car.x;p.y=car.y;p.z=car.z;
  p.viewZ+=(p.z-p.viewZ)*(1-Math.exp(-dt*12));
  p.yaw=p.heading=car.yaw;p.speed=abs(car.speed);
}

export function createWorld(level,mode='coop') {
  const cars=level.parking.map(parkedCar);
  // Never append moving obstacles to the level shared by all rooms.
  const map={...level,cars,blocks:level.blocks.concat(cars)};
  return {level:map,mode,cars,players:[],bots:[],flights:[],time:0,round:0,done:false,winner:null};
}

export function addPlayer(world,id,name) {
  const slot=world.level.starts.findIndex((_,i)=>!world.players.some(p=>p.slot===i));
  if (slot<0)throw new Error('The room is full.');
  const p=player(world,id,name,slot);
  world.players.push(p);
  if (!world.round) restart(world);
  return p;
}

export function restart(world) {
  world.cars.forEach((c,i)=>Object.assign(c,parkedCar(world.level.parking[i])));
  world.bots=world.mode==='coop'?slots.map((_,id)=>({id,tagged:false})):[];
  world.flights=world.level.pigeons.map(()=>-1);
  world.time=0; world.done=false; world.winner=null;world.round++;
  for (const p of world.players) Object.assign(p,player(world,p.id,p.name,p.slot));
  animateDrones(world);
}

export function tick(world,inputs,dt=STEP) {
  const events=[];
  if (world.done)return events;
  world.time+=dt;
  animateDrones(world);
  for (const p of world.players) {
    const input=inputs.get(p.id);
    if (!input)continue;
    if(input.use)interact(world,p,input,events);
    if(p.car>=0)drive(world,p,input,dt);
    else move(areaFor(world.level,p),p,input,dt);
    input.jump=input.use=false;
  }
  for (const p of world.players) {
    const input=inputs.get(p.id);
    if (!input||p.car>=0||world.mode==='explore')continue;
    if (!input.draw) input.tap=false;
    if (p.draw<1 || p.cooldown>0 || !(input.tap||input.fire))continue;
    input.tap=false;
    p.cooldown=PULSE_INTERVAL;
    const hit=target(world,p,input.touch);
    events.push({type:'pulse',round:world.round,player:p.id,zone:p.zone,kind:hit.kind,
      hit:hit.id,end:hit.end,time:world.time});
    if (hit.kind==='bird') {
      world.flights[hit.id]=world.time;
    } else if (hit.kind==='player') {
      const other=world.players.find(q=>q.id===hit.id);
      other.shieldUntil=world.time+1.75;
      if(++p.tags===VERSUS_GOAL) {
        world.done=true;world.winner={id:p.id,name:p.name,slot:p.slot};
      }
    } else if (hit.kind==='bot') {
      world.bots[hit.id].tagged=true;
      p.tags++;
      world.done=world.bots.filter(b=>b.tagged).length>=TARGET_COUNT;
    }
    if(world.done)break;
  }
  return events;
}

export function snapshot({players,cars,bots,flights,time,done,round,mode,winner}) {
  const poses=cars.map(({x,y,z,yaw,tilt,speed,steer,travel})=>({x,y,z,yaw,tilt,speed,steer,travel}));
  return {type:'state',players,cars:poses,bots,flights,time,done,round,mode,winner,host:players[0]?.id};
}
