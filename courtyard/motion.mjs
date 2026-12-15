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
  return pulseShape(t,.036,.117)-.14*pulseShape(t-.094,.033,.082);
}

// The support foot travels back at exactly the body's speed. The swing
// foot rolls off the toe, clears the ground, then leads with its heel.
function footPath(phase,run,stride,stance,sideways) {
  const reach=stride*stance*.5;
  const toe=mix(.4,.66,run),heel=mix(-.19,-.073,run);
  if(phase<stance) {
    const f=phase/stance;
    return {travel:reach*(1-2*f),roll:heel*(1-arc(f,0,.23))+toe*arc(f,.59,1),lift:0};
  }
  const t=(phase-stance)/(1-stance);
  const fold=arc(t,0,.218)*(1-arc(t,.218,.655));
  // Match forward velocity at both seams; keep lateral steps inside the hip's reach.
  const sweep=stride*(1-stance)*t*(1-t)*((1-t)**3-t**19);
  const travel=reach*(2*ease(t)-1)-(sweep+(.036+.166*run)*fold)*(1-.81*sideways**2);
  const roll=mix(toe,heel,arc(t,.18,.84))+(.143+.23*run)*fold;
  const lift=sin(PI*t)**1.74*(.088+.242*run)*(1.32-.69*t);
  return {travel,roll,lift};
}

