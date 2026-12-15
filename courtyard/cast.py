"""Build the three multiplayer skins and a portrait strip from the game's existing bind rig."""
from collections import defaultdict
from functools import lru_cache
from math import cos, sin, pi, tau, sqrt, exp, copysign, radians
from pathlib import Path
import random

import bpy
from mathutils import Euler, Vector
import numpy as np


if not bpy.app.background:
    raise RuntimeError('Build the cast in a separate background Blender process.')
OUT=Path(__file__).resolve().parent/'.build'
X,Y=Vector((1,0,0)),Vector((0,1,0))
INK='202335'
IVORY='FFF0CE'
GOLD='FFBD31'


@lru_cache(None)
def rgb(hexcode):
    return tuple(bytes.fromhex(hexcode))


def tint(color,factor):
    return tuple(max(0,min(255,round(c*factor))) for c in (rgb(color) if isinstance(color,str) else color))


def ease(t):
    t=max(0,min(1,t))
    return t*t*(3-2*t)


def weights(part,side,z):
    if part=='arm':
        return 'Upper'+side,'Lower'+side,ease((1.283-z)/.13)
    if part=='leg':
        if z>.72:return 'Pelvis','Thigh'+side,ease((.995-z)/.175)
        if z>.34:return 'Shin'+side,'Thigh'+side,ease((z-.436)/.157)
        return 'Foot'+side,'Shin'+side,ease((z-.18)/.103)
    if part=='torso':
        return 'Pelvis','Chest',ease((z-.96)/.32)
    return part,None,0


class Skin:
    """Build in Earl's local coordinates, facing -Y. One vertex-coloured draw per character."""
    def __init__(self,name):
        self.name=name
        self.points=[]
        self.faces=[]
        self.inks=[]
        self.groups=defaultdict(list)
        self.part='Head'
        self.side=None

    def surface(self,rows,color,wrap=True,caps=True):
        n=len(rows[0])
        start=len(self.points)
        for j,row in enumerate(rows):
            for i,p in enumerate(row):
                pt=tuple(p)
                a,b,w=weights(self.part,self.side,pt[2])
                w=round(w*100)
                if w<100:self.groups[a,100-w].append(len(self.points))
                if w:self.groups[b,w].append(len(self.points))
                self.points.append(pt)
                ink=color(j,i,pt) if callable(color) else color
                self.inks.append(rgb(ink) if isinstance(ink,str) else ink)
            if j:
                k=start+(j-1)*n
                for i in range(n if wrap else n-1):
                    a,b=k+i,k+(i+1)%n
                    self.faces.append((a,b,b+n,a+n))
        if caps:
            last=start+n*(len(rows)-1)
            self.faces.extend([tuple(reversed(range(start,start+n))),tuple(range(last,last+n))])

    def loft(self,profile,color,n=20,power=1):
        # Each ring: height, centre x/y, half width, half depth.
        def shape(q):
            return copysign(abs(q)**power,q)
        ring=[(shape(sin(i*tau/n)),-shape(cos(i*tau/n))) for i in range(n)]
        self.surface([[(x+rx*a,y+ry*b,z) for a,b in ring] for z,x,y,rx,ry in profile],color)

    def oval(self,at,r,color,n=12,m=8,angles=None):
        rot=Euler(angles).to_matrix() if angles else None
        center=Vector(at)
        rows=[]
        for j in range(m+1):
            p=(pi-.12)*(j/m-.5)
            row=[]
            for i in range(n):
                t=tau*i/n
                v=Vector((r[0]*cos(p)*sin(t),-r[1]*cos(p)*cos(t),r[2]*sin(p)))
                row.append(center+(rot@v if rot else v))
            rows.append(row)
        self.surface(rows,color)

    def cord(self,path,r,color,n=6):
        points=[Vector(p) for p in path]
        radii=r if isinstance(r,(list,tuple)) else [r]*len(path)
        rows=[]
        a=None
        for j,p in enumerate(points):
            axis=(points[min(j+1,len(points)-1)]-points[max(j-1,0)]).normalized()
            if a is None:a=X if abs(axis.x)<.88 else Y
            a=(a-axis*a.dot(axis)).normalized()
            b=axis.cross(a)
            rows.append([p+radii[j]*(a*cos(tau*i/n)+b*sin(tau*i/n)) for i in range(n)])
        self.surface(rows,color)

    def panel(self,at,size,color,angles=(0,0,0)):
        x,y,z=(d*.5 for d in size)
        bevel=min(x,y,z)*.42
        center,rot=Vector(at),Euler(angles).to_matrix()
        ring=[(-x+bevel,-y),(x-bevel,-y),(x,-y+bevel),(x,y-bevel),
              (x-bevel,y),(-x+bevel,y),(-x,y-bevel),(-x,-y+bevel)]
        self.surface([[center+rot@Vector((u*k,v*k,h)) for u,v in ring]
                      for h,k in [(-z,.93),(-z+bevel,1),(z-bevel,1),(z,.93)]],color)

    def bind(self,rig):
        mesh=bpy.data.meshes.new(self.name+' | game skin')
        mesh.from_pydata(self.points,[],self.faces)
        mesh.polygons.foreach_set('use_smooth',[True]*len(self.faces))
        ink=mesh.color_attributes.new(name='Tint',domain='POINT',type='BYTE_COLOR')
        rgba=np.ones((len(self.inks),4),dtype='f')
        rgba[:,:3]=np.asarray(self.inks,dtype='f')/255
        ink.data.foreach_set('color_srgb',rgba.ravel())
        mesh.update()
        if mesh.validate(clean_customdata=False):
            raise ValueError(f'{self.name}: invalid surface')
        mat=bpy.data.materials.new(self.name+' | pigment')
        mat.use_nodes=True
        bs=mat.node_tree.nodes.get('Principled BSDF')
        bs.inputs['Roughness'].default_value=.71
        pigment=mat.node_tree.nodes.new('ShaderNodeVertexColor')
        pigment.layer_name='Tint'
        pigment.location=(-340,230)
        mat.node_tree.links.new(pigment.outputs['Color'],bs.inputs['Base Color'])
        mesh.materials.append(mat)
        obj=bpy.data.objects.new(self.name,mesh)
        bpy.context.scene.collection.objects.link(obj)
        for bone in rig.data.bones:obj.vertex_groups.new(name=bone.name)
        for (name,w),ids in self.groups.items():obj.vertex_groups[name].add(ids,w/100,'REPLACE')
        obj.parent=rig
        obj.modifiers.new('Pose','ARMATURE').object=rig
        assert {name for name,_ in self.groups}==set(rig.data.bones.keys())
        assert all(abs(sum(w.weight for w in v.groups)-1)<.0001 for v in mesh.vertices)
        print(self.name,len(mesh.vertices),'vertices',len(mesh.loop_triangles),'triangles',flush=True)
        return obj


