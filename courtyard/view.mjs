import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {areaFor,available,BLASTERS,bodyZ,BOOM_RADIUS,CHARACTERS,COLORS,clamp,ease,elevation,ITEM_COLORS,markerVisible,
  missilePoint,muzzle,RUN_SPEED,RUSH_TIME,SHELL,steerAngle,TRAP_RADIUS,vehicleArmour,viewpoint,WALK_SPEED,wrapAngle} from './world.mjs';
import {accent,bindMotion,pigeonPose} from './motion.mjs';
import {specialists} from './specialists.mjs';
import {detectGraphics,fallingLeaves,fine,glassPlanes,hdrSky,METALS,Mirrors,motes,patch,Post,SURFACES,surfaceMaps} from './graphics.mjs';

const vec=(x,y,z)=>new T.Vector3(x,z,-y);
const Z=new T.Vector3(0,0,1);
const {sin,cos,PI}=Math;
const loader=new GLTFLoader();
const leaves=new Set(['shrub','tuft','foliage','jacaranda','palm']);
const partitioned=new Set(['paint','lime','bark','foliage','jacaranda']);

async function packed(id) {
  const node=document.getElementById(id);
  const base64=node.textContent.trim();
  const raw=Uint8Array.fromBase64?Uint8Array.fromBase64(base64):Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
  node.remove();
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

function mesh(parent,geometry,material,pos) {
  const o=new T.Mesh(geometry,material);
  if (pos)o.position.set(...pos);
  parent.add(o);
  return o;
}

function placePark(scene,gltf) {
  const groups=new Map();
  const park=new T.Group(),sky=new T.Group(),flock=[],vehicles=[],canopies=[],looks=[];
  scene.add(park,sky);
  gltf.updateMatrixWorld(true);
  gltf.traverse(o=>{
    if (Number.isInteger(o.userData.birdIndex))flock[o.userData.birdIndex]=o;
    if (Number.isInteger(o.userData.carIndex))vehicles[o.userData.carIndex]=o;
    if(!o.isMesh||o.userData.piece)return;
    const zone=o.userData.zone==='sky'?sky:park;
    const name=o.material.name.split('|').pop().trim();
    const kind=!o.material.map && name!=='beacon' && name!=='glazing' && !METALS.has(name)?'paint':name;
    const key=(zone===sky?'sky/':'park/')+kind;
    if (!groups.has(key))groups.set(key,{cells:new Map(),mat:o.material,zone,kind});
    const g=o.geometry;
    g.applyMatrix4(o.matrixWorld);
    // Keep large cross-map surfaces out of local batches so streets behind us can be culled.
    const {center,radius}=g.boundingSphere;
    if(zone===park&&(kind==='foliage'||kind==='jacaranda'))canopies.push({center:center.clone(),radius});
    const cell=zone===park&&partitioned.has(kind)&&radius<24?
      `${Math.floor(center.x/28)}:${Math.floor(center.z/28)}`:'global';
    const {cells}=groups.get(key);
    if(!cells.has(cell))cells.set(cell,[]);
    cells.get(cell).push(g);
  });
  for (const {cells,mat,zone,kind} of groups.values()) {
    const plant=leaves.has(kind);
    const map=mat.map;
    if(map) {
      map.anisotropy=plant?2:4;
      map.colorSpace=T.SRGBColorSpace;
    }
    const surface=patch(new T.MeshLambertMaterial({
      map,vertexColors:true,side:T.DoubleSide,
      alphaTest:plant?.405:0,transparent:false,depthWrite:true,
      color:kind==='lawn'?0xd3edcb:0xffffff,
      emissive:kind==='beacon'?0x61ebc8:plant?0x060904:0x000000,
      emissiveMap:plant?map:null
    }),kind);
    const look={kind,low:surface,high:null,batches:[]};
    looks.push(look);
    for(const list of cells.values()) {
      const geom=list.length===1?list[0]:mergeGeometries(list,false);
      if(!geom)throw new Error(`Could not batch ${kind}.`);
      const batch=mesh(zone,geom,surface);
      batch.name=kind;
      batch.castShadow=kind!=='tuft'&&kind!=='lawn'&&kind!=='aggregate';
      batch.receiveShadow=kind!=='glazing';
      look.batches.push(batch);
      if(list.length>1)list.forEach(g=>g.dispose());
    }
    mat.dispose();
  }
  const plumage=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
  const props=[],plumed={low:plumage,high:new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.86})};
  const birds=flock.map(root=>{
    park.add(root);
    const pieces={};
    for(const o of root.children) {
      pieces[o.userData.piece]=o;
      o.material=plumage;
      o.receiveShadow=true;
      props.push({part:o,...plumed});
    }
    return {root,shadow:blob(park,.38),...pieces};
  });
  const finish={vertexColors:true,side:T.DoubleSide,envMap:scene.background,combine:T.MixOperation};
  const enamel=new T.MeshPhongMaterial({...finish,specular:0x545454,shininess:58,reflectivity:.075});
  const glass=new T.MeshPhongMaterial({...finish,specular:0x475665,shininess:96,reflectivity:.24});
  const tint=new T.MeshPhongMaterial({...finish,specular:0x526576,shininess:75,reflectivity:.28,
    transparent:true,opacity:.56,depthWrite:false,forceSinglePass:true});
  const wheels=new T.MeshPhongMaterial({vertexColors:true,side:T.DoubleSide,shininess:21});
  const coated={vertexColors:true,side:T.DoubleSide};
  const upgrade=new Map([
    [enamel,new T.MeshPhysicalMaterial({...coated,roughness:.42,clearcoat:1,clearcoatRoughness:.07})],
    [glass,new T.MeshPhysicalMaterial({...coated,roughness:.05,reflectivity:.8})],
    [tint,new T.MeshPhysicalMaterial({...coated,roughness:.05,reflectivity:.8,
      transparent:true,opacity:.56,depthWrite:false,forceSinglePass:true})],
    [wheels,new T.MeshStandardMaterial({...coated,roughness:.78})]]);
  const haze=new T.MeshBasicMaterial({color:0xd9d5cd,transparent:true,opacity:.3,depthWrite:false});
  const puffs=[],skid=new T.InstancedMesh(orb,haze,72),puffMatrix=new T.Matrix4();
  skid.frustumCulled=false;skid.count=0;
  park.add(skid);
  let clock=0;
  const cars=vehicles.map(root=>{
    const tires=[],radius={},pivots={},tail=new T.MeshBasicMaterial({vertexColors:true});
    // Springs: the coachwork, turret and gun lean on the wheels, which stay planted.
    const sprung=new T.Group();
    root.add(sprung);
    for(const part of [...root.children]) {
      const name=part.userData.piece;
      if(!name)continue;
      if(name==='tail')part.material=tail;
      else if(name==='glass')part.material=part.material.name.endsWith('tinted glass')?tint:glass;
      else if(name==='body'||name==='turret'||name==='gun')part.material=part.material.name.endsWith('coachwork')?enamel:wheels;
      else {
        part.geometry.computeBoundingBox();
        const {min,max}=part.geometry.boundingBox;
        radius[name]=Math.max(radius[name]??0,(max.y-min.y)/2);
        tires.push({part,name,front:name.startsWith('front'),side:name.startsWith('left')?1:name.startsWith('right')?-1:0});
        part.material=wheels;
      }
      part.receiveShadow=true;
      if(upgrade.has(part.material))props.push({part,low:part.material,high:upgrade.get(part.material)});
      if(name==='turret'||name==='gun') {
        if(!pivots[name]) {
          pivots[name]=new T.Group();
          pivots[name].position.copy(part.position);
          sprung.add(pivots[name]);
        }
        pivots[name].attach(part);
      } else if(!tires.some(t=>t.part===part))sprung.attach(part);
    }
    const {turret,gun}=pivots;
    if(turret&&gun)turret.attach(gun);
    park.add(root);
    const shade=blob(root,3.15);
    shade.scale.y=6.1;shade.position.y=.025;shade.material.opacity=.93;
    const smoke=new T.Group();
    const soot=new T.MeshBasicMaterial({color:0x363536,transparent:true,opacity:.46,depthWrite:false});
    for(let i=0;i<3;i++)mesh(smoke,orb,soot);
    root.add(smoke);
    return {root,sprung,tires,radius,tail,smoke,shade,turret,gun,rest:gun?.position.clone(),
      fitted:false,last:null,pitch:0,roll:0,twist:0,brake:.42,elevation:0,kick:9,puff:0};
  });
  function emitPuff(x,y,z) {
    puffs.push({x,y,z,born:clock,spin:Math.random()*6});
    if(puffs.length>skid.instanceMatrix.count)puffs.shift();
  }
  function placeCars(world,dt=1/60) {
    if(!park.visible)return;
    const step=clamp(dt,1e-3,.1),settle=1-Math.exp(-step*7);
    clock+=step;
    for(const [id,car] of world.cars.entries()) {
      const rig=cars[id],{root,sprung,tires,radius,tail,smoke,turret,gun}=rig;
      const {model}=car,tank=model.kind==='tank',length=model.length??4.44;
      if(!rig.fitted) {
        rig.fitted=true;
        rig.shade.scale.set(3.15*(model.width??1.9)/1.9,6.1*length/4.44,1);
        smoke.scale.setScalar(length/4.44);
      }
      root.visible=car.hp>0;
      if(!root.visible){rig.last=null;continue;}
      const last=rig.last??{speed:car.speed,yaw:car.yaw},turn=wrapAngle(car.yaw-last.yaw);
      const accel=clamp((car.speed-last.speed)/step,-30,30),yawRate=turn/step;
      rig.last={speed:car.speed,yaw:car.yaw};
      rig.twist+=turn*model.front[0];
      // Squat under power, dive under braking and roll out of the corner; a tank barely moves on its torsion bars.
      const stiff=tank?.45:1;
      rig.pitch+=(clamp(accel*.0042,-.055,.045)*stiff-rig.pitch)*settle;
      rig.roll+=(clamp(car.speed*yawRate*.0052,-.065,.065)*stiff-rig.roll)*settle;
      sprung.rotation.set(rig.pitch,0,rig.roll);
      smoke.visible=car.hp<=vehicleArmour(model)/2;
      if(smoke.visible)smoke.children.forEach((puff,j)=>{
        const t=(world.time*1.12+j/3)%1;
        puff.position.set(.26*t,.84+t*.86,-1.45+t*.38);
        puff.scale.setScalar(.19*sin(t*PI));
      });
      root.position.set(car.x,car.z+.008,-car.y);
      root.rotation.set(car.tilt,-car.yaw,car.bank,'YXZ');
      const lock=steerAngle(car);
      for(const {part,name,front,side} of tires)
        part.rotation.set(-(car.travel+side*rig.twist)/radius[name],front?-lock:0,0,'YXZ');
      const driver=world.players.find(p=>p.car===id);
      if(turret) {
        turret.rotation.y=-car.turret;
        rig.elevation+=((driver?muzzle(car,driver.pitch).elevation:0)-rig.elevation)*(1-Math.exp(-step*6));
        rig.kick+=step;
        if(gun) {
          gun.rotation.x=rig.elevation;
          gun.position.copy(rig.rest);
          gun.position.z+=rig.kick<1.5?.55*Math.exp(-rig.kick*5):0;
        }
      }
      const forward=Math.sign(car.speed),braking=!!driver&&(Math.abs(car.speed)<.3||accel*forward<-4);
      rig.brake+=((braking?2.4:driver?1:.42)-rig.brake)*Math.min(1,step*14);
      tail.color.setScalar(rig.brake);
      // Tyre smoke from the rear wheels in a handbrake slide or a hard stop.
      const drift=wrapAngle(car.yaw-car.course);
      if(!tank && Math.abs(car.speed)>3 && (Math.abs(drift)>.16||accel*forward<-20)) {
        rig.puff+=step*26;
        const fx=sin(car.yaw),fy=cos(car.yaw),[track,axle]=model.rear;
        while(rig.puff>=1) {
          rig.puff--;
          for(const s of [-1,1])emitPuff(car.x+fx*axle+fy*s*track,car.y+fy*axle-fx*s*track,car.z+.18);
        }
      } else rig.puff=0;
    }
    while(puffs.length && clock-puffs[0].born>1.3)puffs.shift();
    skid.count=puffs.length;
    puffs.forEach((p,i)=>{
      const age=clock-p.born,size=(.22+.95*age)*(1-ease((age-.75)/.55));
      puffMatrix.makeScale(size,size*.8,size);
      puffMatrix.setPosition(p.x+.3*sin(p.spin)*age,p.z+.45*age,-p.y-.3*cos(p.spin)*age);
      skid.setMatrixAt(i,puffMatrix);
    });
    skid.instanceMatrix.needsUpdate=true;
  }
  function recoil(id) {
    if(cars[id])cars[id].kick=0;
  }
  let location='';
  function select(zone) {
    if (location===zone)return false;
    location=zone;
    park.visible=zone==='park';
    sky.visible=!park.visible;
    return true;
  }
  function fly(world) {
    if(!park.visible)return;
    for(const b of world.level.pigeons) {
      const {root,shadow,head,body,feet,left,right}=birds[b.id];
      const pose=pigeonPose(b,world.time,world.flights[b.id],world.level.scale);
      const {open,wing}=pose;
      root.position.set(pose.x,pose.z,-pose.y);
      root.rotation.set(pose.pitch,PI-pose.yaw,pose.bank,'YXZ');
      head.rotation.x=pose.head*.98+.49*open;
      head.position.y=.172-pose.head*.084;
      head.position.z=.042+pose.head*.047+.058*open;
      body.rotation.x=.21*pose.head-.176*open;
      feet.rotation.x=1.12*open;
      left.rotation.set(0,1.38*(1-open),wing,'YXZ');
      right.rotation.set(0,-1.38*(1-open),-wing,'YXZ');
      left.scale.set(.65+.35*open,1,.48+.52*open);
      right.scale.copy(left.scale);
      groundShadow(shadow,world.level,pose.x,pose.y);
      shadow.material.opacity=.69-.52*open;
    }
  }
  function refine(high) {
    for(const p of props)p.part.material=high?p.high:p.low;
  }
  return {select,fly,placeCars,recoil,refine,looks,canopies};
}

