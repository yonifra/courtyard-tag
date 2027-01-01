"""Rebuild the photographed courtyard in local metres, Z up, and export its game geometry."""
from collections import defaultdict
from contextlib import contextmanager
from functools import lru_cache
import json
import math
import random
import sys
from math import sin, cos, pi, tau, sqrt, exp, atan2, radians, ceil
from pathlib import Path

import bpy
from bpy_extras import anim_utils
from mathutils import Vector as V, Matrix, geometry
import numpy as np


if not bpy.app.background:
    raise RuntimeError("Run park.py in a separate background Blender process.")
HERE=Path(__file__).resolve().parent
OUT=HERE/'.build'
MAPS=OUT/'maps'
OPTIONS=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
scene=bpy.context.scene
scene.name="Giborei Israel | Kfar Saba"
scene.unit_settings.system='METRIC'
R=random.Random(1583)
u=R.uniform
choice=R.choice
X,Y,Z=V((1,0,0)),V((0,1,0)),V((0,0,1))
zero=V((0,0,0))
wind=V((.96,.34,0))
PLAN_SCALE=1.4
unit=PLAN_SCALE
WEST,EAST=-74,58
nav={'blocks':[], 'surfaces':[], 'bounds':[v*PLAN_SCALE for v in (WEST-6,-36,EAST+5.5,36)],
     'scale':PLAN_SCALE,'pigeons':[],'doors':[],'streets':[],'pads':[],'cars':[]}


def collection(name):
    co=bpy.data.collections.new(name)
    scene.collection.children.link(co)
    return co


base=collection("01 | Paths, grades and plaza")
greens=collection("02 | The green · limestone and stele")
building=collection("03 | Ribbon windows & ramp")
homes=collection("04 | Apartment buildings")
garden=collection("05 | Garden walls & outdoor stairs")
props=collection("06 | Park furniture")
canopy=collection("07 | Shade trees")
beds=collection("08 | Hedges, palms and planting")
horizon=collection("09 | Background streets")
life=collection("10 | Pigeons")
studio=collection("11 | Daylight & viewpoints")
portals=collection("12 | Apartment lifts")
effects=collection("13 | Atmosphere, particles and reflections")
circuit=collection("14 | Street circuit")
sky_scene=bpy.data.scenes.new("Sky Court | Fictional apartments")
suites=bpy.data.collections.new("Sky Court | Loft apartments and garden")
sky_scene.collection.children.link(suites)
materials={}
leaf_maps={'shrub','tuft','foliage','jacaranda','palm'}
metals={'aluminium','green enamel','chrome','iron','coachwork'}
pitch={'bark':1.9,'aggregate':3.4,'brick':1.84,'lawn':3.6,'loam':3.12,
       'chalk':1.22,'lime':3.67,'kurkar':2.5,'wood':1.52}
features=json.loads((MAPS/'relief.json').read_text())


@lru_cache(None)
def image(key):
    ext='.png' if key in leaf_maps or key=='lettering' else '.jpg'
    im=bpy.data.images.load(str(MAPS/(key+ext)))
    im.pack()
    return im


def material(key):
    if key in materials:return materials[key]
    m=bpy.data.materials.new('Garden | '+key)
    materials[key]=m
    m.use_nodes=True
    t=m.node_tree
    n=t.nodes
    wire=t.links.new
    bs=n.get('Principled BSDF')
    bs.inputs['Roughness'].default_value=(.23 if key in ('glazing','coachwork') else .46 if key in metals else .88)
    bs.inputs['Metallic'].default_value=.39 if key in metals else .18 if key=='glazing' else 0.
    bs.inputs['Specular IOR Level'].default_value=.22
    if key=='tinted glass':
        bs.inputs['Roughness'].default_value=.15
        bs.inputs['Alpha'].default_value=.52
        bs.inputs['Specular IOR Level'].default_value=.58
        m.surface_render_method='DITHERED'
    tint=n.new('ShaderNodeVertexColor')
    tint.location=(-650,300)
    tint.layer_name='Patina'
    color=tint.outputs[0]
    if key in pitch or key in leaf_maps or key in ('lettering','memorial','shop','dogs'):
        img=n.new("ShaderNodeTexImage")
        img.image=image(key)
        img.location=(-850,10)
        blend=n.new("ShaderNodeMixRGB")
        blend.blend_type='MULTIPLY'
        blend.inputs[0].default_value=1.
        blend.location=(-300,280)
        wire(img.outputs[0],blend.inputs[1])
        wire(color,blend.inputs[2])
        color=blend.outputs[0]
        if key in leaf_maps:
            cut=n.new('ShaderNodeMath')
            cut.operation='GREATER_THAN'
            cut.location=(-400,-100)
            cut.inputs[1].default_value=.4
            wire(img.outputs[1],cut.inputs[0])
            wire(cut.outputs[0],bs.inputs['Alpha'])
            m.surface_render_method='DITHERED'
            wire(color,bs.inputs['Emission Color'])
            bs.inputs['Emission Strength'].default_value=.26
        if key in pitch:
            bump=n.new('ShaderNodeBump')
            bump.location=(-325,-63)
            bump.inputs['Strength'].default_value=.37 if key in ('kurkar','bark','lawn') else .23
            bump.inputs['Distance'].default_value=.027 if key in ('kurkar','bark') else .009
            wire(img.outputs[0],bump.inputs['Height'])
            wire(bump.outputs[0],bs.inputs['Normal'])
    if key not in leaf_maps:
        wire(color,bs.inputs['Emission Color'])
        bs.inputs['Emission Strength'].default_value={'bark':.32,'beacon':2.4}.get(key,.17)
    wire(color,bs.inputs['Base Color'])
    return m


@lru_cache(None)
def rgb(h):
    return tuple(int(h[i:i+2],16) for i in (0,2,4))


def vary(color,amount):
    return tuple(min(255,max(1,p*amount)) for p in (rgb(color) if isinstance(color,str) else color))


class Batch:
    def __init__(self,key):
        self.key=key
        self.vertices=[]
        self.faces=[]
        self.uv=[]
        self.colors=[]
        self.smooth=[]

    def put(self,pts,faces,color,uv=None,soft=False):
        k=len(self.vertices)
        self.vertices.extend(pts)
        self.faces.extend(tuple(k+i for i in f) for f in faces)
        self.smooth.extend([soft]*len(faces))
        multi=isinstance(color,list)
        c=None if multi else rgb(color) if isinstance(color,str) else color
        step=pitch.get(self.key)
        for j,face in enumerate(faces):
            if multi:
                c=rgb(color[j]) if isinstance(color[j],str) else color[j]
            self.colors.extend([c]*len(face))
            if uv is not None:
                self.uv.extend(uv[i] for i in face)
            elif step:
                v=V(pts[face[0]])
                n=(V(pts[face[1]])-v).cross(V(pts[face[2]])-v)
                a=max(range(3),key=lambda i:abs(n[i]))
                x=0 if a!=0 else 1
                y=1 if a==2 else 2
                sy=step*(.36 if self.key=='kurkar' else .44 if self.key=='wood' else 1.)
                self.uv.extend((pts[i][x]/step,pts[i][y]/sy) for i in face)

    def finish(self,owner,name):
        if not self.faces:return
        me=bpy.data.meshes.new(name)
        ar=np.array(self.vertices,dtype=np.float32)
        center=(np.min(ar,axis=0)+np.max(ar,axis=0))*.5
        me.from_pydata((ar-center).tolist(),[],self.faces)
        me.polygons.foreach_set('use_smooth',self.smooth)
        colors=me.color_attributes.new(name="Patina",domain='CORNER',type='BYTE_COLOR')
        rgba=np.ones((len(self.colors),4),dtype='f')
        rgba[:,:3]=np.asarray(self.colors,dtype='f')/255.
        colors.data.foreach_set("color_srgb",rgba.ravel())
        if self.uv:
            assert len(self.uv)==len(me.loops), (name,len(self.uv),len(me.loops))
            layer=me.uv_layers.new(name="Detail")
            layer.data.foreach_set('uv',np.asarray(self.uv,dtype='f').ravel())
        me.materials.append(material(self.key))
        me.update()
        ob=bpy.data.objects.new(name+' · '+self.key,me)
        owner.objects.link(ob)
        ob.location=center
        if owner==suites:
            ob['zone']='sky'
        park_meshes.append(ob)


park_meshes=[]
current=None
offset=zero
heading=0
turn=Matrix.Identity(3)


@contextmanager
def part(owner,name):
    global current
    prev=current
    current={}
    yield
    for mesh in current.values():
        mesh.finish(owner,name)
    current=prev


@contextmanager
def frame(pos,yaw=0,*,rigid=False):
    global offset,heading,turn,unit
    saved=(offset,heading,turn,unit)
    offset=world(pos)
    if rigid: unit=1
    heading+=yaw
    turn=Matrix.Rotation(heading,3,'Z')
    try:
        yield
    finally:
        offset,heading,turn,unit=saved


def world(p):
    # The layout grows horizontally, but rises, actors and human-scale props do not.
    return offset+turn@V((unit*p[0],unit*p[1],p[2]))


def geo(pts,faces,color,mat='paint',uv=None,soft=False):
    if mat not in current:current[mat]=Batch(mat)
    current[mat].put([world(p) for p in pts],faces,color,uv,soft)


