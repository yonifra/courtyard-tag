"""Apply the sampled gameplay performance as editable Blender keyframes."""
import json
from math import pi
from pathlib import Path

import bpy
from mathutils import Vector, Quaternion, Euler


if not bpy.app.background:
    raise RuntimeError('Only run the asset bake in background Blender.')
out=Path(__file__).resolve().parent/'.build'
clip=json.loads((out/'motion.json').read_text())
sc=bpy.context.scene
rig=bpy.data.objects['EarlRig']
assert not rig.animation_data and sc.name=='Giborei Israel | Kfar Saba'
sc.render.fps=clip['fps']
sc.frame_start=1
sc.frame_end=len(clip['frames'])
shot=clip['shot']
parts={o['piece']:o for o in bpy.data.objects[f"Pigeon {shot['hit']+1:02}"].children}
bird=parts['body'].parent
fx=bpy.data.collections.new('13 | Pulse animation')
sc.collection.children.link(fx)
step=sc.render.fps
for label,frame in [('Walk',8),('Draw',47),('Pulse',67),('Takeoff',69),('Stow',128),
                    ('Sprint',155),('Slow down',203),('Land',209)]:
    sc.timeline_markers.new(label,frame=frame)


def vector(v):
    return Vector((v[0],-v[2],v[1]))


def quat(q):
    x,y,z,w=q
    return Quaternion((w,x,-z,y))


def key(ob,frame,*names):
    for name in names:
        ob.keyframe_insert(data_path=name,frame=frame)


def pigment(name,tint,strength=0):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    m.diffuse_color=(*tint,1)
    bs=m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value=m.diffuse_color
    bs.inputs['Emission Color'].default_value=m.diffuse_color
    bs.inputs['Emission Strength'].default_value=strength
    return m


def piece(name,op,mat,parent,location,scale,**kw):
    op(**kw)
    obj=bpy.context.object
    obj.name=name
    for c in obj.users_collection:c.objects.unlink(obj)
    fx.objects.link(obj)
    obj.parent=parent
    obj.location=location
    obj.scale=scale
    obj.data.materials.append(mat)
    for f in obj.data.polygons:f.use_smooth=True
    return obj


light=pigment('Light tag | mint',(.06,.92,.79),4.1)
ivory=pigment('Light tag | cream',(.88,.83,.73))
citrus=pigment('Light tag | tangerine',(.94,.21,.036))
device=bpy.data.objects.new('Light tagger',None)
fx.objects.link(device)
device.parent=rig
device.empty_display_size=.02
device.rotation_mode='QUATERNION'
ball=bpy.ops.mesh.primitive_uv_sphere_add
piece('Tagger / shell',ball,citrus,device,(0,-.034,0),(.073,.133,.067))
piece('Tagger / cap',ball,ivory,device,(0,-.042,.034),(.062,.093,.046))
piece('Tagger / core',ball,light,device,(0,-.19,.012),(.043,.061,.043))
for i,r in enumerate([.085,.067,.047]):
    o=piece('Tagger / arc',bpy.ops.mesh.primitive_torus_add,light if i!=1 else ivory,device,
            (0,-.098-i*.067,.013),(1,1,1),major_radius=r,minor_radius=r*.107)
    o.rotation_euler.x=pi/2
beam=piece('Pulse / trail',bpy.ops.mesh.primitive_cylinder_add,light,None,(0,0,0),(1,1,1),vertices=10)
ring=piece('Pulse / ripple',bpy.ops.mesh.primitive_torus_add,light,None,shot['end'],(1,1,1),major_radius=1,minor_radius=.045)
beam.rotation_mode=ring.rotation_mode='QUATERNION'
beam.hide_render=ring.hide_render=True
bones=rig.pose.bones
rest={b.name:b.bone.matrix_local.to_quaternion() for b in bones}
last={}


def ease(t):
    t=max(0,min(1,t))
    return t*t*(3-2*t)


# Keep the original viewpoints. This extra camera follows the same performance.
follow=sc.camera.copy()
follow.data=sc.camera.data.copy()
follow.name='11  |  Follow Earl'
sc.camera.users_collection[0].objects.link(follow)
sc.camera=follow
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':area.spaces.active.camera=follow