function markerTexture() {
  const cvs=document.createElement('canvas');cvs.width=cvs.height=128;
  const ctx=cvs.getContext('2d');
  const ramp=ctx.createRadialGradient(64,64,1,64,64,64);
  ramp.addColorStop(0,'rgba(25,15,7,.88)');
  ramp.addColorStop(.47,'rgba(26,20,15,.48)');
  ramp.addColorStop(1,'rgba(27,24,20,0)');
  ctx.fillStyle=ramp;ctx.fillRect(0,0,128,128);
  return new T.CanvasTexture(cvs);
}

let shadeMap;
const shadowPlane=new T.PlaneGeometry(1,1);
function blob(scene,scale) {
  const m=new T.MeshBasicMaterial({map:shadeMap,transparent:true,opacity:.61,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-1});
  const o=mesh(scene,shadowPlane,m);
  o.scale.set(scale,scale*1.26,1);
  o.rotation.x=-PI/2;
  return o;
}

function groundShadow(mesh,level,x,y) {
  const h=elevation(level,x,y), r=.12;
  const nx=elevation(level,x-r,y)-elevation(level,x+r,y);
  const nz=elevation(level,x,y+r)-elevation(level,x,y-r);
  mesh.position.set(x,h+.022,-y);
  mesh.quaternion.setFromUnitVectors(Z,new T.Vector3(nx,r*2,nz).normalize());
}