def box(c,size,color,mat='paint',axes=(X,Y,Z)):
    a,b,d=[v*(l*.5) for v,l in zip(axes,size)]
    p=V(c)
    pts=[p+a*i+b*j+d*k for k in (-1,1) for i,j in ((-1,-1),(1,-1),(1,1),(-1,1))]
    faces=[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    if a.cross(b).dot(d)<0:faces=[f[::-1] for f in faces]
    geo(pts,faces,color,mat)


def beam(p,q,w,h,color,mat='paint'):
    p,q=V(p),V(q)
    d=q-p
    a=d.normalized()
    b=(Z if abs(a.z)<.97 else X).cross(a).normalized()
    box((p+q)*.5,(d.length,w,h),color,mat,(a,b,a.cross(b)))


def pipe(p,q,r,color,mat='paint',sides=8,end=None,cap=True):
    p,q=V(p),V(q)
    d=(q-p).normalized()
    a=(Z if abs(d.z)<.9 else X).cross(d).normalized()
    b=d.cross(a)
    pts=[]
    for c,width in [(p,r),(q,r if end is None else end)]:
        pts.extend(c+(a*cos(i*tau/sides)+b*sin(i*tau/sides))*width for i in range(sides))
    faces=[(i,(i+1)%sides,sides+(i+1)%sides,sides+i) for i in range(sides)]
    if cap:faces += [tuple(reversed(range(sides))),tuple(range(sides,2*sides))]
    geo(pts,faces,color,mat)


def oval(c,r,col,mat='paint',n=10,levels=6):
    c=V(c)
    pts=[c+V((0,0,-r[2]))]
    for j in range(1,levels):
        a=pi*j/levels
        pts.extend(c+V((r[0]*sin(a)*cos(i*tau/n),r[1]*sin(a)*sin(i*tau/n),-r[2]*cos(a))) for i in range(n))
    k=len(pts)
    pts.append(c+V((0,0,r[2])))
    faces=[(0,1+(i+1)%n,1+i) for i in range(n)]
    for j in range(levels-2):
        base=1+j*n
        for i in range(n):
            a=base+i
            b=base+(i+1)%n
            faces.append((a,b,b+n,a+n))
    faces.extend((k,k-n+i,k-n+(i+1)%n) for i in range(n))
    geo(pts,faces,col,mat,soft=True)


def decal(c,right,up,mat,color='FFFFFF',reps=(1,1),face=False):
    p=V(c); a=V(right)*.5; b=V(up)*.5
    pts=[p-a-b,p+a-b,p+a+b,p-a+b]
    geo(pts,[(0,1,2,3)],color,mat,[(0,0),(reps[0],0),reps,(0,reps[1])],face)


def relief(paths,x,y,z,w,h,d,c):
    for path in paths:
        n=len(path)
        pts=[(x+w*i,y+off,z+h*j) for off in (0,d) for i,j in path]
        faces=[tuple(range(n)),tuple(reversed(range(n,2*n)))]
        faces+= [(i,n+i,n+(i+1)%n,(i+1)%n) for i in range(n)]
        geo(pts,faces,c)


def block(x,y,w,d,top,bottom=-.3,radius=False,*,brush=False):
    pos=world((x,y,0))
    entry=[round(v,5) for v in [pos.x,pos.y,w*unit/2,0 if radius else d*unit/2,heading,top+pos.z,bottom+pos.z]]
    if brush:entry.append('brush')
    nav['blocks'].append(entry)


def ground_rect(x,y,w,d,z,slope=0):
    p=world((x,y,z))
    nav['surfaces'].append([round(v,6) for v in [*p,w*unit/2,d*unit/2,heading,slope/unit]])


def ramp(x,y,w,d,z,h,color='DDD5BF'):
    a=V((0,d,h)).normalized()
    box((x,y,z+h/2-.079),(w,math.hypot(d,h),.16),color,'lime',(X,a,X.cross(a)))
    ground_rect(x,y,w,d,z+h/2,h/d)


def steps(x,y,w,n,going,rise,level=0):
    # Walk on the line through the tread centers, including the half-step onto each landing.
    ground_rect(x,y+going*(n-1)/2,w,going*n,level+rise*n/2,rise/going)
    ground_rect(x,y+going*(n-.25),w,going/2,level+rise*n)
    for i in range(n):
        z=level+rise*(i+1)
        cy=y+going*(i+.5)
        box((x,cy,(z-.04)/2),(w,going,z+.04),'E7DFCA','aggregate')
        box((x,cy-going*.5+.02,z-.021),(w+.011,.072,.042),'EBE1C7','lime')


def rail(a,b,h=.94,rows=2,mat='F5F2E7',width=.041):
    a,b=V(a),V(b)
    length=(b-a).length
    count=max(1,ceil(length/1.87))
    for j in range(count+1):
        p=a.lerp(b,j/count)
        beam(p,p+h*Z,.046,.046,mat,'aluminium')
    for k in range(rows):
        v=h*(1-k*.83/rows)
        beam(a+Z*v,b+Z*v,width,width if rows<4 else .108,mat,'aluminium')


def curb(points,closed=True,sz=.16):
    for p,q in zip(points,points[1:]+points[:1] if closed else points[1:]):
        a=V((*p,0)); b=V((*q,0)); d=(b-a).normalized()
        out=V((d.y,-d.x,0))
        n=max(1,round((b-a).length*unit/.59))
        for j in range(n):
            r=a.lerp(b,j/n)+d*.004
            s=a.lerp(b,(j+1)/n)-d*.004
            h=sz+u(-.009,.006)
            poly=[t+out*(o/unit)+Z*z for t in [r,s] for o,z in [(-.108,-.035),(.132,-.035),(.132,.042),(.042,h),(-.108,h)]]
            faces=[(i,i+5,5+(i+1)%5,(i+1)%5) for i in range(5)]
            faces.extend([(0,1,2,3,4),(9,8,7,6,5)])
            geo(poly,faces,vary('D6CDB5',u(.78,1.09)),'lime')


def flat(points,z,c,mat):
    geo([(x,y,z) for x,y in points],[tuple(range(len(points)))],c,mat)


def plan(x,y):
    # Approximate metres from the supplied drawing, not geographic coordinates.
    return ((x-640)/16,(444-y)/16)


def outline(coords):
    return [plan(x,y) for x,y in coords]


def clamp(k):
    return max(0,min(1,k))


def distance(points,x,y):
    return min(((x-p[0])*(q[1]-p[1])-(y-p[1])*(q[0]-p[0]))/-math.dist(p,q)
               for p,q in zip(points,points[1:]+points[:1]))


lawn=outline([(168,550),(182,582),(202,595),(535,574),(592,569),(665,526),
              (765,378),(772,354),(771,338),(756,317),(734,311),(556,308),
              (374,314),(264,321),(210,330),(174,353)])
plaza=outline([(667,575),(921,562),(908,353),(854,366),(748,458),(672,553)])
column=plan(442,435)
mound=(*column,13.45,7.26,1.57,3.52)
nav['lawn']=[[x*unit,y*unit] for x,y in lawn]
nav['plaza']=[[x*unit,y*unit] for x,y in plaza]
nav['column']=[v*unit for v in column]
nav['mound']=[*(v*unit for v in mound[:4]),mound[4],mound[5]*unit]
nav['starts']=[[x*unit,y*unit] for x,y in [(4.18,-6.21),(5.36,-7.25),(3.2,-5.37),(5.79,-5.22)]]


def hill(x,y):
    edge=distance(lawn,x,y)
    if edge<0:return 0.
    cx,cy,rx,ry,h,run=mound
    blend=clamp(edge/run)
    roll=exp(-((x-cx)/rx)**2-((y-cy)/ry)**2)
    return .127+(h*roll+.086+.036*cos(.55*x+.29*y))*blend*(1.81-.81*blend)


def land():
    with part(base,'Soil / foundations'):
        box((-8,0,-.193),(185,126,.31),'D3D0BD','loam')
        path=outline([(98,656),(620,633),(620,888),(678,888),(674,631),
                      (1191,609),(1188,552),(1014,552),(975,512),(960,54),
                      (875,54),(884,257),(797,270),(441,262),(106,250)])
        flat(path,0,'F6F3EB','aggregate')
        flat(plaza,.042,'FBECDD','brick')
        curb(plaza,sz=.083)
        curb(lawn)
        for poly in [path[:3],path[3:5]+[plan(772,627)],outline([(822,624),(1190,609)]),
                     path[6:10],path[10:15],path[14:]]:
            curb(poly,False)
        flat([(-.37,-11.73),(2.1,-11.7),(2.35,-10.55),(1.14,-9.34),(.42,-9.37),(-.15,-10.02)],
             .009,'BDBCB8','aggregate')
        # Walking boundaries along planted verges, not structural walls.
        block(-33.16,-14.56,.51,2.62,1.5,brush=True)
        block(14.87,18.51,.24,12.77,1.42,brush=True)
        block(21.3,12.89,.22,22.4,1.45,brush=True)
        block(23.9,-6.25,7.47,.11,1.18,brush=True)
        block(31.99,-6.25,4.19,.11,1.18,brush=True)
        block(27.22,-10.57,13.97,.13,1.18,brush=True)
    with part(greens,'Lawn / rising ground'):
        # A radial grid follows the exact bevelled kerb instead of intersecting the path.
        perimeter=[]
        for p,q in zip(lawn,lawn[1:]+lawn[:1]):
            n=ceil(math.dist(p,q)/.31)
            perimeter.extend([(p[0]+(q[0]-p[0])*j/n,p[1]+(q[1]-p[1])*j/n) for j in range(n)])
        pts=[]
        faces=[]
        tint=[]
        count=len(perimeter)
        def vertex(x,y):return (x,y,hill(x,y))
        pts.append(vertex(*column))
        for i in range(1,40):
            t=i/39
            for j,(x,y) in enumerate(perimeter):
                p=vertex(column[0]+(x-column[0])*t*.9995,column[1]+(y-column[1])*t*.9995)
                pts.append(p)
                a=1+(i-1)*count+j
                b=1+(i-1)*count+(j+1)%count
                faces.append((a-count,a,b,b-count) if i>1 else (0,a,b))
                x,y,z=p
                k=.55+.13*sin(x*.43+sin(y*.3))+.17*cos(y*.84+x*.59)+.15*cos(x*.22-y*.25)
                tint.append((min(255,171+72*k),min(255,211+57*k),max(103,189-75*k)))
        geo(pts,faces,tint,'lawn',soft=True)
    with part(base,'Fallen leaves / path'):
        for _ in range(2860):
            x,y=u(-33,20.5),u(-11.71,11.21)
            if distance(lawn,x,y)>0 or distance(plaza,x,y)>0:continue
            if min(abs(x-19.6),abs(y+11.4),abs(y-11),abs(x+31))>1.7 and R.random()<.9:continue
            a=u(0,tau)
            p=V((x,y,.016))
            d=V((cos(a),sin(a),0))*u(.019,.064)
            b=Z.cross(d)*.38
            geo([p-d,p-b,p+d,p+b,p+Z*.014],[(0,1,4),(1,2,4),(2,3,4),(3,0,4)],
                choice(['89613C','A3784A','957641','563F2C','D39B42','AC8E56','747431']))


def rock(c,r,aspect,high,mat='chalk'):
    pts=[]
    count=R.randint(7,11)
    for j,(k,h) in enumerate([(.85,-.22),(1,.26),(.94,.77),(.73,1)]):
        for i in range(count):
            a=i*tau/count+u(-.16,.16)
            f=k*r*u(.85,1.12)
            pts.append(V(c)+V((cos(a)*f,sin(a)*f*aspect,high*(h+u(-.076,.076)))))
    faces=[]
    for j in range(3):
        for i in range(count):
            a=j*count+i
            b=j*count+(i+1)%count
            faces.extend([(a,b,b+count),(a,b+count,a+count)])
    faces.append(tuple(range(3*count,4*count)))
    geo(pts,faces,[vary('FFEACD',u(.78,1.1)) for _ in faces[:-1]]+['FFFCED'],mat)


def landmarks():
    with part(greens,'Limestone / seats'):
        for x,y,r in [(-6.62,-4.74,.57),(-12.53,-6,.51),(-18.42,-4,.65),
                      (-16.08,-1.27,.52),(-10.01,-.33,.6),(-22.13,-3.6,.56),(-15.4,4.36,.59)]:
            z=hill(x,y)
            with frame((x,y,z),rigid=True):
                rock((0,0,-.045),r,u(.58,.89),u(.27,.397))
                block(0,0,r*1.55,r,.41,radius=True)
    with part(greens,"Stele / figure in relief"),frame((*column,hill(*column)-.054),radians(102.7),rigid=True):
        w,h=.987,4.045
        box((0,0,h/2),(w,.305,h),'F8F6F0','lime')
        decal((0,-.154,h/2),X*w,Z*h,'memorial')
        profile=max(features['figure'],key=len)
        relief([profile],-w/2,-.218,0,w,h,.061,'292E36')
        for a,b in [((-.115,0,3.07),(.216,0,3.16)),((-.11,0,3.07),(.22,0,3.027))]:
            pipe((a[0],-.224,a[2]),(b[0],-.224,b[2]),.0034,'C4B9A5','iron',5)
        block(0,0,w,.34,h)


def ribbon_front(width,side=False):
    w=width
    box((0,0,1.42),(w,.23,1.35),'E1D8B8','lime')
    box((0,0,4.47),(w,.23,1.4),'E7DFC6','lime')
    for i in range(round(w/.32)):
        x=-w/2+(i+.5)*.32
        for z in (1.44,4.47):
            box((x,-.124,z),(.309,.028,1.31 if z<2 else 1.341),vary('EADFC6',u(.924,1.065)),'lime')
    box((0,-.081,5.175),(w+.025,.16,.061),'AC9D86','aluminium')
    box((0,.51,2.918),(w,.06,1.82),'333F3F','glazing')
    for z,h in [(2.14,.071),(3.076,.142),(3.15,.042),(3.701,.06)]:
        box((0,.247 if z==3.076 else .316,z),(w,.655 if z==3.076 else .34,h),
            'C4BCAA' if z==3.076 else '2D3434','aluminium')
    n=round(w/1.01)
    step=w/n
    for j in range(n):
        x=-w/2+(j+.5)*step
        box((x,.423,2.573),(step-.065,.043,.78),choice(['354446','56605D','787D73','303C40','555C5B']),'glazing')
        box((x,.4,3.451),(step-.067,.071,.446),'253137','glazing')
        box((x-step/2,.343,2.954),(.07,.137,1.635),'242A2F','iron')
        if j%5 not in (1,):
            for row in range(7):
                box((x,.387,2.27+row*.096),(step-.12,.03,.081),choice(['646761','565D58','535654']),'iron')
    for j in range(round(w/4)+1):
        x=-w/2+j*w/round(w/4)
        box((x,.17,2.951),(.265,.52,1.79),'716D61','lime')
    for i in range(round(w/1.56)):
        x=-w/2+.72+1.56*i
        box((x,.308,.397),(1.37,.082,.65),'262B2A','iron')
        for j in range(7):box((x+(j-3)*.176,.247,.38),(.018,.04,.68),'5F5647','iron')


def clinic():
    with part(building,"Pavilion / stone fins"),frame((*plan(1017,320),0),-pi/2):
        w,d=22.625,8.563
        box((0,d/2+.29,2.47),(w-1.08,d-.58,5.28),'B4A88D','lime')
        box((0,d/2,5.023),(w,d,.27),'E4DBC5','lime')
        block(0,d/2,w,d,5.26)
        ribbon_front(w)
        with frame((w/2,d/2,0),pi/2):
            ribbon_front(d,True)
            box((2.03,-.112,2.934),(4.46,.15,1.84),'ECE3CD','lime')
            pipe((-.11,-.253,.71),(-.11,-.253,5.16),.053,'CCBF9F','lime')
        with frame((-w/2,d/2,0),-pi/2):
            ribbon_front(d,True)
        with frame((9.14,-.209,4.46),rigid=True):
            box((0,0,0),(4.244,.129,1.264),'C3CACB','aluminium')
            for outlines,col in zip(features['sign'],['095BA1','E65734']):
                relief(outlines,-1.91,-.145,-.566,3.93,1.149,.081,col)
        for i in [-1,1]:
            box((i*5,3.11,5.53),(1.62,1.65,.97),'E8E3D6','lime')
            for j in range(6):box((i*5,2.24,5.27+j*.11),(1.36,.05,.062),'97988C')
    with part(building,'Terrace / open stair and ramp'):
        box((29.04,-4.623,.514),(6.12,2.146,1.144),'C7BDAB','lime')
        ground_rect(29.04,-4.623,6.12,2.146,1.086)
        for x1,x2 in ((25.98,27.6),(29.9,32.1)):
            block((x1+x2)/2,-5.695,x2-x1,.12,2.012)
            rail((x1,-5.695,1.09),(x2,-5.695,1.09),.99,5)
            box(((x1+x2)/2,-5.696,.496),(x2-x1,.08,.975),'4E4B45','lime')
        steps(28.75,-7.586,2.3,6,.315,.181)
        for x in [27.6,29.9]:
            rail((x,-7.586,.16),(x,-5.696,1.125),.94,5)
            block(x,-6.641,.096,1.94,2.08)
        with frame((22.92,-4.59,0),-pi/2):
            ramp(0,0,1.66,6.12,0,1.086,'ECE8DA')
            for side in [-1,1]:
                rail((side*.8,-3.06,0),(side*.8,3.06,1.086),.944,5)
                block(side*.8,0,.085,6.12,1.86)
        rail((32.08,-5.69,1.09),(32.08,-3.55,1.09),.97,5)
        block(32.08,-4.62,.09,2.15,2.11)
        with frame((24.65,-5.91,0),-pi/2,rigid=True):
            box((0,0,1.021),(.99,.46,2.046),'C3B89E','lime')
            block(0,0,.99,.46,2.052)
            box((0,-.245,1.63),(.941,.047,.593),'FFF9EB')
            decal((0,-.271,1.714),X*.82,Z*.238,'lettering')
            for j in range(2):box((.023,-.273,1.488-.055*j),(.53-j*.08,.011,.024),'D9673F')
            box((-.33,-.273,1.455),(.136,.012,.137),'DE693B')
            pipe((-.33,-.286,1.455),(-.33,-.297,1.455),.042,'FFEED8')


def run():
    land()
    landmarks()
    clinic()
    architecture()
    streets()
    planting()
    furnish()
    apartments()
    street_circuit()
    parking()
    playgrounds()
    deliver()


plaster='EFE7D4'
alabaster='FFFAED'
shutters=['EEEBDF','E2DED2','CAC8BD','D2D3CD','E6E5DC']


def window(x,z,w,h,shutter,grille=False):
    base=z-h/2
    box((x,-.036,z),(w+.168,.085,h+.164),'857F72')
    box((x,-.085,z),(w+.085,.069,h+.082),choice(shutters),'aluminium')
    box((x,-.131,z),(w,.039,h),choice(['52636A','36484F','353D3E','24363A','4D5251']),'glazing')
    box((x,-.136,base-.065),(w+.25,.225,.082),'E9E4D9','lime')
    for dx in (-.47,.011,.47):
        box((x+dx*w,-.17,z),(.044,.084,h),'EDEDE3','aluminium')
    if shutter>.06:
        n=max(1,int(h*shutter/.112))
        h0=z+h*.5
        bg=choice(shutters)
        for i in range(n):
            box((x,-.194,h0-(i+.5)*.112),(w-.076,.062,.103),vary(bg,u(.91,1.04)))
    if grille:
        for i in range(int(w/.127)+1):
            box((x-w*.48+i*.124,-.296,z),(.016,.027,h+.064),'E2E2D8','aluminium')
        for t in (-.39,.24):
            box((x,-.294,z+h*t),(w+.077,.028,.041),'F1EFE7','aluminium')


def condenser(x,z):
    box((x,-.43,z),(.897,.43,.582),'F0EEE3','lime')
    for i in (-1,1):
        box((x+.3*i,-.366,z-.339),(.046,.756,.061),'756E59','iron')
        beam((x+.3*i,-.698,z-.364),(x+.3*i,-.027,z-.747),.036,.029,'716753','iron')
    pipe((x-.11,-.639,z),(x-.11,-.676,z),.232,'6A7475','iron',16)
    pipe((x-.11,-.678,z),(x-.11,-.703,z),.081,'CFD2C4','aluminium',9)
    for i in range(-3,4):
        box((x-.11+i*.055,-.696,z),(.015,.02,.461),'EBE8DA','aluminium')
    box((x+.314,-.669,z+.129),(.144,.02,.052),'688584')


def flag(x,y,z,w=.67,h=1.12):
    def point(a,b):
        return (x+(a-.5)*w,y-.075*cos(a*tau*1.73+b*.8)-b*.18,z-h*b+.038*sin(6*a+2*b))
    for low,high,col in [(0,.085,'FFFFFF'),(.085,.184,'2D6EC7'),(.184,.82,'FFFEF7'),(.82,.919,'2C69B5'),(.919,1,'FFFFFF')]:
        steps=12
        pts=[point(i/steps,low+(high-low)*j/4) for j in range(5) for i in range(steps+1)]
        faces=[(i,i+13,i+14,i+1) for j in range(4) for i in range(j*13,j*13+12)]
        geo(pts,faces,col,'paint',soft=True)
    for s in (-1,1):
        tri=[(.5+s*.249*sin(a*tau/3),.5+s*.157*cos(a*tau/3)) for a in range(3)]
        for a,b in zip(tri,tri[1:]+tri[:1]):
            line=[V(point(a[0]+(b[0]-a[0])*i/8,a[1]+(b[1]-a[1])*i/8))-Y*.008 for i in range(9)]
            for p,q in zip(line,line[1:]):pipe(p,q,.011,'2164B7',sides=5)


def balcony(x,z,w,style,busy):
    d=1.22 if style!=1 else 1.03
    color=choice(['E7DCC0','EDE6CF','FFFFFA','E4DECB'])
    box((x,-d/2,z-.092),(w,d,.207),color,'lime')
    front=.64 if style==0 else .375
    box((x,-d,z+front*.5),(w,.162,front),color,'lime')
    box((x,-d,z+front-.012),(w+.048,.196,.057),'DCCFB7','lime')
    for side in (-1,1):
        box((x+side*(w*.5-.065),-d*.5,z+front*.5),(.146,d,front),color,'lime')
    rail_color=choice(['DADCCF','4A5555','E6E6DB']) if style==0 else 'E6E5DC'
    for j in range(3):
        v=z+front+(.45 if style==0 else .615)*(1-j/3)
        box((x,-d-.04,v),(w+.034,.045,.046),rail_color,'aluminium')
        for side in [-1,1]:
            box((x+side*w/2,-d/2,v),(.04,d,.046),rail_color,'aluminium')
    for j in range(6):
        box((x+(j/5-.5)*w,-d-.04,z+front+.284),(.038,.045,.65 if style!=0 else .516),rail_color,'aluminium')
    if busy:
        for _ in range(R.randint(1,4)):
            sx=x+u(-.39,.39)*w
            pot=choice(['B76543','77614A','FBF0D1','806448'])
            pipe((sx,-d+.24,z+front-.094),(sx,-d+.24,z+front+.17),.105,pot,sides=8,end=.158)
            for j in range(4):
                p=V((sx+u(-.115,.115),-d+.19+u(-.07,.12),z+front+.22))
                decal(p,V((cos(j*2),sin(j*2),0))*.56,Z*u(.38,.78),'shrub','CBE69C')
    if R.random()<.14:
        for j in range(4):
            box((x-.71+j*.467,-d-.087,z+.718),(.384,.052,u(.34,.707)),
                choice(['616D76','E2D9CA','DCCAB7','667C94','A7958C']))


def apartment(name,pos,yaw,width,depth,floors,style,far=False):
    with part(horizon if far else homes,name),frame((*pos,0),yaw):
        color=choice(['D7CBA9','E9E2C9','D6BA94']) if style==2 else choice(['F3EEDD','EEE9DE','E7DECE','FBF5DA'])
        lh=2.97
        stilt=2.51
        top=stilt+lh*floors
        box((0,depth/2,(stilt+top)*.5),(width,depth,top-stilt),color,'lime')
        box((0,depth/2,top+.084),(width+.16,depth+.13,.22),'E2D7C1','lime')
        box((0,depth*.56,1.16),(width*.956,depth*.781,2.77),'B8AE9A','lime')
        box((0,1.11,1.382),(width*.97,.113,2.29),'656455','lime')
        box((0,depth*.5,2.493),(width+.031,depth+.138,.27),'D4CBB7','lime')
        pillars=max(4,int(width/3.1))
        for i in range(pillars+1):
            x=(i/pillars-.5)*(width-.434)
            box((x,.19,1.187),(.321,.57,2.71),color,'lime')
            box((x,.16,2.22),(.614,.62,.36),'D8D2BA','lime')
            if i!=pillars:
                box((x+(width-.434)/pillars/2,.95,1.214),((width-.434)/pillars-.43,.041,2.347),'3B3932')
        block(0,depth/2,width,depth,top)
        n=round((width-2.6)/4.2)
        span=(width-2.6)/n
        if not far:
            # These rear elevations are now visible from the new streets.
            for i in range(floors):
                z=stilt+1.49+i*lh
                for j in range(2*n):
                    x=(j+.5-n)*span/2
                    shade=['697677','798182','3D4F4B','526165'][(j+3*i)%4]
                    box((x,depth+.045,z),(1.23,.094,1.37),shade,'glazing')
                    box((x,depth+.132,z-.713),(1.43,.341,.113),'E5DCC6','lime')
                    box((x,depth+.102,z),(.046,.041,1.42),'D7CDC0','aluminium')
                    if (i*3+j)%5<3:
                        h=.24+.218*((i+2*j)%5)
                        box((x,depth+.12,z+.68-h/2),(1.27,.059,h),'DDD8CB')
                    if (i*4+j)%7==0:
                        box((x,depth+.264,z-1.048),(.897,.48,.482),'C3BDAF','aluminium')
                        for v in range(3):
                            box((x,depth+.513,z-1.173+v*.113),(.721,.037,.056),'75766F')
        for level in range(floors):
            z=stilt+lh*level+.18
            if style==1:
                balcony(.64,z,width*.696,1,level%2==1)
            for j in range(n):
                x=(j-(n-1)/2)*span
                shutter=choice([0,.08,.22,.43,.68,.92,1,1]) if level>0 else choice([.48,.81,.92])
                open_bay=style==0 and j%3!=0
                if style==1:open_bay=abs(x)<width*.33
                if style==2:open_bay=j==1 and level>1
                if far:
                    box((x,-.07,z+1.27),(2.15,.152,1.46),choice(['505C5C','C0BEB1','969C94','665E50']),'glazing')
                    box((x,-.21,z+.54),(2.67,.46,.196),'E7DECA','lime')
                    continue
                if open_bay:
                    window(x,z+1.22,span*.688,2.21,shutter,level<1)
                    if style!=1:balcony(x,z,span*.862,style,R.random()<.47)
                else:
                    window(x,z+1.45,span*.447,1.32,shutter,level<1)
                if R.random()<.39:
                    condenser(x+span*.374,z+u(.83,1.36))
                if not open_bay and j%2==0:
                    window(x-span*.391,z+1.37,.57,1.03,.98)
            if style==0 and level==1 and name.startswith('07'):
                flag((1-(n-1)/2)*span+.53,-1.311,z+1.15)
            if style==1 and level==2:
                flag(1.09,-1.119,z+1.57)
        for k in (-1,1):
            x=k*(width/2-.53)
            pipe((x,-.17,.034),(x,-.17,top+.31),.058,'C3BCAB','lime',7)
            box((x,-.064,(top+stilt)*.5),(.192,.077,top-stilt),'DAD5C2','lime')
            for level in range(floors):
                z=stilt+lh*level+1.47
                box((x,-.153,z),(.26,.168,.154),'B6AD98','iron')
            with frame((k*width/2,depth/2,0),k*pi/2):
                for zlevel in range(floors):
                    z=stilt+zlevel*lh
                    for dx in (-depth*.27,.12,depth*.268):
                        if far:
                            box((dx,-.036,z+1.5),(1.42,.084,1.2),'676D66','glazing')
                        else:
                            window(dx,z+1.64,1.38 if dx!=.12 else .65,1.27,choice([.25,.6,.9,.98]),zlevel==0)
                            if R.random()<.21:condenser(dx+.68,z+.54)
        if style==1:
            gable=[(-width/2,0,top),(width/2,0,top),(width/2,0,top+.377),
                   (2.2,0,top+3.21),(-3.3,0,top+3.21),(-width/2,0,top+.48)]
            geo([V(v)+Y*t for t in (0,depth) for v in gable],
                [tuple(range(6)),tuple(reversed(range(6,12)))]+[(i,i+6,(i+1)%6+6,(i+1)%6) for i in range(6)],color,'lime')
            window(-.4,top+1.41,2.62,1.44,.42)
            balcony(-.41,top,5.24,1,False)
            box((-.4,-1.01,top+2.34),(5.61,2.11,.057),'CBC4A8','aluminium')
            for i in range(5):box((-2.95+1.26*i,-2,top+1.21),(.067,.067,2.36),'E6E3CD')
        else:
            box((0,depth*.56,top+.763),(width*.51,depth*.61,1.45),color,'lime')
            if style==2:box((0,-.52,top+.32),(width+.6,1.61,.157),'92553D','wood')
        roof=top+(3.25 if style==1 else 1.54)
        for i in range(3):
            x=i*2.22-2.5
            pipe((x,depth*.49,roof),(x,depth*.49,roof+1.31),.328,'EAE5D8','lime',10)
            box((x,depth*.49-1.21,roof+.48),(1.16,1.68,.099),'44535B','glazing',
                (X,V((0,.86,.51)),V((0,-.51,.86))))
        pipe((2.6,4,roof),(2.6,4,roof+2.38),.019,'6C6558','iron',5)
        for i in range(3):box((2.6,4,roof+2.34-.246*i),(1.5-.27*i,.036,.03),'635F55','iron')


def garden_steps():
    box((0,-.31,2.62),(6.1,1.28,.31),'B4AC9D','lime')
    steps(0,-3.72,2.63,4,.34,.157)
    box((0,-1.18,.274),(4.97,2.36,.712),'DED9C5','lime')
    ground_rect(0,-1.18,4.97,2.36,.632)
    for k in [-1,1]:
        rail((k*1.31,-3.794,.109),(k*1.31,-2.365,.63),.94,2,width=.046)
        rail((k*1.31,-2.365,.63),(k*1.31,-.66,.63),.94,2,width=.046)
        block(k*1.31,-2.196,.096,3.1,1.522)
        box((k*1.45,-2.174,.36),(.25,2.67,.933),'E0C7AB','lime')
        block(k*1.45,-2.17,.253,2.68,.83)
    box((0,-4.78,.009),(2.46,2.12,.044),'EFEADD','aggregate')


def kindergarten(number,x,w):
    with part(homes,f'Kindergarten {number} / screened yard'),frame((x,12.54,0)):
        box((0,3.22,1.73),(w-.74,3.94,3.64),'E5E2CF','lime')
        box((0,3.22,3.58),(w-.52,4.16,.23),'CBC9B8','lime')
        block(0,3.22,w-.74,3.94,3.7)
        with frame((0,1.25,0)):
            for i in range(5):
                window((i-2)*w*.174,1.82,w*.135,1.37,.16,True)
            for side in (-1,1):
                condenser(side*w*.31,4.06)
                box((side*w*.24,-.47,2.87),(w*.4,1.19,.09),'228C78','green enamel',
                    (X,V((0,.92,.392)),V((0,-.392,.92))))
        gate=-w*.21
        for a,b in [(-w/2,gate-.83),(gate-.83,gate+.83),(gate+.83,w/2)]:
            count=ceil((b-a)/1.58)
            for i in range(count):
                r=a+(b-a)*i/count
                s=a+(b-a)*(i+1)/count
                box(((r+s)/2,0,1.26),(s-r,.052,2.36),vary('368C67',u(.82,1.17)),'green enamel')
                box((r,-.046,1.28),(.055,.075,2.61),'485D53','iron')
                for j in range(1,9):
                    box((r+(s-r)*j/9,-.035,1.33),(.012,.014,2.29),'327958')
            for z in (.53,1.28,2.41):
                box(((a+b)/2,-.06,z),(b-a,.05,.039),'768877','iron')
        block(0,0,w,.12,2.55)
        for side in (-1,1):
            box((side*w/2,2.59,1.23),(.098,5.18,2.46),'347959')
            block(side*w/2,2.59,.1,5.18,2.46)
            rail((gate+side*.78,-1.22,0),(gate+side*.78,0,.53),.9,2,'A2AAA0')
            block(gate+side*.78,-.61,.07,1.22,1.42)
        steps(gate,-1.2,1.54,3,.4,.175)
        box((gate,-.09,1.5),(.045,.05,1.93),'D8DCBD','iron')
        flag(-w*.4,.95,4.62)
        pipe((-w*.4,.95,3.3),(-w*.4,.95,4.64),.023,'747D75')


def shutter_band(x,z,w,dark=False):
    # Sliding panels with a few open sections behind the narrow iron guard.
    count=round(w/.79)
    box((x,-.063,z+1.51),(w,.14,1.96),'39494E','glazing')
    for i in range(count):
        cx=x-w/2+(i+.5)*w/count
        shade=choice(shutters)
        box((cx-w/count/2,-.172,z+1.51),(.034,.062,2.01),shade,'aluminium')
        if R.random()<.18:continue
        height=choice([.7,1.33,1.91,1.91])
        box((cx,-.154,z+2.46-height/2),(w/count-.043,.041,height),shade)
        for j in range(int(height/.15)):
            box((cx,-.186,z+2.39-j*.15),(w/count-.05,.021,.022),'A19F94')
    color='3B4141' if dark else 'EEECE0'
    for h in (.47,1.04):
        box((x,-.34,z+h),(w,.038,.034),color,'iron')
    for j in range(ceil(w/.23)+1):
        box((x-w/2+j*w/ceil(w/.23),-.34,z+.75),(.018,.021,.56),color,'iron')


def residential_face(number,w,floors,rear):
    for level in range(floors):
        z=.12+level*2.97
        if number in (13,15):
            for s in (-1,1):
                shutter_band(s*w*.239,z,w*.45,True)
                condenser(s*(.64+level%2*.39),z+.48)
            if level==1:
                flag(2.04,-.4,z+1.04,.56,.79)
        elif number==11:
            for s in (-1,1):
                x=s*w*.181
                balcony(x,z,w*.346,1,(level+s)%3==0)
                window(x,z+1.32,w*.273,2.23,choice([.04,.48,.98]),level==0)
                condenser(s*w*.305,z+.69)
                window(s*w*.426,z+1.49,.88,1.16,.78)
            if level==floors-1:
                for i in range(-3,4):
                    box((i*w*.118,-1.04,z+1.38),(.12,.15,2.8),'E8E5DA','lime')
                box((0,-1.04,z+2.71),(w*.73,.18,.29),'DEDAC8','lime')
        elif number==9:
            for s in (-1,1):
                x=s*(w/2-.94)
                box((x,-.34,z+1.38),(1.56,.78,2.98),'D6C2A4','lime')
                with frame((x,-.73,0)):
                    window(0,z+1.51,1.24,1.57,.53,level==0)
                    box((0,-.19,z+.39),(1.91,.58,.78),'E3DDCC','lime')
                condenser(x-s*1.4,z+.64)
            shutter_band(0,z,w*.46)
            box((0,-.29,z+.31),(w*.48,.62,.62),'F1EDE0','lime')
        elif number==3 and rear:
            for i in range(-2,3):
                window(i*w*.17,z+1.63,.83,1.03,.22)
        else:
            for s in (-1,1):
                x=s*w*.213
                window(x,z+1.32,w*.249,2.05,choice([.1,.32,.75]),level==0)
                balcony(x,z,w*.334,0,(level+number)%3==0)
                if s==1:condenser(x+2.1,z+.78)


def residence(number,x,y,w,depth,floors,color):
    with part(homes,f'Building {number} / pilotis and flats'),frame((x,y,0),pi):
        high=number in (13,15)
        slab=3.68 if high else 2.82
        top=slab+floors*2.97
        box((0,depth/2,(top+slab)/2),(w,depth,top-slab),color,'lime')
        box((0,depth/2,slab-.09),(w+.06,depth+.08,.2),'DCD8CA','lime')
        block(0,depth/2,w,depth,top,slab-.19)
        for row in (.36,depth-2.19):
            for i in range(6):
                cx=(i/5-.5)*(w-.66)
                box((cx,row,slab/2),(.34,.49,slab),color,'lime')
                block(cx,row,.34,.49,slab)
        box((0,depth*.49,slab/2),(3.3,2.16,slab),'BBA98F','lime')
        block(0,depth*.49,3.3,2.16,slab)
        with frame((0,depth*.49-1.08,0),rigid=True):
            box((0,-.045,1.15),(2.97,.09,2.3),'344142','glazing')
            for dx in (-1.46,0,1.46):
                box((dx,-.118,1.15),(.055,.08,2.3),'ACADA6','aluminium')
            for i in range(3):
                for j in range(5):
                    box((.31+.36*i,-.136,.85+j*.219),(.34,.1,.204),'43423D','iron')
                    box((.31+.36*i,-.191,.89+j*.219),(.17,.012,.031),'DCD8BB')
        if number==9:garden_steps()
        with frame((0,0,slab)):
            residential_face(number,w,floors,False)
            with frame((0,depth,0),pi):
                residential_face(number,w,floors,True)
            for s in (-1,1):
                with frame((s*w/2,depth/2,0),s*pi/2):
                    for level in range(floors):
                        z=level*2.97
                        for k in (-1,1):
                            dx=k*depth*.29
                            window(dx,z+1.56,1.36,1.29,.57,level==0)
                            if number==11:
                                for a in (-1,1):
                                    box((dx+a*.93,-.39,z+1.48),(.14,.81,2.97),color,'lime')
                                for j in range(3):
                                    box((dx,-.76,z+.13+j*.32),(1.84,.14,.169),'BDB5A6','lime')
                            if number==3 and s==1:balcony(dx,z+.09,2.6,0,True)
                        condenser(.08,z+.85)
                    pipe((-.62,-.11,0),(-.62,-.11,top-slab),.048,'CECABA','lime')
        for side in (-1,1):
            with frame((0,0 if side<0 else depth,slab),0 if side<0 else pi):
                with frame((w/2-.41,-.086,.39),rigid=True):
                    box(zero,(.37,.046,.31),'157A7B','green enamel')
                    car_text(str(number),(0,-.028,0),.23 if number>9 else .125,.21,'F8F6E9')
                pipe((0,-.13,0),(0,-.13,top-slab),.055,'C3BCAB','lime')
        box((0,depth/2,top+.08),(w+.12,depth+.16,.17),'E3DCCE','lime')
        if number==11:
            box((0,depth/2,top+1.34),(w*.83,depth-.98,2.68),color,'lime')
            with frame((0,.49,top)):
                for dx in (-4.6,-2.9,2.9,4.6):window(dx,1.18,1.13,1.34,.68)
                box((0,-.11,1.98),(4.32,.25,1.23),'D8D1B6','lime')
                for s in (-1,1):
                    a,b=s*2.12,s*w*.418
                    geo([(a,0,2.65),(b,0,2.65),(a,0,3.53)],[(0,1,2)],color,'lime')
        else:
            box((0,depth*.58,top+.72),(w*.42,depth*.48,1.4),color,'lime')
            rail((-w/2,.12,top+.13),(w/2,.12,top+.13),.66,2,'525658')
        for dx in (-1.76,1.76):
            roof=top+(2.68 if number==11 else 1.42)
            pipe((dx,depth*.55,roof),(dx,depth*.55,roof+1.08),.29,'EEECE3','lime',10)
            box((dx,depth*.55-1,roof+.44),(.92,1.41,.08),'405160','glazing',
                (X,V((0,.86,.51)),V((0,-.51,.86))))


def architecture():
    kindergarten(2,-23,17.2)
    kindergarten(1,3.35,21.2)
    apartment('Behind kindergarten 2',(-23,19.18),0,16.6,5.35,4,2)
    apartment('Behind kindergarten 1',(3.35,19.18),0,18.8,5.35,5,0)
    residence(15,-46,-14.8,15,6.4,4,'D5B08B')
    residence(13,-27,-14.65,12.6,6.55,4,'D4B893')
    residence(11,-10.19,-14.32,16.2,6.25,4,'F3EEE4')
    residence(9,9.875,-13.9375,13.6,6.44,5,'DEC5A4')
    residence(7,23.26,-13.46,11.45,6.91,5,'D5C4AA')
    residence(5,35.24,-13.16,10.65,7.12,6,'F1F0E9')
    residence(3,46.85,-12.78,10.72,7.49,6,'F9F5EC')
    for name,cx,cy in [('Distant court',-37,39),('Across the road',-8,40),
                       ('Ochre skyline',32,40),('Western skyline',-61,40)]:
        apartment(name,(cx,cy),0,18.3,10,5,2,far=True)
    apartment('Beyond the pavilion',(47.32,9.4),-pi/2,17.6,5.8,6,2,far=True)


def rubble_wall(a,b,h=.58):
    start=V((*a,0)); dest=V((*b,0))
    length=(dest-start).length
    with frame(start,atan2(b[1]-a[1],b[0]-a[0])):
        box((length*.5,0,.5*h),(length,.338,h),'D2C39F','kurkar')
        block(length/2,0,length,.39,h)
        for j in range(3):
            w=length/ceil(length/.286)
            for i in range(ceil(length/.286)):
                pos=(w*(i+.5)+u(-.035,.035),-.164+u(-.046,.046),h*(.24+j*.31)+u(-.027,.027))
                axes=Matrix.Rotation(u(-.43,.43),3,'Y')
                box(pos,(w*u(.88,1.05),u(.109,.211),u(.123,.214)),
                    choice(['B39974','DDCA9F','C6B288','A78964','CCAE79','E0C9A1']),'kurkar',
                    (axes@X,Y,axes@Z))


@contextmanager
def moving_part(owner,root,name,pivot=(0,0,0)):
    first=len(park_meshes)
    with part(owner,root.name+' / '+name),frame(zero,rigid=True):
        yield
    for ob in park_meshes[first:]:
        ob.data.transform(Matrix.Translation(ob.location-V(pivot)))
        ob.location=pivot
        ob['piece']=name
        ob.parent=root


def coachwork(sections,color,mat='coachwork',soft=True):
    # Cross sections run from boot to nose, counterclockwise in the X/Z plane.
    n=len(sections[0])
    pts=[p for section in sections for p in section]
    faces=[]
    for k in range(0,len(pts)-n,n):
        for i in range(n):
            a,b=k+i,k+(i+1)%n
            faces.append((a,a+n,b+n,b))
    geo(pts,faces,color,mat,soft=soft)
    geo(sections[0],[tuple(range(n))],color,mat)
    geo(sections[-1],[tuple(reversed(range(n)))],color,mat)


def car_root(x,y,angle,name,*,height_above_ground=0,**model):
    index=len(nav['cars'])
    home=world((x,y,height_above_ground+.008))
    nav['cars'].append([round(home.x,5),round(home.y,5),-angle])
    root=bpy.data.objects.new(name+f' {index+1:02}',None)
    circuit.objects.link(root)
    root.location=home
    root.rotation_euler.z=angle
    root.empty_display_size=.1
    root['carIndex']=index
    if model:
        nav['cars'][-1].append(dict(name=name,**model))
        root['model']=name
    park_meshes.append(root)
    return root


def car(x,y,angle,shade,wagon=False,*,height=0):
    # A rounded late-nineties family saloon or estate on the shared 4.44 m parking footprint.
    index=len(nav['cars'])
    root=car_root(x,y,angle,'Estate' if wagon else 'Saloon',height_above_ground=height)
    trim,tyre='1A1E24',.31
    front,rear=(.77,1.36),(.77,-1.36)
    number=f'{(index*37+12)%90+10}-{(index*521+300)%900+100}-{(index*13+21)%90+10}'
    if wagon:
        roof=[(-2.02,1.0),(-1.95,1.43),(-1.87,1.468),(-1.4,1.478),(-.6,1.476),(0,1.466),
              (.24,1.445),(.4,1.405),(1.08,.895)]
        panes=[[(-.04,.95),(.92,.915),(.38,1.33),(.22,1.372),(-.04,1.385)],
               [(-1.0,.985),(-.12,.952),(-.12,1.392),(-1.0,1.412)],
               [(-1.86,1.012),(-1.08,.988),(-1.08,1.413),(-1.79,1.415),(-1.85,1.36)]]
        deck=[(-2.02,.852,.99),(-1.8,.869,1.0),(-1.4,.876,.99)]
        tail=[(.205,2.12),(.25,2.185),(.32,2.215),(.5,2.22),(.56,2.195),(.6,2.17),(.9,2.16),(.96,2.12)]
    else:
        roof=[(-1.38,.985),(-.9,1.34),(-.78,1.39),(-.5,1.424),(-.1,1.43),(.2,1.42),
              (.38,1.392),(1.08,.895)]
        panes=[[(-.04,.95),(.92,.915),(.36,1.33),(.2,1.362),(-.04,1.372)],
               [(-1.1,.99),(-.12,.952),(-.12,1.372),(-.5,1.37),(-.72,1.345),(-.88,1.3)]]
        deck=[(-1.95,.848,.975),(-1.7,.868,.985),(-1.38,.876,.985)]
        tail=[(.205,2.12),(.25,2.185),(.32,2.215),(.5,2.22),(.56,2.2),(.6,2.18),(.86,2.17),
              (.92,2.15),(.955,2.09)]
    compact_cabin(root,shade,roof,panes,'estate' if wagon else 'saloon',.862)
    with moving_part(circuit,root,'body'):
        nose,boot,door=compact_body(shade,deck+[(-1.0,.879,.968),(-.3,.88,.94),(.5,.88,.916),
                (1.08,.877,.895),(1.35,.872,.872),(1.62,.862,.84),(1.85,.846,.8)],(front,rear),tyre)
        head,grille=car_end(1,nose,[(.205,2.1),(.23,2.16),(.29,2.2),(.36,2.215),(.46,2.218),
                 (.52,2.205),(.56,2.19),(.62,2.19),(.69,2.175),(.74,2.12),(.775,2.02)],shade)
        back_point,back=car_end(-1,boot,tail,shade)
        lights=[(.4,.6,.66),(.45,.594,.69),(.52,.59,.705),(.62,.588,.712),(.72,.59,.712),
                (.8,.596,.706),(.87,.606,.694),(.92,.618,.68),(.955,.632,.664)]
        lamps=[(.45,.72,.85),(.56,.716,.858),(.7,.714,.862),(.82,.716,.86),(.91,.724,.852),
               (.96,.738,.84),(.985,.755,.825)]
        for s in [-1,1]:
            # Black window frames, flush handles, a rubbing strip and the four door cuts.
            for a,b in zip(panes,panes[1:]):
                pillar=[a[0],b[1],b[2],a[-1]]
                geo([(s*(.866-(h-.88)*.385),t,h) for t,h in pillar],[(0,1,2,3)[::s]],trim)
            door(s,[(.955,.905),(.95,.7),(.945,.45),(.93,.33),(.88,.27),(-.93,.27)],vary(shade,.55))
            door(s,[(-.085,.94),(-.082,.6),(-.08,.27)],vary(shade,.55))
            door(s,[(-1.1,.972),(-1.15,.8),(-1.13,.65),(-1.05,.5),(-.99,.35),(-.96,.27)],vary(shade,.55))
            for t in [.13,-.86]:
                oval((s*.879,t,.79),(.014,.072,.031),trim,n=16)
                beam((s*.892,t-.055,.79),(s*.892,t+.055,.79),.007,.012,vary(shade,1.08))
            beam((s*.885,-.96,.52),(s*.885,.93,.52),.016,.05,'2A2E33')
            beam((s*.888,-.96,.524),(s*.888,.93,.524),.012,.008,'A9B2B6')
            oval((s*.872,1.79,.7),(.01,.034,.017),'ED8824',n=10)
            beam((s*.835,-.98,.225),(s*.835,.98,.225),.05,.05,shade,'coachwork')
            headlight(head,grille,lights,s,5)
            grille(oval_lens(.905,.548,.045,.017),'E89A3C',.016,s)
            for rx,rz,tint,d in [(.075,.04,'2A2E34',.006),(.06,.031,'D9E0E4',.011),(.024,.014,'F4F4EE',.016)]:
                grille(oval_lens(.74,.31,rx,rz),tint,d,s)
            back([(u+.01,lo-.01,hi+.01) for u,lo,hi in lamps],'2A1014',.008,s)
            back([(.46,.733,.78),(.56,.73,.785),(.64,.73,.786)],'E8ECEC',.016,s,'coachwork')
            back(oval_lens(.86,.4,.05,.015),'9E1C24',.012,s)
        grille([(u,.6,.69) for u in [-.37,-.3,-.15,0,.15,.3,.37]],trim,.008)
        for h in [.618,.642,.666]:
            grille([(u,h,h+.009) for u in [-.35,0,.35]],'8F989D',.012)
        grille(oval_lens(0,.646,.058,.026),'CBD1D5',.018)
        grille(oval_lens(0,.646,.046,.019),'3A4149',.021)
        grille([(u,.24,.345) for u in [-.56,-.4,-.2,0,.2,.4,.56]],'1C2026',.01)
        for h in [.27,.305]:
            grille([(u,h,h+.008) for u in [-.54,0,.54]],'33393F',.014)
        grille([(-cos(pi*i/32),.5,.532) for i in range(33)],'2A2E34',.01)
        israeli_plate(1,head(0,.43)[1]+.004,.43,number)
        back([(-cos(pi*i/32),.455,.49) for i in range(33)],'2A2E34',.01)
        back([(u,.73,.845) for u in [-.44,-.2,0,.2,.44]],'3B1519',.012)
        back([(-.4,.864,.87),(.4,.864,.87)],vary(shade,.6),.004)
        israeli_plate(-1,back_point(0,.66)[1]-.004,.66,number)
        hatch_badge(back_point,'GLi',.6,.62,.07,.024,'C9CED2')
        pipe((-.52,-2.05,.24),(-.52,-2.27,.24),.032,'3A3D42',sides=14)
        if wagon:
            for s in [-1,1]:
                beam((s*.6,-1.8,1.515),(s*.6,.02,1.515),.034,.03,'2A2E33')
                for t in [-1.8,.02]:
                    beam((s*.6,t,1.47),(s*.6,t,1.515),.04,.06,'2A2E33')
    with moving_part(circuit,root,'tail'):
        for s in [-1,1]:
            back([(u,lo,hi) for u,lo,hi in lamps if u>.68],'E41B27',.02,s,'coachwork')
            back([(.46,.79,.85),(.56,.792,.856),(.68,.79,.86)],'C51824',.018,s,'coachwork')
    cover=['accent','206','malaga'][index%3]
    for s in [-1,1]:
        road_wheel(root,s,True,front,tyre,cover,16)
        road_wheel(root,s,False,rear,tyre,cover,16)


def road_wheel(root,side,front,axle,radius,cover,sides=28):
    x,y,z=side*axle[0],axle[1],radius
    name=('front' if front else 'rear')+('Right' if side>0 else 'Left')
    with moving_part(circuit,root,name,(x,y,z)):
        steps=48 if cover=='bx' else sides+4
        def disc(a,b,r,color,r2=None):
            pipe((x+a*side,y,z),(x+b*side,y,z),r,color,sides=40 if cover=='bx' else sides,end=r2)
        # Keep the spin pivot at the actual tyre radius, including on the smaller saloons.
        profile=[(-.076,.244),(-.079,.269),(-.064,.29),(-.051,.297),(-.03,.297),
                 (-.028,.292),(-.024,.297),(.021,.297),(.024,.292),(.027,.297),
                 (.054,.297),(.071,.287),(.08,.268),(.084,.229),(.081,.205),(.084,.198)]
        profile=[(d,r+(radius-.297)*max(0,(r-.244)/.053)) for d,r in profile]
        pts=[(x+side*d,y+r*cos(tau*j/steps),z+r*sin(tau*j/steps))
             for d,r in profile for j in range(steps)]
        faces=[]
        for k in range(0,len(pts)-steps,steps):
            for j in range(steps):
                a,b=k+j,k+(j+1)%steps
                faces.append((a,b,b+steps,a+steps)[::side])
        geo(pts,faces,'24282D',soft=True)
        disc(-.076,.074,.244,'202328',.205)
        disc(.079,.085,.202,'3D424A',.194)
        if cover!='bx':
            vents={'malaga':10,'206':6,'accent':5}[cover]
            silver='CCD0CF' if cover!='accent' else 'BFC1C1'
            disc(.085,.091,.193,'777E86',.184)
            disc(.091,.094,.182,silver,.177)
            disc(.094,.097,.169,'34373A' if cover=='malaga' else silver)
            for j in range(vents):
                angle=tau*(j+.5)/vents
                for depth,scale,shade in [(.098,1.13,'88898B'),(.099,.97,'202328')]:
                    pts=[]
                    for i in range(12):
                        t=tau*i/12
                        if cover=='206':
                            r=.141+scale*.023*cos(t)
                            a=angle+scale*.266*sin(t)
                        elif cover=='accent':
                            r=.13+scale*.037*cos(t)
                            a=angle+scale*(.428+.08*cos(t))*math.copysign(abs(sin(t))**.55,sin(t))
                        else:
                            r=.129+scale*.037*cos(t)
                            a=angle+scale*.196*sin(t)
                        pts.append((x+side*depth,y+r*cos(a),z+r*sin(a)))
                    geo(pts,[tuple(range(len(pts)))[::side]],shade)
                if cover=='malaga':
                    a=angle+pi/vents
                    beam((x+side*.1,y+.067*cos(a),z+.067*sin(a)),
                         (x+side*.1,y+.172*cos(a),z+.172*sin(a)),.023,.006,silver)
            disc(.097,.102,.099,silver,.077)
            disc(.102,.105,.065,'272A2D' if cover=='malaga' and front else silver)
            for j in range(4):
                a=tau*(j+.5)/4
                p=V((x+.106*side,y+.049*cos(a),z+.049*sin(a)))
                pipe(p,p+X*side*.003,.012,'282931',sides=8)
                pipe(p+X*side*.003,p+X*side*.005,.007,'878786',sides=6)
            disc(.105,.108,.028,'555B60' if cover!='accent' else '97999A')
            if cover=='accent':
                oval((x+side*.108,y,z),(.003,.025,.014),'3C4047',n=12,levels=4)
                for d in [-.009,.005]:
                    beam((x+side*.111,y+d,z-.009),(x+side*.111,y+d+.005,z+.009),.003,.003,silver)
                beam((x+side*.112,y-.006,z),(x+side*.112,y+.009,z),.003,.003,silver)
            return
        disc(.085,.093,.193,'B6BDC2',.186)
        disc(.093,.097,.186,'D2D5D6',.175)
        disc(.097,.103,.111,'BFC6CD',.098)
        disc(.103,.107,.052,'D6D9DA',.047)
        for count,dist,length,width,depth in [(12,.143,.037,.022,.097),(4,.072,.015,.014,.103)]:
            for j in range(count):
                a=tau*(j+.05)/count
                outline=[]
                for i in range(14):
                    u0=dist+length*cos(tau*i/14)
                    v=width*sin(tau*i/14)
                    outline.append((u0*cos(a)-v*sin(a),u0*sin(a)+v*cos(a)))
                for lift,scale,shade in [(.0007,1.08,'8E979F'),(.0016,.94,'303439')]:
                    pts=[(x+side*(depth+lift),y+dist*cos(a)*(1-scale)+dy*scale,
                          z+dist*sin(a)*(1-scale)+dz*scale) for dy,dz in outline]
                    geo(pts,[tuple(range(14))[::side]],shade)
        for h in [-.008,.004]:
            for t in [-1,1]:
                beam((x+.109*side,y+.017*t,z+h),(x+.109*side,y,z+.009+h),.005,.005,'656D74')


@lru_cache(None)
def lettering(text):
    # Bake Blender's built-in lettering into the same paint batch as the bumper.
    font=bpy.data.curves.new('Car lettering','FONT')
    font.resolution_u=4
    font.space_character=1.06
    font.offset=.009
    font.body=text
    label=bpy.data.objects.new('Car lettering',font)
    mesh=label.to_mesh()
    xy=np.array([v.co[:2] for v in mesh.vertices])
    xy=(xy-xy.min(axis=0))/np.ptp(xy,axis=0)-.5
    faces=[tuple(f.vertices) for f in mesh.polygons]
    label.to_mesh_clear()
    bpy.data.objects.remove(label)
    bpy.data.curves.remove(font)
    return xy,faces


def car_text(text,center,w,h,ink,end=-1):
    x,y,z=center
    xy,faces=lettering(text)
    geo([(x-end*u*w,y,z+v*h) for u,v in xy],faces,ink)


def hatch_badge(surface,text,u,z,w,h,ink):
    xy,faces=lettering(text)
    geo([surface(u+w*dx,z+h*dz,.012) for dx,dz in xy],faces,ink)


def israeli_plate(end,y,z,number):
    # Keep the number readable and the blue strip on the viewer's left at both ends.
    def at(x,h,depth):
        return (-end*x,y+end*depth,z+h)

    blue='10468F'
    box((0,y,z),(.544,.014,.124),'292D35')
    box(at(.024,0,.01),(.478,.009,.111),'FFD108')
    box(at(-.239,0,.01),(.048,.009,.111),blue)
    box(at(-.239,.025,.015),(.038,.002,.028),'FFFFFF')
    for s in [-1,1]:
        box(at(-.239,.025+s*.009,.0165),(.038,.0015,.003),blue)
        triangle=[at(-.239+dx,.025+s*dz,.0166) for dx,dz in [(0,.006),(-.0052,-.003),(.0052,-.003)]]
        for a,b in zip(triangle,triangle[1:]+triangle[:1]):beam(a,b,.0012,.0012,blue)

    car_text(number,at(.024,0,.016),.444,.079,'101214',end)
    car_text('IL',at(-.239,-.017,.016),.027,.026,'FFFFFF',end)


def bx_cabin(root,paint):
    trim='1B2027'
    # A single sloping plane for each flank keeps the window rubbers flush with the glass.
    def side_point(s,y,z,inset=0):
        return (s*(.805-(z-.875)*.435-inset),y,z)
    def glass_point(end,u,t):
        if end>0:
            return (u*(.746-.154*t),.974-.662*t+.036*(1-u*u),.906+.408*t+.016*(1-u*u))
        return (u*(.738-.14*t),-2.003+.972*t-.018*(1-u*u),.95+.368*t+.014*(1-u*u))
    windows=[
        [(-.078,.887),(.856,.871),(.28,1.302),(.196,1.311),(-.012,1.311)],
        [(-1.047,.909),(-.188,.89),(-.118,1.31),(-.846,1.306),(-.965,1.271)],
        [(-1.788,.982),(-1.093,.91),(-1.003,1.251),(-1.206,1.224)]]
    with moving_part(circuit,root,'glass'):
        for s in [-1,1]:
            for j,outline in enumerate(windows):
                pts=[side_point(s,y,z,.003) for y,z in outline]
                geo(pts,[tuple(range(len(pts)))[::s]],'354854' if j!=2 else '18232F','tinted glass')
            rows=5
            pts=[glass_point(s,j/8,i/rows) for i in range(rows+1) for j in range(-8,9)]
            faces=[(k,k+17,k+18,k+1)[::s] for k in range(rows*17) if k%17!=16]
            geo(pts,faces,'536F8B' if s>0 else '2C414F','tinted glass',soft=True)
    with moving_part(circuit,root,'body'):
        roof=[]
        for y,h,w in [(-1.096,1.317,.597),(-1.025,1.344,.619),(-.82,1.353,.626),
                      (-.32,1.36,.626),(.198,1.352,.622),(.313,1.338,.607),(.347,1.321,.601)]:
            roof.append([(-w,y,h-.028),(w,y,h-.028),(w-.01,y,h-.01),(.45,y,h-.002),
                         (0,y,h),(-.45,y,h-.002),(.01-w,y,h-.01)])
        coachwork(roof,paint)
        for s in [-1,1]:
            for outline in windows:
                pts=[side_point(s,y,z) for y,z in outline]
                for a,b in zip(pts,pts[1:]+pts[:1]):beam(a,b,.023,.022,trim)
            for shape,col in [
                ([(-.204,.88),(-.065,.88),(.004,1.32),(-.134,1.32)],trim),
                ([(.847,.862),(.944,.86),(.344,1.321),(.27,1.32)],paint),
                ([(-2.039,.926),(-1.797,.894),(-1.754,.987),(-1.199,1.218),(-.95,1.26),
                  (-.81,1.313),(-1.078,1.332)],paint),
                ([(-1.106,.903),(-1.033,.9),(-.933,1.295),(-1.085,1.258)],trim),
                ([(-1.816,.9),(-1.063,.902),(-1.094,.934),(-1.776,.988)],trim),
                ([(.61,.869),(.873,.852),(.721,.99)],trim)]:
                geo([side_point(s,y,z) for y,z in shape],[tuple(range(len(shape)))[::s]],col,'coachwork' if col==paint else 'paint')
            beam(side_point(s,-1.023,1.313),side_point(s,.312,1.317),.036,.034,paint,'coachwork')
            beam(side_point(s,-1.996,.928),side_point(s,-1.073,1.316),.05,.049,paint,'coachwork')
            beam(side_point(s,.919,.872),side_point(s,.317,1.317),.045,.048,paint,'coachwork')
            for end in [-1,1]:
                for t in [0,1]:
                    a=glass_point(end,s,t)
                    b=side_point(s,a[1],a[2])
                    beam(a,b,.055,.04,paint,'coachwork')
                a,b=glass_point(end,s,0),glass_point(end,s,1)
                beam(a,b,.026,.023,trim)
                beam(V(a)+X*s*.026,V(b)+X*s*.026,.054,.038,paint,'coachwork')
                for t in [0,1]:
                    for i in range(8):
                        beam(glass_point(end,s*i/8,t),glass_point(end,s*(i+1)/8,t),.019,.015,trim)
            for j in range(5):
                h=.872+.014*j
                beam((.83*s,-1.811,h),(.842*s,-1.481,h-.012),.009,.006,'5F6060')
            # Grey mirror caps, dark boots and the small fixed front triangles.
            beam((.777*s,.758,.913),(.889*s,.719,.941),.071,.057,trim)
            box((s*.903,.71,.952),(.19,.088,.092),trim)
            cap=[]
            for t,w,h in [(.717,.1,.051),(.755,.096,.048),(.775,.081,.037),(.78,.065,.028)]:
                cap.append([(s*.903+u,t,.962+v) for u,v in [(-w+.019,-h),(w-.018,-h),(w,-h+.015),
                            (w,h-.016),(w-.018,h),(-w+.019,h),(-w,h-.014),(-w,-h+.019)]])
            coachwork(cap,'868E9B',mat='paint')
            box((s*.903,.661,.961),(.17,.01,.083),'93A7B5')
            for y in [.09,-.865]:
                box((s*.352,y,.522),(.515,.425,.128),'4C4A49')
                box((s*.352,y-.171,.793),(.494,.149,.52),'524F4B',axes=(X,Y*.98+Z*.2,Z*.98-Y*.2))
                for dx in [-.067,.067]:
                    pipe((s*.352+dx,y-.223,1.01),(s*.352+dx,y-.223,1.108),.011,'868883')
                oval((s*.352,y-.228,1.121),(.148,.067,.097),'79756E',n=14)
        box((0,.731,.91),(1.46,.364,.072),'232831')
        box((0,-.751,.909),(1.52,2.485,.039),'323236')
        box((0,.37,1.24),(.218,.043,.061),trim)
        steering=[V((.35+.161*cos(tau*i/20),.504+.058*sin(tau*i/20),.932+.134*sin(tau*i/20))) for i in range(20)]
        for a,b in zip(steering,steering[1:]+steering[:1]):pipe(a,b,.014,'252831',sides=7)
        beam(steering[14],(.35,.504,.938),.054,.038,trim)
        for end in [-1,1]:
            blade=[V(glass_point(end,i/10,.082+.032*sin(i*.38)))+Y*end*.009 for i in range(-2,10)]
            for a,b in zip(blade,blade[1:]):beam(a,b,.015,.013,trim)
            beam(glass_point(end,-.14,0),blade[7],.015,.018,trim)
        for i in range(2):
            box(V(glass_point(1,.81+i*.093,.154))+Y*.008,(.06,.009,.044),'AFD3DF')
        for j in range(7):
            a=V((0,.246-.061*j,1.346+.024*j-.0015*j*j))
            b=V((0,.246-.061*(j+1),1.346+.024*(j+1)-.0015*(j+1)**2))
            pipe(a,b,.0045,trim,sides=6)


def bx1985(x,y,angle):
    front,rear=(.71,1.343),(.682,-1.312)
    root=car_root(x,y,angle,'1985 Citroën BX',width=1.68,length=4.23,height=1.36,front=front,rear=rear)
    paint='EAE1CE'
    trim='252931'
    # The rear cutout only exposes the bottom of the wheel; the front has a flat, flared brow.
    profile=[(-2.048,.344),(-1.821,.25),(-1.739,.245),(-1.68,.408),(-1.579,.448),
             (-1.163,.448),(-1.078,.433),(-.968,.39),(-.779,.245),(-.128,.263),
             (.906,.285),(.971,.29),(.992,.517),(1.018,.606),(1.065,.647),
             (1.143,.662),(1.528,.659),(1.6,.637),(1.654,.594),(1.855,.29),
             (1.885,.295),(1.969,.33),(2.015,.366)]
    def width(y):
        return .838-max(0,abs(y)-1.69)*.096-max(0,abs(y)-1.962)*.284
    with moving_part(circuit,root,'body'):
        box((0,0,.363),(1.192,3.547,.245),'22272B')
        sections=[]
        for t,low in profile:
            w=width(t)
            high=.887-.02*t-max(0,t-.906)*.074
            mid=max(low+.026,.593)
            edge=[(w-.021,t,low),(w-.007,t,low+.014),(w,t,mid),(w-.01,t,high-.02),
                  (w-.034,t,high),(.617,t,high+.012),(0,t,high+.021)]
            sections.append(edge+[(-a,b,c) for a,b,c in edge[-2::-1]])
        coachwork(sections,paint,soft=False)
        for s in [-1,1]:
            for start,end in [(2,8),(11,19)]:
                liner=[(.571*s,t,h-.006) for t,h in profile[start:end+1]]
                geo(liner,[tuple(range(len(liner)))],'1D2024')
                for j in range(start,end):
                    a,h=profile[j];b,k=profile[j+1]
                    beam((s*(width(a)-.009),a,h+.009),(s*(width(b)-.009),b,k+.009),.026,.023,paint,'coachwork')
                    geo([(s*u,t,v-.003) for u,t,v in [(.56,a,h),(.805,a,h),(.805,b,k),(.56,b,k)]],
                        [(3,2,1,0)[::s]],'252830')
            for ax,ay in [front,rear]:
                pipe((s*.533,ay,.29),(s*.63,ay,.29),.33,'24262A',sides=28)
            for a,b in [(-2.04,-1.96),(-1.96,-1.67),(-1.67,.984),(1.65,1.918),(1.918,2.047)]:
                beam((s*(width(a)+.003),a,.595),(s*(width(b)+.003),b,.595),.014,.027,trim)
            beam((s*.793,-.79,.228),(s*.793,.951,.268),.062,.038,trim)
            for t,z0 in [(-1.123,.45),(-.125,.268),(.889,.29)]:
                pts=[(s*.832,t,.871-.019*t),(s*.841,t-.018,.592),(s*.829,t+.016,z0)]
                for a,b in zip(pts,pts[1:]):beam(a,b,.009,.009,'8F887C')
            for t in [-.961,.019]:
                z=.79-.019*t
                box((s*.837,t,z),(.021,.153,.052),'3C3D3D')
                box((s*.853,t,z+.008),(.017,.14,.021),trim)
            pipe((s*.832,-.038,.709),(s*.85,-.038,.709),.014,trim,sides=10)
            beam((s*.635,.962,.885),(s*.715,2.016,.755),.008,.006,'BEB6A7')
            # Recessed rectangular lenses with an amber wraparound indicator.
            def lens(u,h):
                return (s*u,2.084-(h-.59)*.268-(u-.36)*.038,h)
            for gap,low,high,inner,outer,shade in [(.004,.583,.76,.318,.739,trim),(.008,.597,.745,.334,.729,'8D9BAE'),
                                                    (.011,.611,.669,.341,.724,'D6E0E7'),(.012,.707,.733,.352,.715,'DAE6F0')]:
                geo([V(lens(u,h))+Y*gap for u,h in [(inner,low),(outer,low),(outer,high),(inner,high)]],
                    [(3,2,1,0)[::s]],shade)
            for j in range(19):
                u0=.349+.02*j
                beam(V(lens(u0,.605))+Y*.015,V(lens(u0,.738))+Y*.015,.002,.002,'D4DCE4' if j%2 else '9EA6B1')
            corners=[(.73,2.081),(.788,2.043),(.814,1.996),(.829,1.918)]
            for (u,a),(v,b) in zip(corners,corners[1:]):
                beam((s*u,a,.639),(s*v,b,.639),.024,.092,'D77613')
                beam((s*u,a,.653),(s*v,b,.653),.027,.008,'F49A30')
                beam((s*u,a,.587),(s*v,b,.587),.029,.014,trim)
                geo([(s*u,a,.685),(s*v,b,.685),(s*.72,1.966,.747)],[(0,1,2)[::-s]],paint,'coachwork')
        # Flush centre panel, slim lower grille, creased body-colour bumpers.
        box((0,2.059,.675),(.663,.041,.152),paint,'coachwork',axes=(X,Y*.976+Z*.217,Z*.976-Y*.217))
        for end in [-1,1]:
            sections=[]
            for t,w,z,h in [(1.789,.816,.246,.584),(1.941,.81,.276,.584),
                            (2.084,.791,.321,.578),(2.115,.763,.381,.558)]:
                sections.append([(-w+.047,t*end,z),(w-.047,t*end,z),(w,t*end,z+.039),
                                 (w,t*end,h-.014),(w-.012,t*end,h),(-w+.012,t*end,h),(-w,t*end,h-.014),(-w,t*end,z+.039)])
            coachwork(sections[::end],vary(paint,.929),soft=False)
            for h in [.422,.497,.561]:
                box((0,end*2.116,h),(1.52,.005,.008),vary(paint,.79))
            box((0,end*2.078,.58),(1.512,.029,.022),trim)
            israeli_plate(end,end*2.123,.481,'29-099-85')
        geo([(-.63,2.123,.403),(.63,2.123,.403),(.556,2.096,.314),(-.556,2.096,.314)],
            [(0,1,2,3)],'242B31')
        for h in [.675,.697]:
            for s in [-1,1]:
                beam((-.174+s*.038,2.092,h-.026),(-.174,2.092,h),.011,.009,'91979A')
        box((0,-2.048,.716),(1.511,.043,.234),trim)
        box((0,-2.081,.767),(.705,.03,.075),'383E44')
        box((0,-2.087,.666),(.172,.02,.047),'B2B7B9')
        for s in [-1,1]:
            for h,shade in [(.801,'D47A29'),(.751,'B3C0CB'),(.644,'8E1923')]:
                box((s*.571,-2.078,h),(.346,.035,.042),shade)
            for j in range(8):
                box((s*.585,-2.099,.62+j*.027),(.36,.008,.005),trim)
    with moving_part(circuit,root,'tail'):
        for s in [-1,1]:
            box((s*.576,-2.098,.696),(.343,.013,.054),'E01D2A')
    bx_cabin(root,paint)
    for side in [-1,1]:
        road_wheel(root,side,True,front,.297,'bx')
        road_wheel(root,side,False,rear,.297,'bx')


def molding(points,width,shade,mat='paint'):
    for a,b in zip(points,points[1:]):
        beam(a,b,width,width,shade,mat)


def compact_body(paint,profile,axles,radius,angular=False):
    # Longitudinal stations give the half-width and deck height. Cut the wheel
    # openings at the same axle locations that support the car in the game.
    along,widths,heights=zip(*profile)
    stations=set(along)
    arch=radius+.039
    for _,y in axles:
        stations.update(y+arch*cos(pi*i/16) for i in range(17))
        stations.update((y-arch-.015,y+arch+.015))
    sections=[]
    stations=sorted(stations)
    for y in stations:
        w=np.interp(y,along,widths)
        h=np.interp(y,along,heights)
        gap=min(abs(y-axle) for _,axle in axles)
        low=radius+sqrt(max(0,arch**2-gap**2)) if gap<=arch+1e-6 else .205
        if angular:
            crease=.678-.022*y
            side=[(w-.038,low),(w-.012,low+.017),(w,crease-.006),(w,crease),
                  (w-.016,h-.038),(w-.028,h-.013),(w-.09,h)]
        else:
            side=[(w-.047,low),(w-.018,low+.012),(w-.007,low+.042),
                  (w,(low+h)/2),(w-.004,h-.099),(w-.017,h-.047),
                  (w-.038,h-.019),(w-.088,h-.005),(w-.24,h)]
        arc=[(a,y,b) for a,b in side]
        sections.append(arc+[(0,y,h)]+[(-a,b,c) for a,b,c in reversed(arc)])
    colors=paint
    if angular:
        band=['515357']*3+[paint]*(len(sections[0])-7)+['515357']*4
        colors=band*(len(sections)-1)
    coachwork(sections,colors,soft=not angular)
    box((0,0,.265),(1.182,axles[0][1]-axles[1][1]+.59,.129),'222428')
    for s in [-1,1]:
        for x,y in axles:
            rim=[]
            for i in range(17):
                a=pi*i/16
                t=y+arch*cos(a)
                w=np.interp(t,along,widths)
                for dr,dw in [(-.002,-.046),(0,.004),(.014,.009),(.038,-.007)]:
                    rim.append((s*(w+dw),y+(arch+dr)*cos(a),radius+(arch+dr)*sin(a)))
            faces=[(k,k+4,k+5,k+1)[::-s] for k in range(64) if k%4!=3]
            geo(rim,faces,paint,'coachwork',soft=not angular)
            liner=[(s*(x-.09),b,c) for _,b,c in rim[::4]]
            geo(liner,[tuple(range(len(liner)))[::s]],'17191D')

    def door_seam(side,path,color):
        # Follow the changing shoulder profile instead of drawing a chord through the door.
        points=[]
        for (y0,z0),(y1,z1) in zip(path,path[1:]):
            dy,dz=y1-y0,z1-z0
            length=math.hypot(dy,dz)
            steps=ceil(length/.032)
            for i in range(1 if points else 0,steps+1):
                y,z=y0+dy*i/steps,z0+dz*i/steps
                idx=np.searchsorted(stations,y)
                radii=[]
                for section in sections[idx-1:idx+1]:
                    xs,_,zs=zip(*section[:len(section)//2])
                    radii.append(np.interp(z,zs,xs))
                x=np.interp(y,stations[idx-1:idx+1],radii)
                for t in [-.0025/length,.0025/length]:
                    points.append((side*(x+.003),y+dz*t,z-dy*t))
        geo(points,[(k,k+1,k+3,k+2)[::side] for k in range(0,len(points)-2,2)],color)
    return sections[-1],sections[0],door_seam


def car_end(end,edge,depths,paint,angular=False):
    # Project trim and lenses onto the same curved cap as the bumper and bonnet.
    widths,_,heights=zip(*edge[:len(edge)//2])
    seam=abs(edge[0][1])
    levels,reach=zip(*depths,(heights[-1],seam))
    def point(u,h,lift=0):
        w=np.interp(h,heights,widths)
        d=np.interp(h,levels,reach)
        curve=sqrt(max(0,1-u**(12 if angular else 4)))
        return (u*(w+lift),end*(seam+(d-seam)*curve+lift),h)
    rows=sorted(set(heights+levels))
    pts=[point(-cos(pi*i/32),h) for h in rows for i in range(33)]
    faces=[(k,k+33,k+34,k+1)[::end] for k in range(len(pts)-33) if k%33!=32]
    colors=paint
    if angular:
        colors=['515357' if rows[k//32]<.678-.022*end*seam else paint for k in range(len(faces))]
    geo(pts,faces,colors,'coachwork',soft=not angular)
    geo(pts[:33],[tuple(range(33))[::end]],'242629')

    def strip(columns,color,lift=.006,side=1,mat='paint'):
        pts=[point(side*u,low+(high-low)*t,lift) for u,low,high in columns for t in (0,.5,1)]
        faces=[(k,k+1,k+4,k+3)[::end*side] for k in range(len(pts)-3) if k%3!=2]
        geo(pts,faces,color,mat,soft=True)
    return point,strip


def compact_cabin(root,paint,roofline,windows,style,waist=None):
    trim='191D23'
    square=style=='malaga'
    waist=waist or (.787 if style=='accent' else .796)
    def side(s,y,z):
        return (s*(waist-(z-.88)*.385),y,z)
    def screen(end,u,t):
        y0,z0=roofline[-1 if end>0 else 0]
        y1,z1=roofline[-2 if end>0 else 1]
        y=y0+(y1-y0)*t
        z=z0+(z1-z0)*t
        bow=(1-u*u)*(1-t)
        return V(side(u,y+end*bow*(.046 if square else .078),z))+Z*.028*(1-u*u)
    across=[i/10*.936 for i in range(-10,11)]
    with moving_part(circuit,root,'glass'):
        for s in [-1,1]:
            for pane in windows:
                geo([side(s,y,z) for y,z in pane],[tuple(range(len(pane)))[::s]],'344753','tinted glass')
            pts=[screen(s,u,j/5) for j in range(6) for u in across]
            faces=[(k,k+21,k+22,k+1)[::s] for k in range(105) if k%21!=20]
            geo(pts,faces,'527493' if s>0 else '354955','tinted glass',soft=True)
    with moving_part(circuit,root,'body'):
        # Cut the side windows out of one continuous painted surround.
        paths=[roofline,*windows]
        faces=geometry.tessellate_polygon(paths)
        roof=[]
        for y,z in roofline[1:-1]:
            w=side(1,y,z)[0]
            roof.append([(-w,y,z-.022),(w,y,z-.022),(w,y,z),(w*.91,y,z+.011),
                         (w*.62,y,z+.022),(0,y,z+.028),(-w*.62,y,z+.022),(-w*.91,y,z+.011),(-w,y,z)])
        coachwork(roof,paint,soft=not square)
        for s in [-1,1]:
            geo([side(s,y,z) for path in paths for y,z in path],[tri[::-s] for tri in faces],paint,'coachwork')
            for pane in windows:
                molding([side(s,*p) for p in pane+pane[:1]],.023,trim)
            molding([side(s,y,z) for y,z in roofline],.024,paint,'coachwork')
            molding([side(s*.91,y,z+.012) for y,z in roofline[1:-1]],.012,trim)
            for end in [-1,1]:
                pts=[screen(end,s*u,t) for t in [0,1] for u in [.936,1]]
                geo(pts,[(0,2,3,1)[::s*end]],paint,'coachwork')
                beam(pts[0],pts[2],.018,.021,trim)
            molding([screen(s,u,1) for u in across],.019,trim)
            seal=.044 if style=='accent' and s<0 else .018
            molding([screen(s,u,seal+.067*u*u)+Y*s*.006 for u in across],.019,trim)
        for s in [-1,1]:
            base=screen(1,s*.47,.038)
            blade=[screen(1,s*.46+i*.075,.095+i*.003)+Y*.012 for i in range(-4,5)]
            molding(blade,.016,trim)
            beam(base,blade[5],.02,.018,trim)
            # Mirror boots, caps and recessed glass.
            y=roofline[-1][0]-.163
            arm,cap=waist+.095,waist+.111
            beam(side(s,y,.918),(arm*s,y-.046,.976),.056,.046,trim)
            oval((s*cap,y-.044,.981),(.115,.077,.068),trim,n=16)
            if style!='malaga' and style!='accent':
                oval((s*cap,y-.028,1.005),(.113,.076,.051),paint,'coachwork',n=16)
            oval((s*cap,y-.116,.983),(.097,.013,.049),'758A99',n=12)
            for t in [.072,-.782]:
                box((s*.344,t-.144,.782),(.47,.128,.475),'3C4045',axes=(X,Y*.985+Z*.171,Z*.985-Y*.171))
                for dx in [-.063,.063]:
                    pipe((s*.344+dx,t-.2,.99),(s*.344+dx,t-.2,1.114),.008,'8C9090',sides=6)
                oval((s*.344,t-.206,1.108),(.147,.077,.105),'44464A',n=12)
        box((0,.663,.898),(1.377,.383,.072),'282C33')
        box((0,-.785,.942),(1.374,.957,.04),'393C41')
        y,z=roofline[-2]
        beam((0,y-.021,z+.018),(0,y+.023,z-.084),.018,.018,trim)
        oval((0,y+.023,z-.084),(.104,.026,.034),trim,n=12)
        steering=[(.348+.148*cos(tau*i/18),.49+.059*sin(tau*i/18),.931+.131*sin(tau*i/18)) for i in range(19)]
        molding(steering,.024,trim)
        if not square and style!='saloon':
            diagonal=style=='accent'
            blade=[screen(-1,-.44+i*.07,.414-i*.037) if diagonal else screen(-1,-.48+i*.072,.128)
                   for i in range(-5,6)]
            blade=[p-Y*.013 for p in blade]
            molding(blade,.017,trim)
            beam(screen(-1,0,.063)-Y*.018,blade[5],.028,.022,trim)
            oval(screen(-1,0,.063)-Y*.02,(.031,.022,.028),trim,n=10)
        if style=='accent':
            # Small blue-and-gold shield at the top of the rear window in the photograph.
            crest=[(-.057,.045),(0,.038),(.057,.045),(.048,.006),(.028,-.033),(0,-.052),(-.028,-.033),(-.048,.006)]
            for scale,depth,color in [(1,.004,'F1EAD9'),(.88,.006,'164D88')]:
                geo([screen(-1,u*scale,.908+v*scale)-Y*depth for u,v in crest],
                    [tuple(range(len(crest)))[::-1]],color)
            beam(screen(-1,-.043,.915)-Y*.008,screen(-1,.043,.915)-Y*.008,.009,.009,'F4C35B')
            oval((.093,-1.377,.973),(.143,.094,.059),'373B42',n=16)
            oval((.093,-1.453,.982),(.106,.018,.029),'9C262B',n=12)


def malaga1988(x,y,angle):
    front,rear=(.7,1.325),(.705,-1.123)
    root=car_root(x,y,angle,'1988 SEAT Málaga',width=1.65,length=4.273,height=1.4,front=front,rear=rear)
    paint,trim,tyre='D5D6D5','202226',.29
    roof=[(-1.477,.91),(-.846,1.345),(-.722,1.363),(-.251,1.372),(.302,1.365),(.427,1.345),(.994,.849)]
    panes=[[(-1.136,.937),(-.127,.909),(-.047,1.32),(-.771,1.316),(-1.176,.989)],
           [(-.018,.905),(.825,.882),(.852,.919),(.359,1.315),(.065,1.32)]]
    compact_cabin(root,paint,roof,panes,'malaga')
    with moving_part(circuit,root,'body'):
        nose,boot,_=compact_body(paint,[(-1.683,.803,.953),(-1.48,.821,.945),(-.84,.825,.929),
             (.11,.825,.908),(.982,.825,.878),(1.332,.824,.837),(1.743,.806,.789)],(front,rear),tyre,True)
        head,grille=car_end(1,nose,[(.205,2.023),(.239,2.081),(.36,2.109),(.38,2.1365),(.483,2.1365),
                  (.503,2.094),(.53,2.066),(.706,2.046),(.737,2.017)],paint,True)
        _,back=car_end(-1,boot,[(.205,2.018),(.272,2.082),(.384,2.111),(.404,2.1365),(.493,2.1365),
                  (.514,2.081),(.56,2.065),(.847,2.065),(.904,2.04),(.928,1.983)],paint,True)
        for s in [-1,1]:
            # Fixed triangular vent, black centre pillar and the two-tone side rubbing strips.
            beam((s*.781,-.864,.928),(s*.628,-.765,1.318),.024,.021,trim)
            pillar=[panes[0][1],panes[1][0],panes[1][-1],panes[0][2]]
            geo([(s*(.798-(h-.88)*.385),t,h) for t,h in pillar],[(0,1,2,3)[::s]],trim)
            for a,b,w in [(-1.671,-1.455,.814),(-.79,.991,.823),(1.657,1.74,.814)]:
                beam((s*w,a,.421-.009*a),(s*w,b,.421-.009*b),.027,.093,trim)
            box((s*.812,.096,.264),(.026,1.772,.096),trim)
            box((s*.829,.096,.283),(.009,1.766,.018),'BCBFBC')
            for t,bottom in [(-1.12,.63),(-.077,.232),(.951,.232)]:
                h=.895-.027*t
                molding([(s*.813,t,h),(s*.83,t,.678-.022*t),(s*.817,t,bottom)],.008,'393C41')
            for t in [-.974,.069]:
                box((s*.822,t,.783-.025*t),(.022,.172,.058),trim)
                box((s*.836,t,.794-.025*t),(.012,.122,.017),'454549')
            pipe((s*.826,.023,.783),(s*.842,.023,.783),.009,'A8AAA7',sides=8)
            molding([(s*.62,1.026,.875),(s*.606,1.332,.837),(s*.586,1.742,.789),head(s*.74,.736)],.006,'9EA19F')
            grille([(u,.534,.71) for u in [.482,.57,.74,.82,.89,.941]],trim,.008,s)
            grille([(u,.548,.696) for u in [.497,.591,.731,.818,.891,.925]],'AEB6B7',.013,s)
            for h,col in [(.56,'CAD0CB'),(.584,'F4F1DA'),(.643,'E4E2D4'),(.672,'F8F5E2')]:
                grille([(u,h,h+.018) for u in [.506,.68,.813,.897,.918]],col,.016,s)
            for k in range(12):
                q=s*(.515+k*.035)
                beam(head(q,.55,.018),head(q,.696,.018),.003,.003,'A9AFAB')
            grille([(.56,.39,.466),(.68,.39,.466),(.807,.39,.466)],'DA8126',.023,s)
            back([(u,.586,.809) for u in [.497,.714,.829,.929,.971]],trim,.008,s)
            back([(u,.742,.797) for u in [.513,.714,.829,.929,.957]],'DF8022',.015,s)
            back([(.514,.606,.726),(.635,.606,.726)],'D0CDCA',.014,s)
        for trim_panel in [grille,back]:
            trim_panel([(-cos(pi*i/32),.392,.482) for i in range(33)],trim,.012)
        grille([(-.486,.53,.712),(.486,.53,.712)],'171A20',.006)
        for j in range(5):
            h=.548+j*.032
            grille([(-.482,h,h+.011),(.482,h,h+.011)],'373B41',.011)
        box((0,2.071,.619),(.095,.018,.114),'1F2429')
        car_text('S',(0,2.082,.62),.058,.078,'D9D9D2',1)
        back([(-.51,.58,.811),(.51,.58,.811)],'303236')
        car_text('SEAT',(-.451,-2.078,.846),.193,.032,'383A3D')
        car_text('MALAGA',(.461,-2.078,.846),.214,.032,'383A3D')
        israeli_plate(1,2.153,.422,'83-944-88')
        israeli_plate(-1,-2.076,.684,'83-944-88')
    with moving_part(circuit,root,'tail'):
        for s in [-1,1]:
            back([(u,.603,.726) for u in [.656,.795,.887,.926,.959]],'F12725',.016,s)
    for s in [-1,1]:
        road_wheel(root,s,True,front,tyre,'malaga')
        road_wheel(root,s,False,rear,tyre,'malaga')


def oval_lens(u,z,rx,rz):
    return [(u+rx*sin(i*.258),z-rz*cos(i*.258),z+rz*cos(i*.258)) for i in range(-6,7)]


def headlight(point,strip,outline,side,split):
    strip(outline,'191F27',.008,side)
    inner=[(u,lo+.007,hi-.007) for u,lo,hi in outline[1:-1]]
    strip(inner,'BBC5CF',.013,side,'coachwork')
    for a,b,color in [(.053,.136,'E0EBF3'),(.32,.56,'D2DBE5'),(.796,.907,'EBEFF2')]:
        strip([(u,lo+(hi-lo)*a,lo+(hi-lo)*b) for u,lo,hi in inner],color,.016,side,'coachwork')
    u,lo,hi=inner[split//2]
    strip(oval_lens(u,(lo+hi)/2,.064,(hi-lo)*.38),'A9B9CA',.019,side)
    strip(oval_lens(u,(lo+hi)/2,.051,(hi-lo)*.305),'E4ECF2',.022,side)
    u,lo,hi=inner[split]
    molding([point(side*u,lo+(hi-lo)*j/4,.021) for j in range(5)],.005,'5C6773')
    for a,b in zip(inner[split:],inner[split+1:]):
        for j in range(3):
            u,lo,hi=(a[k]+(b[k]-a[k])*j/3 for k in range(3))
            strip([(q,lo,hi) for q in [u,u+.003]],'E0E8EC',.023,side)


def peugeot206(x,y,angle):
    front,rear=(.713,1.112),(.708,-1.33)
    root=car_root(x,y,angle,'Peugeot 206',width=1.652,length=3.835,height=1.426,front=front,rear=rear)
    paint,trim,tyre='12396D','1B2027',.295
    number='47-138-23'
    roof=[(-1.738,.936),(-1.29,1.325),(-1.19,1.362),(-.936,1.388),(-.564,1.398),
          (-.28,1.386),(-.071,1.357),(.117,1.308),(1.071,.838)]
    panes=[[(-1.285,1.252),(-1.194,1.125),(-1.096,1.028),(-.998,.983),(-.831,.949),(-.506,.915),
            (-.612,1.346),(-1.071,1.327),(-1.247,1.302),(-1.284,1.279)],
           [(-.422,.91),(.836,.866),(.717,.962),(.454,1.091),(.139,1.231),(-.102,1.308),
            (-.309,1.337),(-.526,1.344)]]
    compact_cabin(root,paint,roof,panes,'206')
    with moving_part(circuit,root,'body'):
        nose,hatch,door=compact_body(paint,[(-1.706,.794,.953),(-1.469,.82,.971),(-1.29,.826,.974),
                (-.93,.82,.946),(-.494,.814,.92),(.2,.813,.897),(.798,.819,.878),
                (1.102,.826,.864),(1.287,.824,.835),(1.477,.796,.79)],(front,rear),tyre)
        head,grille=car_end(1,nose,[(.205,1.847),(.229,1.893),(.27,1.909),(.32,1.886),(.404,1.88),
                 (.446,1.908),(.509,1.9175),(.554,1.891),(.617,1.864),(.673,1.806),
                 (.732,1.695),(.769,1.562)],paint)
        tail,back=car_end(-1,hatch,[(.205,1.838),(.241,1.894),(.345,1.906),(.426,1.907),
                  (.524,1.9175),(.574,1.896),(.608,1.861),(.775,1.85),(.854,1.837),(.919,1.799)],paint)
        # The two-door 206 has one long cut line per flank and a fixed, upswept quarter light.
        lights=[(.332,.558,.563),(.38,.549,.59),(.466,.546,.63),(.566,.55,.667),
                (.686,.566,.698),(.77,.589,.72),(.836,.621,.737),(.891,.66,.747),
                (.933,.711,.748),(.95,.736,.742)]
        for s in [-1,1]:
            pillar=[panes[0][5],panes[1][0],panes[1][-1],panes[0][6]]
            geo([(s*(.8-(h-.88)*.385),t,h) for t,h in pillar],[(0,1,2,3)[::s]],trim)
            door(s,[(-.466,.902),(-.431,.79),(-.406,.47),(-.379,.34),(-.328,.304),(-.196,.294),
                    (.513,.294),(.614,.312),(.677,.37),(.714,.482),(.731,.753),(.744,.867)],'0B1B30')
            oval((s*.817,-.288,.754),(.016,.076,.042),trim,n=16)
            oval((s*.83,-.286,.769),(.018,.073,.021),paint,'coachwork',n=16)
            pipe((s*.814,-.319,.689),(s*.828,-.319,.689),.011,'AAAFB1',sides=8)
            beam((s*.821,-.83,.528),(s*.823,.693,.484),.02,.058,trim)
            oval((s*.82,-.834,.528),(.014,.031,.029),trim,n=10)
            oval((s*.822,.692,.484),(.014,.032,.028),trim,n=10)
            beam((s*.804,-.975,.226),(s*.799,.757,.226),.038,.042,paint,'coachwork')
            oval((s*.824,.829,.659),(.011,.033,.018),'DFE6EE',n=10)
            headlight(head,grille,lights,s,5)
            molding([head(s*.35,.577,.012),head(s*.596,.736,.007),(s*.494,1.475,.793),
                     (s*.612,1.144,.858)],.007,'2C5583')
            molding([tail(s*.543,.566,.009),tail(s*.561,.763,.01),tail(s*.61,.846,.009),tail(s*.753,.894,.01),
                     (s*.641,-1.756,.958)],.007,'0C233D')
        for dx in [-.499,-.421]:
            beam((dx,1.198,.853),(dx,1.343,.826),.047,.011,trim)
        pipe((0,.07,1.351),(0,-.236,1.608),.008,trim,sides=8,end=.003)
        oval((0,.071,1.345),(.03,.04,.021),trim,n=12)
        for d,r,c in [(.818,.066,'0A1A2A'),(.82,.061,paint)]:
            pipe((d,-1.284,.811),(d+.003,-1.284,.811),r,c,sides=28)
        grille([(u,.325+.064*u*u,.446) for u in [-.741,-.667,-.46,-.23,0,.23,.46,.667,.741]],'12171D',.016)
        for h,w in [(.359,.56),(.395,.661),(.427,.71)]:
            grille([(w*j/6,h,h+.009) for j in range(-6,7)],'444C53',.021)
        for panel,h in [(grille,.491),(back,.511)]:
            panel([(-cos(pi*i/32),h-.056,h+.056) for i in range(33)],trim,.012)
        grille([(u,.596+.025*abs(u),.644+.008*abs(u)) for u in [-.406,-.19,0,.19,.406]],'11191F',.012)
        def badge(u,h,depth):
            return (u,1.897-.62*h+depth,.59+h)
        shield=[(-.078,.058),(-.05,-.039),(-.04,-.052),(0,-.059),(.04,-.052),(.05,-.039),(.078,.058)]
        for k,d,c in [(1,0,'D7DFDE'),(.885,.003,'192330')]:
            geo([badge(u*k,h*k,d) for u,h in shield],[tuple(reversed(range(7)))],c)
        for line in [[(-.024,-.034),(-.005,-.01),(.005,.018),(.023,.03),(.025,.02)],
                     [(-.007,-.003),(.021,-.016),(.025,-.033)],[(.003,.008),(.03,.005),(.036,.012)],
                     [(-.01,-.01),(-.035,.006),(-.031,.03)]]:
            molding([badge(u,h,.007) for u,h in line],.009,'DFE3E5')
        israeli_plate(1,1.915,.296,number)
        back([(-.464,.711,.744),(-.402,.615,.777),(-.331,.593,.783),(.331,.593,.783),
              (.402,.615,.777),(.464,.711,.744)],'0B2544',.009)
        oval((0,-1.876,.788),(.315,.03,.032),paint,'coachwork',n=24)
        oval((0,-1.903,.809),(.039,.012,.029),'BAC4CC',n=12)
        israeli_plate(-1,-1.875,.686,number)
        hatch_badge(tail,'206',.455,.632,.116,.032,'DBE1E2')
        hatch_badge(tail,'PEUGEOT',-.451,.617,.109,.018,'CFD5DA')
        back(oval_lens(0,.374,.114,.047),'B9BFC5',.006)
        back(oval_lens(0,.374,.1,.039),'C71625',.01)
        pipe((-.526,-1.765,.23),(-.526,-1.922,.23),.04,trim,sides=20)
    with moving_part(circuit,root,'tail'):
        for s in [-1,1]:
            lens=[(.589,.698,.737),(.606,.687,.795),(.641,.689,.838),(.741,.696,.857),
                  (.835,.703,.862),(.915,.711,.86),(.974,.719,.854),(1,.73,.848)]
            back(lens,'E42031',.011,s)
            # Continue the last column around the corner, clear of the curved rear wing.
            wrap=[tail(s,h,.011) for h in [.73,.789,.848]]
            for w,t,lo,hi in [(.806,-1.7,.733,.848),(.814,-1.629,.748,.849),(.822,-1.558,.769,.848),
                              (.829,-1.499,.794,.843),(.83,-1.467,.819,.832)]:
                wrap.extend((s*w,t,h) for h in [lo,(lo+hi)*.5,hi])
            geo(wrap,[(k,k+3,k+4,k+1)[::s] for k in range(len(wrap)-3) if k%3!=2],'E42031',soft=True)
        beam((-.195,-1.313,1.335),(.195,-1.313,1.335),.021,.026,'F92634')
    for s in [-1,1]:
        road_wheel(root,s,True,front,tyre,'206')
        road_wheel(root,s,False,rear,tyre,'206')


def accent1999(x,y,angle):
    front,rear=(.71,1.247),(.705,-1.153)
    root=car_root(x,y,angle,'1999 Hyundai Accent',width=1.62,length=4.1,height=1.395,front=front,rear=rear)
    paint,trim,tyre='B3B9C4','1B1C22',.286
    roof=[(-1.521,.938),(-.835,1.306),(-.753,1.339),(-.549,1.361),(-.313,1.367),
          (-.064,1.365),(.125,1.347),(.284,1.302),(.935,.848)]
    panes=[[(-1.102,.95),(-.142,.908),(-.053,1.308),(-.234,1.319),(-.459,1.316),
            (-.61,1.284),(-.768,1.217),(-.906,1.136),(-1.032,1.036)],
           [(-.045,.903),(.81,.866),(.547,1.072),(.339,1.211),(.258,1.258),(.172,1.282),(.031,1.301)]]
    compact_cabin(root,paint,roof,panes,'accent')
    with moving_part(circuit,root,'body'):
        nose,hatch,door=compact_body(paint,[(-1.555,.791,.977),(-1.343,.805,.98),(-1.139,.81,.973),
               (-.742,.806,.948),(-.057,.805,.919),(.583,.806,.893),(.948,.81,.874),
               (1.27,.81,.841),(1.436,.808,.818),(1.601,.792,.787)],(front,rear),tyre)
        head,grille=car_end(1,nose,[(.205,1.968),(.222,2.005),(.249,2.014),(.306,2.001),
                 (.36,2.022),(.417,2.046),(.47,2.05),(.53,2.036),(.56,2.012),(.582,1.982),
                 (.667,1.961),(.705,1.917),(.736,1.838),(.767,1.717)],paint)
        tail,back=car_end(-1,hatch,[(.205,1.961),(.232,2.008),(.35,2.046),(.427,2.05),(.492,2.023),
                 (.539,1.966),(.558,1.948),(.736,1.946),(.832,1.929),(.896,1.892),
                 (.935,1.797),(.964,1.669)],paint)
        lights=[(.352,.594,.617),(.37,.577,.647),(.405,.568,.676),(.455,.567,.692),(.536,.566,.703),
                (.621,.565,.706),(.693,.568,.703),(.768,.574,.696),(.831,.583,.689),(.898,.598,.68),
                (.932,.603,.675),(.949,.615,.669),(.963,.63,.654)]
        lamps=[(.547,.561,.59),(.558,.557,.639),(.581,.557,.687),(.62,.557,.718),
               (.693,.559,.738),(.824,.572,.758),(.916,.593,.748),(.965,.624,.719),(.985,.654,.699)]
        for s in [-1,1]:
            # Painted B-pillar, narrow fixed rear pane and the black door guards in the photo.
            beam((s*.766,-.833,.937),(s*.649,-.742,1.23),.018,.021,trim)
            door(s,[(-1.093,.946),(-1.131,.801),(-1.091,.726),(-.945,.638),(-.846,.529),(-.758,.333),
                    (-.704,.272),(.898,.272),(.875,.504),(.899,.768),(.903,.86)],'505662')
            door(s,[(-.094,.906),(-.117,.758),(-.112,.589),(-.073,.274)],'505662')
            beam((s*.808,-.723,.461),(s*.815,.842,.419),.017,.025,'222226')
            for t,h in [(-.879,.777),(.051,.758)]:
                oval((s*.802,t,h),(.014,.071,.036),trim,n=16)
                beam((s*.816,t-.052,h),(s*.816,t+.052,h),.007,.009,'3A393B')
            oval((s*.81,1.027,.674),(.009,.039,.024),'703510',n=12)
            oval((s*.816,1.027,.676),(.008,.034,.019),'ED8824',n=12)
            box((s*.741,.931,.186),(.135,.021,.169),'26282B')
            box((s*.735,-1.478,.184),(.132,.023,.165),'26282B')
            molding([(s*.668,.989,.874),(s*.607,1.268,.841),(s*.539,1.436,.818),
                    (s*.473,1.603,.787),head(s*.573,.767,.006),head(s*.506,.707,.008)],.006,'8993A1')
            headlight(head,grille,lights,s,5)
            grille(oval_lens(.843,.635,.03,.016),'E4983F',.02,s)
            for rx,rz,tint,d in [(.124,.067,'BEC4CE',.005),(.109,.059,'818896',.009),
                                 (.087,.044,'9EA8B7',.014),(.028,.016,'22242A',.02)]:
                grille(oval_lens(.761,.305,rx,rz),tint,d,s)
            back(lamps,'5F1B21',.007,s)
            back([(.568,.57,.608),(.62,.571,.624),(.693,.576,.631),(.824,.588,.635),
                  (.916,.609,.64),(.96,.632,.659)],'B9BFBE',.014,s,'coachwork')
            back(oval_lens(.772,.393,.094,.038),'7A2027',.009,s)
            molding([tail(s*u,h,.008) for u,h in [(.62,.958),(.6,.935),(.579,.896),(.558,.832),
                    (.54,.726),(.516,.579),(.484,.558),(.382,.553),(0,.549)]],.005,'666873')
        grille([(u,.617+.054*u*u,.673-.109*u*u) for u in [-.37,-.277,-.15,0,.15,.277,.37]],'21242B',.008)
        grille(oval_lens(0,.638,.074,.029),'CBD1D5',.018)
        grille(oval_lens(0,.638,.063,.022),'414953',.022)
        for t in [-.033,.018]:
            beam(head(t,.621,.028),head(t+.015,.655,.028),.007,.008,'DEDCD9')
        beam(head(-.027,.634,.028),head(.022,.642,.028),.007,.008,'DEDCD9')
        grille([(-.545,.318,.362),(-.465,.261,.376),(-.326,.256,.381),(0,.248,.377),
                (.326,.256,.381),(.465,.261,.376),(.545,.318,.362)],'272D36',.011)
        grille([(k*.084,.303,.314) for k in range(-6,7)],paint,.023)
        for u in [-.333,-.168,.168,.333]:
            beam(head(u,.264,.024),head(u*.91,.373,.024),.02,.015,paint)
        israeli_plate(1,2.054,.459,'94-503-20')
        # Rounded liftback handle, recessed surround, key barrel and model lettering.
        back([(-.461,.669,.737),(-.409,.606,.769),(-.341,.588,.771),(.341,.588,.771),
              (.409,.606,.769),(.461,.669,.737)],'545963',.007)
        israeli_plate(-1,-1.961,.671,'94-503-20')
        back([(-.468,.737,.746),(-.431,.733,.776),(-.356,.734,.788),(.356,.734,.788),
              (.431,.733,.776),(.468,.737,.746)],paint,.044)
        for r,d,c in [(.016,.009,'CDCBC5'),(.009,.014,'313843')]:
            pipe((0,-1.929,.817),(0,-1.939-d,.817),r,c,sides=16)
        hatch_badge(tail,'HYUNDAI',-.409,.805,.213,.026,'414651')
        hatch_badge(tail,'accent LS',.414,.805,.179,.03,'414651')
    with moving_part(circuit,root,'tail'):
        for s in [-1,1]:
            back([(.565,.566,.636),(.59,.572,.681),(.62,.597,.707),(.693,.621,.732),(.824,.628,.746),
                  (.916,.632,.737),(.956,.656,.712),(.973,.674,.696)],'DF1724',.019,s,'coachwork')
    for s in [-1,1]:
        road_wheel(root,s,True,front,tyre,'accent')
        road_wheel(root,s,False,rear,tyre,'accent')


def hull_of_circles(circles,steps=40):
    # Counterclockwise convex outline around the wheels, in the Y/Z plane.
    pts=sorted({(round(y+r*cos(tau*i/steps),5),round(z+r*sin(tau*i/steps),5))
                for y,z,r in circles for i in range(steps)})
    def cross(o,a,b):
        return (a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
    lower,upper=[],[]
    for p in pts:
        while len(lower)>1 and cross(lower[-2],lower[-1],p)<=0:lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper)>1 and cross(upper[-2],upper[-1],p)<=0:upper.pop()
        upper.append(p)
    return lower[:-1]+upper[:-1]


def track_belt(x,outline,width,thick,color,shoe):
    n=len(outline)
    normals=[]
    for i in range(n):
        (py,pz),(ny,nz)=outline[i-1],outline[(i+1)%n]
        l=math.hypot(ny-py,nz-pz)
        normals.append(((nz-pz)/l,-(ny-py)/l))
    pts=[]
    for (y,z),(oy,oz) in zip(outline,normals):
        pts.extend([(x-width/2,y,z),(x+width/2,y,z),(x+width/2,y+oy*thick,z+oz*thick),(x-width/2,y+oy*thick,z+oz*thick)])
    faces=[]
    for i in range(n):
        a,b=4*i,4*((i+1)%n)
        faces.extend([(a+3,a+2,b+2,b+3),(a,b,b+1,a+1),(a+1,b+1,b+2,a+2),(a,a+3,b+3,b)])
    geo(pts,faces,color)
    # Steel grousers every 16 cm along the running surface.
    walked,mark=0,0
    for i in range(n):
        (y0,z0),(y1,z1)=outline[i],outline[(i+1)%n]
        seg=math.hypot(y1-y0,z1-z0)
        oy,oz=normals[i]
        while mark<walked+seg:
            t=(mark-walked)/seg
            c=(x,y0+(y1-y0)*t+oy*(thick+.012),z0+(z1-z0)*t+oz*(thick+.012))
            box(c,(width*.94,.07,.026),shoe,axes=(X,V((0,(y1-y0)/seg,(z1-z0)/seg)),V((0,oy,oz))))
            mark+=.16
        walked+=seg


def merkava(x,y,angle):
    # Fictional street-loop MBT in Sinai grey: front engine, long glacis and a wedge turret set back.
    ring,trunnion,barrel=(0,-.5,1.52),(0,.62,1.93),5.0
    root=car_root(x,y,angle,'Merkava Mk IV',kind='tank',width=3.1,length=6.6,height=2.3,
                  front=[1.16,2.4],rear=[1.16,-2.4],turret=list(ring[1:]),gun=list(trunnion[1:]),barrel=barrel)
    sand,dark,track,steel='9A957C','67644F','2C2B28','56564F'
    wheels=[-2.3,-1.38,-.46,.46,1.38,2.3]

    def section(y,zb,zt,w,c=.07):
        return [(w,y,zb),(w,y,zt-c),(w-c,y,zt),(c-w,y,zt),(-w,y,zt-c),(-w,y,zb)]

    def loft(bottom,top,zb,zt,color):
        n=len(bottom)
        pts=[(a,b,zb) for a,b in bottom]+[(a,b,zt) for a,b in top]
        faces=[(i,n+i,n+(i+1)%n,(i+1)%n) for i in range(n)]
        geo(pts,faces+[tuple(range(n)),tuple(range(2*n-1,n-1,-1))],color)

    with moving_part(circuit,root,'body'):
        # Wide upper hull over the tracks, sloping down the long glacis to a low nose.
        coachwork([section(-3.3,1.02,1.42,1.45),section(-3.22,1.0,1.5,1.48),section(.5,1.0,1.53,1.48),
                   section(3.05,.92,1.02,1.4,.03),section(3.3,.86,.95,1.22,.03)],sand,'paint',False)
        coachwork([section(-3.18,.5,1.02,.88,.02),section(2.72,.46,1.02,.88,.02),
                   section(3.2,.86,.98,.88,.02)],dark,'paint',False)
        circles=[(-3.0,.62,.28)]+[(t,.42,.34) for t in wheels]+[(2.98,.66,.28)]
        outline=hull_of_circles(circles)
        for s in [-1,1]:
            track_belt(s*1.16,outline,.56,.075,track,steel)
            for t,z,r in [circles[0],circles[-1]]:
                pipe((s*.86,t,z),(s*1.44,t,z),r-.02,steel,sides=20)
                for k in range(10):
                    a=tau*k/10
                    box((s*1.16,t+(r+.01)*cos(a),z+(r+.01)*sin(a)),(.2,.07,.06),track,
                        axes=(X,V((0,-sin(a),cos(a))),V((0,cos(a),sin(a)))))
                pipe((s*1.44,t,z),(s*1.47,t,z),.1,dark,sides=12)
            # Bolted skirt armour: heavier plates forward, lighter ones over the rear.
            for i,(a,b) in enumerate([(-3.15,-2.1),(-2.08,-1.03),(-1.01,.04),(.06,1.1),(1.12,2.06),(2.08,2.96)]):
                thick=.1 if a>0 else .07
                box((s*(1.5+thick/2),(a+b)/2,.76),(thick,b-a,.52),vary(sand,.94+.05*(i%2)))
                for t in np.linspace(a+.11,b-.11,4):
                    for z in [.58,.95]:
                        oval((s*(1.5+thick+.006),t,z),(.012,.022,.022),dark,n=6,levels=3)
            geo([(s*1.6,2.96,.5),(s*1.6,3.18,.84),(s*1.6,3.1,1.0),(s*1.6,2.96,1.02)],[(0,1,2,3)[::s]],sand)
            box((s*1.52,-3.22,.62),(.08,.16,.6),'242422')
            # Headlamp clusters in their guards on the glacis corners.
            for d in [0,.16]:
                oval((s*(1.1-d),3.06,1.06),(.06,.03,.05),'E8ECE2',n=10,levels=4)
            beam((s*1.24,3.0,1.02),(s*1.24,3.12,1.14),.03,.03,dark)
            beam((s*.88,3.0,1.02),(s*.88,3.12,1.14),.03,.03,dark)
            beam((s*1.24,3.12,1.14),(s*.88,3.12,1.14),.03,.03,dark)
            pipe((s*.6,3.26,.9),(s*.6,3.4,.9),.06,dark,sides=10)
            box((s*1.15,-3.33,1.3),(.14,.04,.08),'8C1A1A')
            # Side exhaust louvre and spare track links on the flank.
            if s<0:
                for k in range(6):
                    beam((-1.49,-.5+k*.1,1.08),(-1.49,-.5+k*.1,1.42),.03,.05,dark)
        # Engine deck louvres on the right of the glacis and the driver's hatch on the left.
        for k in range(7):
            yk=1.35+k*.19
            zk=1.53-(yk-.5)*.205
            beam((.2,yk,zk+.02),(1.15,yk,zk+.02),.07,.025,dark)
        oval((-.62,1.55,1.34),(.32,.3,.05),vary(sand,.9),n=14,levels=3)
        for d in [-.18,0,.18]:
            box((-.62+d,1.86,1.3),(.1,.05,.08),'1F2B2E')
        box((0,-3.31,.98),(.92,.05,.72),vary(sand,.92))
        for z in [.74,1.2]:
            for s in [-1,1]:
                pipe((s*.44,-3.36,z-.07),(s*.44,-3.36,z+.07),.03,dark,sides=8)
        for s in [-1,1]:
            box((s*.95,-3.33,.98),(.6,.05,.5),vary(sand,.86))
            for k in range(3):
                box((s*.95,-3.37,.82+k*.15),(.5,.04,.09),track)
        box((0,-3.3,.56),(2.6,.12,.1),steel)
    with moving_part(circuit,root,'tail'):
        for s in [-1,1]:
            box((s*1.15,-3.36,1.3),(.1,.01,.05),'F53937')

    with moving_part(circuit,root,'turret',ring):
        cx,cy,cz=ring
        bottom=[(0,2.15),(.62,1.7),(1.3,.35),(1.34,-1.2),(1.18,-1.92),(-1.18,-1.92),(-1.34,-1.2),(-1.3,.35),(-.62,1.7)]
        top=[(0,1.55),(.5,1.28),(1.06,.3),(1.13,-1.15),(1.0,-1.76),(-1.0,-1.76),(-1.13,-1.15),(-1.06,.3),(-.5,1.28)]
        loft([(a,b+cy) for a,b in bottom],[(a,b+cy) for a,b in top],cz,2.2,sand)
        pipe((0,cy,1.44),(0,cy,1.54),1.05,dark,sides=28)
        # Commander's cupola, loader's hatch, sights and the roof machine gun.
        pipe((.5,cy-.45,2.2),(.5,cy-.45,2.36),.34,vary(sand,.95),sides=16)
        oval((.5,cy-.45,2.36),(.32,.32,.05),vary(sand,.9),n=16,levels=3)
        for k in range(6):
            a=tau*k/6
            box((.5+.34*cos(a),cy-.45+.34*sin(a),2.3),(.04,.08,.06),'1F2B2E',axes=(V((cos(a),sin(a),0)),V((-sin(a),cos(a),0)),Z))
        box((.48,cy+.05,2.34),(.3,.38,.28),vary(sand,.88))
        box((.48,cy+.25,2.38),(.24,.02,.16),'253236')
        box((-.5,cy-.35,2.24),(.6,.7,.08),vary(sand,.92))
        box((-.55,cy+.55,2.3),(.3,.32,.2),vary(sand,.9))
        box((-.55,cy+.72,2.31),(.22,.02,.13),'253236')
        beam((.5,cy-.2,2.52),(.5,cy+.55,2.52),.05,.06,'2A2B2A')
        pipe((.5,cy+.55,2.52),(.5,cy+.95,2.52),.016,'2A2B2A',sides=6)
        beam((.5,cy-.2,2.38),(.5,cy-.2,2.5),.04,.04,'2A2B2A')
        # Smoke dischargers, antennas, the stowage basket and the rear ball-and-chain curtain.
        for s in [-1,1]:
            for k in range(3):
                for j in range(2):
                    p=V((s*(1.12-k*.06),cy+.4+k*.14,1.98+j*.1))
                    pipe(p,p+V((s*.08,.14,.05)),.04,dark,sides=8)
            pipe((s*.9,cy-1.6,2.2),(s*.9,cy-1.6,2.32),.05,dark,sides=8)
            pipe((s*.9,cy-1.6,2.32),(s*.9,cy-1.65,4.2),.008,'2A2B2A',sides=4,end=.004)
        for z in [1.86,2.18]:
            molding([(-1.12,cy-1.9,z),(-1.12,cy-2.34,z),(1.12,cy-2.34,z),(1.12,cy-1.9,z)],.03,dark)
        for t in np.linspace(-1.12,1.12,9):
            beam((t,cy-2.34,1.86),(t,cy-2.34,2.18),.025,.025,dark)
        box((0,cy-2.12,1.96),(2.1,.36,.16),'5E5B4B')

        def curtain(rail,top):
            for (a0,b0),(a1,b1) in zip(rail,rail[1:]):
                seg=math.hypot(a1-a0,b1-b0)
                for k in range(int(seg/.1)+1):
                    p=(a0+(a1-a0)*k*.1/seg,b0+(b1-b0)*k*.1/seg)
                    beam((*p,top),(*p,1.66),.016,.016,'3A3A36')
                    oval((*p,1.64),(.035,.035,.035),'44443F',n=6,levels=3)
        for s in [-1,1]:
            rail=[(s*1.42,cy),(s*1.42,cy-1.24),(s*1.22,cy-1.94)]
            molding([(a,b,1.99) for a,b in rail],.025,dark)
            curtain(rail,1.99)
        curtain([(-1.12,cy-2.36),(1.12,cy-2.36)],1.86)
    with moving_part(circuit,root,'gun',trunnion):
        tx,ty,tz=trunnion
        box((0,ty+.62,tz),(.52,.5,.36),vary(sand,.9))
        pipe((0,ty+.8,tz),(0,ty+barrel,tz),.068,steel,sides=14)
        for a,b in [(ty+.95,ty+2.2),(ty+2.55,ty+3.5),(ty+3.95,ty+4.9)]:
            pipe((0,a,tz),(0,b,tz),.088,vary(sand,.88),sides=14)
        pipe((0,ty+2.2,tz),(0,ty+2.55,tz),.125,vary(sand,.84),sides=14)
        pipe((0,ty+barrel-.02,tz),(0,ty+barrel,tz),.078,'1D1D1B',sides=14)
        box((0,ty+barrel-.08,tz+.1),(.06,.08,.06),dark)
    for s in [-1,1]:
        for i,t in enumerate(wheels):
            name=('left' if s<0 else 'right')+f'Wheel{i+1}'
            with moving_part(circuit,root,name,(s*1.16,t,.42)):
                for d in [-.15,.15]:
                    a,b=s*1.16+d-.07,s*1.16+d+.07
                    pipe((a,t,.42),(b,t,.42),.34,'262624',sides=22)
                    pipe((min(a,b)-.004,t,.42),(max(a,b)+.004,t,.42),.27,vary(sand,.85),sides=22)
                    pipe((min(a,b)-.01,t,.42),(max(a,b)+.01,t,.42),.08,steel,sides=10)
                    for k in range(8):
                        e=tau*k/8
                        oval((s*1.16+d+s*.078,t+.19*cos(e),.42+.19*sin(e)),(.01,.025,.025),dark,n=6,levels=3)


def parking():
    with part(garden,'Upper court / 15 and 13'):
        box((-36.5,-21.8,.46),(35,5.4,1.04),'999895','aggregate')
        ground_rect(-36.5,-21.8,35,5.4,.98)
        with frame((-36.5,-18.1,0),pi):
            ramp(0,0,35,2,0,.98,'B5AEA2')
        with frame((-57,-21.8,0),-pi/2):
            ramp(0,0,5.4,6,0,.98,'999895')
        rubble_wall((-54,-24.44),(-19,-24.44),1.09)
        rubble_wall((-19,-24.44),(-19,-19.1),1.08)
        for x in (-50.3,-47.43,-44.57,-41.7,-30.58,-28.19,-25.81,-23.42):
            box((x,-20.88,.987),(.055,3.35,.012),'D6D2C1')
        hedge((-52,-24.06),(-20,-24.06),1.24,.66,.98)
        hedge((-38.08,-20.98),(-38.08,-17.61),1.5,.96,.91)
        for x in (-52,-37.1):
            with frame((x,-23.48,.98),rigid=True):
                box((0,0,.53),(.66,.69,1.03),'DE641F')
                box((0,0,1.09),(.75,.75,.1),'F78423')
                block(0,0,.71,.72,1.14)
    with part(garden,'Building 11 / garden and covered bays'):
        box((-12.61,-22.42,.012),(10.56,4.62,.12),'B4BC84','lawn')
        rubble_wall((-17.97,-23.97),(-7.24,-23.97),.67)
        rubble_wall((-7.24,-23.97),(-7.24,-20.25),.58)
        hedge((-17.66,-23.76),(-7.52,-23.76),1.33,.65)
        hedge((-17.75,-23.98),(-17.75,-20.42),1.45,.69)
        for x in (-16.32,-9.7):
            pipe((x,-21,.04),(x,-21,.78),.042,'345449','iron')
            oval((x,-21,.87),(.12,.12,.16),'F1EBD7')
        box((-4.67,-21.78,-.05),(4.93,5.8,.14),'A8A59D','aggregate')
        for x in (-5.95,-3.53):
            for side in (-1,1):
                a=(x+side*1.1,-20.36,0)
                b=(x+side*1.1,-21.09,2.47)
                pipe(a,b,.055,'676D6A','iron')
                block(a[0],a[1]-.35,.1,.85,2.49)
                beam(b,(b[0],-22.95,2.3),.076,.094,'727772')
            box((x,-21.73,2.43),(2.37,2.87,.094),'A9A699','lime',
                (X,V((0,.996,.09)),V((0,-.09,.996))))
            box((x,-23.15,2.21),(2.37,.08,.29),'948E82','lime')
            block(x,-21.73,2.37,2.87,2.61,2.06)
        for x,y in [(-16.41,-22.85),(-11.43,-22.04),(-6.96,-23.56)]:
            tree(x,y,8.1,4.34,round(250+x),True,True)
    with part(garden,'Shared parking / stone verge and entry lane'):
        box((25.52,-21.33,-.062),(54.8,6.7,.15),'8B8B88','aggregate')
        box((45.9,-22.76,.022),(15.8,3.36,.014),'969999','brick')
        for x in range(4,39,2):
            box((x,-20.48,.025),(.044,3.27,.014),'DCD9CB')
        for a,b in [(3,7),(13,19),(24,29),(34,38)]:
            rubble_wall((a,-24.31),(b,-24.31),.69)
        for y in (-20.81,-24.32):
            for i in range(8):
                with frame((39.23+i*1.78,y,.022),rigid=True):
                    if y>-22:
                        pipe((0,0,0),(0,0,.81),.133,'E3DFD2','lime',10,.098)
                        oval((0,0,.806),(.098,.098,.106),'E3DFD2','lime')
                        block(0,0,.28,.28,.91,radius=True)
                    else:
                        oval((0,0,0),(.34,.34,.25),'BFB9A9','lime')
                        block(0,0,.64,.64,.25,radius=True)
        with frame((38.29,-20.93,0),rigid=True):
            box((0,0,.54),(.38,.48,1.08),'BB3935')
            block(0,0,.38,.48,1.09)
            beam((0,0,.97),(0,-1.36,3.86),.103,.14,'FFFFFF')
            for j in range(4):
                p=V((0,0,.97))+V((0,-.34,.7225))*j
                beam(p,p+V((0,-.16,.34)),.109,.146,'CA3830')
        for x,y in [(8,-23.94),(18,-23.96),(28.74,-23.97),(37.61,-24.1)]:
            tree(x,y,9.2,4.8,round(270+x),True,True)
        lamp(15.1,-24.04)
        lamp(35.29,-24.02)
    with part(homes,'Corner computer shop / folding grille'),frame((49.42,-20.3,0),rigid=True):
        box((0,1.91,1.31),(5.12,3.89,2.69),'C6A37D','lime')
        block(0,1.91,5.12,3.89,2.65)
        box((.41,-.071,1.04),(3.79,.14,2.06),'535854','glazing')
        box((-.95,-.153,1.04),(1.1,.035,2.06),'D5C9B4')
        for i in range(25):
            x=-1.46+.155*i
            box((x,-.187,1.023),(.014,.018,2.04),'E7DCC5','iron')
            if i<24:
                for z in (.32,1,1.69):
                    for s in (-1,1):
                        beam((x,-.2,z-s*.102),(x+.155,-.2,z+s*.102),.015,.014,'EBE3D4')
        box((.37,-.17,2.32),(4.22,.26,.84),'E2DFD9')
        decal((.37,-.31,2.32),X*4.14,Z*.82,'shop')
        condenser(-2.02,1.63)
    # Nose out, leaving the through lane and the garden walk between 11 and 9 open.
    for x,y,shade,wagon in [
            (-48.87,-20.9,'F4F3ED',False),(-43.13,-20.9,'435C74',True),
            (-29.39,-20.9,'ECEBE3',False),(-24.61,-20.9,'243B60',False),
            (-5.95,-21.3,'A9ADB1',True),(-3.53,-21.3,'EEEDE8',False),
            (5,-20.48,'282E38',True),(13,-20.48,'EFEFE9',False),
            (17,-20.48,'ABB7BF',False),(21,-20.48,'E8E5E0',True),
            (25,-20.48,'2C536D',False),(31,-20.48,'EFEFE9',False),
            (35,-20.48,'374A60',True)]:
        car(x,y,pi,shade,wagon,height=.98 if x<-19 else 0)


def streets():
    with part(garden,'Limestone / retaining walls'):
        for x1,x2,y in [(-32,-29,-13.51),(-25,-20,-13.51),(-17.8,-12.2,-12.94),
                        (-8.2,-2.1,-12.94),(2.55,8.26,-11.816),(11.46,21.3,-11.49),
                        (25.2,33.24,-11.49),(37.24,43,-11.49)]:
            rubble_wall((x2,y),(x1,y),.612)
        rubble_wall((2.56,-19.6),(2.56,-11.88),.74)
        rubble_wall((-1.89,-13),(-1.89,-21.64),.68)
        for x,y,w,d in [(5.45,-12.91,5.77,2.07),(14.01,-12.8,5.21,2.59),
                        (-22.5,-14.21,5,1.46),(-5.14,-13.63,6,1.58)]:
            box((x,y,.217),(w,d,.512),'EADCB7','loam')
            block(x,y,w,d,.469)
    with part(base,'Clinic / tree lawn'):
        box((22.09,10.13,.012),(2.86,26.95,.093),'CAE2A7','lawn')
        box((27.96,21.41,.012),(8.87,4.41,.093),'C3D9A4','lawn')
        for i,y in enumerate((-.93,8.92,16.3,21.7)):
            tree(22.11,y,8.95,3.67,210+i,True,True)
    with part(garden,'Garden / overhead utility lines'),frame((1.24,3.86,0),-pi/2):
        for y in [-7.81,6.43,18.42]:
            pipe((15.13,y,0),(15.13,y,5.38),.069,'63574B','iron',7)
            block(15.13,y,.16,.16,5.367, radius=True)
            box((15.13,y,5.035),(.631,.085,.07),'504F42','iron')
        for a,b in [(-7.81,6.43),(6.43,18.42)]:
            for j in range(5):
                pts=[(15.03+.07*j,a+(b-a)*i/20,5.26-j*.106-(.361+.065*j)*sin(i*pi/20)) for i in range(21)]
                for p,q in zip(pts,pts[1:]):pipe(p,q,.013,'393A36','iron',4,cap=False)
                pipe(pts[0],(19.92,a-1,5.44+j*.065),.013,'393A36','iron',4,cap=False)


def avenue(name,at,yaw,half,walk,crossing):
    with part(circuit,name),frame((*at,0),yaw):
        # Streets share their corner squares with the horizontal avenue.
        reach=half+(3.2 if yaw in (0,pi) else -3.2)
        nav['streets'].append([*world(zero)[:2],half*unit,3.2*unit,heading])
        box((0,0,-.064),(reach*2,6.4,.14),'777A79','aggregate')
        for side in [-1,1]:
            length=half-3.2 if side<0 else half+(6 if yaw in (0,pi) else 3.2)
            width=walk if side>0 else 1.48
            y=side*(3.2+width/2)
            box((0,y,-.041),(length*2,width,.21),'E7D3BA','brick' if side>0 else 'aggregate')
            ground_rect(0,y,length*2,width,.064)
            for k in range(-int(length),int(length)):
                color='B34E42' if k%2 else 'F9F0D8'
                box((k+.5,3.216*side,.046),(.996,.17,.126),color,'lime')
        for x in range(-int(half)+5,int(half)-4,4):
            if abs(x-crossing)>2.4:
                box((x,0,.014),(1.85,.088,.012),'F7E5B8')
        for k in range(-5,6):
            box((crossing,k*.535,.015),(2.53,.271,.014),'F0EAD5')
        for s in [-1,1]:
            box((crossing+s*1.92,1.52*s,.015),(.18,2.78,.014),'F0EAD5')
            for j in range(4):
                box((s*(half-3.96),j*.62-1,.019),(.17,.31,.015),'F3ECDA')


def dash_pad(x,y,yaw):
    with frame((x,y,0),yaw,rigid=True):
        w,d=2.92,2.56
        nav['pads'].append([*world(zero)[:2],w/2,d/2,heading])
        box((0,0,.024),(w,d,.048),'164349','green enamel')
        ground_rect(0,0,w,d,.051)
        for s in [-1,1]:
            box((s*1.353,0,.052),(.079,2.36,.021),'F7B649')
            for j in [-1,0,1]:
                beam((s*.97,j*.708-.235,.062),(0,j*.708+.24,.062),.203,.027,'6FFFE1','beacon')


def skate_bank(x,y,angle):
    with frame((x,y,.01),angle,rigid=True):
        w,h,run=3.68,1.32,4.42
        box((0,0,(h-.068)/2),(w,3.2,h-.068),'248C85')
        box((0,0,h-.034),(w,3.2,.068),'DBCAAC','wood')
        ground_rect(0,0,w,3.2,h)
        for a in [0,pi]:
            with frame((0,0,0),a):
                ramp(0,-1.6-run/2,w,run,0,h,'EAD2A4')
                for s in [-1,1]:
                    edge=s*w/2
                    geo([(edge,-1.6-run,0),(edge,-1.6,0),(edge,-1.6,h)],[(0,1,2)],'248C85')
                    beam((edge,-1.6-run,.03),(edge,-1.6,h+.03),.094,.093,'E5723D')
                    beam((edge,-1.6,h+.03),(edge,0,h+.03),.094,.093,'E5723D')
                    for j in range(3):
                        k=.24+j*.195
                        beam((s*.78,-1.6-run*(1-k),.024+k*h),
                             (0,-1.6-run*(.9-k),.024+(k+.1)*h),.14,.034,'1D706E')


def hurdle(x,y,angle):
    with frame((x,y,0),angle,rigid=True):
        block(0,0,2.8,.32,.647)
        ground_rect(0,0,2.8,.32,.647)
        box((0,0,.473),(2.8,.312,.343),'E76731')
        for s in [-1,1]:
            for i in range(7):
                x0=(i-3)*.37
                beam((x0-.11,s*.159,.307),(x0+.11,s*.159,.641),.021,.141,'F7E5B7')
            box((s*1.118,0,.219),(.124,.214,.387),'2D4950')
            box((s*1.118,0,.052),(.321,.67,.099),'243939')


def citrus_stand(x,y,tint):
    with frame((x,y,.064),rigid=True):
        block(0,0,3.62,1.46,1.18)
        box((0,0,.485),(3.58,1.42,.97),'A5734F','wood')
        for i in range(6):
            box((0,-.73,.083+i*.146),(3.6,.076,.135),'D88D56','wood')
        for s in [-1,1]:
            for t in [-1,1]:
                box((s*1.68,t*.58,1.427),(.087,.091,2.83),'504D39','iron')
            box((s*1.64,-.789,.515),(.08,.063,1.011),tint)
        block(0,.58,3.51,.105,2.86,.99)
        for i in range(10):
            cx=(i-4.5)*.408
            color='FFF1CA' if i%2 else tint
            beam((cx,-1.21,2.445),(cx,1.08,2.976),.413,.099,color)
            box((cx,-1.22,2.34),(.408,.067,.23),color)
        block(0,-.12,4.08,2.44,3.02,2.23)
        for i,color in enumerate(('EF8628','F7C337','9DB849','BE4E30')):
            with frame(((i-1.5)*.861,-.149,.977)):
                box((0,0,.045),(.82,.965,.111),'EFC48D','wood')
                for t in [-1,1]:
                    box((0,t*.464,.098),(.822,.059,.194),'CF945A','wood')
                    box((t*.39,0,.098),(.039,.926,.191),'DDAB72','wood')
                for j in range(9):
                    oval((.228*(j%3-1),.236*(j//3-1),.206),(.123,.12,.112),
                         vary(color,u(.9,1.12)),n=5,levels=3)
        pipe((0,-.795,.525),(0,-.812,.525),.357,tint,sides=16)
        pipe((0,-.815,.525),(0,-.838,.525),.249,'FFC965',sides=16)
        for i in range(8):
            a=i*pi/4
            beam((0,-.842,.525),(.249*cos(a),-.842,.525+.249*sin(a)),.018,.019,'FFF0AF')


def city_bus():
    with frame((EAST+2.14,-14.36,0),rigid=True):
        block(0,0,2.57,10.36,3.06)
        box((0,0,1.647),(2.52,10.31,2.74),'EEEBD3')
        box((0,0,1.98),(2.56,10.35,1.267),'284252','glazing')
        box((0,0,.709),(2.569,10.37,.702),'339880')
        box((0,0,1.143),(2.572,10.38,.092),'E6AE49')
        box((0,0,3.051),(2.41,10.163,.159),'3D9284')
        box((0,.056,3.206),(1.54,4.16,.24),'F2E7C8','aluminium')
        for s in [-1,1]:
            for j in range(9):
                box((s*1.283,(j-4)*1.22,1.985),(.036,.077,1.263),'C9D7C4','aluminium')
            for y in [-3.12,3.36]:
                pipe((s*1.089,y,.457),(s*1.34,y,.457),.457,'242E31','iron',16)
                pipe((s*1.346,y,.457),(s*1.366,y,.457),.29,'C3C3AD','aluminium',12)
            box((0,s*5.19,2.777),(1.87,.039,.266),'263C3E')
            for k in [-1,1]:
                box((k*.821,s*5.203,.903),(.49,.044,.161),'FFE399')
                box((k*.079,s*5.221,2.777),(.061,.018,.187),'FFB63C')
    with frame((EAST-4.06,6.21,.064),pi/2,rigid=True):
        box((0,0,2.671),(5.1,2.05,.157),'267566','green enamel')
        block(0,0,5.1,2.05,2.75,2.59)
        for s in [-1,1]:
            box((s*2.35,.79,1.348),(.136,.141,2.716),'1B544B')
        box((0,.79,1.346),(4.71,.09,1.98),'528484','glazing')
        block(0,.79,4.87,.143,2.71)
        box((1.51,.729,1.49),(1.26,.055,1.54),'F5DEB8')
        for j in range(4):
            box((1.49,.687,1.875-j*.224),(.776,.031,.059),'1A806F')
        bench(-.604,.104)


def street_circuit():
    # The original four paths lead into a fictional, playable loop around the blocks.
    center,half=(WEST+EAST)/2,(EAST-WEST)/2
    avenue('Citrus market',(center,28),0,half,4.8,17.6-center)
    avenue('Skate lane',(center,-28),pi,half,4.8,center-.5)
    avenue('Garden bend',(WEST,0),pi/2,28,2.8,-11.43)
    avenue('Bus promenade',(EAST,0),-pi/2,28,2.3,8.3)
    with part(circuit,'Park links and passageways'):
        for x,y,w,d in [(17.68,23.83,4.6,4.87),(-51.45,-11.44,38.72,2.97),
                        (43.52,-8.31,22.56,3.5),(-32.72,17.52,2.06,12.4)]:
            box((x,y,-.052),(w,d,.144),'F7F3DF','aggregate')
        for x,y,yaw in [(.5,-14.39,pi),(17.53,13.27,0),(22.68,-8.32,-pi/2),
                        (-31.88,-11.39,pi/2),(-31,28,-pi/2),(-5,28,-pi/2),(24,28,-pi/2),
                        (31,-28,pi/2),(7,-28,pi/2),(-23,-28,pi/2),
                        (WEST,-19,0),(WEST,8,0),(EAST,19,pi),(EAST,-3,pi),
                        (-53,28,-pi/2),(-53,-28,pi/2),(45,28,-pi/2),(45,-28,pi/2)]:
            dash_pad(x,y,yaw)
    with part(circuit,'Painted edges / park rail'):
        for x,y,length,a in [(center-.25,36,half*2+11.5,0),(center-.25,-36,half*2+11.5,0),
                             (WEST-6,0,72,pi/2),(EAST+5.5,0,72,pi/2)]:
            with frame((x,y,0),a):
                box((0,0,.391),(length,.27,.781),'D1BD9E','kurkar')
                box((0,0,.795),(length,.35,.09),'E8DCBC','lime')
                rail((-length/2,0,.81),(length/2,0,.81),.49,2,'336E60',.054)
                block(0,0,length,.29,1.3)
    for i,x in enumerate((-34,-12,10,32,-56,54)):
        apartment('Across skate lane %d'%(i+1),(x,-37.7),pi,18.3,8.7,3+i%3,2,far=True)
    apartment('West grove',(WEST-7,5),pi/2,23,8,4,0,far=True)
    apartment('West corner',(WEST-7,28),pi/2,14,8,3,0,far=True)
    apartment('East corner',(EAST+7,-19),-pi/2,20,9,4,0,far=True)
    car(-12.16,25.88,-pi/2,'235987')
    malaga1988(28.88,25.86,pi/2)
    peugeot206(-28.51,-25.97,pi/2)
    bx1985(2.7,-25.89,-pi/2)
    for args in [(WEST-2.04,3.29,pi,'ADB9C2'),(WEST-2.04,7.62,0,'E6E8EC',True),(EAST-2.07,15,pi,'514865',True)]:
        car(*args)
    accent1999(EAST-2.07,19,0)
    merkava(-42,29.95,pi/2)
    with part(circuit,'Line 11 / painted bus and stop'):
        city_bus()
    with part(circuit,'Skate banks / three raised shortcuts'):
        skate_bank(17.7,-28,pi/2)
        skate_bank(-15,-28,pi/2)
        skate_bank(WEST,17.67,0)
    with part(circuit,'Slalom / hop or weave'):
        # Keep a car-width lane through the middle, including alongside the bus.
        for x,y,a in [(-25,30.14,pi/2),(-20,25.86,pi/2),(4,30.14,pi/2),(8,25.86,pi/2),
                      (-4,-25.86,pi/2),(-31.3,-30.14,pi/2),(WEST-2.14,-7.46,0),(WEST+2.14,-1.12,0),
                      (EAST-2.14,2.83,0),(EAST+2.14,6.68,0),(EAST-2.14,-18.61,0)]:
            hurdle(x,y,a)
    with part(circuit,'Orange market / fruit stands and pennants'):
        colors=['D95532','229782','E9AA33']
        for j,x in enumerate([-25.8,-22.48,-19.16,-.62,2.68,12.28,15.58,24.6]):
            citrus_stand(x,33.85,colors[j%3])
        for cx in [-22.52,13.91]:
            for x in (cx-5.7,cx+5.7):
                pipe((x,32.28,0),(x,32.28,4.49),.049,'247061','iron')
                block(x,32.28,.125,.125,4.49,radius=True)
            for j in range(24):
                x=cx-5.7+j*.475
                a=V((x,32.28,4.46-.59*sin(j*pi/24)))
                b=V((x+.475,32.28,4.46-.59*sin((j+1)*pi/24)))
                beam(a,b,.012,.015,'3D4644')
                geo([a,b,(a+b)/2+V((.042,.062,-.39))],[(0,1,2)],colors[j%3])
    with part(circuit,'Promenade / palms and garden seats'):
        for x,y in [(WEST-1.98,13),(WEST+1.9,-22),(WEST-1.91,-.36),(EAST+2.97,-22),(EAST-1.82,24),
                    (-8.8,-33.63),(11.27,-33.79),(34.58,-33.42),(-28.91,33.94)]:
            palm(x,y,7.21)
            with frame((x,y,0),rigid=True):
                pipe((0,0,.012),(0,0,.48),.876,'B76D47','kurkar',12,.995)
                pipe((0,0,.48),(0,0,.558),1.016,'EEE0BC','lime',12)
                block(0,0,1.97,1.97,.56,radius=True)
        for x,y,a in [(-32,-34,pi),(1.23,-33,pi),(16,-34,pi),(WEST-4,0,pi/2),(36.1,33.17,0)]:
            bench(x,y,a)
    with part(circuit,'Light along the promenade'):
        for x,y in [(-34,32),(-13,32),(1,32),(27,32),(40,32),(WEST-4.3,18),(WEST-4.3,-5),
                    (WEST-4.3,-28),(-22,-32),(3,-32),(21,-32),(40,-32),(EAST+4,-20),(EAST+4,-2),(EAST+4,24),
                    (-57,-32),(-57,32),(55,32),(55,-32)]:
            lamp(x,y)
    for i,(x,y) in enumerate([(-79,10),(-78.6,-16),(-41,33.4),(-31,34),(-7,34),(29,34),
                              (61.98,22),(62.63,-23),(-35,-34),(-14,-34),(6,-34),(26,-34),
                              (14,40),(17,39),(-22,39),(-25,42),(44,-3),(48,23),(-57,-9),(-56,-14)]):
        tree(x,y,8.9+(i%4),4.46,100+i,i%3==1,True)
    with part(circuit,'Raised beds / citrus market and skate lane'),frame(zero,rigid=True):
        for x,y,tile in [(-14.5,46.5,'C55535'),(27,-46.65,'34788E')]:
            with frame((x,y,.064)):
                raised_bed(3.8,.91,tile)


def bench(x,y,yaw=0,weathered=False):
    steel='45433B'
    wood='C1C0C0' if weathered else 'C7997C'
    with frame((x,y,0),yaw,rigid=True):
        block(0,0,1.97,.595,.945)
        for a in (-.729,.729):
            for k in [-1,1]:
                pipe((a,.205*k,.012),(a,0,.365),.028,steel,'iron')
                box((a,.203*k,.02),(.187,.089,.033),steel,'iron')
            pipe((a,0,.15),(a,.026,.431),.049,steel,'iron')
            beam((a,.244,.405),(a,.401,.958),.046,.034,steel,'iron')
            beam((a,-.241,.396),(a,.307,.396),.05,.056,steel,'iron')
        for i in range(6):
            box((0,-.232+i*.087,.446+.014*cos(i*tau/5)),(1.98,.074,.041),vary(wood,u(.8,1.12)),'wood')
        for i in range(5):
            z=.56+i*.09
            y0=.237+i*.026
            box((0,y0,z),(1.98,.04,.079),vary(wood,u(.86,1.14)),'wood',
                (X,V((0,.958,-.286)),V((0,.286,.958))))
            for k in [-1,1]:
                pipe((k*.729,y0-.026,z),(k*.729,y0-.035,z),.009,'A9A394','iron',6)


def bin_at(x,y,green=False):
    with frame((x,y,0),rigid=True):
        block(0,0,.48,.48,.967,radius=True)
        pipe((0,0,0),(0,0,.69),.076,'243F39','iron')
        pipe((0,0,.319),(0,0,.83),.192,'1B412D' if green else '393833','iron',18,.229)
        pipe((0,0,.795),(0,0,.92),.258,'C8BA53' if green else '666865','paint',18,.265)
        if not green:
            for j in range(13):
                a=tau*j/13
                with frame((0,0,0),a):box((.217,0,.525),(.055,.092,.601),'AA7971','wood')
        pipe((0,0,.926),(0,0,.929),.232,'272727','iron',18)


def lamp(x,y):
    with frame((x,y,0),rigid=True):
        block(0,0,.246,.246,3.84,radius=True)
        pipe((0,0,0),(0,0,3.29),.075,'235343','green enamel',10,.055)
        pipe((0,0,.01),(0,0,.35),.101,'304B40','green enamel')
        pipe((0,0,3.25),(0,0,3.454),.061,'324B3D','iron',9,.185)
        oval((0,0,3.67),(.24,.24,.257),'E7D8A0','paint',14,8)
        pipe((0,0,3.86),(0,0,3.93),.174,'515848','green enamel',12,.066)


def pigeon(x,y,a):
    z=.042 if distance(plaza,x,y)>0 else 0
    index=len(nav['pigeons'])
    home=world((x,y,z))
    nav['pigeons'].append([*home,round(a,5)])
    root=bpy.data.objects.new(f'Pigeon {index+1:02}',None)
    life.objects.link(root)
    root.empty_display_size=.015
    root['birdIndex']=index
    root.location=home
    root.rotation_euler.z=a
    park_meshes.append(root)

    with moving_part(life,root,'body',(0,0,.14)):
        plumage=choice(['7A8693','838584','586071','606D7B'])
        oval((0,.026,.133),(.073,.13,.078),plumage,'paint',12,7)
        oval((0,-.045,.174),(.052,.063,.072),'335D57','paint',10,6)
        for j in range(-2,3):
            beam((j*.01,.091,.15),(j*.019,.232-.003*j*j,.11),.026,.016,'3A4457')
    with moving_part(life,root,'head',(0,-.042,.172)):
        oval((0,-.059,.214),(.045,.048,.056),'504765','paint',10,6)
        oval((0,-.078,.242),(.044,.051,.045),'435262','paint',12,8)
        pipe((0,-.102,.243),(0,-.156,.224),.015,'37333E',sides=7,end=.003)
        oval((0,-.125,.245),(.011,.012,.007),'D6CFC8',n=7,levels=4)
        for s in (-1,1):
            oval((s*.04,-.091,.25),(.005,.01,.01),'F5B143',n=8,levels=5)
            oval((s*.045,-.093,.251),(.004,.006,.006),'111522',n=6,levels=4)
    with moving_part(life,root,'feet',(0,0,.086)):
        for s in (-1,1):
            pipe((s*.027,0,.01),(s*.027,.014,.088),.006,'B3514D',sides=5)
            for j in (-1,0,1):
                pipe((s*.027,0,.011),(s*.027+j*.013,-.031,.006),.004,'CE6A57',sides=5)
    for s in [-1,1]:
        with moving_part(life,root,'left' if s>0 else 'right',(.049*s,-.026,.174)):
            oval((.129*s,.003,.163),(.109,.072,.034),'97A5B7',n=11,levels=5)
            for j in range(8):
                end=(s*(.37-j*.024+.012*sin(.76*j)),.003+j*.024,.146-.002*j)
                start=(s*(.146-.005*j),-.036+.014*j,.164)
                beam(start,end,.037,.011,choice(['596575','4C586B','647386','414D60']))
            for j in (0,1):
                beam((s*(.136+.04*j),-.057,.193),(s*(.092+.04*j),.063,.188),.017,.008,'2A3141')
        wing=park_meshes[-1]
        wing.rotation_euler.z=s*1.38
        wing.scale=(.65,.48,1)


def slide(path):
    pts=[]
    for i,p in enumerate(path):
        tangent=path[min(i+1,len(path)-1)]-path[max(0,i-1)]
        side=Z.cross(tangent).normalized()
        pts.extend([p+side*x+Z*h for x,h in [(-.4,.17),(-.34,0),(.34,0),(.4,.17),(.37,-.08),(-.37,-.08)]])
    for j in (0,3):
        for a,b in zip(pts[j::6],pts[j+6::6]):pipe(a,b,.046,'FFC514',sides=6)
    faces=[(i+j,i+j+6,i+(j+1)%6+6,i+(j+1)%6) for i in range(0,len(pts)-6,6) for j in range(6)]
    faces.extend([tuple(range(6)),tuple(reversed(range(len(pts)-6,len(pts))))])
    geo(pts,faces,'FFCB14',soft=True)
    for a,b in zip(path[::4],path[4::4]):
        d=b-a
        with frame((a+b)/2,atan2(d.y,d.x)):
            block(0,0,math.hypot(d.x,d.y),.8,.17+abs(d.z)/2,-.08-abs(d.z)/2)
    for p in path[4::6]:
        pipe((p.x,p.y,0),p-Z*.06,.065,'345150','iron')
        block(p.x,p.y,.15,.15,p.z,radius=True)


def playgrounds():
    with part(base,'West paths / dirt playground'):
        box((-47.1,.24,-.067),(27.21,20.35,.15),'E1D9C8','aggregate')
        box((-52.13,16.29,-.036),(33.74,14.3,.12),'C0A789','loam')
        curb([(-69,9.14),(-69,23.44),(-35.26,23.44),(-35.26,9.14)],False)
        for x in (-64,-52,-40):
            bench(x,9.38,0,True)
            hedge((x-3,10.27),(x+3,10.27),.62,1.04)
        for x,y in [(-49,-9.2),(-36.4,-9.7),(-35,9.22),(-59.3,8.32),(-66,20)]:
            lamp(x,y)
        for i,(x,y) in enumerate([(-50,-4),(-52,3),(-51,8.6),(-46,8.43),(-39,8.9),
                (-39,-8.52),(-43,-9.11),(-37,-12.9),(-31.64,-13.84),(-27.91,-13.51),
                (-66,10.65),(-60,11.36),(-55,18.92),(-45,21.3),(-37,19),(-67,22),
                (-65,1.5),(-62,-7.4),(-63,-17),(-54,-19.26),(38,5),(40,15),(40,-5)]):
            tree(x,y,9.3+i%4,4.6+i%3*.6,300+i,i%3==2,i>8,i%2==0)
    with part(props,'Circular playground / brick ring'),frame((-43.25,.5,.01),rigid=True):
        for r,z,c,mat in [(9,.02,'C58875','brick'),(6.94,.036,'F8EFDD','lime'),(6.71,.051,'30704A','paint')]:
            pipe((0,0,-.016),(0,0,z),r,c,mat,72)
        for x,y,c in [(-1,-3.5,'422F34'),(.35,-3.18,'BD353E'),(.6,-4.7,'E7A622'),(-4.3,1,'D89A1E')]:
            pipe((x,y,.049),(x,y,.066),.63,c,sides=28)
        box((2.88,2.51,.061),(4.7,2.86,.022),'DC253C')
        for x in (2.43,2.84):
            pipe((x,2.6,0),(x,2.6,1.95),.068,'2171C6','iron')
            block(x,2.6,.14,.14,2,radius=True)
        for a in (0,pi/2):
            with frame((2.64,2.6,1.92),a):
                pipe((-1.22,0,0),(1.22,0,0),.053,'2586DA')
        for i in range(28):
            with frame(zero,radians(76+i*7.5)):
                box((8.94,0,.322),(.39,1.19,.64),'E4D7B7','lime')
                block(8.94,0,.39,1.19,.64)
        bench(-3.81,6.75,.52,True)
        with frame((-.98,.12,0)):
            for x in (-.73,.73):
                for y in (-.73,.73):
                    pipe((x,y,0),(x,y,3.66),.073,'174637','iron')
                    block(x,y,.16,.16,3.64,radius=True)
                for j in range(7):
                    pipe((x,.73,1.91+j*.19),(x,.47,1.91+j*.19),.029,'AF2B30')
            box((0,0,1.9),(1.56,1.58,.15),'992834')
            block(0,0,1.56,1.58,1.98,1.81)
            box((0,0,3.61),(1.97,1.97,.15),'A52030')
            geo([(-1,-1,3.69),(1,-1,3.69),(1,1,3.69),(-1,1,3.69),(0,0,4.04)],
                [(i,(i+1)%4,4) for i in range(4)],'B12636')
            for i in range(8):
                pipe((-.35,-.79,.28+i*.22),(.35,-.79,.28+i*.22),.029,'B82C32')
            block(0,-.79,.74,.07,1.94)
            pipe((-.72,0,2.29),(-1.67,0,2.29),.49,'2E4147',sides=16,cap=False)
            straight=[];curve=[]
            for i in range(25):
                t=i/24
                z=1.98-1.74*(t-.1*sin(t*tau))
                straight.append(V((.74+3.99*t,-1.55*t,z)))
                curve.append(V((-1.6-1.64*sin(2.26*t),1.64*cos(2.26*t)-1.64,z)))
            slide(straight)
            slide(curve)
        # Tensioned fabric: catenary-like scallops between alternate high and low anchors.
        corners=[V((x,y,h)) for x,y,h in [(-4.68,-4.5,6.07),(4.7,-4.5,4.91),(4.7,4.5,6.07),(-4.68,4.5,4.91)]]
        for p in corners:
            pipe((p.x,p.y,0),p+Z*.28,.087,'ABAFA8','aluminium')
            block(p.x,p.y,.2,.2,p.z,radius=True)
        pts=[]
        for i in range(17):
            for j in range(17):
                a,b=i/16,j/16
                p=corners[0].lerp(corners[1],a).lerp(corners[3].lerp(corners[2],a),b)
                p.x*=1-.21*sin(pi*b)
                p.y*=1-.22*sin(pi*a)
                p.z-=.48*(sin(pi*a)+sin(pi*b))
                pts.append(p)
        geo(pts,[(k,k+17,k+18,k+1) for k in range(272) if k%17!=16],'29344A',soft=True)
        for seam in [pts[:17],pts[-17:],pts[::17],pts[16::17],pts[::18],pts[16:273:16]]:
            for a,b in zip(seam,seam[1:]):pipe(a,b,.022,'171F32',sides=5)
    with part(props,'Dog bag dispenser / west end of lawn'),frame((-29.78,2.31,0),-pi/2,rigid=True):
        pipe(zero,(0,0,2.24),.043,'25423C','green enamel')
        block(0,0,.16,.16,2.44,radius=True)
        pipe((0,.035,2.15),(0,-.034,2.15),.314,'285645','green enamel',36)
        circle=[(cos(i*tau/36),sin(i*tau/36)) for i in range(36)]
        geo([(.294*x,-.037,2.15+.294*y) for x,y in circle],[tuple(range(36))],
            'EDF6E6','dogs',[(.5+.48*x,.5+.48*y) for x,y in circle])
        box((0,-.073,1.53),(.31,.16,.54),'22352F','green enamel')
        box((0,-.081,.99),(.29,.183,.42),'E6A326','green enamel')
        box((0,-.176,.87),(.196,.014,.063),'372E27')
        for j in range(3):box((0,-.156,1.67-j*.057),(.162-.026*j,.015,.012),'DFE6CC')


def furnish():
    with part(props,'Benches / wood and cast iron'):
        bench(3.94,-11.119,pi+.041)
        bench(14.62,-10.61,pi+.04)
        bench(26.15,-9.99,pi)
        bench(19.86,1.22,-pi/2,True)
        bench(19.96,-1.66,-pi/2,True)
        bench(-9.32,8.71,pi,True)
        bench(-21.67,8.32,pi,True)
        bench(-19,-12.38,pi)
        bench(-29.82,-1.94,pi/2)
        bench(-15.8,10.96,0)
        bench(-1.28,8.98,pi)
    with part(props,'Bins / park signs'):
        for x,y,g in [(5.68,-11.11,False),(19.75,3.3,False),(-7.73,8.54,True),(-19.41,8.61,True),(-26.27,-12.29,False)]:
            bin_at(x,y,g)
        with frame((7.64,6.47,.122),radians(-28),rigid=True):
            pipe((0,0,0),(0,0,2.46),.034,'1A4A36','green enamel')
            pipe((0,.043,2.13),(0,-.04,2.13),.336,'245B3B','green enamel',24)
            for s in (-1,1):
                pipe((0,s*.04,2.13),(0,s*.048,2.13),.287,'F7F3EA','paint',24)
                for k,w in enumerate([.26,.35,.29]):
                    box((0,s*.054,2.269-k*.045),(w,.008,.014),'326E4C')
                oval((.047,s*.056,2.044),(.086,.008,.044),'333635')
                box((-.041,s*.057,2.084),(.076,.015,.036),'333635')
                beam((-.138,s*.071,1.961),(.138,s*.071,2.179),.021,.018,'C54B43')
                box((.114,s*.074,.915),(.186,.164,.266),'D59D22','green enamel')
            block(0,0,.21,.21,2.31,radius=True)
    with part(props,'Globe lamps / deep green'):
        for p in [(18.03,-10.92),(6.39,-11.58),(-3.78,-12.36),(-18.4,-12.94),
                  (-24,11.84),(-12,11.53),(-1.87,11.36),(-32.95,1.91),(20.26,8.36),(20.3,-6.1)]:
            lamp(*p)
    with part(props,'Picnic table / shaded court'),frame((11.76,9.87,0),.11,rigid=True):
        for j in range(6):box((0,-.36+.143*j,.801),(2.04,.137,.056),'D7BC98','wood')
        for s in (-1,1):
            for k in range(2):
                box((0,s*(.613+k*.151),.474),(2.046,.139,.049),'DEC6A4','wood')
            box((s*.7,0,.398),(.091,1.68,.112),'D1B08C','wood')
            for a in (-1,1):
                beam((s*.712,a*.53,0),(s*.712,a*.167,.793),.09,.091,'BF996F','wood')
        block(0,0,2,1.66,.847)
    for x,y in [(3.12,-8.84),(3.56,-8.57),(5.81,-9.18),(9.45,-7.99),
                (10.36,-7.76),(13.23,-7.92),(12.31,-9.1),(10.95,-8.1),(15.3,1.15),
                (14.65,1.62),(14.37,1.76),(13.94,.25),(12.2,-.55),(10.26,-3.2),
                (7.92,-4.44),(8.61,-4.32)]:
        pigeon(x,y,u(-pi,pi))


def spray(foot,angle,wide,tall,bend,kind,tint):
    direction=V((cos(angle),sin(angle),0))
    tangent=Z.cross(direction)
    center=V(foot)
    tip=center+Z*tall+direction*bend
    geo([center-tangent*(wide*.43),center+tangent*(wide*.43),
         tip+tangent*(wide*.58),tip-tangent*(wide*.58)],
        [(0,1,2,3)],tint,kind,[(0,.002),(1,.002),(1,.992),(0,.992)])


def trunk(path,radii,col,n):
    pts=[];uv=[];faces=[]
    along=0
    for j,(p,r) in enumerate(zip(path,radii)):
        d=(path[min(len(path)-1,j+1)]-path[max(0,j-1)]).normalized()
        a=V((d.z,0,-d.x)).normalized()
        if a.length_squared<.7:a=X
        b=d.cross(a).normalized()
        if j:along+=(p-path[j-1]).length
        for k in range(n):
            t=k*tau/n
            pts.append(p+(a*cos(t)+b*sin(t))*r*u(.9,1.13))
            uv.append((k/n*2,along*.38))
            if j:
                i=(j-1)*n+k; l=(j-1)*n+(k+1)%n
                faces.append((i,l,l+n,i+n))
    geo(pts,faces,col,'bark',uv,True)


def tree(x,y,h,spread,seed,fine=False,far=False,old=False):
    saved=R.getstate()
    R.seed(seed)
    foot=V((x,y,max(.038,hill(x,y))))
    r=h*(.035 if old else .022)*u(.92,1.18)
    kind='jacaranda' if fine else 'foliage'
    count=R.randint(3,5) if not far else 4
    fork=h*u(.121,.307)
    p=foot+V((u(-.52,.48),u(-.68,.52),fork))
    block(x,y,r*2.5,r*2.5,fork*1.42+foot.z,radius=True)
    with part(canopy,'Tree %02d / %s'%(seed,'fine canopy' if fine else 'evergreen')):
        trunk([foot-Z*.18,foot+Z*.32,foot.lerp(p,.63)+V((.11,-.06,0)),p],
              [r*1.57,r,r*.86,r*.807],'D7C8AF',10)
        if not far:
            for j in range(6):
                a=tau*j/6
                end=foot+V((r*cos(a)*2.52,r*sin(a)*2.62,-.105))
                trunk([foot+Z*(.64*r),foot.lerp(end,.55)+Z*.04,end],[r*.61,r*.32,.043],'CABFA6',5)
        for j in range(count):
            angle=(j+u(-.24,.24))*tau/count
            outward=V((cos(angle),sin(angle),0))
            radial=outward*spread
            tangent=Z.cross(outward)
            end=foot+radial*u(.39,1.01)+Z*h*u(.56,.85)
            mid=p.lerp(end,.57)+radial*u(-.14,.13)+tangent*u(-.98,.97)
            start=foot.lerp(p,u(.53,1.02)) if j else p
            br=start.lerp(mid,.4)+V((u(-.4,.4),u(-.35,.35),u(-.06,.29)))
            top=mid.lerp(end,.63)+Z*.27+tangent*u(-.47,.38)
            trunk([start-Z*r*.45,br,mid,top,end],
                  [r*.72,r*.528,r*.354,r*.181,.019],'DED2CA',8 if not far else 5)
            if not far:
                for i in range(3):
                    section=br.lerp(mid,u(.13,.96))
                    off=section+tangent*u(-1.46,1.31)+outward*u(-.28,1.71)+Z*u(.56,1.47)
                    twig=off+tangent*u(-.91,.81)+Z*u(.41,1.5)
                    trunk([section,off,twig],[r*.192,r*.106,.016],'DAC9B7',5)
                    for k in range(4):
                        tip=twig+V((u(-1.02,1.12),u(-1.09,1.02),u(-.37,.88)))
                        pipe(off,tip,.019,'453D2C',sides=4,end=.004,cap=False)
                        spray(tip,u(0,tau),u(1.44,2.09),1.17,.74,kind,'C2D496')
            for k in range(2 if far else 4):
                t=mid.lerp(end,u(.05,.94))
                tip=t+radial*u(-.36,.36)+tangent*spread*u(-.43,.43)+Z*h*u(.054,.276)
                c=t.lerp(tip,.52)+outward*u(-.71,.53)
                trunk([t,c,tip],[r*.255,r*.186,.023],'D6CDBC',5)
                for l in range(1 if far else 2):
                    second=tip+V((u(-.28,.28)*spread,u(-.28,.28)*spread,u(-.066,.114)*h))
                    pipe(c,second,.053,'493C2F',sides=4,end=.012,cap=False)
                    for q in range(6):
                        a=angle+q*2.4+u(-.22,.22)
                        w=spread*u(.34,.67)*(1.36 if far else 1)
                        o=second+V((u(-.28,.28),u(-.28,.28),u(-.24,.24)))*w
                        shade=choice(['ABBC83','ACB791','BCCA98','CCDF9F','B7D087','EBEB8C'] if fine
                                     else ['85AF95','97AB91','98B389','B0C392','9ECD9B','769982'])
                        spray(o-.32*w*Z,a,w,w*u(.49,.91),w*u(-.72,.64),kind,
                              vary(shade,clamp((o.z/h)*.57+.58)))
            if not far:
                for q in range(8):
                    t=mid.lerp(end,u(.1,1))
                    f=t+outward*u(-1.02,1.07)+tangent*u(-1.42,1.56)+Z*u(.54,1.63)
                    pipe(t,f,.024,'463932',sides=4,end=.005,cap=False)
                    spray(f,u(0,tau),u(1.12,2.23),u(.73,1.55),u(-1.31,1.19),kind,'B6CD87')
        for q in range(12 if far else 22):
            p0=foot+V((u(-.37,.37)*spread,u(-.37,.37)*spread,h*u(.68,.934)))
            spray(p0,q*2.4,spread*.71,h*.192,u(-2.29,2.58),kind,choice(['CDDA8E','CADD91','A6C88E']))
    R.setstate(saved)


def hedge(a,b,h,w,z=0,solid=True):
    x,y=a
    length=math.dist(a,b)
    with frame((x,y,z),atan2(b[1]-y,b[0]-x)):
        if solid:block(length/2,0,length,w,h*.72,brush=True)
        count=ceil(length/.325)
        for j in range(count):
            x=(j+.5)*length/count
            for i in range(6):
                p=V((x+u(-.158,.158),u(-.45,.45)*w,u(-.16,.09)*h))
                spray(p,i*2.41+u(0,.5),u(.9,1.3)*max(w,1.13),u(.95,1.26)*h,
                      u(-.33,.37)*w,'shrub',choice(['8AA381','8AB186','A6B375','ACC08D','AFE3B3']))
            if h>.62:
                for side in (-1,1):
                    spray(V((x,side*w*.24,h*.73)),pi*.5*side,w*1.26,h*.246,w*.443,'foliage','B2C391')
        if h>.5:
            box((length/2,0,h*.41),(length,.64*w,.57*h),'284020')


def palm(x,y,h):
    with frame((x,y,0)):
        block(0,0,.57,.57,h,radius=True)
        pipe((0,0,0),(0,0,h),.27,'AC987A','bark',12,.194)
        for j in range(ceil(h/.22)):
            for k in range(5):
                a=k*tau/5+j*.573
                d=V((cos(a),sin(a),0))
                center=(.223-.032*j*.22/h)*d+Z*(.12+j*.22)
                tip=center+d*.108+Z*.232
                geo([center-Z.cross(d)*.134,center+Z.cross(d)*.134,tip,center-Z*.15+d*.048],
                    [(0,1,2),(0,3,1)],choice(['77624A','5D4A3B','907451','8D6E51']),'bark')
        for i in range(30):
            yaw=i*2.4
            d=V((cos(yaw),sin(yaw),0))
            b=Z.cross(d)
            a=u(-.69,1.17)
            reach=u(1.93,3.31)*cos(a)
            height=2.96*sin(a)
            tint=choice(['A2BE83','C3D4A0','CBCB82','ADC498'] if a>-.4 else ['9D9665','8B8C57'])
            pts=[];uv=[];faces=[]
            for k in range(6):
                t=k/5
                c=d*reach*t+Z*(h+height*t+.716*sin(pi*t))
                for l in (-1,1):
                    pts.append(c+b*l*.421)
                    uv.append(((l+1)*.5,t))
                if k:
                    j=k*2
                    faces.append((j-2,j,j+1,j-1))
                    pipe((pts[j-2]+pts[j-1])/2,c,.031,'847744',sides=4,end=.018,cap=False)
            geo(pts,faces,tint,'palm',uv)


def banana(x,y,height):
    with frame((x,y,.396)):
        for j in range(11):
            a=j*2.399
            d=V((cos(a),sin(a),0))
            b=Z.cross(d)
            stem=height*u(.32,.72)
            reach=height*u(.2,.56)
            tip=d*reach*.21+Z*stem
            pipe((u(-.14,.14),u(-.19,.19),0),tip,.045,'586E31',sides=5,end=.021)
            for k in (-1,1):
                col=choice(['48702E','436821','3D6A2B','599137','438042'])
                for m in range(11):
                    pts=[]
                    for t in [m/11,(m+.979)/11]:
                        spine=tip+d*reach*t+Z*(t*.64+sin(pi*t)*height*.154)
                        edge=spine+b*k*max(.012,sin(pi*t)**.71)*.296-Z*.102
                        pts.extend([spine,edge])
                    geo(pts,[(0,1,3,2)],vary(col,u(.91,1.17)))


def planting():
    trees=[(2.86,-11.75,9.45,5.13,True,True),(7.71,-11.24,10.5,4.07,True,False),
           (13.02,-11.03,10.78,5.99,True,True),(21.18,-10.63,9.31,4.94,False,True),
           (29.96,-10.77,10.72,4.97,False,False),(19.15,-6.89,10.41,5.11,True,True),
           (31.67,-6.08,9.67,5.53,False,True),(20.94,3.62,9.63,5.7,True,True),
           (22.2,5.17,11.9,4.83,False,False),(5.91,7.39,12.38,4.16,True,True),
           (13.28,10.87,12.01,5.9,True,False),(-1.75,11.52,8.41,4.97,True,False),
           (-22.71,12,9.22,5.15,True,False),(-29.98,11.4,12.59,6.21,False,True),
           (-33,5.75,11.47,6.54,False,False),(-33.74,-1.18,14.18,7.55,False,True),
           (-30.74,-9.91,10.01,5.31,True,False),(-25.3,-13.4,10.56,5.38,False,True),
           (-15.81,-13.24,9.9,4.3,False,False),(-8.97,-12.73,7.55,3.46,True,False),
           (-1.71,-12.12,9.3,4.58,True,False),(14.03,18.59,10.73,4.33,False,False)]
    for i,(x,y,h,r,f,old) in enumerate(trees):tree(x,y,h,r,i+1,f,False,old)
    for i,(x,y) in enumerate([(-34,19),(-34,17),(-13.81,15),(-14,11.84),(-35.8,7),(-34,13),
                               (-36,5),(-34,-7),(-31.2,-13.17),(-19.7,-15),(-1.98,-19),
                               (21.48,12.56),(21,23),(5,32),(21,32),(8,34),(-17,33)]):
        tree(x,y,u(7.6,12.96),u(4.1,6.4),i+30,i%3==0,True)
    with part(beds,'Two palms / court'):
        palm(22.31,.97,9.67)
        palm(20.74,-5.92,8.68)
        palm(3.67,-12.25,13.9)
        palm(6.52,-12.54,15.12)
    with part(beds,'Bananas / planted balconies'):
        for x,y in [(12.58,-12.71),(13.65,-12.66),(7.37,-12.18),(-24.61,-14.11),
                    (-16.74,-13.46),(-11.89,11.96)]:
            banana(x,y,u(3.07,4.38))
    with part(beds,'Ligustrum / long clipped hedge'):
        for start,end,h,w,z in [((2.69,-11.91),(8.26,-11.91),1.006,.97,.479),
              ((11.63,-11.63),(21.16,-11.63),.94,.983,.41),
              ((25.4,-11.61),(33.12,-11.61),.94,.98,.39),
              ((-52,-13.76),(-48,-13.76),1.14,.97,0),
              ((-44,-13.76),(-29,-13.76),1.1,.89,.04),
              ((-25,-13.59),(-20,-13.59),1.1,.89,.402),
              ((-17.8,-13.03),(-12.2,-13.03),1.1,.89,.36),
              ((-8.2,-12.99),(-2.1,-12.99),1.06,.9,.447),
              ((-1.78,-18.56),(-1.82,-12.42),1.47,.87,.07),
              ((2.65,-17.51),(2.67,-12.11),1.18,.82,.03),
              ((-33.81,-9.64),(-33.54,-1.21),1.19,.974,.04),
              ((-33.54,4.1),(-33.54,10.362),1.19,.974,.04),
              ((-31.55,11.98),(-27.9,11.98),.956,.75,.03),
              ((-25.08,11.96),(-14.47,11.77),1.128,.83,.04),
              ((-7.13,11.81),(-2.37,11.81),1.09,.83,.04),
              ((.24,11.81),(12.39,11.72),1.09,.976,.042),
              ((20.69,4.11),(20.52,22.33),1.42,1.13,.01),
              ((14.98,12.37),(14.78,24.11),1.12,.86,.08),
              ((-26.19,6.83),(-17.42,7.12),.474,.82,.17),
              ((-14.1,7.87),(-7.84,7.92),.462,.861,.17),
              ((-3.29,7.83),(2.61,7.61),.436,.832,.156)]:
            hedge(start,end,h,w,z)
    with part(beds,'Groundcover / sage and myrtle'):
        for i in range(170):
            x,y=u(20.71,23.42),u(-3.53,5.74)
            h=u(.24,.894)
            for k in range(4):
                spray(V((x,y,.057)),k*1.56,h*1.86,h,u(-.39,.46),'shrub',choice(['A1B9A7','889B78','B0CCCC','ACC7B4']))
        hedge((21.45,-3.49),(21.57,6.17),.56,1.62,.01,False)
        for x,y in [(-34.91,6.32),(-33.86,-6.94),(-34,-16),(-35.2,-17.93),(13.84,11.82)]:
            for i in range(65):
                spray(V((x+u(-1.5,1.5),y+u(-1.25,1.25),0)),i*1.18,u(1.4,2.76),u(1.9,4.56),u(-1.86,1.69),'foliage','8A9D78')
        for j in range(30):
            x=-35+u(-1.96,.34)
            y=-18+j*1.39
            if -15.22<y<-7.86 or -6<y<6 or y>10:continue
            for i in range(24):
                spray(V((x+u(-1,1),y+u(-1,1),u(0,3.77))),i*1.73,u(1.5,3.28),u(1.95,4.43),u(-2.12,2.26),'foliage','879E7F')
        for x,y in [(-34.22,4),(-34.74,-2),(-14.1,13.34),(14.22,17.39),(-15.4,-13.21)]:
            pipe((x,y,0),(x,y,5),.125,'674831',sides=6,end=.06)
            for j in range(52):
                t=j/52
                w=2.76*(1-t)**.5
                spray(V((x,y,1.3+8*t)),j*2.4,w*1.04,1.81,w*.38,'shrub','657F7E')
    with part(greens,'New grass / clumps'):
        for _ in range(5100):
            x,y=u(-29.51,8.3),u(-9.42,8.43)
            if distance(lawn,x,y)<.176:continue
            p=V((x,y,hill(x,y)-.018))
            h=u(.041,.099)
            shade=choice(['D3EB95','E6DE94','B6DD84','B1D28D','C7D387'])
            spray(p,u(0,pi),h*1.91,h,.017,'tuft',shade)


def raised_bed(width,gap,tile):
    depth=1.52
    h=gap+.53
    # Separate piers and lintel keep the opening traversable from either side.
    for s in (-1,1):
        x=s*(width/2-.27)
        box((x,0,gap/2-.04),(.43,depth-.13,gap+.08),'F0D8B3','lime')
        for j in range(1,ceil(gap/.34)):
            box((x,0,gap*j/ceil(gap/.34)),(.44,depth-.12,.017),'AD8E6D')
        box((x,0,.061),(.51,depth-.04,.174),'BB8059','lime')
        box((x,0,gap-.084),(.5,depth-.04,.127),tile)
        block(x,0,.5,depth-.04,h)
    block(0,0,width,depth,h,gap)
    box((0,0,(h-.09+gap)/2),(width-.076,depth-.076,h-.09-gap),'DAB891','kurkar')
    box((0,0,gap+.053),(width,depth,.106),'9A694B','wood')
    box((0,0,h-.05),(width,depth,.1),'FFE8C2','lime')
    box((0,0,h+.004),(width-.21,depth-.19,.014),'503A26','loam')
    for sign in (-1,1):
        y=sign*(depth/2-.027)
        box((0,y,h-.194),(width-.09,.033,.158),tile)
        for k in range(-3,4):
            x=k*.136
            box((x,y+sign*.019,h-.194),(.074,.012,.074),'FFDE85' if k%2 else 'FFF1CB',
                axes=(V((.707,0,.707)),Y,V((-.707,0,.707))))
        for j in range(2):
            box((0,y,h-.322-j*.088),(width-.138,.036,.074),'B07C51','wood')
    count=ceil(width*4)
    for i in range(count):
        x=(width-.4)*((i+.5)/count-.5)
        for side in (-1,1):
            y=side*(depth/2-.2)
            leaf=.27+.09*sin(i*4.5+side)
            for k in range(3):
                spray((x,y,h-.03),i*2.17+k*2.09,.61,leaf,.19,'shrub',
                      ('93B072','C1CF7D','82A578')[k])
            if i%3:
                bloom=V((x+.043*cos(i),y+side*.078,h+leaf-.042))
                pipe((x,y,h+.019),bloom,.009,'69884D',sides=4)
                for j in range(5):
                    angle=i+tau*j/5
                    petal=bloom+.046*V((cos(angle),sin(angle),.36*side*sin(angle)))
                    oval(petal,(.036,.036,.025),'FFC04A' if i%2 else 'F06E52',n=5,levels=2)
                oval(bloom+Z*.019,(.031,.031,.026),'FFE195',n=5,levels=2)


def lift(x,y,z,yaw):
    with frame((x,y,z),yaw,rigid=True):
        nav['doors'].append([*world((0,-.91,0)),round(pi-heading,6)])
        # A mint arch identifies the game portals on both sides of each link.
        box((0,0,1.31),(1.73,.13,2.62),'1A4746','green enamel')
        for s in (-1,1):
            box((s*.39,-.089,1.2),(.755,.062,2.39),'315C56','green enamel')
            box((s*.796,-.153,1.26),(.073,.09,2.52),'73FFE1','beacon')
            for h in (1.54,1.89):
                beam((0,-.169,h),(s*.321,-.169,h-.203),.056,.069,'B5FFEA','beacon')
        box((0,-.154,2.512),(1.66,.094,.07),'79FFE1','beacon')
        box((0,-.58,.022),(1.68,1.038,.044),'326457','green enamel')
        box((0,-1.082,.048),(1.67,.068,.025),'A5FFE8','beacon')
        block(0,0,1.75,.26,2.59)


def pot(x,y,z,scale=1):
    pipe((x,y,z),(x,y,z+.47*scale),.194*scale,'CD774F',sides=12,end=.266*scale)
    pipe((x,y,z+.41*scale),(x,y,z+.484*scale),.274*scale,'F5AE7D',sides=12)
    for i in range(6):
        spray(V((x,y,z+.43*scale)),i*2.4,.9*scale,u(.79,1.51)*scale,u(.12,.67)*scale,
              'shrub',choice(['DAF7C2','BEE0AE','BAD494']))
    block(x,y,.51*scale,.51*scale,z+.75*scale,radius=True)


def suite(index,tone):
    # Local origin at the back wall; all six suites have a continuous gallery.
    with part(suites,f'Loft {index+1} / walls'):
        for x,w in [(-4.04,2.92),(-.15,.84),(4.94,1.12)]:
            box((x,-7.7,1.95),(w,.24,3.9),tone,'lime')
            block(x,-7.7,w,.24,3.9)
        for x,w,bottom,h in [(-1.575,2.03,2.76,1.14),(2.32,4.14,0,.76),(2.32,4.14,3.02,.88)]:
            box((x,-7.7,bottom+h/2),(w,.24,h),tone,'lime')
            block(x,-7.7,w,.24,bottom+h,bottom)
        box((2.32,-7.7,.762),(4.23,.423,.078),'F8EDCF','lime')
        for x in (.302,4.35):
            box((x,-7.68,1.938),(.078,.33,2.3),'355563','aluminium')
        for x in (-2.546,-.591):
            box((x,-7.704,1.38),(.09,.37,2.786),'9C7141','wood')
        for x in (-5.5,5.5):
            if x<0 and index%3!=0:continue
            box((x,-3.8,1.95),(.212,7.6,3.9),'FFF1D8','lime')
            block(x,-3.8,.212,7.61,3.92)
        box((0,-.024,1.95),(11,.24,3.9),'FFE4B9','lime')
        block(0,-.024,11,.24,3.9)
        box((0,-4,4.01),(11,8.33,.22),'FFF4DC','lime')
        block(0,-4,11,8.33,4.12,3.905)
        for i in range(10):
            box((i*1.16-5.22,-4,3.81),(.109,7.56,.167),'C58453','wood')
        lift(0,-.2,0,0)
    with part(suites,f'Loft {index+1} / lounge'):
        box((-3.31,-3.47,.012),(3.92,4.33,.022),tone)
        for k in (-1,1):
            box((-3.31+1.78*k,-3.47,.026),(.072,4.22,.007),'FFF3DD')
            box((-3.31,-3.47+k*2.042,.026),(3.62,.075,.007),'FFF3DD')
        box((-4.67,-3.36,.296),(1.174,3.57,.517),'895740','wood')
        box((-5.11,-3.36,.752),(.37,3.53,.872),tone)
        block(-4.67,-3.36,1.24,3.66,1.11)
        for k in (-1,0,1):
            box((-4.56,-3.36+k*1.057,.554),(.89,1.013,.271),vary(tone,1.12))
            oval((-4.901,-3.36+k*1.045,.932),(.201,.465,.328),choice(['FFDE96','F4F4DD',tone]))
        for k in (-1,1):
            box((-4.679,-3.36+k*1.71,.634),(1.09,.189,.524),tone)
        pipe((-2.66,-3.39,.029),(-2.66,-3.39,.466),.172,'58483A','wood',10)
        pipe((-2.66,-3.39,.463),(-2.66,-3.39,.524),.61,'FFE1B4','wood',20)
        block(-2.66,-3.39,1.21,1.21,.531,radius=True)
        for j in range(3):
            box((-2.73+.03*j,-3.41,.544+j*.054),(.31,.43,.052),['41706B','FA8344','FFD997'][j])
        for j in range(3):
            box((-2.97+j*.961,-.165,2.05),(.833,.051,1.16),'644325','wood')
            box((-2.97+j*.961,-.204,2.05),(.752,.041,1.08),['EAC56B',tone,'63879B'][j])
            pipe((-2.97+j*.961,-.226,2.235),(-2.97+j*.961,-.249,2.235),.217,'FFF2CD',sides=24)
        for j in range(5):
            box((4.973,-2.38,.17+j*.51),(.62,3.24,.088),'9D6940','wood')
            for i in range(15):
                h=u(.13,.396)
                box((4.916,-3.73+.188*i,.22+j*.51+h/2),(.309,.14,h),
                    choice(['D39564','416264','C04B39','D6A035',tone,'FCDE9F']))
        block(4.973,-2.38,.67,3.24,2.64)
        for y in (-4,-.765):
            box((4.98,y,1.33),(.62,.088,2.624),'805032','wood')
        for x in (-2.9,2.29):
            pipe((x,-3.82,3.91),(x,-3.82,3.02),.017,'293331')
            pipe((x,-3.82,2.84),(x,-3.82,3.13),.358,'ECAB51',sides=16,end=.106)
            oval((x,-3.82,2.828),(.128,.128,.086),'FFF5CA')
        pot(4.57,-6.76,0)
        pot(-4.5,-6.82,0,.86)


def sky_court():
    floor=3.24
    with part(suites,'Sky Court / tiled plaza'):
        box((0,0,-.132),(41,38,.264),'A1CEC2','lime')
        for i in range(-10,11):
            box((i*1.91,0,.006),(.043,16,.008),'FDE2B7')
        for j in range(-4,5):
            box((0,j*1.91,.006),(40.5,.043,.006),'FDE2B7')
        for radius,color in [(5.31,'F9DE9E'),(5.18,'497779'),(4.77,'F0B06B'),(4.62,'64A398')]:
            z=.04-.004*radius
            pipe((0,0,z-.011),(0,0,z),radius,color,sides=72)
        for x in (-11.32,-5.43,5.43,11.32):
            for y in (-3.37,3.37):
                h=1.22 if abs(x)>8 else .79
                box((x,y,h*.5),(2.06,1.39,h),'E7AB77','lime')
                box((x,y,h),(2.21,1.53,.121),'F5DEC8','lime')
                block(x,y,2.22,1.53,h+.06)
                for i in range(16):
                    spray(V((x+u(-.84,.84),y+u(-.49,.49),h)),i*2.4,1.15,.64,.56,'shrub','CAE19D')
        for x in (-20,20):
            box((x,0,2.46),(.316,37.6,4.92),'FFD694','lime')
            block(x,0,.32,37.6,4.94)
            for j in range(-8,9):
                box((x,2.15*j,5.91),(.326,.324,2.77),'467B7F','aluminium')
            box((x,0,7.28),(.363,37.72,.23),'567673','aluminium')
    colors=['C26C4B','4A9991','6593B7','CE8D41','51899C','BE7966']
    for k,s in enumerate((1,-1)):
        with part(suites,'Sky Court / sun gallery'),frame((0,0,0),0 if s==1 else pi):
            box((0,13.39,floor*.5),(39.97,10.78,floor),'F5DCBC','lime')
            ground_rect(0,13.39,39.97,10.78,floor)
            box((0,8.11,floor-.12),(39.98,.41,.257),'C1644B')
            block(0,8,33.32,.21,floor)
            box((0,8.01,floor+.294),(33.38,.25,.59),'FBDBA5','lime')
            block(0,8.01,33.38,.251,floor+1.135)
            rail((-16.67,7.99,floor+.52),(16.67,7.99,floor+.52),.572,2,'426870')
            for side in (-1,1):
                x=18.335*side
                steps(x,1.7,3.25,18,.35,.18)
                rail((side*16.728,1.7,.152),(side*16.728,8.09,floor),.91,2,'435956')
                block(side*16.728,4.844,.138,6.52,floor+1.064)
                box((side*18.28,18.65,floor+.61),(3.51,.269,1.257),'E8935F','lime')
                block(side*18.28,18.65,3.51,.269,floor+1.248)
            for x in [-11,0,11]:
                pot(x-4.32,9.471,floor,.889)
                pot(x+4.42,9.471,floor,.789)
                for i in range(9):
                    box((x-4.44+i*1.108,10.176,6.814),(1.116,1.81,.157),
                        colors[k*3+int((x+11)/11)] if i%2 else 'FFF4D1')
                for dx in (-5.14,5.14):
                    box((x+dx,10,5),(.172,.172,3.61),'D7B78C','lime')
                    block(x+dx,10,.172,.172,6.87)
        for j,x in enumerate((-11,0,11)):
            with frame((x,18.622*s,floor),0 if s==1 else pi):
                suite(k*3+j,colors[k*3+j])
    with part(suites,'Sky Court / raised gardens'):
        for s in (-1,1):
            with frame((-8*s,5.65*s,0)):
                raised_bed(3.64,.91,'24766E')
            with frame((13*s,5.65*s,0)):
                raised_bed(3.64,1.52,'C55535')
    nav['starts']=[[-9.28,13.86,pi],[-1.72,-13.86,0],[12.72,13.86,pi],[-12.72,-13.86,0]]


def apartments():
    global nav
    with part(portals,'Lift / arrival'):
        for x,y,h in [(-46,-16.68,0),(35.24,-15.38,0),(-27,-16.61,0),
                      (-10.19,-16.14,0),(9.875,-13.56,.632),(23.26,-15.54,0)]:
            lift(x,y,h,pi)
    park=nav
    nav={'blocks':[],'surfaces':[],'bounds':[-19.94,-18.64,19.94,18.64],'doors':[],'scale':1}
    with frame((0,0,0),rigid=True):
        sky_court()
    park['court']=nav
    nav=park


views={
    'court':('01  |  Under the canopy',(.46,-9.81,1.56),(24.25,-4.26,-.135),23),
    'lawn':('02  |  April on the hill',(1.55,-10.41,1.609),(-8.8,1.82,2.35),23),
    'path':('03  |  South path',(-2.71,-10.44,1.59),(-24.3,-11.11,-.15),23),
    'stair':('04  |  Garden stairs',(16.55,-4.62,1.61),(10.03,-12.07,2.29),38),
    'reverse':('05  |  The way back',(7.54,10.49,1.63),(-8.84,-3.05,2.21),23),
    'sign':('06  |  Ribbon windows',(6.87,-8.35,1.66),(23.39,-1.06,2.89),61),
    'overview':('07  |  The garden', (24.41,-22.92,48.63),(-4.35,.16,1.61),29),
    'earl':('08  |  Earl at the park',(.21,-9.12,2.44),(21.46,4.49,-1.83),23),
    'marker':('09  |  Relief',(-2.98,5.17,2.25),(-12.38,.58,3.91),40),
    'plan':('10  |  Layout',(-8,0,75),(-8,0,0),35),
    'market':('12  |  Citrus market',(19.62,27.16,1.94),(11.98,33.93,1.37),24),
    'skate':('13  |  Skate lane',(6.15,-29.36,2.81),(19.88,-27.41,1.5),25),
    'loop':('14  |  Street loop',(-8,0,152),(-8,0,0),35),
    'drive':('15  |  1985 Citroën BX',(6.3384,-28.274,1.35),(3.599,-26.035,.668),47.63),
    'hatch':('16  |  BX rear three-quarter',(-1.52,-28.79,1.49),(2.62,-25.89,.684),54),
    'malaga':('17  |  1988 SEAT Málaga',(26.28,28.803,1.268),(28.61,25.86,.662),39.5),
    'malaga_rear':('18  |  Málaga boot',(32.25,28.2,1.68),(29.25,25.86,.75),43.65),
    'peugeot':('19  |  Peugeot 206',(-31.453,-28.777,1.59),(-28.789,-25.97,.72),48),
    'peugeot_rear':('20  |  206 hatch',(-25.1243,-28.4986,1.41),(-28.115,-25.97,.69),47.5),
    'accent':('21  |  1999 Hyundai Accent',(58.68,21.429,1.368),(55.93,19.301,.67),38.9),
    'accent_rear':('22  |  Accent liftback',(54.301,15.529,1.73),(55.93,18.53,.637),44.8),
    'eleven':('23  |  Building 11 from the hill',(-10.8,1.4,3.36),(-9.21,-14,8.32),24),
    'play':('24  |  Circular playground',(-42.1,-8.45,1.65),(-43.25,.5,2.28),22),
    'parking':('25  |  Upper parking',(-35.4,-23.61,2.6),(-26,-19,5.29),21),
    'lane':('26  |  Shared parking',(1.12,-23.32,1.62),(14,-19.25,4.9),20),
    'school':('27  |  Kindergarten and green gate',(-32,4.8,1.64),(-24,12.52,2.24),24),
    'shop':('28  |  Vehicle entry and computer shop',(43.64,-23.37,1.67),(48.79,-20.37,2.56),26),
    'row':('29  |  Homes along the garden',(-38,48,64),(-9,-5,4.5),24),
    'tank':('30  |  Merkava on the citrus market',(-36.6,26.1,3.1),(-42,29.95,1.3),30),
}


def daylight():
    world=bpy.data.worlds.new("Spring | filtered daylight")
    scene.world=world
    world.use_nodes=True
    t=world.node_tree
    bg=t.nodes.get('Background')
    sky=t.nodes.new('ShaderNodeTexEnvironment')
    sky.location=(-620,90)
    sky.image=image('april')
    t.links.new(sky.outputs[0],bg.inputs['Color'])
    bg.inputs['Strength'].default_value=1.31
    day=bpy.data.lights.new('Sun | through the branches','SUN')
    day.energy=2.26
    day.angle=radians(3.25)
    day.color=(1.,.918,.805)
    o=bpy.data.objects.new(day.name,day)
    studio.objects.link(o)
    o.location=(10,-7,25)
    o.rotation_euler=V((-.16,-.11,-1.16)).to_track_quat('-Z','Y').to_euler()
    cameras={}
    for key,(name,eye,target,focal) in views.items():
        data=bpy.data.cameras.new(name)
        if key=='earl':
            x,y=nav['starts'][0]
            eye=(x-3.97,y-2.91,eye[2])
            target=(x+17.28,y+10.7,target[2])
        else:
            eye=(eye[0]*PLAN_SCALE,eye[1]*PLAN_SCALE,eye[2]*(PLAN_SCALE if key=='overview' else 1))
            target=(target[0]*PLAN_SCALE,target[1]*PLAN_SCALE,target[2])
        data.lens=focal
        data.clip_start=.036
        data.clip_end=500
        data.passepartout_alpha=1.
        ob=bpy.data.objects.new(name,data)
        studio.objects.link(ob)
        ob.location=eye
        ob.rotation_euler=(V(target)-V(eye)).to_track_quat('-Z','Y').to_euler()
        if key=='drive':ob.rotation_euler.rotate_axis('Z',.025)
        if key=='plan':
            data.type='ORTHO'
            data.ortho_scale=130*PLAN_SCALE
            ob.rotation_euler=(0,0,0)
        if key=='loop':
            data.type='ORTHO'
            data.ortho_scale=151*PLAN_SCALE
            ob.rotation_euler=(0,0,0)
        cameras[key]=ob
    scene.camera=cameras['earl']
    scene.render.engine='CYCLES'
    scene.cycles.samples=48
    scene.cycles.max_bounces=5
    scene.cycles.diffuse_bounces=2
    scene.cycles.glossy_bounces=2
    scene.cycles.transparent_max_bounces=31
    scene.cycles.use_denoising=True
    scene.cycles.adaptive_threshold=.043
    scene.render.resolution_x=1920
    scene.render.resolution_y=1080
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGB'
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    scene.view_settings.exposure=.48
    scene.render.filepath='//Courtyard.png'
    sky_scene.world=world
    sky_scene.collection.objects.link(o)
    sky_scene.unit_settings.system='METRIC'
    sky_scene.render.engine='CYCLES'
    sky_scene.cycles.samples=32
    sky_scene.cycles.use_denoising=True
    sky_scene.view_settings.exposure=.38
    sky_scene.view_settings.look=scene.view_settings.look
    data=bpy.data.cameras.new("Sky Court | apartment view")
    data.lens=22
    cam=bpy.data.objects.new(data.name,data)
    cam.location=(-2.3,16.94,4.99)
    cam.rotation_euler=(V((.35,9,4.6))-cam.location).to_track_quat('-Z','Y').to_euler()
    sky_scene.collection.objects.link(cam)
    sky_scene.camera=cam
    return cameras


def place_player():
    with bpy.data.libraries.load(str(OUT/'player.blend'),link=False) as (a,b):
        b.collections=['Earl Vance | playable']
    scene.collection.children.link(b.collections[0])
    rig=bpy.data.objects['EarlRig']
    for m in bpy.data.objects['Earl'].data.materials:
        bs=m.node_tree.nodes.get('Principled BSDF')
        m.node_tree.links.new(bs.inputs['Base Color'].links[0].from_socket,bs.inputs['Emission Color'])
        bs.inputs['Emission Strength'].default_value=.25
    rig.location=(*nav['starts'][0],.044)
    rig.rotation_euler.z=pi-radians(55)
    rig.hide_render=False
    rig.data.display_type='OCTAHEDRAL'
    rig['Stature']='1.93 m'
    rig['Pose notes']='Select in the Outliner, then enter Pose Mode. 13 weighted bones.'
    for name,r in [('UpperR',-6),('UpperL',7)]:
        bone=rig.pose.bones[name]
        bone.rotation_mode='XYZ'
        bone.rotation_euler.x=radians(r)
    bpy.context.view_layer.update()
    return rig


# Render-only finish for the saved scene and stills. plain() undoes it before the glTF export.
restore=[]
relink=[]
grafted={}
LUMA=np.array([.2126,.7152,.0722],'f')
printed={'lettering','memorial','shop','dogs'}


def keep(socket,value):
    restore.append((socket,socket.default_value))
    socket.default_value=value


def tune(target,**values):
    for name,value in values.items():
        if hasattr(target,name):setattr(target,name,value)


def linear(c):
    return np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)


def pixels(im):
    w,h=im.size
    px=np.empty(w*h*4,'f')
    im.pixels.foreach_get(px)
    return px.reshape(h,w,4)[...,:3]


def pool(a,f):
    h,w=a.shape[:2]
    return a[:h//f*f,:w//f*f].reshape(h//f,f,w//f,f,*a.shape[2:]).mean((1,3)) if f>1 else a


def blur(a,times):
    # Wrap-around binomial blur keeps the generated maps tiling like their photographs.
    for _ in range(times):
        for axis in (0,1):a=(np.roll(a,1,axis)+2*a+np.roll(a,-1,axis))*.25
    return a


def packed(name,data,space='Non-Color',hdr=False):
    h,w=data.shape[:2]
    rgba=np.ones((h,w,4),'f')
    rgba[...,:3]=data if data.ndim==3 else data[...,None]
    im=bpy.data.images.new(name,w,h,float_buffer=hdr)
    im.colorspace_settings.name=space
    im.file_format='OPEN_EXR' if hdr else 'PNG'
    im.pixels.foreach_set(rgba.ravel())
    im.pack()
    return im


def surface_maps(key):
    # Tangent normals and roughness read from each photographed texture, at up to 512 px.
    src=linear(pixels(image(key)))
    lum=pool(src,max(1,max(src.shape[:2])//512))@LUMA
    lo,hi=np.percentile(lum,(3,97))
    height=np.clip((lum-lo)/max(hi-lo,1e-4),0,1)
    soft=blur(height,1)
    du=(np.roll(soft,-1,1)-np.roll(soft,1,1))*.5
    dv=(np.roll(soft,-1,0)-np.roll(soft,1,0))*.5
    k=(.78 if key in ('kurkar','bark','lawn') else .52)/max(np.percentile(np.hypot(du,dv),95),1e-4)
    normal=np.dstack((-k*du,-k*dv,np.ones_like(du)))
    normal/=np.linalg.norm(normal,axis=2,keepdims=True)
    cavity=np.clip(blur(height,6)-height,0,1)
    rough=np.clip(.88+.24*(.5-height)+.6*(cavity-cavity.mean()),.45,1.)
    return packed(f'Garden | {key} normal',normal*.5+.5),packed(f'Garden | {key} roughness',rough)


def put(t,kind,x,y,values=None,**props):
    nd=t.nodes.new(kind)
    nd.location=(x,y)
    for k,v in props.items():setattr(nd,k,v)
    for k,v in (values or {}).items():nd.inputs[k].default_value=v
    return nd


def remap(t,socket,lo,hi,a,b,x,y):
    r=put(t,'ShaderNodeMapRange',x,y,{'From Min':lo,'From Max':hi,'To Min':a,'To Max':b})
    t.links.new(socket,r.inputs['Value'])
    return r.outputs['Result']


def times(t,a,b,x,y):
    mix=put(t,'ShaderNodeMixRGB',x,y,{'Fac':1.},blend_type='MULTIPLY')
    t.links.new(a,mix.inputs[1])
    if isinstance(b,tuple):mix.inputs[2].default_value=b
    else:t.links.new(b,mix.inputs[2])
    return mix.outputs[0]


def translucent(t,bs,color,share,tint=(.95,1.,.42,1.)):
    # Thin leaves pass warm green light through; the alpha cut still opens the card.
    out=t.nodes.get('Material Output')
    glow=put(t,'ShaderNodeBsdfTranslucent',-200,-560)
    t.links.new(times(t,color,tint,-450,-600),glow.inputs['Color'])
    through=put(t,'ShaderNodeMixShader',150,-300,{'Fac':share})
    t.links.new(bs.outputs[0],through.inputs[1])
    t.links.new(glow.outputs[0],through.inputs[2])
    cut=bs.inputs['Alpha'].links[0].from_socket if bs.inputs['Alpha'].links else None
    if cut is None:
        t.links.new(through.outputs[0],out.inputs['Surface'])
    else:
        hole=put(t,'ShaderNodeBsdfTransparent',150,-520)
        leaf=put(t,'ShaderNodeMixShader',380,-300)
        t.links.new(cut,leaf.inputs[0])
        t.links.new(hole.outputs[0],leaf.inputs[1])
        t.links.new(through.outputs[0],leaf.inputs[2])
        t.links.new(leaf.outputs[0],out.inputs['Surface'])
    relink.append((t,bs,out))


def refine(key,m):
    t=m.node_tree
    grafted[t]={nd.name for nd in t.nodes}
    wire=t.links.new
    bs=t.nodes.get('Principled BSDF')
    clear=key in ('glazing','tinted glass','beacon')
    color=bs.inputs['Base Color'].links[0].from_socket
    where=put(t,'ShaderNodeNewGeometry',-1950,420).outputs['Position']
    noise=put(t,'ShaderNodeTexNoise',-1750,420,{'Scale':.21,'Detail':5.,'Roughness':.57})
    wire(where,noise.inputs['Vector'])
    fac=noise.outputs['Fac']
    if not clear:
        leafy=key in leaf_maps
        color=times(t,color,remap(t,fac,.3,.7,.93 if leafy else .9,1.06 if leafy else 1.08,-1500,560),-1250,420)
        if not leafy:
            ao=put(t,'ShaderNodeAmbientOcclusion',-1500,260,{'Distance':.55},samples=8)
            color=times(t,color,remap(t,ao.outputs['AO'],0.,1.,.66,1.,-1250,220),-1050,320)
        for socket in ('Base Color','Emission Color'):
            if bs.inputs[socket].links:wire(color,bs.inputs[socket])
    rough=bs.inputs['Roughness']
    if key=='glazing':keep(rough,.045)
    amount=.04 if key in ('glazing','tinted glass') else .08 if key in metals else .06
    total=put(t,'ShaderNodeMath',-480,-60,operation='ADD',use_clamp=True)
    total.inputs[0].default_value=rough.default_value
    wire(remap(t,fac,.2,.8,-amount,amount,-750,-140),total.inputs[1])
    surface=None
    if key in pitch:
        for old in [nd for nd in t.nodes if nd.type=='BUMP']:t.nodes.remove(old)
        normals,roughness=surface_maps(key)
        wire(put(t,'ShaderNodeTexImage',-1000,-200,image=roughness).outputs[0],total.inputs[0])
        tangent=put(t,'ShaderNodeNormalMap',-700,-440,uv_map='Detail')
        wire(put(t,'ShaderNodeTexImage',-1000,-480,image=normals).outputs[0],tangent.inputs['Color'])
        surface=tangent.outputs[0]
    wire(total.outputs[0],rough)
    if not clear and key not in leaf_maps and key not in printed:
        grain=put(t,'ShaderNodeTexNoise',-700,-680,{'Scale':31.,'Detail':3.})
        wire(where,grain.inputs['Vector'])
        bump=put(t,'ShaderNodeBump',-450,-440,{'Strength':.12 if key in pitch else .03 if key=='coachwork' else .07,'Distance':.002})
        wire(grain.outputs['Fac'],bump.inputs['Height'])
        if surface:wire(surface,bump.inputs['Normal'])
        surface=bump.outputs[0]
    if surface:wire(surface,bs.inputs['Normal'])
    if key in leaf_maps:translucent(t,bs,color,.3)


def skin():
    # Earl's skin tones share one vertex-painted material with his hair and clothes.
    m=bpy.data.materials.get('Earl | pigment')
    if m is None:return
    t=m.node_tree
    bs=t.nodes.get('Principled BSDF')
    hsv=put(t,'ShaderNodeSeparateColor',-700,-320,mode='HSV')
    t.links.new(bs.inputs['Base Color'].links[0].from_socket,hsv.inputs[0])
    hue=put(t,'ShaderNodeMath',-500,-300,operation='SUBTRACT')
    t.links.new(hsv.outputs[0],hue.inputs[0])
    hue.inputs[1].default_value=.042
    off=put(t,'ShaderNodeMath',-330,-300,operation='ABSOLUTE')
    t.links.new(hue.outputs[0],off.inputs[0])
    mask=put(t,'ShaderNodeMath',-120,-360,operation='MULTIPLY')
    t.links.new(remap(t,off.outputs[0],.012,.026,1.,0.,-330,-180),mask.inputs[0])
    t.links.new(remap(t,hsv.outputs[2],.1,.17,0.,1.,-330,-460),mask.inputs[1])
    t.links.new(mask.outputs[0],bs.inputs['Subsurface Weight'])
    bs.inputs['Subsurface Radius'].default_value=(1.,.36,.2)
    bs.inputs['Subsurface Scale'].default_value=.014
    tune(bs,subsurface_method='RANDOM_WALK_SKIN')


def hdr_sky(world):
    # The photographed sky keeps the camera background; light comes from an HDR version of it
    # whose sunlit cloud tops and circumsolar aureole exceed display white.
    sun=(bpy.data.objects['Sun | through the branches'].rotation_euler.to_matrix()@Z).normalized()
    sky=pool(linear(pixels(image('april'))),2)
    h,w=sky.shape[:2]
    phi=(.5-(np.arange(w)+.5)/w)*tau
    theta=((np.arange(h)+.5)/h-.5)*pi
    ct,st=np.cos(theta)[:,None],np.sin(theta)[:,None]
    d=np.dstack((ct*np.cos(phi),ct*np.sin(phi),np.broadcast_to(st,(h,w))))
    angle=np.arccos(np.clip(d@np.array(sun,'f'),-1,1))
    above=np.clip(st*8+.4,0,1)
    aureole=(2.6*np.exp(-(angle/.16)**2)+.55*np.exp(-(angle/.6)**2))*above
    clouds=np.clip((sky@LUMA-.5)/.35,0,1)*above
    hdr=sky*(1+1.5*clouds)[...,None]+aureole[...,None]*np.array([1.,.9,.74],'f')
    dome=np.broadcast_to(ct*(st>0),(h,w))
    scale=(sky@LUMA*dome).sum()/(hdr@LUMA*dome).sum()
    hdr=np.where((st>0)[...,None],hdr*scale,sky)
    up=np.clip(d[...,2],0,None)*ct
    print(f'HDR sky: peak {hdr.max():.1f}, dome scale {scale:.2f}, overhead irradiance x{(hdr@LUMA*up).sum()/(sky@LUMA*up).sum():.2f}',flush=True)
    t=world.node_tree
    photo=t.nodes.get('Background')
    env=put(t,'ShaderNodeTexEnvironment',-620,-200,image=packed('Spring sky | HDR',hdr,'Linear Rec.709',True))
    light=put(t,'ShaderNodeBackground',-300,-160,{'Strength':photo.inputs['Strength'].default_value})
    t.links.new(env.outputs[0],light.inputs['Color'])
    path=put(t,'ShaderNodeLightPath',-300,320)
    mix=put(t,'ShaderNodeMixShader',0,120)
    t.links.new(path.outputs['Is Camera Ray'],mix.inputs[0])
    t.links.new(light.outputs[0],mix.inputs[1])
    t.links.new(photo.outputs[0],mix.inputs[2])
    t.links.new(mix.outputs[0],t.nodes.get('World Output').inputs['Surface'])


def leaf_shape():
    # A cupped leaf in the XZ plane; hair instancing turns its local Y toward the ground normal.
    rim=[(0,0),(.14,.17),(.34,.26),(.58,.24),(.8,.13),(1,0),(.8,-.13),(.58,-.24),(.34,-.26),(.14,-.17)]
    pts=[(.45,.03,0)]+[(x,.03+1.3*z*z,z) for x,z in rim]
    me=bpy.data.meshes.new('Atmosphere | leaf')
    me.from_pydata(pts,[],[(0,i+1,(i+1)%len(rim)+1) for i in range(len(rim))])
    m=bpy.data.materials.new('Atmosphere | dry leaves')
    m.use_nodes=True
    t=m.node_tree
    bs=t.nodes.get('Principled BSDF')
    bs.inputs['Roughness'].default_value=.62
    info=put(t,'ShaderNodeObjectInfo',-900,200)
    ramp=put(t,'ShaderNodeValToRGB',-650,200)
    stops=[(0,(.45,.36,.15)),(.35,(.42,.24,.06)),(.7,(.2,.09,.03)),(1,(.55,.5,.35))]
    while len(ramp.color_ramp.elements)<len(stops):ramp.color_ramp.elements.new(.5)
    for el,(at,c) in zip(ramp.color_ramp.elements,stops):
        el.position=at
        el.color=(*c,1)
    t.links.new(info.outputs['Random'],ramp.inputs['Fac'])
    t.links.new(ramp.outputs['Color'],bs.inputs['Base Color'])
    translucent(t,bs,ramp.outputs['Color'],.25,(1.,.8,.45,1.))
    me.materials.append(m)
    return me


def mote_shape():
    me=bpy.data.meshes.new('Atmosphere | mote')
    me.from_pydata([(1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1)],[],
        [(0,2,4),(2,1,4),(1,3,4),(3,0,4),(2,0,5),(1,2,5),(3,1,5),(0,3,5)])
    m=bpy.data.materials.new('Atmosphere | dust')
    m.use_nodes=True
    t=m.node_tree
    bs=t.nodes.get('Principled BSDF')
    bs.inputs['Roughness'].default_value=.5
    tone=put(t,'ShaderNodeRGB',-700,-300)
    tone.outputs[0].default_value=(.86,.82,.74,1)
    t.links.new(tone.outputs[0],bs.inputs['Base Color'])
    translucent(t,bs,tone.outputs[0],.5,(1.,1.,1.,1.))
    me.materials.append(m)
    return me


def hair(owner,name,count,shape,size,seed,**extra):
    mod=owner.modifiers.new(name,'PARTICLE_SYSTEM')
    mod.particle_system.seed=seed
    ps=mod.particle_system.settings
    ps.name=name
    ps.type='HAIR'
    ps.count=count
    ps.hair_length=1.
    ps.render_type='OBJECT'
    ps.instance_object=shape
    ps.particle_size=size
    ps.size_random=.5
    ps.use_advanced_hair=True
    ps.use_rotations=True
    ps.rotation_mode='NOR'
    ps.phase_factor_random=2.
    for k,v in extra.items():setattr(ps,k,v)
    return ps


def particles(rnd,tops):
    leaf=bpy.data.objects.new('Atmosphere | leaf',leaf_shape())
    mote=bpy.data.objects.new('Atmosphere | mote',mote_shape())
    for o in (leaf,mote):
        effects.objects.link(o)
        o.location=(0,0,-40)
        o.hide_render=o.hide_viewport=True
    # Litter gathers where leaves fall: rays from the canopies pass foliage, hedges and grass
    # tufts to the first level ground, and each landing gets a hidden emitter patch.
    dg=bpy.context.evaluated_depsgraph_get()
    through={*canopy.objects,*beds.objects}
    down=V((0,0,-1))
    pts,faces=[],[]
    for _ in range(1800):
        top=V(tops[rnd.randrange(len(tops))])
        origin=V((top.x+rnd.uniform(-1.5,1.5),top.y+rnd.uniform(-1.5,1.5),top.z+1))
        for _ in range(16):
            hit,at,normal,_,ob,_=scene.ray_cast(dg,origin,down)
            if not hit:break
            ob=ob.original
            if ob in through or (ob.type=='MESH' and ob.data.materials and ob.data.materials[0].name.split(' | ')[-1] in leaf_maps):
                origin=at+down*.01
                continue
            if normal.z>.8 and at.z<3.5 and ob.get('zone')!='sky':
                side=normal.orthogonal().normalized()
                other=normal.cross(side)
                turn=rnd.uniform(0,tau)
                k=len(pts)
                pts.extend(at+normal*.003+(side*cos(turn+a)+other*sin(turn+a))*.5 for a in (0,tau/3,2*tau/3))
                faces.append((k,k+1,k+2))
            break
    me=bpy.data.meshes.new('Atmosphere | leaf fall')
    me.from_pydata(pts,[],faces)
    ground=bpy.data.objects.new(me.name,me)
    effects.objects.link(ground)
    ground.show_instancer_for_render=ground.show_instancer_for_viewport=False
    hair(ground,'Leaf litter',len(faces)*5,leaf,.085,rnd.randrange(1<<16),emit_from='FACE',distribution='RAND',rotation_factor_random=.05,size_random=.45)
    # Sunlit dust hangs in the air in front of the opening camera.
    x,y=nav['starts'][0]
    dust=[(x+u,y+v,rnd.uniform(.25,5.)) for u,v in ((rnd.uniform(-2,18),rnd.uniform(-3,12)) for _ in range(1600))]
    me=bpy.data.meshes.new('Atmosphere | sunlit dust')
    me.from_pydata(dust,[],[])
    air=bpy.data.objects.new(me.name,me)
    effects.objects.link(air)
    hair(air,'Dust motes',len(dust),mote,.006,rnd.randrange(1<<16),emit_from='VERT',use_emit_random=False,size_random=.6)
    print('Particles:',len(faces)*5,'fallen leaves on',len(faces),'patches,',len(dust),'dust motes',flush=True)
    return leaf.data


def canopy_points():
    tops=[]
    for o in canopy.objects:
        if o.type!='MESH':continue
        co=np.empty(len(o.data.vertices)*3,'f')
        o.data.vertices.foreach_get('co',co)
        tops.append(co.reshape(-1,3)+np.array(o.location,'f'))
    return np.concatenate(tops) if tops else np.zeros((0,3),'f')


def falling(rnd,shape,tops):
    # A few leaves are caught mid-fall, with motion keyed across the shutter for motion blur.
    fps=scene.render.fps/scene.render.fps_base
    prefs=bpy.context.preferences.edit
    was=prefs.keyframe_new_interpolation_type
    prefs.keyframe_new_interpolation_type='LINEAR'
    n=0
    for key in ('earl','lawn','play','school'):
        cam=scene.objects.get(views[key][0])
        if cam is None:continue
        eye=np.array(cam.location,'f')
        ahead=np.array(cam.matrix_world.to_3x3()@V((0,0,-1)),'f')
        rel=tops-eye
        dist=np.linalg.norm(rel,axis=1)
        flat=rel[:,:2]/np.maximum(np.linalg.norm(rel[:,:2],axis=1,keepdims=True),1e-3)
        facing=flat@(ahead[:2]/max(np.linalg.norm(ahead[:2]),1e-3))
        near=np.flatnonzero((dist>5)&(dist<26)&(facing>.86))
        for i in rnd.sample(list(near),min(12,len(near))):
            top=V(tops[i])
            p=V((top.x,top.y,rnd.uniform(1.1,max(1.3,top.z-.4))))
            ob=bpy.data.objects.new(f'Falling leaf {n+1:02d}',shape)
            effects.objects.link(ob)
            ob.scale=[rnd.uniform(.05,.08)]*3
            velocity=V((.45+rnd.uniform(-.2,.2),.16+rnd.uniform(-.2,.2),-rnd.uniform(.7,1.3)))
            spin=V([rnd.uniform(-1,1) for _ in range(3)]).normalized()*rnd.uniform(9,20)
            turn=V([rnd.uniform(0,tau) for _ in range(3)])
            for frame in (scene.frame_current-1,scene.frame_current+1):
                s=(frame-scene.frame_current)/fps
                ob.location=p+velocity*s
                ob.rotation_euler=turn+spin*s
                ob.keyframe_insert('location',frame=frame)
                ob.keyframe_insert('rotation_euler',frame=frame)
            # Keep falling and tumbling through longer baked timelines.
            for fc in anim_utils.action_get_channelbag_for_slot(ob.animation_data.action,ob.animation_data.action_slot).fcurves:
                fc.extrapolation='LINEAR'
            n+=1
    prefs.keyframe_new_interpolation_type=was
    print('Falling leaves:',n,flush=True)


def haze():
    # One homogeneous, forward-scattering volume below roof height turns the sun into shafts.
    parts=[o for o in park_meshes if o.type=='MESH' and o.get('zone')!='sky']
    corners=np.array([tuple(o.matrix_world@V(c)) for o in parts for c in o.bound_box])
    lo,hi=corners.min(0)-5,corners.max(0)+5
    lo[2],hi[2]=-.5,14.
    me=bpy.data.meshes.new('Atmosphere | sunlit haze')
    me.from_pydata([(x,y,z) for x in (lo[0],hi[0]) for y in (lo[1],hi[1]) for z in (lo[2],hi[2])],[],
        [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)])
    m=bpy.data.materials.new('Atmosphere | sunlit haze')
    m.use_nodes=True
    t=m.node_tree
    t.nodes.remove(t.nodes.get('Principled BSDF'))
    # Eevee lights volumes with unshadowed sky, so it gets a thinner haze than Cycles.
    for y,target,density in ((0,'CYCLES',.0065),(-320,'EEVEE',.0022)):
        vol=put(t,'ShaderNodeVolumePrincipled',-300,y,{'Color':(1.,.97,.93,1.),'Density':density,'Anisotropy':.3})
        out=t.nodes.get('Material Output') if target=='CYCLES' else put(t,'ShaderNodeOutputMaterial',100,y)
        out.target=target
        t.links.new(vol.outputs[0],out.inputs['Volume'])
    me.materials.append(m)
    ob=bpy.data.objects.new(me.name,me)
    effects.objects.link(ob)
    ob.display_type='BOUNDS'
    ob.hide_select=True


def glass_probes(limit=8):
    # Eevee planar probes on the largest facade glass planes; Cycles traces the same mirrors.
    x0,y0,x1,y1=nav['bounds']
    centre=V(((x0+x1)/2,(y0+y1)/2,0))
    glass=materials.get('glazing')
    planes=defaultdict(list)
    for o in park_meshes:
        if o.type!='MESH' or o.get('zone')=='sky' or not o.data.materials or o.data.materials[0]!=glass:continue
        k=len(o.data.polygons)
        normals,centres,areas=np.empty(k*3,'f'),np.empty(k*3,'f'),np.empty(k,'f')
        o.data.polygons.foreach_get('normal',normals)
        o.data.polygons.foreach_get('center',centres)
        o.data.polygons.foreach_get('area',areas)
        for nrm,c,a in zip(normals.reshape(-1,3),centres.reshape(-1,3),areas):
            if a<.25 or abs(nrm[2])>.2:continue
            nv=V((nrm[0],nrm[1],0)).normalized()
            p=V(c)+o.location
            if nv.dot(centre-p)<0:nv=-nv
            planes[(round(math.degrees(atan2(nv.y,nv.x))/3),round(nv.dot(p)/.6))].append((nv,p,a))
    for i,faces in enumerate(sorted(planes.values(),key=lambda f:-sum(a for *_,a in f))[:limit]):
        total=sum(a for *_,a in faces)
        normal=sum((nv*a for nv,_,a in faces),V((0,0,0))).normalized()
        side=Z.cross(normal).normalized()
        pad=max(sqrt(a) for *_,a in faces)/2
        along=[side.dot(p) for _,p,_ in faces]
        rise=[p.z for _,p,_ in faces]
        depth=sum(normal.dot(p)*a for _,p,a in faces)/total
        u0,u1,z0,z1=min(along)-pad,max(along)+pad,min(rise)-pad,max(rise)+pad
        data=bpy.data.lightprobes.new(f'Window reflections | {i+1:02d}','PLANE')
        tune(data,influence_distance=.35,clip_start=.05)
        ob=bpy.data.objects.new(data.name,data)
        effects.objects.link(ob)
        ob.location=normal*depth+side*((u0+u1)/2)+Z*((z0+z1)/2)
        ob.rotation_euler=normal.to_track_quat('Z','Y').to_euler()
        ob.scale=((u1-u0)/2,(z1-z0)/2,1)


def grade(target):
    # A gentle warm balance, soft S-curve and split tone on top of AgX.
    vs=target.view_settings
    tune(vs,use_white_balance=True,white_balance_temperature=6900.)
    vs.use_curve_mapping=True
    cm=vs.curve_mapping
    for curve,points in zip(cm.curves,([(.75,.765)],[],[(.22,.235),(.8,.785)],[(.25,.235),(.72,.745)])):
        for x,y in points:curve.points.new(x,y)
    cm.update()


def enrich():
    rnd=random.Random(2604)
    for key,m in list(materials.items()):refine(key,m)
    skin()
    hdr_sky(scene.world)
    tune(bpy.data.lights['Sun | through the branches'],use_shadow_jitter=True,shadow_jitter_overblur=12.)
    tune(scene.eevee,use_shadows=True,shadow_ray_count=3,shadow_step_count=12,use_shadow_jitter_viewport=True,
        use_raytracing=True,use_fast_gi=True,use_volumetric_shadows=True,volumetric_end=260.,
        volumetric_tile_size='8',volumetric_samples=96)
    scene.render.use_motion_blur=True
    scene.render.motion_blur_shutter=.5
    tops=canopy_points()
    falling(rnd,particles(rnd,tops),tops)
    haze()
    glass_probes()
    grade(scene)
    grade(sky_scene)


def plain():
    # The glTF keeps the game's own materials; the effects' own objects are never exported.
    for t,names in grafted.items():
        for nd in [nd for nd in t.nodes if nd.name not in names]:t.nodes.remove(nd)
    for socket,value in restore:socket.default_value=value
    for t,bs,out in relink:t.links.new(bs.outputs[0],out.inputs['Surface'])


def export_park():
    plain()
    # The glTF vertex colors carry the tint independently of the repeating detail maps.
    for key,mat in materials.items():
        t=mat.node_tree
        bs=t.nodes.get('Principled BSDF')
        tex=next((n for n in t.nodes if n.type=='TEX_IMAGE'),None)
        for socket in ['Normal','Base Color','Emission Color','Alpha','Roughness']:
            for ln in list(bs.inputs[socket].links):t.links.remove(ln)
        bs.inputs['Base Color'].default_value=(1,1,1,1)
        bs.inputs['Emission Strength'].default_value=0.
        if tex:
            uv=t.nodes.new('ShaderNodeUVMap')
            uv.uv_map='Detail'
            t.links.new(uv.outputs[0],tex.inputs[0])
            t.links.new(tex.outputs[0],bs.inputs['Base Color'])
            if key in leaf_maps:t.links.new(tex.outputs[1],bs.inputs['Alpha'])
    scene.collection.children.link(suites)
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    for o in park_meshes:o.select_set(True)
    bpy.context.view_layer.objects.active=park_meshes[0]
    bpy.ops.export_scene.gltf(filepath=str(OUT/'park.glb'),export_format='GLB',
        use_selection=True,use_active_scene=True,export_extras=True,export_apply=False,export_animations=False,export_skins=False,
        export_morph=False,export_vertex_color='ACTIVE',export_yup=True,export_cameras=False,
        export_lights=False,export_image_format='AUTO')


def deliver():
    cameras=daylight()
    player=place_player()
    for scr in bpy.data.screens:
        for area in scr.areas:
            if area.type!='VIEW_3D': continue
            sp=area.spaces.active
            sp.region_3d.view_location=(-7,0,3)
            sp.region_3d.view_distance=32
            sp.region_3d.view_rotation=cameras['overview'].rotation_euler.to_quaternion()
            sp.clip_end=420
            sp.overlay.show_overlays=False
            if scr.name=='Layout':
                sp.camera=scene.camera
                sp.region_3d.view_perspective='CAMERA'
                sp.region_3d.view_camera_zoom=13
                sp.shading.type='MATERIAL'
                sp.shading.use_scene_world=True
                sp.shading.use_scene_lights=True
            else:sp.shading.color_type='VERTEX'
    bpy.context.view_layer.objects.active=player
    meshes=[o for o in park_meshes if o.type=='MESH']
    print('Courtyard:',len(park_meshes),'objects',sum(len(o.data.loop_triangles) for o in meshes),'triangles', flush=True)
    errors=[o.name for o in meshes if o.data.validate(clean_customdata=False)]
    if errors:raise ValueError(errors)
    requested=[o for o in OPTIONS if o in views]
    if 'save' in OPTIONS or requested:enrich()
    if 'save' in OPTIONS:
        scene['Location']='Giborei Israel, Kfar Saba | photographic interpretation'
        scene['Plan scale']=PLAN_SCALE
        scene['Apartments']='Six arcade lifts connect to the separate Sky Court scene. Its rooms are fictional.'
        scene['Views']='Select a camera under Daylight & viewpoints. Ctrl+Numpad 0 sets the active one.'
        scene['Scope']='Photo-based courtyard; the surrounding arcade street loop and lofts are fictional.'
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'Giborei_Israel.blend'),compress=True)
    (OUT/'ground.json').write_text(json.dumps(nav,separators=(',',':')))
    if requested:
        prefs=bpy.context.preferences.addons['cycles'].preferences
        if 'METAL' in {it[0] for it in prefs.get_device_types(bpy.context)}:
            prefs.compute_device_type='METAL'
            devices=prefs.get_devices_for_type('METAL')
            if any(d.type=='METAL' for d in devices):
                for device in devices:device.use=device.type=='METAL'
                scene.cycles.device='GPU'
        w=next((int(a[2:]) for a in OPTIONS if a.startswith('w=')),1152)
        scene.render.resolution_x=w
        scene.render.resolution_y=round(w*9/16)
        scene.cycles.samples=next((int(a[2:]) for a in OPTIONS if a.startswith('s=')),8)
        for key in requested:
            scene.camera=cameras[key]
            bpy.data.objects['Earl'].hide_render=key!='earl'
            scene.render.resolution_y=round(w*(.405 if key=='plan' else .51 if key=='loop' else 338/450 if key=='drive' else 9/16))
            canopy.hide_render=key in ('plan','loop')
            beds.hide_render=key in ('plan','loop')
            effects.hide_render=key in ('plan','loop')
            horizon.hide_render=key=='plan'
            scene.render.filepath=str(OUT/(key+'.png'))
            bpy.ops.render.render(write_still=True)
        canopy.hide_render=beds.hide_render=horizon.hide_render=effects.hide_render=False
    if 'export' in OPTIONS: export_park()


if __name__=='__main__':
    run()