function legGoal(p,area,side,weight,run,length,stance,forward,left,air) {
  const phase=(p.stride+(side===1?0:.5))%1;
  const {travel,roll,lift}=footPath(phase,run,length,stance,left);
  const crouch=ease(p.low),prone=ease(p.low-1);
  const d=weight*travel;
  const cross=abs(left)*weight;
  let x=side*(.126-.033*weight+.019*p.draw+.03*cross+.046*crouch)+left*d;
  let z=-.008+forward*d+side*(.139*cross+.046*p.draw*(1-weight));
  const pull=cos(phase*TAU)*weight;
  x=mix(x,side*(.203+.048*pull),prone);
  z=mix(z,-.706+.108*pull,prone);
  const cx=cos(p.heading),sx=sin(p.heading);
  const wx=p.x-x*cx+z*sx,wy=p.y+x*sx+z*cx;
  const floor=elevation(area,wx,wy);
  const toe=elevation(area,wx+.206*sx,wy+.206*cx);
  const heel=elevation(area,wx-.083*sx,wy-.083*cx);
  const grade=clamp((toe-heel)/.289,-.37,.37);
  let pitch=mix(weight*roll*forward,1.36-.1*pull,prone)-Math.atan(grade);
  // Rotate the sole about the point touching the surface, not about the ankle.
  const edge=pitch>0?.206:-.083;
  const adjustment=.203*sin(pitch)+edge*(1-cos(pitch));
  z+=adjustment*(1-prone);
  const support=max(floor+.203*cos(pitch),toe+.203*cos(pitch)+.206*sin(pitch),
    heel+.203*cos(pitch)-.083*sin(pitch));
  let y=clamp(support-p.z,.026,.405)+lift*weight*(1-.39*abs(left))*(1-.38*crouch-.5*prone);
  if(air) {
    const lead=side*cos(TAU*p.stride);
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

  function pose(p,area,age=1,tossAge=1) {
    const speed=hypot(p.vx,p.vy),ground=1-ease(p.air),air=1-ground;
    const cx=cos(p.heading),sx=sin(p.heading);
    const moving=max(.23,p.speed);
    const left=(p.stepY*sx-p.stepX*cx)/moving;
    const forward=(p.stepX*sx+p.stepY*cx)/moving;
    const {run,length,stance}=gait(p.speed,left,p.low);
    const crouch=ease(p.low),prone=ease(p.low-1);
    const grade=prone?clamp(Math.atan2(elevation(area,p.x+.65*sx,p.y+.65*cx)-
      elevation(area,p.x-.65*sx,p.y-.65*cx),1.3),-.4,.4):0;
    const phase=p.stride*TAU;
    const walk=ease(p.speed/(1.86-.66*crouch-.52*prone))*ground;
    const drive=clamp((speed-p.speed)/2.8,-1,1)*ground;
    const turn=clamp(p.turn/5,-1,1);
    const aim=ease(p.draw);
    const wind=arc(p.draw,.055,.82);
    const extension=arc(p.draw,.31,.96);
    const kick=accent(age)*aim;
    const toss=pulseShape(tossAge,.13,.48);
    const heavy=p.blaster==='bazooka',long=heavy||p.blaster==='sniper';
    const landing=pulseShape(.25-p.land,.052,.25);
    const follow=clamp(Math.atan2(sin(p.yaw-p.heading),cos(p.yaw-p.heading)),-.58,.58);
    const cycle=phase-stance*PI;
    const shift=walk*cos(cycle);
    const twist=walk*sin(cycle-.12)*forward;
    const weight=walk*(1-run*.46);
    rotation.Pelvis=rotate(.029*walk+.21*crouch+(1.26-grade)*prone,twist*(.096+.04*run)+.154*left*aim,
      (.046-.023*run)*shift-.035*left*walk);
    const spread=poseLegs(p,area,walk,run,length,stance,forward,left,air);
    const motion=vec((.032-.016*run)*shift-.016*turn,0,.011*weight*sin(2*cycle)-.022*kick);
    motion.y=walk*mix(-.051+.026*cos(2*cycle),-.061-.044*cos(2*cycle+.55),run)
      -.022*aim-.101*landing-.026*air-.021*abs(drive)+ground*clamp(p.viewZ-p.z,-.12,.058);
    for(const leg of spread) {
      const {point}=leg.goal;
      const dx=point.x-leg.hip.x-motion.x,dz=point.z-leg.hip.z-motion.z;
      const available=sqrt(max(.07,.711**2-dx*dx-dz*dz));
      motion.y=min(motion.y,point.y+available-leg.hip.y);
    }
    motion.y=mix(max(-.20,motion.y),-.46-walk*(.031-.021*cos(2*cycle)),crouch);
    motion.y=mix(motion.y,-.61-.116*grade+.012*walk*cos(2*phase),prone);
    motion.z-=.158*crouch-.042*prone;
    hip.position.copy(hipRest).add(motion);
    for(const {side,goal,hip:position} of spread) {
      const outward=side==='L'?1:-1;
      const knee=vec(outward*(.137+.23*crouch+.57*prone)+.39*left*(1-prone),-.46*prone,1-prone);
      const leg=solve(bind['Thigh'+side],bind['Shin'+side],bind['Foot'+side],
        position.add(motion),goal.point,knee);
      rotation['Thigh'+side]=leg.upper;
      rotation['Shin'+side]=leg.lower;
      rotation['Foot'+side]=goal.rotation;
    }
    const torso=around(bind.Chest,pelvis,rotation.Pelvis).add(motion);
    const action=1-aim*.69;
    const pitch=.031*walk+.176*run*walk*forward*action+.094*drive+.134*landing+.095*aim
      -.28*p.pitch*aim-.067*kick+.016*walk*sin(2*cycle);
    const lean=mix(mix(pitch+.082*toss,.54+.17*pitch,crouch),1.365-grade+.017*shift,prone);
    rotation.Chest=rotate(lean,-(.139+.068*run)*twist*action-.062*turn-.184*aim-.38*follow*aim+.18*toss,
      -.041*shift*action+.094*turn-.077*left*walk+.028*kick);
    rotation.Head=rotate(-.61*p.pitch*aim+.047*run*walk-.013*kick+.032*landing+.05*crouch+(.75-grade)*prone,
      -.9*follow-.04*turn,-.013*shift+.029*turn);
    const shoulderCenter=vec(0,1.484,-.001).sub(bind.Chest).applyQuaternion(rotation.Chest).add(torso);
    const aimFrame=rotate(-p.pitch,-follow,0);
    for(const [s,side] of [[1,'L'],[-1,'R']]) {
      const upper='Upper'+side,lower='Lower'+side;
      const right=side==='R';
      const shoulder=bind[upper].clone().sub(bind.Chest).applyQuaternion(rotation.Chest).add(torso);
      const swing=sin(cycle-.21)*s*walk*(forward+.34*left);
      const travel=clamp(swing,-1,1);
      const pump=run*walk;
      const wrist=vec(s*(.085+.021*walk+.153*air-.075*pump*travel),
        mix(-.571+.111*travel**2,-.313+.231*travel+.039*travel**2,pump)+.193*air+.044*landing,
        .093+travel*.221+.079*pump+s*.14*air).add(shoulder);
      const near=right?vec(-.286,1.052,.114):vec(.248,1.113,.195);
      near.add(motion);
      const draw=arc(p.draw,0,right?.31:.44);
      wrist.lerp(near,draw);
      const raised=long
        ?vec(right?(heavy?-.323:-.224):-.135,right?-.083:-.107,right?.32:.565)
        :vec(right?-.167:-.046,right?-.104:-.137,right?.453:.488);
      raised.y+=.036*ease(p.focus)+.037*kick+.012*walk*cos(2*cycle+.22);
      raised.z+=.042*ease(p.focus)-.067*kick-.029*pump;
      raised.applyQuaternion(aimFrame).add(shoulderCenter);
      const ready=right?vec(-.323,1.271,.377):vec(.208,1.222,.415);
      ready.add(motion);
      wrist.lerp(ready,wind).lerp(raised,extension);
      if(prone) {
        // A reaching hand and the opposite knee advance together.
        const stroke=s*walk*cos(phase);
        const hand=vec(s*(.247+.045*stroke),.143+.05*max(0,s*walk*sin(phase)),.824-.114*stroke);
        hand.y+=clamp(elevation(area,p.x-hand.x*cx+hand.z*sx,p.y+hand.x*sx+hand.z*cx)-p.z,-.32,.32);
        wrist.lerp(hand.lerp(raised,extension),prone);
      }
      if(!right&&toss>0) {
        const reach=arc(tossAge,.066,.19);
        wrist.lerp(vec(.347,1.94-.34*reach-.55*prone,.08+.54*reach).add(motion),toss);
      }
      const elbow=vec(s*(.35+.29*aim),-.82+.16*pump,-.93+.54*extension);
      if(prone)elbow.lerp(vec(s*.83,-.69,-.18),prone);
      const arm=solve(bind[upper],bind[lower],palm[side],shoulder,wrist,elbow);
      rotation[upper]=arm.upper;
      rotation[lower]=arm.lower;
      if(right) {
        grip.set(-.266,1.01,.111).add(motion).lerp(arm.end,arc(p.draw,.084,.306));
        grip.addScaledVector(vec(0,.059,0).applyQuaternion(aimFrame),wind);
      }
    }
    orientation.copy(rotate(mix(1.61,-p.pitch,wind)-.107*kick,
      -.11*(1-wind)-follow*wind,.29*sin(PI*aim)-.038*kick+.017*shift));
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