def face(g,skin,hair):
    g.part='Head'
    victor=g.name=='Victor'
    noa=g.name=='Noa'
    eye=1.748 if victor else 1.763
    scale=1.18 if victor else .96 if noa else 1
    # Face landmarks in millimetres relative to the eyes. Widen the jaw and
    # lower the cheek line separately from the brow and cranium.
    profile=[(-126,18,-74,24),(-118,39,-69,43),(-105,54,-63,61),(-91,64,-52,74),
             (-74,71,-44,82),(-53,78,-36,89),(-30,82,-32,93),(-12,82,-29,96),
             (9,81,-27,98),(26,82,-27,100),(47,83,-25,100),(69,81,-21,95),
             (88,75,-19,86),(108,65,-18,72),(124,48,-16,53),(135,26,-16,32),(138,8,-16,10)]
    if victor:profile=[(h,w+max(0,1-abs(h+87)/64)*10,c-16,d) for h,w,c,d in profile]
    if noa:profile=[(h*.92 if h<0 else h,w-max(0,1-abs(h+90)/70)*7,c+3,d) for h,w,c,d in profile]
    heights,*fields=zip(*profile)

    def shape(h):
        return tuple(np.interp(h,heights,col) for col in fields)

    def planes(x,h):
        a=abs(x)
        socket=9*exp(-((a-37)/23)**2-(h/14)**2)
        cheek=7*exp(-((a-48)/23)**2-((h+29)/19)**2)
        brow=6*exp(-((a-33)/27)**2-((h-21)/12)**2)
        muzzle=7*exp(-(x/35)**2-((h+62)/23)**2)
        return socket-cheek-brow-muzzle

    def front(x,h,raise_by=0):
        w,c,d=shape(h)
        depth=c-d*sqrt(max(0,1-(x/w)**2))+planes(x,h)-raise_by
        return (x*scale*.001,depth*.001,eye+h*.001)

    def stroke(path,r,c,lift=1):
        g.cord([front(x,h,lift) for x,h in path],r,c)

    def color(j,i,p):
        x,y,z=p
        h=(z-eye)*1000
        shade=.91+.09*ease((h+98)/100)
        if victor:
            shade-=.22*(1-ease((h+81+abs(x)*366)/18))
        warm=exp(-((abs(x)-.052)/.026)**2-((h+24)/22)**2) if y<-.06 else 0
        red,green,blue=tint(skin,shade)
        return (red+8*warm,green-15*warm,blue-9*warm)

    skull=[]
    for h in sorted([*heights,*[(a+b)*.5 for a,b in zip(heights,heights[1:])]]):
        w,c,d=shape(h)
        row=[]
        for i in range(48):
            t=tau*i/48
            x=w*sin(t)
            y=c-d*cos(t)+(planes(x,h) if cos(t)>0 else 0)
            row.append((x*scale*.001,y*.001,eye+h*.001))
        skull.append(row)
    g.surface(skull,color)
    lip='883F41' if noa else 'A5503F' if victor else '884336'
    shade=tint(skin,.73)
    for side in [-1,1]:
        ear_y=-.051 if victor else -.033
        g.oval((.083*scale*side,ear_y,eye-.016),(.017,.022,.034),skin,14,9,(.12,.19*side,0))
        g.oval((.091*scale*side,ear_y-.014,eye-.015),(.01,.008,.021),shade)
        g.cord([(side*scale*x,ear_y-.021,eye+h) for x,h in
                [(.079,-.006),(.086,.006),(.093,.006),(.097,-.003),(.094,-.016),(.087,-.025)]],
               [.001,.003,.004,.0035,.003,.001],skin)
        # A convex almond, with the eyelids following the same surface as the iris.
        def lid(t,top):
            f=max(0,1-t*t)
            height=9.7 if noa else 6.4 if victor else 8
            return (36+21*t)*side,(height if top else -height*.75)*f+(.8 if victor else 3.1)*t
        rows=[]
        for j in range(7):
            f=j/6
            row=[]
            for k in range(17):
                t=(k-8)/8.08
                x,lo=lid(t,False)
                _,hi=lid(t,True)
                row.append(front(x,lo+f*(hi-lo),4.5+4*(1-t*t)*sin(pi*f)))
            rows.append(row[::side])
        g.surface(rows,'F5EBD7',False,False)
        for top in [True,False]:
            path=[lid((i-8)/8,top) for i in range(17)]
            line=tint(skin,.54) if not top else '341F23' if noa else tint(hair,.51)
            stroke(path,.0029 if top else .0017,line,5.9)
            stroke([(x,h+(3.6 if top else -2.5)) for x,h in path[1:-1]],.0024,skin,3.9)
        x,y,z=front(36*side,0,8.5)
        pupil=.0074 if noa else .0059
        for width,depth,c in [(1.15,.0001,'332629'),(.95,.0009,'618080' if victor else '7D4826'),(.61,.0017,'191721')]:
            g.oval((x,y-depth,z),(pupil*width,.002,pupil*width),c,12,6)
        g.oval((x-.002,y-.0039,z+.0025),(.0018,.0008,.0018),'FFF7DE',8,5)
        brow=[(13,16),(22,18),(34,22),(48,24),(57,22),(66,16)]
        if victor:brow=[(10,13),(23,13),(36,17),(49,18),(59,15),(69,9)]
        if side<0:brow=[(x,h+4-(x-42)**2*.005) for x,h in brow]
        stroke([(side*x,h) for x,h in brow],
               [r*(.0013 if victor else .00085) for r in [3,6,6,5,3.8,.8]],hair,4)
        if victor:
            stroke([(side*x,h+3) for x,h in brow[1:]],.0014,'C4B7A2',10)
            for d in [0,5]:
                stroke([(side*x,h-d) for x,h in [(20,-11),(31,-15),(42,-16),(54,-12)]],.0012,shade)
            stroke([(side*57,-6),(side*68,-3),(side*72,0)],.001,shade)
            stroke([(side*x,h) for x,h in [(18,-46),(31,-55),(38,-63),(42,-78)]],.0014,shade)
        if noa:
            stroke([(52*side,5),(59*side,5),(66*side,9)],[.003,.002,.0004],'291A1E',5)
            for x0,h0 in [(44,-20),(50,-16),(57,-23),(40,-27)]:
                g.oval(front(x0*side,h0,.9),(.0016,.0015,.0016),shade,6,4)
    nose=1.2 if victor else .83 if noa else 1
    rows=[]
    for h,w,base,depth in [(-52,5,-1,4),(-47,13,4,11),(-42,15,11,17),(-34,14,10,18),
                            (-24,11,6,15),(-4,8,4,9),(14,10,-1,5),(24,8,-4,4)]:
        _,y,z=front(0,h,base*nose)
        rows.append((z,0,y,.001*w*nose,.001*depth*nose))
    g.loft(rows,tint(skin,.99),18)
    for s in [-1,1]:
        x,y,z=front(13*s*nose,-42,8)
        g.oval((x,y,z),(.009*nose,.01,.008),skin)
        g.oval((x,y-.008,z-.004),(.005,.0035,.0026),tint(lip,.56))
    smile=[(-31,-65),(-22,-69),(-11,-71),(0,-70),(12,-70),(22,-67),(31,-62)]
    if victor:smile=[(x,h-6-abs(x)*.34) for x,h in smile]
    stroke([(x,h-3) for x,h in smile],[.0007,.0028,.004,.0048,.004,.0027,.0006],lip,3)
    stroke(smile,[.0005,.0018,.002,.002,.002,.0018,.0005],tint(lip,.43),7)
    if noa:
        stroke([(x,h+3) for x,h in smile],[.0005,.002,.0035,.003,.0033,.002,.0006],lip,4)
    if victor:
        for h,w in [(35,33),(43,41),(54,25)]:
            stroke([(i*w/5,h+1.5*cos(i*.86)) for i in range(-5,6)],.00085,tint(skin,.79),.5)
        for s in [-1,1]:
            for i in range(14):
                strand=[(s*x,z-i*.94) for x,z in [(1,-51),(9,-51),(20,-54),(30,-60),(36,-71),(40,-82)]]
                stroke(strand,[.002,.004,.005,.004,.003,.0005],tint(hair,1+(i%3)*.22),8+sin(pi*i/14)*6)
        rng=random.Random(55)
        for _ in range(95):
            x=rng.uniform(-65,65)
            h=rng.uniform(-109+abs(x)*.27,-86+abs(x)*.44)
            stroke([(x,h),(x*.99,h-3.5)],.00073,tint(hair,rng.uniform(.9,1.8)),1.1)
    if g.name=='Rafi':
        for s in [-1,1]:
            stroke([(s*x,z) for x,z in [(2,-54),(9,-55),(22,-57),(34,-62)]],
                   [.003,.0046,.0038,.0008],hair,6)
        for i in range(-6,7):
            stroke([(i*2,-85),(i*2.7,-99),(i*2.3,-115),(i*1.5,-128)],
                   [.001,.004,.004,.0008],tint(hair,1+.13*(i%3)),4)
    return eye,front