def rotation(obj,q):
    if obj.name in last and q.dot(last[obj.name])<0:
        q.negate()
    last[obj.name]=q.copy()
    obj.rotation_mode='QUATERNION'
    obj.rotation_quaternion=q


for i,f in enumerate(clip['frames'],1):
    rig.location=f['location']
    rig.rotation_euler.z=pi-f['yaw']
    key(rig,i,'location','rotation_euler')
    q={name:quat(v) for name,v in f['pose'].items()}
    for b in bones:
        parent=q[b.parent.name] if b.parent else Quaternion()
        rotation(b,rest[b.name].inverted()@parent.inverted()@q[b.name]@rest[b.name])
        key(b,i,'rotation_quaternion')
    pelvis=bones['Pelvis']
    pelvis.location=rest['Pelvis'].inverted()@vector(f['translation'])
    key(pelvis,i,'location')
    tool=f['device']
    device.location=vector(tool['origin'])
    rotation(device,quat(tool['q']))
    device.scale=(max(.00001,tool['scale']),)*3
    key(device,i,'location','rotation_quaternion','scale')
    t=(i-1)/step-shot['time']
    if i==1 or -.069<t<.51:
        origin=rig.location+rig.rotation_euler.to_matrix()@vector(tool['light'])
        delta=Vector(shot['end'])-origin
        beam.location=origin+delta*.5
        beam.rotation_quaternion=delta.to_track_quat('Z','Y')
        beam.hide_render=beam.hide_viewport=not 0<=t<.1
        beam.scale=(.014,.014,delta.length*.5)
        ring.rotation_quaternion=beam.rotation_quaternion
        ring.hide_render=ring.hide_viewport=not .025<t<.339
        ring.scale=(max(.001,t*1.93),)*2+(.118,)
        for ob in [beam,ring]:key(ob,i,'hide_render','hide_viewport','location','rotation_quaternion','scale')
    pose=f['bird']
    bird.location=(pose['x'],pose['y'],pose['z'])
    bird.rotation_euler=Euler((pose['pitch'],-pose['bank'],pi-pose['yaw']),'ZXY')
    key(bird,i,'location','rotation_euler')
    for name,side in [('left',1),('right',-1)]:
        wing=parts[name]
        wing.rotation_euler=Euler((0,-side*pose['wing'],1.38*side*(1-pose['open'])),'ZXY')
        wing.scale=(.65+.35*pose['open'],.48+.52*pose['open'],1)
        key(wing,i,'rotation_euler','scale')
    parts['head'].location=(0,-.042-.047*pose['head']-.058*pose['open'],.172-.084*pose['head'])
    key(parts['head'],i,'location')
    parts['head'].rotation_euler.x=.98*pose['head']+.49*pose['open']
    parts['body'].rotation_euler.x=.21*pose['head']-.176*pose['open']
    parts['feet'].rotation_euler.x=1.12*pose['open']
    for name in ('head','body','feet'):key(parts[name],i,'rotation_euler')
    focus=ease((i-32)/32)*(1-ease((i-134)/61))
    lead=ease((i-19)/57)
    follow.location=rig.location+Vector((-3.52+.71*focus,-3.03-.19*focus,2.277+.04*focus))
    aim=rig.location+Vector((1.363+.41*lead,.816+.12*lead,1.113))
    aim.z+=.84*ease((i-67)/37)*(1-ease((i-146)/58))
    follow.rotation_euler=(aim-follow.location).to_track_quat('-Z','Y').to_euler()
    follow.data.lens=25+2.55*focus
    key(follow,i,'location','rotation_euler')
    key(follow.data,i,'lens')

sc.frame_set(1)
rig.animation_data.action.name='Earl | Walk, draw, tag, sprint'
sc['Performance']='1–229 at 30 fps | press Space to play; timeline markers show the beats.'
bpy.ops.object.select_all(action='DESELECT')
rig.select_set(True)
bpy.context.view_layer.objects.active=rig
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'Giborei_Israel.blend'),compress=True)
