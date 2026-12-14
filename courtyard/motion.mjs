import {Euler,Quaternion,Vector3} from 'three';
import {BIRD_FLIGHT,clamp,ease,elevation,gait} from './world.mjs';

const {PI,abs,cos,sin,min,max,hypot,sqrt,exp}=Math;
const TAU=2*PI;
const vec=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const rotate=(x,y,z)=>new Quaternion().setFromEuler(new Euler(x,y,z,'YXZ'));
const mix=(a,b,t)=>a+(b-a)*t;
const around=(p,pivot,q)=>p.clone().sub(pivot).applyQuaternion(q).add(pivot);
const arc=(t,a,b)=>ease((t-a)/(b-a));
const pulseShape=(t,peak,end)=>arc(t,0,peak)*(1-arc(t,peak,end));

export function accent(t) {
  return pulseShape(t,.046,.128)-.21*pulseShape(t-.108,.052,.176);
}

// The support foot travels back at exactly the body's speed. The swing
// foot rolls off the toe, clears the ground, then leads with its heel.
function footPath(phase,run,stride,stance) {
  const reach=stride*stance*.5;
  const toe=mix(.36,.59,run),heel=-.155+.12*run;
  if(phase<stance) {
    const f=phase/stance;
    return {travel:reach*(1-2*f),roll:heel*(1-arc(f,0,.21))+toe*arc(f,.64,1),lift:0};
  }
  const t=(phase-stance)/(1-stance);
  const fold=arc(t,0,.205)*(1-arc(t,.205,.7));
  const travel=reach*(2*ease(t)-1)-sin(2*PI*t)*(.035+run*.046)-run*.113*fold;
  const roll=mix(toe,heel,arc(t,.22,.915))+(.194+.295*run)*fold;
  const lift=sin(PI*t)**1.58*(.132+.189*run)*(1.14-.33*t);
  return {travel,roll,lift};
}

function legGoal(p,area,side,weight,run,length,stance,forward,left,air) {
  const phase=(p.stride+(side===1?0:.5))%1;
  const {travel,roll,lift}=footPath(phase,run,length,stance);
  const d=weight*travel;
  const cross=abs(left)*weight;
  let x=side*(.126-.039*weight+.019*p.draw)+left*d;
  let z=-.008+forward*d+side*.123*cross;
  const cx=cos(p.heading),sx=sin(p.heading);
  const wx=p.x-x*cx+z*sx,wy=p.y+x*sx+z*cx;
  const floor=elevation(area,wx,wy);
  const toe=elevation(area,wx+.206*sx,wy+.206*cx);
  const heel=elevation(area,wx-.083*sx,wy-.083*cx);
  const grade=clamp((toe-heel)/.289,-.37,.37);
  let pitch=weight*roll-Math.atan(grade);
  // Rotate the sole about the point touching the surface, not about the ankle.
  const edge=pitch>0?.206:-.083;
  const adjustment=.203*sin(pitch)+edge*(1-cos(pitch));
  z+=adjustment;
  const support=max(floor+.203*cos(pitch),toe+.203*cos(pitch)+.206*sin(pitch),
    heel+.203*cos(pitch)-.083*sin(pitch));
  let y=clamp(support-p.z,.026,.405)+lift*weight;
  if(air) {
    const lead=side*(sin(TAU*p.stride)>.0?-1:1);
    const rising=clamp(p.vz/5.45,-1,1);
    x=mix(x,side*.139,air);
    z=mix(z,.225*lead+.045*rising,air);
    y=mix(y,.392+.074*lead+.087*rising,air);
    pitch=mix(pitch,.35-.21*lead+.11*rising,air);
  }
  return {point:vec(x,y,z),rotation:rotate(pitch,-side*weight*.076,-side*air*.07)};
}

// Solve the two bones in bind space. Each rotation is absolute in the
// character frame, so counter-rotation of the torso never drags a boot.
function solve(a,b,c,origin,target,pole) {
  const v=b.clone().sub(a),w=c.clone().sub(b);
  const l=v.length(),r=w.length();
  const axis=target.clone().sub(origin);
  const length=clamp(axis.length(),abs(l-r)+.001,l+r-.0001);
  axis.normalize();
  const reach=(l*l-r*r+length*length)/(2*length);
  const bend=sqrt(max(0,l*l-reach*reach));
  pole.addScaledVector(axis,-axis.dot(pole)).normalize();
  const joint=pole.multiplyScalar(bend).addScaledVector(axis,reach);
  const end=axis.multiplyScalar(length);
  const lower=end.clone().sub(joint);
  return {
    upper:new Quaternion().setFromUnitVectors(v.normalize(),joint.normalize()),
    lower:new Quaternion().setFromUnitVectors(w.normalize(),lower.normalize()),
    end:end.add(origin)
  };
}