def neck(g,skin,r):
    g.part='Chest'
    g.loft([(1.447,0,0,.161,.075),(1.513,0,0,.162,.07),(1.546,0,0,.142,.068),
            (1.583,0,-.004,r+.013,r),(1.606,0,-.012,r,r),(1.687,0,-.022,r*.91,r)],
           lambda j,i,p:tint(skin,[.8,1,1,.94,.88,.77][j]),26)


def hand(g,s,skin):
    # The centre of the palm is also the target of the browser's arm solver.
    g.part='Lower'+('L' if s>0 else 'R')
    g.loft([(.853,s*.263,-.091,.022,.033),(.876,s*.266,-.083,.028,.046),
            (.909,s*.267,-.076,.029,.046),(.942,s*.266,-.067,.031,.036),
            (.966,s*.262,-.061,.03,.033)],skin,14)
    for j,length in enumerate([.05,.065,.071,.062]):
        y=-.059-j*.022
        g.cord([(s*.271,y,.88),(s*.27,y-.011,.856),(s*.265,y-.012,.835),
                (s*.248,y-.017,.87-length),(s*.242,y-.021,.872-length)],
               [.012,.0125,.011,.009,.005],skin,8)
    g.cord([(s*.255,-.091,.914),(s*.245,-.112,.894),(s*.237,-.128,.864),(s*.235,-.134,.86)],
           [.019,.017,.013,.008],skin,9)


def sneakers(g,s,upper,sole,accent):
    g.part='Foot'+('L' if s>0 else 'R')
    x=.128*s
    g.loft([(.003,x,-.062,.066,.139),(.012,x,-.062,.073,.147),(.025,x,-.062,.074,.149),
            (.03,x,-.062,.074,.149),(.043,x,-.062,.071,.146),(.05,x,-.062,.07,.145)],
           lambda j,i,p:[INK,INK,sole,sole,sole,tint(sole,.65)][j],24,.72)
    g.loft([(.045,x,-.062,.07,.145),(.063,x,-.061,.072,.145),(.088,x,-.057,.07,.133),
            (.103,x,-.034,.068,.109),(.124,x,-.008,.063,.08),(.16,x,.003,.062,.072),
            (.176,x,.006,.061,.067),(.181,x,.006,.055,.063)],
           lambda j,i,p:tint(upper,[.6,.88,1,.91,1,1,.82,.67][j]),22,.78)
    g.loft([(.146,x,.002,.067,.075),(.16,x,.004,.067,.075),(.174,x,.005,.066,.073),
            (.179,x,.005,.061,.068)],accent,22,.78)
    g.panel((x,.078,.105),(.05,.009,.092),accent)
    g.panel((x,.084,.133),(.029,.006,.016),sole)
    for a in [-1,1]:
        g.cord([(x+.071*a,-.105,.063),(x+.069*a,-.045,.071),(x+.064*a,.026,.124)],
               [.006,.009,.009],accent,5)
    for y,z in [(-.146,.1),(-.128,.108),(-.108,.116),(-.09,.126),(-.075,.138)]:
        g.cord([(x-.035,y+.012,z-.004),(x,y-.004,z+.007),(x+.035,y+.012,z-.004)],.004,sole,5)
        for k in [-1,1]:g.oval((x+.035*k,y+.012,z-.004),(.006,.008,.005),INK,7,4)


def tank(g,skin):
    g.part='torso'
    # The scoop neckline and both armholes follow the same ring as the shoulder straps.
    chest=[(1.302,0,-.043,.207,.166),(1.356,0,-.026,.216,.153),(1.412,0,-.016,.224,.144),
           (1.463,0,-.009,.226,.129),(1.503,0,0,.219,.111),(1.532,0,0,.199,.101),
           (1.558,0,-.002,.171,.083),(1.576,0,-.004,.128,.068)]
    g.loft(chest,skin,36)
    rows=[(.919,-.019,.208,.173),(.929,-.022,.21,.176),(.943,-.028,.211,.176),
          (.952,-.029,.207,.17),(.976,-.039,.222,.183),(1.016,-.057,.236,.208),
          (1.08,-.069,.245,.23),(1.149,-.071,.246,.239),(1.207,-.063,.24,.225),
          (1.261,-.052,.225,.201),(1.304,-.043,.215,.178),(1.328,-.038,.214,.171)]
    rings=[]
    n=64
    for j,(z,cy,w,d) in enumerate(rows):
        row=[]
        for i in range(n):
            a=tau*i/n
            wave=.002*cos(3*a+j*.42)+.0016*sin(7*a-.41*j)
            fold=.012*sin(3*a+.21*j)+.019*cos(a)
            row.append(((w+wave)*sin(a),cy-(d+wave)*cos(a),z+fold*max(0,1-j/7)))
        rings.append(row)
    levels,_,centers,widths,depths=zip(*chest)
    for j in range(1,13):
        row=[]
        for i in range(n):
            a=tau*i/n
            shoulder=exp(-((abs(sin(a))-.725)/.255)**4)
            neck_line=1.354+.067*max(0,-cos(a))
            top=neck_line+(.205-.067*max(0,-cos(a)))*shoulder
            z=1.328+(top-1.328)*j/12
            cy=np.interp(z,levels,centers)
            w=np.interp(z,levels,widths)+.009
            d=np.interp(z,levels,depths)+.009
            row.append((w*sin(a),cy-d*cos(a),z))
        rings.append(row)
    def cotton(j,i,p):
        wash=[.65,.9,1,.82,.97][j] if j<5 else .995
        return tint('F8F5E9',wash*(.98+.018*cos(i*2.72)+.016*sin(j*1.3+i*.57)))
    g.surface(rings,cotton,caps=False)
    g.cord(rings[-1]+rings[-1][:1],.0055,'DFDCCF')
    g.cord(rings[0]+rings[0][:1],.004,'C9BDA1')
    for s in [-1,1]:
        strap=[]
        for j in range(11):
            f=j/10
            row=[]
            for i in range(5,12):
                a=Vector(rings[-1][s*i])
                b=Vector(rings[-1][s*(32-i)])
                p=a.lerp(b,f)
                p.z+=sin(pi*f)*(1.578-.011*(i-6)**2-(a.z+b.z)/2)
                p.x+=s*.021*sin(pi*f)
                row.append(p)
            strap.append(row[::s])
        g.surface(strap,'F7F4E9',False,False)
        for edge in [0,-1]:g.cord([v[edge] for v in strap],.003,'D8D3C6')
        for i in [12,19]:
            g.cord([rings[j][s*i] for j in range(1,11)],.0018,'CCCABF')
        g.cord([(s*.02,-.102,1.527),(s*.071,-.098,1.535),(s*.102,-.084,1.536)],
               [.001,.004,.001],tint(skin,1.06))
        g.cord([(s*.091,-.01,1.599),(s*.105,-.054,1.576),(s*.087,-.102,1.53),
                (s*.063,-.122,1.49),(0,-.159,1.424)],.0026,'A57435')
    g.oval((0,-.161,1.411),(.014,.004,.019),'D5A658',14,7)
    g.oval((0,-.165,1.411),(.01,.002,.015),'946329',10,6)
    for j in [5,7,9]:
        for start in [10,35]:
            g.cord(rings[j][start:start+8],[.0006,.002,.003,.0035,.0035,.002,.001,.0004],'EAE4D4')
    # Worn cotton and two small darned holes, front and back.
    for j,i in [(4,5),(8,-6),(6,27),(3,39)]:
        x,y,z=rings[j][i]
        g.oval((x,y,z),(.012,.006,.006),'B6AA93',9,5,(0,.24,-.3))
        g.oval((x,y+copysign(.003,y),z),(.008,.006,.003),'817163',8,4)


