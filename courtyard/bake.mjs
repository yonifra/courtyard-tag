// Sample the same local-space rig and flight curves used during interactive play.
import {readFile,writeFile} from 'node:fs/promises';
import {Bone,Group,Vector3} from 'three';
import {createWorld,addPlayer,emptyInput,ease,levelFrom,tick} from './world.mjs';
import {bindMotion,pigeonPose} from './motion.mjs';

const out=new URL('./.build/',import.meta.url);
const raw=await readFile(new URL('earl.glb',out));
const model=JSON.parse(raw.toString('utf8',20,20+raw.readUInt32LE(12)));
const nodes=model.nodes.map((n,i)=>{
  const o=model.skins[0].joints.includes(i)?new Bone():new Group();
  o.name=n.name;
  if(n.translation)o.position.fromArray(n.translation);
  if(n.rotation)o.quaternion.fromArray(n.rotation);
  return o;
});
model.nodes.forEach((n,i)=>n.children?.forEach(j=>nodes[i].add(nodes[j])));
const avatar=nodes[model.scenes[0].nodes[0]];
const solve=bindMotion(avatar);
const data=JSON.parse(await readFile(new URL('ground.json',out)));
const level=levelFrom(data);
const world=createWorld(level);
const actor=addPlayer(world,'solo','Earl');
const input=emptyInput();
const inputs=new Map([[actor.id,input]]);
const frames=[],shots=[];
let fired=-1;
const bird=13;
for(let step=0;step<=456;step++) {
  const t=step/60;
  input.forward=(step>13&&step<104)||(step>=291&&step<=419)?1:0;
  input.run=step>306&&step<403;
  input.draw=step>=93&&step<253;
  input.tap=step===131;
  const turn=ease((t-1.31)/.79)*(1-ease((t-3.36)/1.61));
  input.yaw=.98+.082*turn;
  input.pitch=-.057-.191*turn;
  for (const e of step?tick(world,inputs):[]) {
    if(e.type!=='pulse')continue;
    if(e.kind!=='bird'||e.hit!==bird)throw new Error('Choreography missed the bird');
    shots.push(e);fired=t;
  }
  if (step%2)continue;
  const {translation,rotation,grip,orientation}=solve(actor,level,t-fired);
  const light=grip.clone().add(new Vector3(0,.012,.253).applyQuaternion(orientation));
  const birdPose=pigeonPose(level.pigeons[bird],world.time,world.flights[bird],level.scale);
  frames.push({
    location:[actor.x,actor.y,actor.z],yaw:actor.heading,translation:translation.toArray(),
    pose:Object.fromEntries(Object.entries(rotation).map(([k,q])=>[k,q.toArray()])),
    device:{origin:grip.toArray(),q:orientation.toArray(),scale:ease(actor.draw/.224),light:light.toArray()},
    bird:birdPose
  });
}
if(shots.length!==1)throw new Error('Expected a single light tag');
if(frames.some((f,i)=>i>0&&Math.abs(f.bird.yaw-frames[i-1].bird.yaw)>Math.PI/2))
  throw new Error('Discontinuous rotation in the pigeon flight.');
await writeFile(new URL('motion.json',out),JSON.stringify({fps:30,frames,shot:shots[0]},
  (_,v)=>typeof v==='number'?+v.toFixed(7):v));
console.log(`Sampled ${frames.length} poses and the pigeon flight.`);