export function bindMotion(avatar) {
  const joints={},bind={},rotation={};
  avatar.updateMatrixWorld(true);
  avatar.traverse(node=>{
    if(!node.isBone)return;
    const rest=node.getWorldQuaternion(new Quaternion());
    const parentInverse=node.parent.getWorldQuaternion(new Quaternion()).invert();
    joints[node.name]={node,rest,parentInverse};
    bind[node.name]=node.getWorldPosition(vec());
  });
  const pelvis=bind.Pelvis;
  const palm={R:vec(-.265,.887,.079),L:vec(.265,.887,.079)};
  const grip=vec(),orientation=new Quaternion(),identity=new Quaternion();
  const hip=joints.Pelvis.node,hipRest=hip.position.clone();
  const rest=Object.entries(joints);

  function pose(p,area,age=1) {
    const speed=hypot(p.vx,p.vy),ground=1-ease(p.air),air=1-ground;
    const cx=cos(p.heading),sx=sin(p.heading);
    const left=(p.vy*sx-p.vx*cx)/max(.015,speed);
    const forward=(p.vx*sx+p.vy*cx)/max(.015,speed);
    const {run,length,stance}=gait(p.speed,left);
    const phase=p.stride*TAU;
    const walk=ease(p.speed/1.96)*ground;
    const turn=clamp(p.turn/5,-1,1);
    const aim=ease(p.draw);
    const wind=arc(p.draw,.115,.94);
    const extension=arc(p.draw,.38,1);
    const kick=accent(age)*aim;
    const landing=pulseShape(.25-p.land,.052,.25);
    const follow=clamp(Math.atan2(sin(p.yaw-p.heading),cos(p.yaw-p.heading)),-.58,.58);
    const cycle=phase-stance*PI;
    const shift=walk*cos(cycle);
    const twist=-walk*sin(cycle)*forward;
    const weight=walk*(1-run*.44);
    const footRoll=.034*shift*(1-run);
    rotation.Pelvis=rotate(.025*walk,twist*.094+.165*left*aim,footRoll);
    const spread=poseLegs(p,area,walk,run,length,stance,forward,left,air);
    const motion=vec(.028*shift-.012*turn,0,.014*weight*sin(2*cycle));
    motion.y=walk*(-.049+.023*cos(2*cycle)-.056*run*cos(2*cycle))
      -.018*aim-.089*landing-.027*air;
    for(const leg of spread) {
      const {point}=leg.goal;
      const dx=point.x-leg.hip.x-motion.x,dz=point.z-leg.hip.z-motion.z;
      const available=sqrt(max(.07,.722**2-dx*dx-dz*dz));
      motion.y=min(motion.y,point.y+available-leg.hip.y);
    }
    motion.y=max(-.20,motion.y);
    hip.position.copy(hipRest).add(motion);
    for(const {side,goal,hip:position} of spread) {
      const leg=solve(bind['Thigh'+side],bind['Shin'+side],bind['Foot'+side],
        position.add(motion),goal.point,vec(side==='L'?.119:-.119,0,1));
      rotation['Thigh'+side]=leg.upper;
      rotation['Shin'+side]=leg.lower;
      rotation['Foot'+side]=goal.rotation;
    }
    const torso=around(bind.Chest,pelvis,rotation.Pelvis).add(motion);
    const action=1-aim*.8;
    const pitch=.034*walk+.152*run*walk*forward+.097*landing+.071*aim-.26*p.pitch*aim-.048*kick;
    rotation.Chest=rotate(pitch,-.153*twist*action-.061*turn-.154*aim-.33*follow*aim,
      -.058*shift*action+.085*turn+.039*left*walk);
    rotation.Head=rotate(-.56*p.pitch*aim-.021*kick+.018*landing,-.81*follow-.046*turn,-.018*shift);
    const shoulderCenter=vec(0,1.484,-.001).sub(bind.Chest).applyQuaternion(rotation.Chest).add(torso);
    const aimFrame=rotate(-p.pitch,-follow,0);
    for(const [s,side] of [[1,'L'],[-1,'R']]) {
      const upper='Upper'+side,lower='Lower'+side;
      const right=side==='R';
      const shoulder=bind[upper].clone().sub(bind.Chest).applyQuaternion(rotation.Chest).add(torso);
      const swing=sin(cycle)*s*walk*(forward+.28*left);
      const travel=clamp(swing,-1,1);
      const wrist=vec(s*(.073+.034*walk+.16*air),-.585+.087*travel**2+.156*run*walk+.21*air,
        .066+travel*(.249+.11*run)+.117*run*walk+s*.14*air).add(shoulder);
      const near=right?vec(-.286,1.052,.114):vec(.248,1.113,.195);
      near.add(motion);
      const draw=arc(p.draw,0,right?.31:.44);
      wrist.lerp(near,draw);
      const raised=vec(right?-.152:.012,right?-.108:-.062,right?.5:.534);
      raised.y+=.026*ease(p.focus)+.044*kick;
      raised.z+=.028*ease(p.focus)-.077*kick;
      raised.applyQuaternion(aimFrame).add(shoulderCenter);
      const ready=right?vec(-.323,1.271,.377):vec(.208,1.222,.415);
      ready.add(motion);
      wrist.lerp(ready,wind).lerp(raised,extension);
      const arm=solve(bind[upper],bind[lower],palm[side],shoulder,wrist,
        vec(s*(.37+.26*aim),-.85,-.88+.48*extension));
      rotation[upper]=arm.upper;
      rotation[lower]=arm.lower;
      if(right) {
        grip.set(-.266,1.01,.111).add(motion).lerp(arm.end,arc(p.draw,.084,.306));
        grip.addScaledVector(vec(0,.059,0).applyQuaternion(aimFrame),wind);
      }
    }
    orientation.copy(rotate(mix(1.61,-p.pitch,wind)-.154*kick,
      -.11*(1-wind)-follow*wind,.38*sin(PI*aim)-.046*kick));
    for(const [key,{node,rest:base,parentInverse}] of rest) {
      const previous=rotation[node.parent.name]??identity;
      node.quaternion.copy(parentInverse).multiply(previous.clone().invert()).multiply(rotation[key]).multiply(base);
    }
    return {grip,orientation,kick,translation:motion,rotation};
  }

  function poseLegs(p,area,...args) {
    return ['L','R'].map(side=>({
      side,
      hip:around(bind['Thigh'+side],pelvis,rotation.Pelvis),
      goal:legGoal(p,area,side==='L'?1:-1,...args)
    }));
  }
  return pose;
}