def sock(g):
    g.part='LowerL'
    # A ribbed cuff above the end of the forearm, contrasting heel and a loose bent toe.
    rows=[(.775,.346,-.184,.018,.013),(.779,.343,-.181,.035,.029),
          (.795,.335,-.165,.044,.046),(.808,.325,-.15,.047,.048),
          (.819,.319,-.137,.048,.052),(.84,.306,-.11,.046,.061),
          (.863,.291,-.091,.043,.056),(.89,.282,-.073,.042,.061),
          (.904,.275,-.066,.042,.059),(.926,.272,-.064,.04,.046),
          (.94,.27,-.064,.041,.044),(.949,.268,-.063,.046,.05),
          (.957,.267,-.061,.042,.046),(.971,.267,-.059,.045,.046),
          (.98,.265,-.056,.045,.046),(.994,.265,-.053,.045,.046),
          (1.,.265,-.051,.046,.046),(1.011,.265,-.048,.046,.047),
          (1.018,.265,-.047,.046,.048),(1.038,.264,-.041,.048,.05),
          (1.047,.264,-.039,.05,.052),(1.059,.263,-.036,.05,.052)]
    cream,navy,red='FCEDCE','234464','DE5031'
    def knit(j,i,p):
        c=red if j<4 else navy if j in (13,14,16,17) else cream
        if 6<=j<=9 and p[1]>-.056:c=red
        return tint(c,.88 if j in (0,5,10,12,20) else 1)
    g.loft(rows,knit,22)
    for i in range(16):
        a=tau*i/16
        g.cord([(x+rx*cos(a),y+ry*sin(a),z) for z,x,y,rx,ry in rows[-4:]],.0012,'E9D8BC',4)
    g.oval((.285,-.03,.893),(.037,.03,.031),red)
    g.cord([(.312,-.184,.791),(.337,-.208,.79),(.367,-.194,.795)],.002,'A92F21')


def victor(g):
    skin,hair='D69470','645A52'
    eye,front=face(g,skin,hair)
    rng=random.Random(1583)
    g.oval((0,.021,eye-.006),(.101,.061,.098),'81766B',20,14)
    for s in [-1,1]:
        for j in range(22):
            a=1.04+2.12*j/21
            top=.062+.022*sin(a-.9)+rng.uniform(-.012,.012)
            def lock(r,h,t=0):
                return (s*r*sin(a+t),-.038-r*cos(a+t),eye+h)
            g.cord([lock(.081,top),lock(.097,top-.027,.055),lock(.099,top-.084,.124),
                    lock(.1,top-.118,.17),lock(rng.uniform(.097,.119),top-.14,.21)],
                   [.009,.014,.016,.009,.001],rng.choice(['736658','867669','A19587','70675D']),8)
        g.cord([front(s*72,45),front(s*77,26),front(s*77,-8),front(s*72,-25)],
               [.01,.012,.009,.002],'8A7B6B',8)
    for i in range(7):
        g.cord([(-.086,-.078+i*.009,1.809),(-.078,-.078+i*.009,1.848),
                (-.044,-.075+i*.008,1.871),(-.009,-.061+i*.006,1.889),
                (.024,-.058+i*.006,1.882),(.049+i*.004,-.054+i*.006,1.852-i*.006)],
               [.004,.004,.003,.0026,.0017,.0005],rng.choice(['8C8278','B7AC98','6F6459']))
    neck(g,skin,.078)
    tank(g,skin)
    g.part='Pelvis'
    g.loft([(.802,0,.008,.106,.075),(.842,0,.007,.166,.095),(.889,0,0,.19,.132),(.94,0,0,.187,.134),
            (.975,0,-.004,.181,.122)],'625F42',24)
    g.loft([(.884,0,0,.193,.138),(.898,0,0,.2,.141),(.923,0,0,.194,.141),
            (.947,0,0,.191,.136)],'47332D',24)
    g.panel((.023,-.145,.909),(.093,.023,.05),'B38C55',(0,.09,0))
    g.panel((.023,-.159,.909),(.063,.01,.029),'59432D')
    for s in [-1,1]:
        g.side='L' if s>0 else 'R'
        g.part='arm'
        forearm=[(.949,.265,-.063,.033,.036),(.987,.263,-.052,.037,.04)]
        if s==1:forearm=[]
        arm=forearm+[(1.031,.261,-.04,.043,.044),(1.095,.26,-.018,.055,.055),
            (1.152,.256,.002,.059,.061),(1.205,.251,.015,.052,.055),(1.235,.25,.013,.054,.056),
            (1.305,.246,.004,.062,.074),(1.368,.238,-.005,.068,.082),
            (1.427,.226,-.001,.068,.08),(1.488,.21,.001,.072,.082),
            (1.525,.202,.002,.053,.066),(1.542,.186,.004,.023,.046)]
        g.loft([(z,x*s,y,w,d) for z,x,y,w,d in arm],
               lambda j,i,p:tint(skin,.96+.043*cos(i*.31)+.024*cos(j*1.31)),20)
        for _ in range(11):
            a=rng.uniform(-.97,.96)
            g.oval((s*(.241+.065*cos(a)),.074*sin(a),rng.uniform(1.31,1.383)),
                   (.0025,.0025,.003),tint(skin,.78),6,4)
        if s==1:
            sock(g)
        else:
            hand(g,s,skin)
            g.loft([(.959,-.265,-.06,.036,.041),(.979,-.264,-.054,.04,.045)],'4A332A',14)
            g.oval((-.304,-.054,.969),(.007,.022,.022),'B2A083')
            g.oval((-.311,-.054,.969),(.003,.018,.018),'282930')
        g.part='leg'
        g.loft([(.14,.126*s,.009,.043,.046),(.25,.124*s,.011,.044,.043),
                (.337,.12*s,.019,.059,.068),(.389,.116*s,.012,.063,.068),
                (.448,.112*s,.002,.052,.058),(.49,.111*s,-.008,.058,.064),
                (.513,.109*s,-.012,.063,.068),(.571,.105*s,-.009,.07,.078),
                (.713,.104*s,.004,.082,.084)],skin,18)
        g.oval((.109*s,-.054,.508),(.046,.024,.044),tint(skin,.955))
        cuff=.333 if s==1 else .26
        g.loft([(.103,s*.126,.008,.05,.057),(.2,s*.126,.011,.05,.051),
                (cuff-.043,s*.122,.014,.059,.065),(cuff-.032,s*.12,.016,.061,.067),
                (cuff-.022,s*.12,.016,.063,.069),(cuff-.014,s*.12,.017,.065,.071),
                (cuff,s*.12,.017,.066,.073)],
               lambda j,i,p:['DBC9AA','F6EAD2','D9CBB2','A55135','E3D6BB','244861','F2E7CD'][j],16)
        shorts=[(.576,.11,.001,.095,.092),(.596,.11,.003,.098,.098),(.617,.109,.001,.096,.096),
                (.636,.109,0,.09,.091),(.658,.108,-.003,.096,.099),(.689,.103,.002,.098,.106),
                (.742,.101,.008,.1,.109),(.81,.101,.009,.103,.12),(.855,.095,.005,.104,.127),
                (.91,.093,.001,.101,.115)]
        g.loft([(z,s*x,y,w,d) for z,x,y,w,d in shorts],
               lambda j,i,p:tint('737452',[.61,1.09,1,.76,.95,.89,1,.98,.92,.79][j]),20,.86)
        g.cord([(s*.156,-.102,.848),(s*.134,-.113,.867),(s*.088,-.128,.885)],
               [.001,.003,.002],'545438')
        g.cord([(s*.172,.096,.607),(s*.11,.108,.607),(s*.056,.099,.607)],.0021,'AEA77A')
        g.panel((s*.201,.01,.722),(.031,.137,.129),'646849',(s*.12,.04,0))
        g.panel((s*.209,.008,.779),(.034,.149,.042),'878865')
        g.oval((s*.229,.007,.772),(.006,.011,.011),'433C2C',8,5)
        g.panel((s*.106,.129,.826),(.126,.021,.091),'696B4A',(0,.056,s*-.13))
        g.panel((s*.106,.137,.858),(.127,.023,.027),'878865',(0,.056,s*-.13))
        g.oval((s*.107,.15,.854),(.008,.003,.008),'413428',8,5)
        if s==-1:
            g.panel((s*.124,-.105,.691),(.101,.012,.105),'B09164',(0,.22,0))
            for j in range(6):
                g.cord([(-.159+j*.014,-.113,.645-j*.003),(-.154+j*.014,-.114,.651-j*.003)],.0019,IVORY,4)
            g.panel((s*.126,.156,.858),(.084,.012,.064),'C16132',(0,-.16,0))
            g.panel((s*.126,.164,.871),(.06,.006,.007),IVORY,(0,-.16,0))
        sneakers(g,s,'584335','C8B8A1','AF623A')


