import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const steel=new T.MeshStandardMaterial({vertexColors:true,metalness:.43,roughness:.41});
const matte=new T.MeshStandardMaterial({vertexColors:true,metalness:.08,roughness:.79});
const glass=new T.MeshStandardMaterial({vertexColors:true,metalness:.28,roughness:.15});
const iron=0x414549,edge=0x868882,black=0x222527,grip=0x252629,olive=0x666846;
const {PI}=Math;

// Solid display meshes. Bake the bevel highlights and color breaks once, then share
// one draw per finish between pickup and character instances.
function prop() {
  const layers=new Map();
  function add(geometry,tint,material=steel) {
    const g=geometry.index?geometry.toNonIndexed():geometry;
    const {normal}=g.attributes,c=new T.Color(tint);
    const color=new T.BufferAttribute(new Uint8Array(normal.count*3),3,true);
    for(let i=0;i<normal.count;i++) {
      const bevel=1-Math.max(Math.abs(normal.getX(i)),Math.abs(normal.getY(i)),Math.abs(normal.getZ(i)));
      const wash=material===steel?bevel*.15:0;
      color.setXYZ(i,c.r+wash,c.g+wash,c.b+wash);
    }
    g.setAttribute('color',color);
    if(!layers.has(material))layers.set(material,[]);
    layers.get(material).push(g);
    return g;
  }
  function box(x,y,z,w,h,d,tint,material=steel,r=0) {
    const geometry=r?new RoundedBoxGeometry(w,h,d,1,r):new T.BoxGeometry(w,h,d);
    return add(geometry,tint,material).translate(x,y,z);
  }
  function form(points,width,tint,material=steel) {
    const path=new T.Shape(points.map(([z,y])=>new T.Vector2(-z,y)));
    const g=new T.ExtrudeGeometry(path,{depth:width,bevelSegments:1,bevelSize:.003,bevelThickness:.003});
    add(g.translate(0,0,-width/2).rotateY(PI/2),tint,material);
  }
  function band(y,z,length,r,tint,material=steel,r2=r) {
    const g=new T.CylinderGeometry(r2,r,length,24);
    add(g.rotateX(PI/2),tint,material).translate(0,y,z);
  }
  function stud(x,y,z,r,tint) {
    const g=new T.CylinderGeometry(r,r,.005,8);
    add(g.rotateZ(PI/2),tint).translate(x,y,z);
  }
  function finish(name) {
    const model=new T.Group();
    model.name=name;
    for(const [material,parts] of layers) {
      const geometry=mergeGeometries(parts,false);
      if(!geometry)throw new Error(`Could not batch ${name}`);
      model.add(new T.Mesh(geometry,material));
    }
    return model;
  }
  return {box,form,band,stud,finish};
}

function bazooka() {
  const {box,form,band,stud,finish}=prop();
  const y=.131;
  band(y,.006,1.27,.088,olive);
  band(y,-.602,.143,.119,iron,steel,.091);
  band(y,-.68,.035,.122,black,matte);
  band(y,-.698,.01,.113,edge);
  band(y,-.705,.006,.106,0x111514,matte);
  band(y,-.709,.003,.078,0x303333);
  band(y,-.712,.004,.072,0x0e1111,matte);
  band(y,.551,.165,.102,0x4c503b,steel,.11);
  band(y,.648,.039,.115,black,matte);
  band(y,.669,.008,.098,edge);
  band(y,.675,.008,.088,0x101416,matte);
  for(const z of [-.505,-.222,.302,.454]) {
    band(y,z,.044,.098,0x343731);
    band(y,z-.02,.006,.1,0x797971);
    band(y,z+.019,.004,.1,black);
  }
  for(const z of [.391,.402,.426])band(y,z,.007,.09,0xb9a976,matte);
  band(y,-.36,.203,.102,grip,matte);
  for(let i=0;i<12;i++)band(y,-.45+i*.016,.007,.105,0x393d39,matte);
  box(0,.027,-.315,.148,.064,.243,black,matte,.021);
  box(0,.028,.082,.104,.063,.295,iron,steel,.01);
  form([[-.051,.031],[.033,.031],[.021,-.026],[-.004,-.119],[-.064,-.11],[-.041,-.02]],.044,grip,matte);
  box(0,-.008,.226,.077,.084,.145,0x464938,matte,.014);
  box(-.088,.18,.117,.077,.078,.226,0x42473b,steel,.012);
  box(-.088,.18,-.003,.064,.066,.027,black,matte,.008);
  box(-.088,.18,-.019,.046,.043,.007,0x356578,glass);
  for(const s of [-1,1]) {
    box(s*.088,.115,.018,.012,.067,.174,0x444633,matte,.006);
    for(let j=0;j<9;j++)
      box(s*.095,.118,.072-j*.014,.002,.012+(j%3)*.004,.006,0xc1b78e,matte);
    for(const z of [-.505,-.222,.302,.454])stud(s*.1,y,z,.012,edge);
    for(let j=0;j<7;j++)box(s*.039,-.003,.175+j*.016,.005,.056,.005,grip,matte);
  }
  return finish('Bazooka');
}