const standard=color=>new T.MeshStandardMaterial({color,roughness:.48,metalness:.17});
const glow=color=>new T.MeshBasicMaterial({color});
const ivory=standard(0xe7dfcb), orange=standard(0xf78424), rubber=standard(0x192632);
const black=standard(0x0c1620),light=glow(0x78fff7),gold=glow(0xffba38);
const danger=glow(0xff4936);
const orb=new T.SphereGeometry(1,18,12);
const ring=new T.TorusGeometry(1,.115,7,28);
const cube=new T.BoxGeometry();
const circle=new T.RingGeometry(.75,1,34);
const particle=new T.OctahedronGeometry(.045);

export function scopeProgress(p) {
  return p.blaster==='sniper' && p.car<0 && !p.respawnAt ? ease(p.focus)*ease(p.draw) : 0;
}

function piece(parent,geometry,m,at,scale) {
  const o=mesh(parent,geometry,m,at);
  o.scale.set(...scale);
  return o;
}

function tagger(group,slot) {
  const mount=new T.Group(),device=new T.Group();
  const models={pulse:device};
  for(const kind of Object.keys(BLASTERS))if(kind!=='pulse')models[kind]=gear[kind].clone();
  mount.add(...Object.values(models));
  group.add(mount);
  const energy=glow(COLORS[slot]);
  const coils=[];
  piece(device,orb,orange,[0,0,.034],[.073,.067,.133]);
  piece(device,orb,rubber,[0,-.055,-.019],[.039,.087,.047]);
  piece(device,orb,ivory,[0,.027,.053],[.072,.046,.093]);
  for(let i=0;i<3;i++){
    const r=[.085,.067,.047][i];
    coils.push(piece(device,ring,i===1?ivory:energy,[0,.013,.098+i*.067],[r,r,r]));
  }
  const core=piece(device,orb,energy,[0,.012,.19],[.04,.04,.061]);
  function animate(kick,kind) {
    for(const key in models)models[key].visible=key===kind;
    if(kind!=='pulse') {
      models[kind].position.z=-(specialists[kind]?.078:.04)*kick;
      return;
    }
    core.scale.set(.04+.022*kick,.04+.022*kick,.061+.056*kick);
    for (let i=0;i<3;i++)coils[i].position.z=.098+.067*i+.017*(i-1)*kick;
  }
  return {device:mount,animate,energy};
}