def curls(g,center,radii,hair,count,seed):
    rng=random.Random(seed)
    g.oval(center,radii,hair,16,10)
    for i in range(count):
        z=2*(i+.5)/count-1
        u=sqrt(1-z*z)
        a=i*2.4
        pos=[v+r*axis*.998 for v,r,axis in zip(center,radii,(u*cos(a),u*sin(a),z))]
        size=rng.uniform(.013,.026)
        c=tint(hair,rng.uniform(.82,1.46))
        g.oval(pos,(size*.97,size,.96*size),c,7,5)


def trousers(g,s,base,trim):
    wide=g.name=='Rafi'
    width=1.14 if wide else 1
    if s<0:
        g.part='Pelvis'
        g.loft([(.821,0,0,.084,.052),(.854,0,0,.136,.085),(.9,0,0,.175,.117),
                (.952,0,0,.164,.106),(.979,0,0,.147,.088)],base,24)
    g.part='leg'
    leg=[(.119,.127,.008,.052,.054),(.193,.127,.009,.047,.049),
         (.216,.126,.006,.049,.05),(.233,.126,.008,.052,.053),
         (.24,.126,.008,.062,.067),(.264,.126,.006,.067,.07),
         (.284,.125,.005,.06,.062),(.339,.121,.013,.066,.07),
         (.404,.116,.01,.067,.07),(.453,.111,0,.062,.068),
         (.48,.11,-.007,.063,.07),(.499,.11,-.007,.068,.078),
         (.519,.109,-.008,.07,.073),(.544,.11,-.006,.066,.069),
         (.564,.108,-.002,.064,.074),(.586,.107,-.001,.073,.077),
         (.618,.106,0,.074,.08),(.702,.102,0,.078,.09),(.782,.098,0,.086,.098),
         (.866,.094,.003,.094,.114),(.943,.091,0,.087,.112),(.992,.085,0,.08,.096)]
    def dye(j,i,p):
        shade=.9+.08*cos(i*.96+.23*j)+.032*sin(j+i*2.32)
        if j in (1,3,6,10,13,14):shade*=.78
        if j in (5,11,15,18):shade*=1.1
        if i==(5 if s>0 else 15):shade*=1.12
        return tint(base,shade)
    g.loft([(z,x*s,y,w*width,d*width) for z,x,y,w,d in leg],dye,20,.89)
    if not wide:
        stripe=[((x+w)*s,y,z) for z,x,y,w,d in leg[8:-1]]
        g.cord(stripe,.011,trim)
        g.cord([(x+s*.01,y,z) for x,y,z in stripe],.0035,GOLD)
    else:
        g.panel((s*.201,.014,.73),(.036,.131,.155),tint(base,1.19))
        g.panel((s*.206,.013,.781),(.042,.139,.052),tint(base,1.36))
        g.panel((s*.229,.013,.781),(.006,.038,.024),trim)
        for z in [.286,.314]:
            g.loft([(h,.124*s,.009,.08,.086) for h in [z,z+.012]],trim,20,.89)
        g.panel((s*.112,-.084,.529),(.128,.036,.135),tint(base,.75),(.036,-.08*s,0))
        g.cord([(s*.109+d,-.104,.535+d*.42*s) for d in [-.054,.054]],.004,tint(base,1.6))


def jacket(g,body,trim,zipper):
    g.part='torso'
    profile=[(.909,.211,.143),(.925,.211,.143),(.968,.208,.141),(.996,.201,.134),
             (1.03,.198,.137),(1.059,.18,.122),(1.107,.163,.114),(1.157,.151,.11),
             (1.203,.155,.112),(1.244,.168,.119),(1.316,.188,.132),(1.375,.197,.141),
             (1.429,.206,.133),(1.491,.22,.12),(1.527,.203,.098),(1.55,.143,.079),
             (1.566,.101,.074),(1.574,.077,.073)]
    zipline=[]
    rings=[]
    for j,(z,w,d) in enumerate(profile):
        row=[]
        for i in range(32):
            a=tau*i/32
            fold=.004*sin(4*a+.95*j)*sin(j*pi/17)
            x=(w+fold)*sin(a)*1.08
            y=-(d+fold)*cos(a)*1.13
            row.append((x,y,z+.009*sin(3*a)*sin(pi*j/17)))
        rings.append(row)
        zipline.append((0,row[0][1]-.006,z))
    def ink(j,i,p):
        f=.956+.053*sin(.66*i+j*.81)+.016*sin(i*8.3+1.12*j)
        if j in (3,5,14):f*=.9
        return tint(body,f)
    g.surface(rings,ink)
    for j in [1,2]:
        g.cord(rings[j]+rings[j][:1],.004,trim)
    g.cord(zipline,.012,tint(body,.66))
    g.cord([(0,y-.009,z) for _,y,z in zipline],.003,zipper)
    for s in [-1,1]:
        g.cord([(s*x,y,z) for x,y,z in [(.073,-.128,1.058),(.123,-.093,1.117),(.144,-.07,1.157)]],
               .008,trim)
    g.loft([(1.532,0,0,.113,.089),(1.553,0,-.003,.109,.083),
            (1.579,0,-.009,.091,.081),(1.591,0,-.009,.087,.078)],
           lambda j,i,p:trim if j in [1,2] else body,26)
    g.panel((0,-.134,1.48),(.014,.01,.037),zipper)


def dress_sleeve(g,s,cloth,trim):
    g.part='arm'
    path=[(.934,.266,-.067,.045,.049),(.941,.266,-.066,.047,.051),
          (.993,.263,-.054,.048,.052),(1.009,.262,-.049,.049,.054),
          (1.025,.262,-.044,.05,.055),(1.062,.262,-.034,.053,.058),
          (1.136,.256,-.008,.061,.068),(1.201,.251,.012,.058,.061),(1.217,.25,.012,.064,.064),
          (1.235,.248,.011,.062,.065),(1.255,.247,.01,.059,.061),(1.279,.246,.006,.067,.067),
          (1.336,.238,.002,.067,.07),(1.387,.229,.002,.071,.08),(1.429,.224,0,.076,.081),
          (1.467,.213,0,.078,.083),(1.508,.209,.001,.075,.081),(1.533,.201,0,.064,.074),
          (1.544,.18,0,.045,.063)]
    def dye(j,i,p):
        if j<=1:return IVORY
        return tint(cloth,.87 if j in [7,10,17] else .99+.035*cos(i+j*.7))
    g.loft([(z,x*s,y,w,d) for z,x,y,w,d in path],dye,18)
    for z,h,ink in [(.943,.054,trim),(.947,.006,GOLD),(.975,.021,GOLD),(1.004,.006,GOLD),(1.017,.006,GOLD)]:
        r=.052 if ink==trim else .054
        g.loft([(t,.264*s,-.065+.28*(t-.943),r,r+.005) for t in [z,z+h]],ink,20)
    for j in range(3):
        g.oval((s*.314,-.046+.006*j,.957+j*.02),(.005,.006,.006),GOLD,8,5)


def dress_boot(g,s):
    x=.126*s
    g.part='leg'
    g.loft([(.003,x,-.06,.067,.139),(.012,x,-.06,.073,.148),(.032,x,-.06,.073,.148),
            (.038,x,-.06,.07,.146)],'13151A',22,.74)
    g.loft([(.038,x,-.06,.07,.145),(.061,x,-.06,.07,.144),(.081,x,-.056,.068,.139),
            (.098,x,-.032,.062,.105),(.127,x,-.004,.061,.082),(.16,x,.003,.065,.076),
            (.18,x,.006,.063,.07),(.196,x,.008,.058,.065),
            (.242,x,.006,.074,.078),(.302,x,.009,.077,.081),(.37,.118*s,.013,.075,.08),
            (.381,.118*s,.013,.08,.083),(.408,.118*s,.013,.079,.083)],
           lambda j,i,p:'18191D' if j in (0,6,7,11,12) else '2B2B2E',22,.8)
    g.panel((s*.198,.009,.393),(.008,.031,.016),'BD9045')