// All peers reconstruct the same takeoff, bank and landing from just one timestamp.
export function pigeonPose(bird,time,launched,scale) {
  const age=launched<0?0:time-launched;
  const t=clamp(age/BIRD_FLIGHT,0,1);
  const {id,x,y,z,yaw}=bird;
  const lift=arc(t,0,.175)*(1-arc(t,.739,1));
  const open=arc(t,0,.056)*(1-arc(t,.944,1));
  const flap=sin(TAU*(age*4.82+1.13*sin(t*PI*2)));
  const beat=open*(1-.86*pulseShape(t-.26,.21,.409));
  const radius=1.714+.148*(id%5);
  const theta=Math.atan2(10*scale-x,-4*scale-y);
  const a=TAU*(.58*t+.42*ease(t));
  const dir=id%2===0?1:-1;
  const along=radius*(1-cos(a)),away=radius*dir*sin(a);
  const heading=theta+dir*PI/2;
  const turn=Math.atan2(sin(heading-yaw),cos(heading-yaw));
  const peckTime=(time+.781*id)%(2.91+.461*(id%4));
  const peck=pulseShape(peckTime,.126,.297)+.62*pulseShape(peckTime-.35,.14,.305);
  return {
    x:x+sin(theta)*along+cos(theta)*away,
    y:y+cos(theta)*along-sin(theta)*away,
    z:z+lift*(2.28+.33*(id%4)+.77*sin(PI*t))+.036*flap*beat,
    yaw:yaw+turn*open-dir*a,bank:dir*.39*sin(PI*t)*open,
    pitch:-.357*pulseShape(t,.092,.238)+.24*pulseShape(t-.72,.12,.232),
    head:peck*(1-open),open,wing:.16*open+flap*beat*1.075
  };
}