// Each model shares two batches between the floating pickup and all player hands.
function gearModels() {
  const volt=new T.Group(),nova=new T.Group(),health=new T.Group(),trap=new T.Group();
  const cyan=glow(ITEM_COLORS.volt),amber=glow(ITEM_COLORS.nova);
  const mint=glow(ITEM_COLORS.health),pink=glow(ITEM_COLORS.trap);
  piece(volt,cube,rubber,[0,.012,-.153],[.082,.094,.32]);
  piece(volt,cube,black,[0,-.016,-.303],[.091,.172,.057]);
  piece(volt,cube,ivory,[0,.036,.101],[.112,.122,.36]);
  piece(volt,cube,rubber,[0,.099,.089],[.071,.034,.32]);
  piece(volt,cube,rubber,[0,-.068,.014],[.068,.154,.066]).rotation.x=.18;
  piece(volt,cube,black,[0,-.062,.157],[.073,.157,.079]).rotation.x=-.24;
  piece(volt,cube,cyan,[0,.04,.14],[.117,.029,.238]);
  piece(volt,cube,black,[0,.029,.375],[.08,.085,.245]);
  for(const z of [.288,.33,.372,.49])piece(volt,ring,cyan,[0,.03,z],[.057,.057,.095]);
  piece(volt,cube,cyan,[0,.123,.028],[.04,.018,.077]);

  piece(nova,orb,rubber,[0,.008,.126],[.146,.122,.248]);
  piece(nova,cube,rubber,[0,-.065,0],[.075,.155,.085]);
  piece(nova,orb,ivory,[0,.036,.12],[.153,.114,.14]);
  for(const z of [.087,.225,.326])
    piece(nova,ring,amber,[0,.016,z],[.16,.16,.18]);
  piece(nova,orb,amber,[0,.016,.32],[.102,.102,.11]);
  piece(nova,cube,black,[0,.139,.094],[.09,.039,.116]);

  piece(health,cube,rubber,[0,0,0],[.49,.374,.231]);
  piece(health,cube,ivory,[0,.023,0],[.458,.241,.253]);
  piece(health,cube,black,[0,.228,0],[.206,.083,.074]);
  piece(health,cube,mint,[0,.026,0],[.256,.074,.27]);
  piece(health,cube,mint,[0,.026,0],[.074,.251,.27]);
  piece(health,cube,mint,[0,-.155,0],[.49,.027,.242]);
  const ammo=new T.Group(),yellow=glow(ITEM_COLORS.ammo);
  piece(ammo,cube,black,[0,0,0],[.46,.288,.247]);
  for(const s of [-1,1])piece(ammo,cube,yellow,[0,s*.13,0],[.49,.056,.255]);
  for(const x of [-.11,0,.11])
    piece(ammo,cube,yellow,[x,0,0],[.052,.135,.262]).rotation.z=-.23;
  piece(trap,cube,rubber,[0,-.1,0],[.34,.108,.34]).rotation.y=PI/4;
  piece(trap,cube,pink,[0,-.082,0],[.35,.019,.35]).rotation.y=PI/4;
  piece(trap,cube,pink,[0,.149,0],[.192,.192,.192]).rotation.set(PI/4,0,PI/4);
  piece(trap,ring,pink,[0,.014,0],[.143,.143,.12]).rotation.x=PI/2;
  const boom=new T.Group(),cloth=standard(0xfffcf3),cord=glow(0xff693b);
  piece(boom,orb,cloth,[0,-.04,0],[.153,.157,.126]);
  for(const side of [-1,1]) {
    piece(boom,orb,cloth,[.074*side,-.133,0],[.091,.065,.114]);
    piece(boom,orb,cloth,[.034*side,.129,0],[.054,.077,.066]).rotation.z=-.51*side;
    piece(boom,cube,cord,[0,-.041,side*.122],[.105,.106,.016]).rotation.z=PI/4;
    piece(boom,cube,cloth,[0,-.041,side*.134],[.024,.068,.012]).rotation.z=-.28;
  }
  piece(boom,ring,cord,[0,.085,0],[.078,.07,.14]).rotation.x=PI/2;
  return {sniper:specialists.sniper,bazooka:specialists.bazooka,
    volt:batchModel(volt),nova:batchModel(nova),health:batchModel(health),
    ammo:batchModel(ammo),trap:batchModel(trap),boom:batchModel(boom)};
}

function supplies(scene,level) {
  const glows=Object.fromEntries(Object.entries(ITEM_COLORS).map(([key,color])=>[key,glow(color)]));
  const marker=new T.RingGeometry(.95,1,48);
  const pickups=level.items.map(item=>{
    const {kind,x,y}=item;
    const body=gear[kind].clone();
    body.position.copy(vec(x,y,item.z+.77));
    body.scale.setScalar(specialists[kind]?1.08:kind==='volt'?1.35:1.52);
    const halo=mesh(scene,specialists[kind]?marker:circle,glows[kind]);
    groundShadow(halo,areaFor(level,item),x,y);
    halo.scale.setScalar(.57);
    scene.add(body);
    return {body,halo};
  });
  const pads=[],bags=[];
  const outline=new T.RingGeometry(.965,1,48);
  return (world,me,home,reduced)=>{
    for(const item of level.items) {
      const {body,halo}=pickups[item.id];
      const dx=me.x-item.x,dy=me.y-item.y;
      body.visible=halo.visible=!home && me.zone===item.zone && dx*dx+dy*dy<36*36 &&
        dx*sin(me.yaw)+dy*cos(me.yaw)<1 && available(world,item);
      if(!body.visible)continue;
      const t=world.time*1.84+item.id;
      const angle=Math.atan2(dx,-dy)+(BLASTERS[item.kind]?PI/2:0);
      body.rotation.y=angle+(reduced?0:.3*sin(t));
      body.position.y=item.z+.77+(reduced?0:.068*sin(t));
    }
    pads.forEach(({root})=>{root.visible=false;});
    world.traps.forEach((trap,i)=>{
      if(trap.zone!==me.zone)return;
      if(!pads[i]) {
        const root=new T.Group();
        const marker=gear.trap.clone();
        marker.rotation.x=PI/2;
        marker.position.z=.16;
        root.add(marker);
        const halo=piece(root,circle,glows.trap,[0,0,0],[TRAP_RADIUS,TRAP_RADIUS,1]);
        scene.add(root);pads[i]={root,halo};
      }
      const {root,halo}=pads[i];
      root.visible=true;
      groundShadow(root,areaFor(level,trap),trap.x,trap.y);
      halo.material=trap.owner===me.id?glows.health:glows.trap;
    });
    bags.forEach(({body,halo})=>{body.visible=halo.visible=false;});
    world.booms.forEach((bag,i)=>{
      if(bag.zone!==me.zone)return;
      if(!bags[i]) {
        const body=gear.boom.clone();
        scene.add(body);
        bags[i]={body,halo:mesh(scene,outline,danger)};
      }
      const {body,halo}=bags[i],age=world.time-bag.start;
      body.visible=true;
      body.position.copy(vec(bag.x,bag.y,bag.z));
      body.rotation.z=bag.landed||reduced?0:age*8;
      body.scale.setScalar(bag.landed?1+.4*ease(1-(bag.burstAt-world.time)/.46):1);
      halo.visible=bag.landed;
      if(halo.visible) {
        groundShadow(halo,areaFor(level,bag),bag.x,bag.y);
        halo.scale.setScalar(BOOM_RADIUS);
      }
    });
  };
}

function missileView(scene) {
  const root=new T.Group(),rocket=specialists.missile.clone();
  root.add(rocket);
  const flame=piece(root,orb,glow(0xffb14f),[0,0,-.39],[.061,.061,.18]);
  const core=piece(root,orb,glow(0xfff7d1),[0,0,-.31],[.068,.068,.09]);
  // A 120 mm round is only visible as its hot tracer streak.
  const tracer=piece(root,orb,glow(0xffd98a),[0,0,-.2],[.07,.07,.75]);
  const haze=new T.MeshBasicMaterial({color:0xa9a599,transparent:true,opacity:.29,depthWrite:false});
  const trail=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),haze,12);
  trail.frustumCulled=false;
  const matrix=new T.Matrix4();
  root.add(trail);
  scene.add(root);
  return {root,update(m,time,reduced) {
    const age=Math.max(0,time-m.start),shell=m.kind==='shell';
    const travel=(shell?SHELL.speed:BLASTERS.bazooka.speed)*age;
    root.visible=travel>(shell?.3:.95);
    if(!root.visible)return;
    rocket.visible=flame.visible=core.visible=!shell;
    tracer.visible=shell;
    root.position.copy(vec(...missilePoint(m,time)));
    root.quaternion.setFromUnitVectors(Z,vec(...m.dir).normalize());
    flame.scale.z=reduced?.15:.2+.05*sin(age*37);
    const length=Math.min(3.8,travel-1.5);
    trail.visible=!shell && !reduced && length>0;
    if(!trail.visible)return;
    for(let i=0;i<trail.count;i++) {
      const t=(i+(age*13)%1)/trail.count;
      const r=(.079+.21*t)*ease(length)*(1-ease((t-.7)/.3));
      matrix.makeScale(r,r,r*1.7);
      matrix.setPosition(.047*sin(i*13)*t,.16*t*t,-.43-t*length);
      trail.setMatrixAt(i,matrix);
    }
    trail.instanceMatrix.needsUpdate=true;
  }};
}