def rank_star(g,center,r):
    x,y,z=center
    outline=[]
    for i in range(10):
        d=r if i%2==0 else r*.45
        outline.append((-d*sin(i*pi/5),d*cos(i*pi/5)))
    g.surface([[(x+dx*k,y-r*depth,z+dz*k) for dx,dz in outline]
               for k,depth in [(1,0),(1,.12),(.15,.44)]],
              lambda j,i,p:['9D6827',GOLD,'FFE49D'][j])


def peaked_cap(g,eye,hair,cloth,trim):
    g.oval((0,.011,eye+.011),(.089,.094,.122),hair,24,13)
    curls(g,(0,.103,eye-.059),(.066,.052,.056),hair,22,11)
    for s in [-1,1]:
        for j in range(4):
            g.cord([(s*.064,-.092,eye+.06+j*.01),(s*.083,-.049,eye+.013+j*.012),
                    (s*.083,.024,eye+.012+j*.01),(s*.05,.087,eye-.039+j*.012)],
                   [.006,.011,.014,.013],tint(hair,1+j*.12),8)
        g.oval((s*.088,-.055,eye-.034),(.006,.006,.006),GOLD,9,5)
    crown=[]
    for width,depth,h,tilt in [(.099,.117,.042,.015),(.103,.12,.047,.015),(.104,.12,.09,.016),
                               (.109,.122,.094,.016),(.138,.148,.13,.039),(.14,.151,.14,.039),
                               (.127,.137,.148,.035),(.091,.102,.151,.021),(.021,.027,.154,.005)]:
        crown.append([(width*sin(a),-.02-depth*cos(a),eye+h+tilt*cos(a)) for a in [tau*i/48 for i in range(48)]])
    g.surface(crown,lambda j,i,p:[INK,trim,trim,tint(cloth,.76),cloth,cloth,tint(cloth,1.16),cloth,cloth][j])
    for j in [1,2,5]:g.cord(crown[j]+crown[j][:1],.0027,GOLD)
    # Keep the centre of the visor above the brows at portrait scale.
    visor=[]
    for f in [0,.3,.72,.98,1]:
        row=[]
        for i in range(-16,17):
            t=i/16
            row.append((.103*t,-.038-(.099+.071*f)*sqrt(1-.96*t*t),eye+.061-.027*t*t-.018*f))
        visor.append(row)
    g.surface(visor,'171A20',False,False)
    g.cord(visor[-1],.004,'10131C')
    g.cord(visor[2],.0023,GOLD)
    for j in range(2):
        g.cord([(.104*sin(t),-.02-.124*cos(t),eye+.052+.014*cos(t)+.007*j)
                for t in [i*pi/32 for i in range(-15,16)]],.0042,GOLD,7)
    for s in [-1,1]:
        g.oval((.104*s,-.034,eye+.06),(.006,.012,.012),GOLD)
    g.oval((0,-.16,eye+.132),(.036,.009,.036),INK,22,8,(-.41,0,0))
    rank_star(g,(0,-.171,eye+.133),.029)
    for s in [-1,1]:
        for i in range(5):
            a=.3+.29*i
            g.oval((s*.04*sin(a),-.17,eye+.132-.037*cos(a)),(.004,.003,.009),
                   GOLD,8,5,(0,s*(1.19-a),0))


def dress_coat(g,cloth,trim):
    g.part='torso'
    profile=[(.852,.22,.147),(.864,.221,.149),(.945,.211,.145),(1.053,.185,.127),
             (1.118,.16,.115),(1.173,.153,.111),(1.226,.167,.12),(1.285,.186,.135),
             (1.367,.202,.154),(1.436,.213,.144),(1.494,.235,.124),(1.528,.23,.101),
             (1.549,.165,.088),(1.567,.102,.077),(1.582,.077,.073)]
    g.loft([(z,0,0,w,d) for z,w,d in profile],lambda j,i,p:tint(cloth,.94+.055*cos(4*i*pi/20)),40)
    levels,widths,depths=zip(*profile)
    def front(x,z,lift=.005):
        w=np.interp(z,levels,widths)
        d=np.interp(z,levels,depths)
        return (x,-d*sqrt(max(0,1-(x/w)**2))-lift,z)
    def facing(rows,c,lift):
        # Follow every bend of the tunic so the chest cannot clip the lapels.
        zs,left,right=zip(*rows)
        points=[]
        for z in sorted(set(zs).union(h for h in levels if zs[0]<h<zs[-1])):
            a,b=np.interp(z,zs,left),np.interp(z,zs,right)
            points.append([front(a+(b-a)*i/5,z,lift) for i in range(6)])
        g.surface(points,c,False,False)
    # Ivory shirt, tie and overlapping notched lapels.
    g.loft([(1.556,0,0,.117,.081),(1.57,0,-.004,.097,.079),(1.591,0,-.006,.076,.072)],IVORY,32)
    facing([(1.31,-.01,.01),(1.44,-.052,.052),(1.535,-.078,.078),(1.573,-.061,.061)],IVORY,.006)
    facing([(1.318,-.005,.005),(1.4,-.022,.022),(1.49,-.012,.012),(1.523,-.021,.021),
            (1.539,-.015,.015)],'202326',.011)
    for s in [-1,1]:
        lapel=[(1.282,.002,.009),(1.364,.018,.065),(1.464,.048,.134),
               (1.482,.056,.094),(1.494,.061,.14),(1.548,.076,.116),(1.571,.062,.085)]
        facing([(z,*sorted((s*a,s*b))) for z,a,b in lapel],'334334',.016)
        g.cord([front(s*b,z,.018) for z,_,b in lapel],.0026,'AC985D')
        facing([(1.474,*sorted((s*.033,s*.037))),(1.54,*sorted((s*.013,s*.069))),
                (1.578,*sorted((s*.052,s*.066)))],'FFF6DC',.019)
        for z in [1.038,1.177,1.241,1.305]:
            g.oval(front(s*.051,z,.009),(.011,.006,.011),GOLD,12,6)
        for z,x in [(.977,.118),(1.353,.127)]:
            pts=[front(s*(x+.048*i/5),z-.014*(1-abs(i)/5),.007) for i in range(-5,6)]
            g.cord(pts,.006,tint(cloth,.7))
            g.oval(front(s*x,z-.026,.012),(.008,.005,.008),GOLD,9,5)
        tilt=(.2,s*.13,0)
        g.panel((s*.179,-.016,1.55),(.152,.105,.04),GOLD,tilt)
        g.panel((s*.179,-.021,1.552),(.141,.107,.031),trim,tilt)
        for j in range(4):
            x=.131+j*.032
            rank_star(g,(s*x,-.077,1.542+(.179-x)*.13),.013)
        seam=[front(s*.188*i/16,1.382+.147*(i/16)**1.6) for i in range(17)]
        g.cord([(x,-y,z) for x,y,z in seam],.003,'BEA462')
        g.panel((s*.178,.039,1.55),(.14,.01,.022),trim,tilt)
        g.oval((s*.178,.046,1.551),(.009,.004,.009),GOLD,9,5)
    g.cord([(0,d+.001,z) for z,_,d in profile],.002,tint(cloth,.69))
    for z,h,c in [(1.086,.066,'202126'),(1.092,.004,'986B34'),(1.14,.004,'986B34')]:
        pad=.009 if h>.01 else .012
        g.loft([(v,0,0,np.interp(v,levels,widths)+pad,np.interp(v,levels,depths)+pad)
                for v in [z,z+h]],c,36)
    for s in [-1,1]:
        g.panel((s*.089,.108,1.118),(.026,.017,.07),'28262B',(0,0,-s*.45))
        g.oval((s*.089,.119,1.117),(.006,.004,.006),GOLD,8,5)
    g.panel((0,-.133,1.117),(.103,.014,.065),GOLD)
    g.panel((0,-.142,1.117),(.076,.006,.042),INK)
    rank_star(g,(0,-.147,1.117),.019)
    # Silk ribbons on the left, looped gold dress cords on the right.
    g.part='Chest'
    for row,colors in enumerate([('922D40',IVORY,'418F9B'),('325B8F','E8AC43','B73751')]):
        for j,c in enumerate(colors):
            x=.108+j*.023
            g.panel(front(x,1.373+row*.018,.014),(.023,.009,.016),c,(0,0,.58+j*.12))
    for x,c in [(.106,'39758A'),(.14,trim)]:
        g.panel(front(x,1.309,.013),(.026,.012,.044),c,(0,0,.6))
        g.oval(front(x,1.276,.017),(.016,.006,.018),GOLD,12,7,(0,0,.6))
    for j in range(2):
        loop=[]
        for i in range(21):
            a=i*pi/20
            loop.append((-.155-.074*cos(a),-.069-.091*sin(a/2)**.7,
                         1.437+.097*(1-i/20)**3-(.095+j*.022)*sin(a)))
        g.cord(loop,.0055,GOLD,7)
    g.oval((-.081,-.164,1.438),(.011,.006,.011),GOLD)