function sniper() {
  const {box,form,band,stud,finish}=prop();
  const bronze=0x8a795e,alloy=0x5a5d5b;
  form([[-.373,.099],[-.118,.099],[-.068,.07],[-.084,.027],[-.193,.029],
    [-.309,-.027],[-.365,-.04]],.058,0x444644);
  box(0,.03,-.383,.074,.184,.036,grip,matte,.012);
  box(0,.111,-.239,.075,.03,.178,0x2e3030,matte,.011);
  form([[-.112,.036],[-.089,.102],[.415,.104],[.446,.086],[.446,.038],[.289,.018],
    [.178,.008],[.095,-.002],[.032,.017]],.075,alloy);
  form([[-.017,.04],[.031,.041],[.03,-.014],[-.014,-.104],[-.061,-.085]],.037,grip,matte);
  form([[.08,.036],[.194,.036],[.197,-.102],[.096,-.109]],.058,iron,matte);
  box(0,-.11,.147,.073,.014,.113,black,matte,.004);
  box(0,.078,.351,.093,.083,.352,0x555852,steel,.008);
  box(0,.123,.154,.067,.018,.585,black);
  for(let i=0;i<28;i++)box(0,.135,-.121+.02*i,.076,.01,.012,iron);
  band(.081,.689,.374,.024,iron);
  for(const z of [.531,.558,.818])band(.081,z,.016,.029,black);
  box(0,.081,.904,.096,.065,.137,iron,steel,.009);
  box(0,.081,.974,.075,.048,.004,black,matte);
  for(const s of [-1,1]) {
    box(s*.04,.075,.042,.008,.042,.213,0x303332,steel,.004);
    box(s*.046,.083,.069,.005,.009,.135,bronze);
    for(let i=0;i<7;i++) {
      const z=.213+i*.044;
      box(s*.047,.083,z,.006,.031,.028,0x171c1d,matte,.003);
      box(s*.05,.065,z,.004,.003,.03,edge);
    }
    for(let i=0;i<3;i++)box(s*.049,.08,.867+.034*i,.004,.034,.017,0x181a1c,matte);
    for(const z of [-.061,.153,.503])stud(s*.049,.051,z,.009,edge);
    for(let i=0;i<4;i++)box(s*.031,-.055,.115+i*.019,.006,.078,.008,alloy);
    box(s*.042,.039,.358,.019,.024,.334,0x303335,matte,.006);
    stud(s*.053,.035,.476,.019,iron);
  }
  for(const z of [-.027,.096]) {
    box(0,.158,z,.055,.058,.033,iron);
    band(.195,z,.034,.039,black);
  }
  const y=.195;
  band(y,.018,.302,.029,iron);
  band(y,-.141,.081,.045,0x252a2b,matte);
  band(y,-.193,.044,.048,0x1d2022,matte);
  band(y,-.217,.005,.039,0x235068,glass);
  band(y,.18,.083,.03,iron,steel,.053);
  band(y,.248,.064,.054,black);
  band(y,.282,.006,.045,0x315a65,glass);
  for(const z of [-.185,-.174,-.163,.233,.268])band(y,z,.004,z<0?.049:.055,alloy);
  band(y,.26,.005,.055,bronze);
  box(0,y+.026,.025,.058,.068,.063,0x2f3335,steel,.011);
  return finish('Barrett M107A1');
}

function missile() {
  const {band,finish}=prop();
  band(0,-.041,.39,.059,0x55583f);
  band(0,.215,.133,.061,iron,steel,.008);
  band(0,.109,.024,.063,0xc0a14d);
  band(0,-.235,.05,.067,black);
  return finish('Missile');
}

export const specialists={sniper:sniper(),bazooka:bazooka(),missile:missile()};