function droneHull() {
  const body=new T.Group();
  piece(body,orb,ivory,[0,0,0],[.308,.286,.266]);
  piece(body,orb,orange,[0,.041,.012],[.319,.258,.276]);
  piece(body,orb,black,[0,.02,.144],[.284,.174,.181]);
  for(const s of [-1,1]) {
    piece(body,orb,light,[.095*s,.041,.303],[.032,.066,.027]);
    piece(body,cube,rubber,[.34*s,-.003,.008],[.208,.059,.096]);
    const wing=piece(body,ring,rubber,[s*.431,.022,0],[.155,.155,.182]);
    wing.rotation.x=PI/2;
    piece(body,orb,gold,[s*.431,.013,0],[.118,.012,.118]);
  }
  piece(body,orb,rubber,[0,-.258,0],[.092,.096,.092]);
  piece(body,orb,light,[0,-.324,0],[.062,.061,.062]);
  piece(body,cube,rubber,[0,.333,0],[.021,.145,.021]);
  piece(body,orb,gold,[0,.42,0],[.05,.05,.05]);
  return batchModel(body);
}

function batchModel(body) {
  const hull=new T.Group();
  body.updateMatrixWorld(true);
  for(const lit of [true,false]) {
    const parts=body.children.filter(o=>!!o.material.isMeshStandardMaterial===lit).map(o=>{
      const g=o.geometry.clone().applyMatrix4(o.matrixWorld);
      const colors=new Float32Array(g.attributes.position.count*3);
      for(let i=0;i<colors.length;i+=3)o.material.color.toArray(colors,i);
      g.setAttribute('color',new T.BufferAttribute(colors,3));
      return g;
    });
    const mat=lit?standard(0xffffff):glow(0xffffff);
    mat.vertexColors=true;
    mesh(hull,mergeGeometries(parts,false),mat);
  }
  return hull;
}

const hull=droneHull(),gear=gearModels();
function drone(scene) {
  const body=hull.clone();scene.add(body);
  const locator=piece(body,ring,gold,[0,.724,0],[.091,.091,.1]);
  const ground=blob(scene,.93);
  return {body,ground,locator};
}

function badge(name,slot) {
  const c=document.createElement('canvas');
  c.width=512;c.height=92;
  const ctx=c.getContext('2d');
  ctx.font='bold 42px Arial';
  const text=`${slot+1}   ${name}`;
  const w=Math.min(500,ctx.measureText(text).width+62);
  ctx.fillStyle='rgba(14,29,31,.94)';
  ctx.beginPath();ctx.roundRect((512-w)/2,7,w,78,17);ctx.fill();
  ctx.fillStyle=COLORS[slot];ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(text,256,48,444);
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;
  const sprite=new T.Sprite(new T.SpriteMaterial({map,depthWrite:false}));
  sprite.scale.set(1.88,.34,1);sprite.position.y=2.19;
  return sprite;
}

function actor(scene,template,p,own) {
  const root=new T.Group();
  const avatar=clone(template);
  root.add(avatar);
  scene.add(root);
  const pose=bindMotion(avatar);
  avatar.traverse(o=>{
    if(o.isSkinnedMesh) {
      // Include the full reach of the rig even when the bind mesh is out of frame.
      o.boundingSphere=new T.Sphere(o.worldToLocal(new T.Vector3(0,1,0)),1.64);
      o.receiveShadow=true;
    }
  });
  const nameplate=own?null:badge(p.name,p.slot);
  if (nameplate)root.add(nameplate);
  const {device,animate,energy}=tagger(root,p.slot);
  const shield=piece(root,ring,energy,[0,.172,0],[.51,.51,.142]);
  shield.rotation.x=-PI/2;
  const shadow=blob(scene,1.04);
  let last=-1;
  function repaint(p,world,firstPerson,distance,viewer) {
    const area=areaFor(world.level,p);
    root.visible=!firstPerson&&!p.respawnAt&&!p.away;
    avatar.visible=shadow.visible=p.car<0&&!p.respawnAt&&!p.away;
    if(p.respawnAt||p.away)return;
    root.position.set(p.x,p.z,-p.y);
    root.rotation.y=PI-p.heading;
    if(nameplate) {
      nameplate.visible=markerVisible(world,viewer,p);
      nameplate.position.y=bodyZ(p,1.95)-p.z+.24;
      const size=Math.min(1,distance/4.25);
      nameplate.scale.set(1.88*size,.34*size,1);
    }
    if(p.car>=0) {
      device.visible=shield.visible=false;
      return;
    }
    const bag=world.booms.find(b=>b.owner===p.id && b.zone===p.zone);
    const {grip,orientation,kick}=pose(p,area,world.time-last,bag?world.time-bag.start:1);
    device.position.copy(grip);
    device.quaternion.copy(orientation);
    device.visible=p.draw>.025;
    device.scale.setScalar(ease(p.draw/.224));
    animate(kick,p.blaster);
    shield.visible=world.time<p.shieldUntil;
    groundShadow(shadow,area,p.x,p.y);
    shadow.scale.y=1.31+ease(p.low-1);
    if(p.low>1)shadow.rotateZ(-p.heading);
    shadow.material.opacity=.61-.32*p.air;
  }
  return {
    root,shadow,repaint,fire(time){last=time;},
    tip:kind=>device.localToWorld(kind==='sniper'?new T.Vector3(0,.081,.98):
      new T.Vector3(0,.024,kind==='volt'?.51:kind==='nova'?.44:.253)),
    dispose(){
      scene.remove(root,shadow);
      shadow.material.dispose();
      energy.dispose();
      if (nameplate) {nameplate.material.map.dispose();nameplate.material.dispose();}
      const skeletons=new Set();
      avatar.traverse(o=>{if(o.isSkinnedMesh)skeletons.add(o.skeleton);});
      for(const skeleton of skeletons)skeleton.dispose();
    }
  };
}