def noa(g):
    skin,hair='995335','281B2A'
    cloth,trim='505F3E','982E47'
    eye,_=face(g,skin,hair)
    peaked_cap(g,eye,hair,cloth,trim)
    neck(g,skin,.059)
    dress_coat(g,cloth,trim)
    for s in [-1,1]:
        g.side='L' if s>0 else 'R'
        dress_sleeve(g,s,cloth,trim)
        hand(g,s,skin)
        trousers(g,s,'343D32',trim)
        dress_boot(g,s)


def bucket_hat(g,eye):
    navy='172D48'
    g.oval((0,.011,eye+.012),(.096,.094,.108),'2B2126',22,12)
    for s in [-1,1]:
        curls(g,(.072*s,.031,eye+.003),(.032,.057,.044),'382427',14,16+s)
        g.cord([(.08*s,-.059,eye+.055),(.083*s,-.065,eye+.016),(.079*s,-.065,eye-.023)],
               [.018,.013,.005],'382427',9)
        g.oval((s*.093,-.055,eye-.036),(.006,.005,.007),GOLD,9,5)
    brim=[]
    for radius,z in [(.099,.058),(.114,.054),(.131,.037),(.146,.016),(.146,.024),
                     (.132,.046),(.114,.067),(.11,.111),(.104,.145),(.092,.15),(.066,.147),(.022,.143)]:
        row=[]
        for i in range(48):
            t=tau*i/48
            edge=ease((radius-.109)/.036)
            row.append((sin(t)*radius,-.016-cos(t)*(radius+.022),
                        eye+z+.01*cos(t)+edge*(.008*sin(3*t+.6)+.009*cos(t))))
        brim.append(row)
    g.surface(brim,lambda j,i,p:tint(['96551F','9A591A','A56219','E08A22','FFC932',
              'FFBE2E','FFBA26','FAB82D','EB9B17','FFBE37','FFC640','EFA221'][j],.965+.036*cos(i*1.04)),caps=False)
    g.oval((0,-.016,eye+.143),(.051,.063,.008),'F4B12E',20,5)
    for j,c,r in [(4,navy,.0037),(6,navy,.0065),(8,'D58718',.002)]:
        g.cord(brim[j]+brim[j][:1],r,c,5)
    for s in [-1,1]:
        for y in [-.021,.008]:
            g.oval((s*.11,y,eye+.098),(.004,.008,.008),'D89631',8,5)
            g.oval((s*.114,y,eye+.098),(.003,.005,.005),navy,8,5)
    g.panel((0,-.149,eye+.109),(.086,.007,.044),navy)
    for j in [-1,0,1]:
        g.cord([(.019*j-.005,-.155,eye+.097),(.019*j+.006,-.155,eye+.12)],.0045,IVORY,6)
    # Round, petrol-tinted shades with an inset edge and a skylight glint.
    for s in [-1,1]:
        x=.038*s
        g.oval((x,-.142,eye-.004),(.034,.012,.03),'163044',22,10,(0,0,.21*s))
        rim=[(x+.033*sin(t),-.144+.006*s*sin(t),eye-.004+.029*cos(t)) for t in [tau*i/28 for i in range(29)]]
        g.cord(rim,.0038,'DA9F48')
        g.cord([(s*.071,-.136,eye),(.09*s,-.085,eye+.009),(.092*s,-.029,eye+.002)],.003,navy)
        g.cord([(x-.021,-.15,eye+.005),(x-.012,-.153,eye+.014),(x+.002,-.152,eye+.018)],
               [.0006,.0027,.0007],'73BFCA')
    g.cord([(-.006,-.145,eye+.007),(0,-.15,eye+.009),(.006,-.145,eye+.007)],.0036,'C79444')


def courier_pack(g):
    g.part='torso'
    orange='EB6122'
    # A high diagonal sling leaves the hips and the shoulder joints free to move.
    strap=[(-.138,.091,1.483),(-.132,.06,1.537),(-.128,.002,1.574),
           (-.125,-.057,1.547),(-.118,-.112,1.49),(-.087,-.141,1.431),
           (-.043,-.162,1.375),(.006,-.161,1.325),(.038,-.148,1.278),
           (.081,-.129,1.205),(.121,-.101,1.154),(.161,-.073,1.1),(.189,0,1.044),(.18,.095,1.025)]
    g.cord(strap,.021,'182537',10)
    g.cord([(x,y-.02,z) for x,y,z in strap[4:11]],.004,orange)
    g.panel((-.062,-.179,1.402),(.073,.023,.056),'C3C9BB',(0,-.615,0))
    g.panel((-.062,-.191,1.402),(.052,.01,.034),INK,(0,-.615,0))
    g.cord([strap[0],(-.127,.119,1.461),(-.061,.17,1.397),(.13,.177,1.119),
            (.181,.094,1.04)],.022,'243443',9)
    g.part='Chest'
    center=Vector((.01,.197,1.265))
    tilt=(.027,.19,0)
    def at(x,y,z):
        return center+Euler(tilt).to_matrix()@Vector((x,y,z))
    g.panel(center,(.338,.14,.315),'973A21',tilt)
    g.panel(at(0,.016,.01),(.324,.145,.285),orange,tilt)
    g.panel(at(0,.079,.072),(.335,.044,.15),'FF8031',tilt)
    g.panel(at(0,.106,.027),(.329,.017,.036),IVORY,tilt)
    g.panel(at(0,.072,-.118),(.315,.048,.041),'1C2D44',tilt)
    for s in [-1,1]:
        g.panel(at(.112*s,.11,.003),(.034,.019,.161),INK,tilt)
        g.panel(at(.112*s,.123,-.019),(.049,.014,.044),'F8B034',tilt)
        g.panel(at(.112*s,.131,-.019),(.033,.006,.026),'273846',tilt)
    g.oval(at(0,.113,.091),(.046,.009,.043),INK,20,8,tilt)
    for j in range(3):
        g.cord([at((j-1)*.018-.004,.124,.073),at((j-1)*.018+.006,.124,.109)],.0055,GOLD)