export async function makeView(canvas,map,progress,hosted) {
  const mobile=matchMedia('(pointer:coarse)').matches;
  const renderer=new T.WebGLRenderer({canvas,antialias:!mobile,alpha:false,powerPreference:'high-performance'});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  renderer.shadowMap.needsUpdate=true;
  renderer.outputColorSpace=T.SRGBColorSpace;
  const scene=new T.Scene();
  const camera=new T.PerspectiveCamera(53,1,.04,225);
  const fog=new T.FogExp2(0xd6e2dd,.0096);
  scene.fog=fog;
  const hemi=new T.HemisphereLight(0xf1f6ff,0xdbcdb2,1.88);
  const sun=new T.DirectionalLight(0xffedcd,2.33);
  const centerX=(map.bounds[0]+map.bounds[2])/2;
  sun.position.set(centerX+19.5,78,-10);
  sun.target.position.set(centerX,0,-1);
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{near:1,far:138,left:-92,right:92,top:113,bottom:-113});
  sun.shadow.mapSize.set(2048,2048);
  sun.shadow.normalBias=.031;
  sun.shadow.bias=-.00019;
  scene.add(sun,sun.target,hemi);
  shadeMap=markerTexture();
  progress('Planting the park',.28);
  const sky=new T.TextureLoader().loadAsync('data:image/jpeg;base64,'+document.getElementById('sky').textContent.trim());
  const names=hosted?CHARACTERS:CHARACTERS.slice(0,1);
  const [park,...cast]=await Promise.all(['park',...names].map(async name=>
    loader.parseAsync(await packed(name.toLowerCase()),'')));
  progress('Setting the light',.72);
  const panorama=await sky;
  panorama.colorSpace=T.SRGBColorSpace;
  panorama.mapping=T.EquirectangularReflectionMapping;
  renderer.toneMapping=T.CustomToneMapping;
  const sunward=sun.position.clone().sub(sun.target.position).normalize();
  let quality=detectGraphics(renderer);
  const floatTargets=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float');
  const daylight=floatTargets?hdrSky(renderer,panorama,sunward,quality==='high'?2048:1024):null;
  const capable=!!daylight&&renderer.extensions.has('EXT_color_buffer_float');
  daylight?.paint(40,0);
  scene.background=daylight?.texture??panorama;
  const scenery=placePark(scene,park.scene);
  const drawSupplies=supplies(scene,map);
  const warning=new T.Group();
  scene.add(warning);
  const boundary=new T.RingGeometry(.93,1,48);
  const floor=new T.MeshBasicMaterial({color:0xff4026,transparent:true,opacity:.23,depthWrite:false});
  mesh(warning,new T.CircleGeometry(1,48),floor);
  mesh(warning,boundary,danger,[0,0,.01]);
  const timer=mesh(warning,boundary,danger,[0,0,.014]);
  for(const model of cast)model.scene.traverse(o=>{
    if (!o.isSkinnedMesh)return;
    o.material.roughness=.71;
    o.material.metalness*=.43;
    o.material.side=T.DoubleSide;
  });

  // High graphics swaps in physically based twins, planar glass, post effects and more particles.
  let terrain=null,post=null,environment=null,prepared=false,lastFrame=0,warm=0,slow=16;
  const pcss={value:new T.Vector3(.03,.0045,1.5/2048)};
  const mirrors=new Mirrors(renderer);
  const dust=motes(900);
  const litter=fallingLeaves(160,scenery.canopies.filter(c=>c.radius<14),(x,y)=>elevation(terrain,x,y));
  scene.add(dust,litter);
  function prepareHigh() {
    if(prepared)return;
    prepared=true;
    const derived=new Map();
    for(const look of scenery.looks) {
      const map=look.low.map;
      let maps=null;
      if(map&&SURFACES[look.kind]?.relief) {
        if(!derived.has(map))derived.set(map,surfaceMaps(renderer,map,look.kind));
        maps=derived.get(map);
      }
      look.high=fine(look.kind,look.low,maps,pcss,look.kind==='glazing'?mirrors.uniforms:null);
      if(look.kind==='glazing')for(const batch of look.batches)
        for(const plane of glassPlanes(batch.geometry))mirrors.add(batch,plane);
    }
    if(daylight) {
      // Image lighting uses the sky without the sun disc; the backdrop keeps it.
      daylight.paint(0,1,.6);
      const generator=new T.PMREMGenerator(renderer);
      environment=generator.fromEquirectangular(daylight.texture);
      generator.dispose();
      daylight.paint(40,0);
    }
    post=new Post(renderer);
  }
  function setQuality(next) {
    if(!capable)next='low';
    if(next==='high')prepareHigh();
    else mirrors.update(scene,camera,false);
    quality=next;
    const high=next==='high';
    for(const look of scenery.looks)
      for(const batch of look.batches)batch.material=high?look.high:look.low;
    scenery.refine(high);
    scene.environment=high?environment?.texture??null:null;
    scene.fog=high?null:fog;
    scene.environmentIntensity=.42;
    hemi.intensity=high?.92:1.88;
    dust.geometry.setDrawRange(0,high?900:260);
    litter.count=high?160:50;
    post?.reset();
    warm=0;slow=16;
  }
  setQuality(quality);
  const graphics={auto:true,onChange:null,
    get level(){return quality;},
    get available(){return capable;},
    set(level){graphics.auto=false;setQuality(level);}};
  const pixels=new T.Vector2(),ahead=new T.Vector3();
  let wasHome=null;
  let width=0,height=0,shotTime=-1,stage=null,round=0;
  const actors=new Map(), bots=[], bursts=[],blasts=[],missiles=[],queued=[];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const sparkMatrix=new T.Matrix4();
  function pulse(event,who) {
    queued.push({event,who});
  }
  function launch(event,color,from) {
    const to=vec(...event.end),delta=to.clone().sub(from);
    const m=glow(color);
    m.transparent=true;m.depthWrite=false;m.blending=T.AdditiveBlending;
    const core=glow(0xedfff7);
    core.transparent=true;core.depthWrite=false;
    const ray=mesh(scene,cube,m);
    const streak=mesh(scene,cube,core);
    const length=delta.length();
    const axis=delta.clone().normalize();
    ray.quaternion.setFromUnitVectors(Z,axis);
    streak.quaternion.copy(ray.quaternion);
    const wave=mesh(scene,circle,m);
    wave.position.copy(from);wave.quaternion.copy(ray.quaternion);
    const spark=mesh(scene,orb,core);
    const halo=mesh(scene,circle,m);
    halo.position.copy(to);halo.quaternion.copy(camera.quaternion);
    const count=event.hit===null||reduced.matches?4:16;
    const bits=new T.InstancedMesh(particle,m,count);
    bits.position.copy(to);bits.frustumCulled=false;
    scene.add(bits);
    const directions=Array.from({length:count},()=>new T.Vector3().randomDirection().multiplyScalar(1.88+Math.random()*3.4));
    bursts.push({m,core,ray,streak,halo,spark,wave,bits,directions,from,to,length,axis,t:0,
      duration:clamp(length/178,.045,.102),zone:event.zone});
  }
  const cloudGeometry=new T.IcosahedronGeometry(1,1);
  const waveGeometry=new T.RingGeometry(.91,1,48);
  const ember=new T.Color(0xff651b),ash=new T.Color(0x534e52),flare=new T.Color();
  function blast(event) {
    const material=new T.MeshBasicMaterial({transparent:true,depthWrite:false});
    const cloud=new T.InstancedMesh(cloudGeometry,material,reduced.matches?5:26);
    cloud.frustumCulled=false;
    const rim=new T.MeshBasicMaterial({color:0xffda68,transparent:true,depthWrite:false,side:T.DoubleSide});
    const wave=mesh(scene,waveGeometry,rim);
    wave.rotation.x=-PI/2;
    wave.position.copy(vec(...event.end));
    cloud.position.copy(wave.position);
    const sparks=new T.InstancedMesh(particle,rim,reduced.matches?0:32);
    sparks.position.copy(wave.position);
    sparks.frustumCulled=false;
    scene.add(cloud,sparks);
    blasts.push({cloud,wave,sparks,zone:event.zone,radius:event.radius,t:0});
  }
  function effects(dt,zone) {
    for(let i=blasts.length-1;i>=0;i--) {
      const b=blasts[i],{cloud,wave,sparks,radius,t}=b;
      if(t>=1||b.zone!==zone) {
        scene.remove(cloud,wave,sparks);
        sparks.dispose();cloud.dispose();cloud.material.dispose();wave.material.dispose();
        blasts.splice(i,1);
        continue;
      }
      const spread=1-(1-t)**5;
      wave.scale.setScalar(radius*(reduced.matches?1:spread));
      wave.material.opacity=.94*(1-ease(t/.55));
      cloud.material.opacity=(reduced.matches?.36:.94)*(1-ease((t-.19)/.81));
      for(let j=0;j<cloud.count;j++) {
        const speed=(j%7)/6,a=j*2.4,r=radius*(.055+spread)*(.06+.54*speed);
        const size=radius*(.069+.055*(j%3))*sin(PI*(.12+.88*Math.sqrt(t)))*(1.16-.4*speed);
        const age=t+.17*speed+.067*sin(j*7);
        flare.set(0xfff4b3).lerp(ember,ease(age/.32)).lerp(ash,ease((age-.29)/.34));
        cloud.setColorAt(j,flare);
        sparkMatrix.makeScale(size,size,size);
        sparkMatrix.setPosition(r*cos(a),radius*(.41*spread*(j%4)/3+.48*t*t),r*sin(a));
        cloud.setMatrixAt(j,sparkMatrix);
      }
      cloud.instanceMatrix.needsUpdate=true;
      cloud.instanceColor.needsUpdate=true;
      for(let j=0;j<sparks.count;j++) {
        const a=j*2.4,r=radius*(.12+spread)*(.56+.43*(j%8)/7);
        sparkMatrix.makeScale(1.6,1.6,1.6);
        sparkMatrix.setPosition(r*cos(a),r*(.18+.46*sin(7*a))-radius*t*t,r*sin(a));
        sparks.setMatrixAt(j,sparkMatrix);
      }
      sparks.instanceMatrix.needsUpdate=true;
      b.t+=dt;
    }
    for(let j=bursts.length-1;j>=0;j--) {
      const e=bursts[j],t=e.t;
      if(t>.48||e.zone!==zone) {
        scene.remove(e.halo,e.ray,e.streak,e.spark,e.wave,e.bits);
        e.bits.dispose();
        e.m.dispose();e.core.dispose();bursts.splice(j,1);
        continue;
      }
      const head=e.length*clamp(.24+.85*t/e.duration,0,1);
      const tail=e.length*ease((t-.03)/(e.duration+.031));
      const ext=Math.max(.001,head-tail);
      e.ray.visible=e.streak.visible=ext>.002;
      e.ray.position.copy(e.from).addScaledVector(e.axis,(head+tail)/2);
      e.streak.position.copy(e.ray.position);
      e.ray.scale.set(.056,.056,ext);e.streak.scale.set(.015,.015,ext);
      e.spark.position.copy(e.from).addScaledVector(e.axis,head);
      e.spark.scale.setScalar(.048+.054*(1-ease(t/.072)));
      e.core.opacity=1-ease((t-e.duration)/.062);
      e.wave.scale.setScalar(.042+.153*ease(t/.116));
      e.wave.visible=t<.093;
      e.wave.position.copy(e.from).addScaledVector(e.axis,t*1.06);
      const impact=Math.max(0,t-e.duration*.79);
      e.m.opacity=1-ease(impact/.348);
      e.halo.visible=impact>0;
      e.halo.scale.setScalar(.051+.494*(1-(1-clamp(impact/.284,0,1))**3));
      e.bits.visible=impact>0&&e.m.opacity>0;
      if(e.bits.visible) {
        const spread=(1-Math.exp(-impact*5))*.206;
        sparkMatrix.makeScale(e.m.opacity,e.m.opacity,e.m.opacity);
        e.directions.forEach(({x,y,z},i)=>{
          sparkMatrix.setPosition(x*spread,y*spread-impact*impact*2.93,z*spread);
          e.bits.setMatrixAt(i,sparkMatrix);
        });
        e.bits.instanceMatrix.needsUpdate=true;
      }
      e.t+=dt;
    }
  }
  function draw(world,me,dt,home,explore) {
    if (width!==canvas.clientWidth || height!==canvas.clientHeight) {
      width=canvas.clientWidth;height=canvas.clientHeight;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.4,Math.sqrt((mobile?920000:1920000)/(width*height))));
      renderer.setSize(width,height,false);
      camera.aspect=width/height;
    }
    const level=areaFor(world.level,me);
    terrain=level;
    const switched=scenery.select(me.zone);
    if(switched)renderer.shadowMap.needsUpdate=true;
    if(switched||wasHome!==home)post?.reset();
    wasHome=home;
    if(stage!==world || round!==world.round || switched) {
      stage=world;round=world.round;shotTime=-1;
      for(const a of actors.values())a.dispose();
      actors.clear();
      for(const e of bursts)e.t=1;
      for(const b of blasts)b.t=1;
    }
    const pov=viewpoint(level,me);
    const narrow=camera.aspect<.95;
    camera.position.copy(vec(...pov.eye));
    const dir=vec(...pov.dir);
    if (home) {
      camera.position.set(me.x-4.06,2.43,-me.y+3.2);
      const yaw=narrow?.813:.777;
      dir.set(Math.sin(yaw),-.185,-Math.cos(yaw)).normalize();
      if(!narrow)camera.position.z-=.45;
    }
    for(const {event} of queued)if(event.zone===me.zone&&event.player===me.id)shotTime=world.time;
    camera.lookAt(dir.add(camera.position));
    const zoom=ease(me.draw)*ease(me.focus),optic=scopeProgress(me);
    fog.density=(me.zone==='sky'?.0053:.0096)*(1-.56*optic);
    camera.zoom=1+(BLASTERS.sniper.zoom-1)*optic;
    if(!home&&me.car<0&&!reduced.matches) {
      const walk=ease(me.speed/WALK_SPEED)*(1-zoom)*(1-me.air);
      camera.rotateZ(-.0034*walk*sin(me.stride*2*PI)+.0016*me.turn*(1-zoom));
    }
    const sprint=ease((me.speed-WALK_SPEED)/(RUN_SPEED-WALK_SPEED));
    const rush=ease((RUSH_TIME-me.rush)/.21)*ease(me.rush/.49);
    camera.fov=home?53:me.car>=0?59+(reduced.matches?0:6*ease(me.speed/16)):56-3*ease(me.draw)-21*(zoom-optic)
      +(reduced.matches?0:(4+3*rush)*sprint*(1-zoom)+.53*accent(world.time-shotTime));
    // Maintain shoulder clearance in portrait without shifting the reticle off the game ray.
    if(!home && camera.aspect<.86)
      camera.fov=Math.min(94,360/PI*Math.atan(Math.tan(camera.fov*PI/360)*.86/camera.aspect));
    camera.updateProjectionMatrix();
    for (const [id,body] of actors) if(!world.players.some(p=>p.id===id&&p.zone===me.zone)) {
      body.dispose();actors.delete(id);
    }
    for(const p of world.players) {
      if(p.zone!==me.zone)continue;
      if(!actors.has(p.id))actors.set(p.id,actor(scene,cast[p.slot].scene,p,p.id===me.id));
      const distance=camera.position.distanceTo(vec(p.x,p.y,bodyZ(p,1.36)));
      const hide=!home && (p.id===me.id?pov.dist<.765+.5*ease(p.low-1)||optic>.25:distance<1.13);
      const current=actors.get(p.id);
      for(const {event} of queued)if(event.player===p.id)current.fire(world.time);
      current.repaint(p,world,hide,distance,me);
    }
    for (const {event,who} of queued) {
      if(event.zone!==me.zone || event.round!==world.round)continue;
      if(event.kind==='shell') {
        const car=who.car>=0?world.cars[who.car]:null;
        if(!car)continue;
        scenery.recoil(who.car);
        blast({zone:event.zone,end:muzzle(car,who.pitch).origin,radius:1.7});
        continue;
      }
      if(event.kind==='missile' || (event.player===me.id&&optic>.25))continue;
      const a=actors.get(event.player);
      if(!a)continue;
      // Drivers shoot through the open window on the side they're aiming at.
      const car=who.car>=0?world.cars[who.car]:null;
      const from=car?vec(who.x+.7*sin(who.yaw),who.y+.7*cos(who.yaw),car.z+.86*(car.model.height??1.54)):a.tip(event.blaster);
      launch(event,BLASTERS[event.blaster].color??COLORS[who.slot],from);
    }
    queued.length=0;
    missiles.forEach(m=>{m.root.visible=false;});
    let count=0;
    for(const m of world.missiles)if(m.zone===me.zone) {
      const model=missiles[count]??=missileView(scene);
      model.update(m,world.time,reduced.matches);
      count++;
    }
    const mark=world.charge;
    warning.visible=!!mark;
    if(mark) {
      groundShadow(warning,world.level,mark.x,mark.y);
      warning.scale.set(mark.radius,mark.radius,1);
      timer.scale.setScalar((mark.end-world.time)/(mark.end-mark.start));
    }
    for(const obj of bots)if(obj)obj.body.visible=obj.ground.visible=false;
    if(world.mode!=='versus')for (const bot of world.bots) {
      const obj=bots[bot.id]??=drone(scene);
      obj.body.visible=obj.ground.visible=me.zone==='park'&&!bot.tagged&&!home&&!explore;
      if(!obj.body.visible)continue;
      obj.body.position.set(bot.x,bot.z,-bot.y);
      obj.body.rotation.y=Math.atan2(camera.position.x-bot.x,camera.position.z+bot.y);
      const charging=mark?.bot===bot.id;
      obj.body.rotation.z=world.mode==='solo'
        ?-.046*(bot.vx*cos(me.yaw)-bot.vy*sin(me.yaw))
        :.062*Math.sin(world.time*2.1+bot.id);
      obj.locator.material=charging?danger:gold;
      const size=charging?.18+.18*ease((world.time-mark.start)/(mark.end-mark.start)):.091;
      obj.locator.scale.set(size,size,.1);
      obj.locator.position.y=.71+.056*sin(world.time*3.7);
      groundShadow(obj.ground,world.level,bot.x,bot.y);
    }
    scenery.placeCars(world,dt);
    scenery.fly(world);
    drawSupplies(world,me,home,reduced.matches);
    effects(dt,me.zone);
    renderer.getDrawingBufferSize(pixels);
    const air=dust.material.uniforms,shadow=sun.shadow;
    air.time.value+=dt;
    air.speed.value=reduced.matches?.15:1;
    air.center.value.copy(camera.position).addScaledVector(camera.getWorldDirection(ahead),5);
    air.scale.value=.016*pixels.y*camera.zoom/(2*Math.tan(camera.fov*PI/360));
    air.hasShadow.value=shadow.map?1:0;
    air.tShadow.value=shadow.map?.texture??null;
    air.shadowMatrix.value.copy(shadow.matrix);
    litter.update(dt,camera.position,me.zone==='park'&&!reduced.matches);
    if(quality==='high') {
      post.setSize(pixels.x,pixels.y);
      mirrors.setSize(pixels.x,pixels.y);
      mirrors.update(scene,camera,true);
      post.render(scene,camera,{sun:sunward,shadow,dt,motion:!reduced.matches&&!home,keep:home?99:pov.dist+2.2,fog});
      mirrors.measure(camera,post.hdr.depthTexture,dt);
    } else renderer.render(scene,camera);
    // Automatic quality steps down once if a device cannot hold the high pipeline.
    const now=performance.now(),gap=now-lastFrame;
    lastFrame=now;
    if(graphics.auto&&quality==='high'&&gap<250&&!document.hidden) {
      warm+=gap;slow+=(gap-slow)*.05;
      if(warm>5000&&slow>38) {
        setQuality('low');
        graphics.onChange?.('auto');
      }
    }
  }
  return {draw,pulse,blast,graphics,rivalPulse:event=>launch(event,0xff4936,vec(...event.from)),
    knockout:event=>launch(event,event.source==='trap'?ITEM_COLORS.trap:0xffbd42,vec(...event.end).add(new T.Vector3(0,1.3,0)))};
}