def rafi(g):
    skin,hair='BD774E','302226'
    eye,_=face(g,skin,hair)
    bucket_hat(g,eye)
    neck(g,skin,.07)
    blue,teal='2453A2','48CFCA'
    jacket(g,blue,teal,IVORY)
    for s in [-1,1]:
        g.side='L' if s>0 else 'R'
        g.part='arm'
        g.loft([(z,s*x,y,w,d) for z,x,y,w,d in [(.942,.264,-.066,.031,.033),(.974,.264,-.055,.035,.037),
                (1.058,.261,-.032,.044,.046),(1.125,.256,-.008,.054,.058),
                (1.193,.251,.011,.044,.049),(1.224,.249,.012,.048,.052),
                (1.267,.248,.009,.052,.055),(1.342,.237,.001,.056,.064),
                (1.385,.234,.001,.055,.065)]],skin,18)
        g.loft([(z,s*x,y,w,d) for z,x,y,w,d in [(1.286,.245,.005,.066,.068),
                (1.3,.243,.005,.073,.073),(1.325,.241,.004,.072,.074),(1.336,.24,.002,.067,.073),
                (1.387,.235,.001,.074,.079),(1.421,.23,.001,.077,.08),
                (1.444,.224,0,.08,.087),(1.494,.215,0,.078,.083),
                (1.532,.197,0,.064,.072),(1.548,.167,0,.039,.063)]],
               lambda j,i,p:[INK,teal,teal,INK,blue,blue,teal,blue,blue,blue][j],18)
        g.loft([(z,s*.263,y,w,w+.002) for z,y,w in
                [(.951,-.063,.035),(.961,-.06,.038),(.993,-.052,.041),(1.007,-.046,.042)]],
               lambda j,i,p:[INK,INK,GOLD,INK][j],18)
        hand(g,s,skin)
        trousers(g,s,'173449',teal)
        sneakers(g,s,'173347','E6DCBD',GOLD)
    courier_pack(g)


def export(rig,body):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=rig
    for o in (body,rig):o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(OUT/(body.name.lower()+'.glb')),export_format='GLB',
        use_selection=True,export_animations=False,export_skins=True,export_yup=True,
        export_vertex_color='NAME',export_vertex_color_name='Tint',export_morph=False,
        export_lights=False,export_cameras=False)


def load_players():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.import_scene.gltf(filepath=str(OUT/'earl.glb'),bone_heuristic='BLENDER',disable_bone_shape=True)
    earl=bpy.data.objects['EarlRig']
    assert len(earl.data.bones)==13
    earl.data.display_type='OCTAHEDRAL'
    rigs=[earl]
    for name,make in [('Victor',victor),('Noa',noa),('Rafi',rafi)]:
        rig=earl.copy()
        rig.data=earl.data.copy()
        rig.name=name+'Rig'
        rig.data.name=name+' | movement rig'
        bpy.context.scene.collection.objects.link(rig)
        skin=Skin(name)
        make(skin)
        body=skin.bind(rig)
        export(rig,body)
        rigs.append(rig)
    for rig in rigs:rig.rotation_mode='XYZ'
    return rigs


def studio(scene):
    scene.name='Courtyard Tag | Cast'
    scene.render.engine='CYCLES'
    scene.cycles.samples=24
    scene.cycles.use_denoising=True
    scene.cycles.max_bounces=4
    prefs=bpy.context.preferences.addons['cycles'].preferences
    if 'METAL' in {t[0] for t in prefs.get_device_types(bpy.context)}:
        prefs.compute_device_type='METAL'
        devices=prefs.get_devices_for_type('METAL')
        if any(d.type=='METAL' for d in devices):
            for d in devices:d.use=d.type=='METAL'
            scene.cycles.device='GPU'
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    scene.view_settings.exposure=-.43
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGBA'
    scene.render.resolution_percentage=100
    scene.world=bpy.data.worlds.new('Deep shade')
    scene.world.color=(.29,.34,.38)
    def aim(obj,location,target):
        obj.location=location
        obj.rotation_euler=(Vector(target)-Vector(location)).to_track_quat('-Z','Y').to_euler()
        scene.collection.objects.link(obj)
    for name,location,color,energy,size in [
        ('Window',(-3,-4,4.15),(1,.839,.707),510,3.1),
        ('Bounce',(3,-2.2,2.5),(.69,.83,1),240,3.5),
        ('Sun edge',(1.7,1.64,3.49),(1,.83,.605),568,2.21),
        ('Skylight',(-2.3,1.2,2.36),(.516,.856,1),341,2.25)]:
        data=bpy.data.lights.new(name,'AREA')
        data.energy=energy
        data.color=color
        data.size=size
        aim(bpy.data.objects.new(name,data),location,(0,0,1.1))
    cam=bpy.data.cameras.new('Cast')
    cam.type='ORTHO'
    scene.camera=bpy.data.objects.new('Cast',cam)
    aim(scene.camera,(0,-7,1),(0,0,1))


def render(scene,key,w,h,span,eye,target):
    scene.camera.data.ortho_scale=span
    scene.camera.location=eye
    scene.camera.rotation_euler=(Vector(target)-Vector(eye)).to_track_quat('-Z','Y').to_euler()
    scene.render.resolution_x=w
    scene.render.resolution_y=h
    scene.render.filepath=str(OUT/(key+'.png'))
    bpy.ops.render.render(write_still=True)


def lineup(scene,rigs):
    # Exported skins stay neutral. Pose only the editable studio and its renders.
    for j,rig in enumerate(rigs):
        rig.location.x=(j-1.5)*.94
        rig.rotation_euler.z=radians([11,-34,9,-13][j])
        def pose(name,x,y,z):
            bone=rig.pose.bones[name]
            rest=bone.bone.matrix_local.to_quaternion()
            bone.rotation_quaternion=rest.inverted()@Euler(tuple(map(radians,(x,y,z)))).to_quaternion()@rest
        pose('Head',0,[-2,2,-3,0][j],[-8,18,-9,8][j])
        pose('UpperL',[2,0,6,1][j],[-5,-11,-9,-3][j],0)
        pose('UpperR',[3,-2,0,6][j],[6,8,4,9][j],0)
        pose('LowerL',[-11,-38,-29,-9][j],[1,-4,13,1][j],0)
        pose('LowerR',[-14,-12,-11,-37][j],[-3,-7,-2,-20][j],0)
        for s,side in [(-1,'R'),(1,'L')]:
            stride=[3,-5,4,-4][j]*s
            pose('Thigh'+side,stride,-s*3,-s*6)
            pose('Foot'+side,-stride,s*3,0)
        rig.location.z=-.005
    bpy.ops.mesh.primitive_plane_add(size=32)
    floor=bpy.context.object
    floor.name='Studio | floor'
    mat=bpy.data.materials.new('Deep teal')
    mat.use_nodes=True
    mat.diffuse_color=(.025,.061,.071,1)
    mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=mat.diffuse_color
    floor.data.materials.append(mat)
    bpy.ops.mesh.primitive_plane_add(size=32,location=(0,2.8,2),rotation=(pi/2,0,0))
    wall=bpy.context.object
    wall.name='Studio | backdrop'
    wall.data.materials.append(mat)
    scene.render.film_transparent=False
    render(scene,'lineup',2400,1440,4.04,(0,-10,1.29),(0,0,.981))
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=rigs[1]
    rigs[1].select_set(True)
    rigs[1]['Age']=55
    rigs[1]['Look']='White singlet, field shorts, striped sock on the left forearm'
    rigs[2]['Role']='Army general'
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=='VIEW_3D':
                space=area.spaces.active
                space.overlay.show_overlays=False
                space.region_3d.view_perspective='CAMERA'
                space.region_3d.view_camera_zoom=10
                space.camera=scene.camera
                space.shading.type='MATERIAL'
    scene.render.filepath='//Courtyard_Cast.png'
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'Courtyard_Cast.blend'),compress=True)
    for rig in rigs:rig.rotation_euler.z+=pi
    render(scene,'lineup-back',2400,1440,4.04,(0,-10,1.29),(0,0,.981))


if __name__=='__main__':
    rigs=load_players()
    sc=bpy.context.scene
    studio(sc)
    sc.render.film_transparent=True
    for j,rig in enumerate(rigs):
        rig.location=((j-1.5)*.47,0,[.017,.044,-.022,.014][j])
        rig.rotation_euler.z=radians([12,-12,9,-10][j])
    render(sc,'portraits',640,160,.47*4,(0,-5,1.758),(0,0,1.758))
    for rig in rigs:rig.location.z=0
    lineup(sc,rigs)
