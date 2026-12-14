"""Create a local skeletal game copy. Run in background against the revised Earl_Vance.blend."""
from pathlib import Path
import bpy
import numpy as np


if not bpy.app.background:
    raise RuntimeError("Only run the asset build in background Blender.")
OUT = Path(__file__).resolve().parent / '.build'
OUT.mkdir(exist_ok=True)
source = bpy.data.collections['EARL  /  character']
scene = bpy.context.scene
game = bpy.data.collections.new('Earl Vance | playable')
scene.collection.children.link(game)
dg = bpy.context.evaluated_depsgraph_get()


def shader(name, roughness, metal=0, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes
    bs = n.get('Principled BSDF')
    bs.inputs['Metallic'].default_value = metal
    bs.inputs['Roughness'].default_value = roughness
    if image:
        tex = n.new('ShaderNodeTexImage')
        tex.image = image
        uv = n.new('ShaderNodeUVMap')
        uv.uv_map='Fabric'
        uv.location=(-660,250)
        m.node_tree.links.new(uv.outputs[0],tex.inputs[0])
    else:
        tex = n.new('ShaderNodeVertexColor')
        tex.layer_name = 'Tint'
    tex.location=(-350,300)
    m.node_tree.links.new(tex.outputs['Color'],bs.inputs['Base Color'])
    return m


cloth = shader('Earl | pigment',.71)
metal = shader('Earl | metal',.42,.51)
paint = {}
for mat in {m for obj in source.all_objects if obj.type=='MESH' for m in obj.data.materials}:
    tex = next((n for n in mat.node_tree.nodes if n.type=='TEX_IMAGE'), None)
    if tex:
        paint[mat] = shader('Earl | '+tex.image.name,mat.roughness,image=tex.image)
    else:
        paint[mat] = metal if mat.metallic>.35 else cloth


def amount(v):
    t=min(1.,max(0.,v))
    return t*t*(3-2*t)


def binding(category, obj, coord):
    x,y,z = coord
    side = 'L' if x>=0 else 'R'
    if category in ('01','02','03','04'):
        return 'Head','Chest',0.
    if category=='09':
        return 'Upper'+side,'Lower'+side,amount((1.286-z)/.137)
    if category=='14' and obj.name.startswith('Bicep'):
        return 'UpperL','Chest',.03
    if category=='05':
        return 'Shin'+side,'Foot'+side,amount((.291-z)/.11)
    if category=='06' or (category=='11' and not obj.name.startswith('Utility')):
        if z>.737:
            return 'Pelvis','Thigh'+side,amount((.998-z)/.179)
        return 'Shin'+side,'Thigh'+side,amount((z-.435)/.162)
    if category in ('10','11'):
        return 'Pelvis','Chest',0.
    if category in ('07','08'):
        return 'Pelvis','Chest',amount((z-.98)/.274)
    return 'Chest','Pelvis',0.


def skin(o, obj, cat):
    groups = {}
    for v in o.data.vertices:
        a,b,w=binding(cat,obj,v.co)
        t=round(w*50)
        for bone,weight in [(a,50-t),(b,t)]:
            if weight:
                groups.setdefault(bone,{}).setdefault(weight,[]).append(v.index)
    for name,entries in groups.items():
        group=o.vertex_groups.new(name=name)
        for t,ids in entries.items():
            group.add(ids,t/50,'REPLACE')


def simplify(obj):
    name = obj.name
    if any(k in name for k in ('Sunspot',' / soiled edge',' / sole stitching',
            'Forehead / age',' / fraying &',' / exposed weft',' / tendons',
            ' / cheek.',' / age lines',' / sipes',' / grain &','seam tapes',
            ' / turned edge',' / frayed neck',' / toe seams',' / orbit',
            ' / creases &',' / scars &',' / stitching',' / hand stitched',' / cross stitches',
            ' / piping',' / crease',' / saddle stitches',' / keyway',' / fittings.',
            ' / welt stitching',' / rear stitching',' / cord',' / anchor',
            ' / cuff binding',' / rawhide',' / broken edge')):
        return False
    for mod in list(obj.modifiers):
        if mod.type=='SUBSURF':
            obj.modifiers.remove(mod)
    tri=len(obj.evaluated_get(dg).data.loop_triangles)
    if tri>130:
        mod=obj.modifiers.new('Game silhouette','DECIMATE')
        mod.ratio=min(1.,max(100/tri,.12))
        if any(k in name for k in ('Head / sculpted','Jeans / continuous','Thermal / torn')):
            mod.ratio=.064
        if name.startswith(('Eye.','Lower lid','Upper lid','Lettering','Crown / canvas')):
            mod.ratio=.35
        mod.use_collapse_triangulate=True
    return True


parts=[]
for cat in source.children:
    for obj in cat.objects:
        if obj.type=='MESH' and simplify(obj):
            parts.append((cat.name[:2],obj))
bpy.context.view_layer.update()
rng=np.random.default_rng(162)
made=[]
for cat,obj in parts:
    ev=obj.evaluated_get(dg)
    mesh=bpy.data.meshes.new_from_object(ev, depsgraph=dg)
    mesh.transform(obj.matrix_world)
    mats=list(mesh.materials)
    if not mesh.polygons:
        continue
    colors=np.array([m.diffuse_color for m in mats],dtype=np.float32)
    if 'Jeans / continuous' in obj.name:
        colors[0,:3]*=1.18
    if 'Hair' in mats[0].name:
        colors[:,:3]*=.81
    indices=np.zeros(len(mesh.vertices),dtype=np.int32)
    if len(mats)>1:
        for face in mesh.polygons:
            indices[list(face.vertices)]=face.material_index
    base=colors[indices]
    base[:,:3]*=rng.uniform(.91,1.09,(len(base),1))
    for i,m in enumerate(mats):
        if paint[m] not in (cloth,metal):
            base[indices==i]=1.
    attrs=mesh.color_attributes
    if 'Pigment' in attrs:
        arr=np.empty(len(base)*4,dtype='f')
        attrs['Pigment'].data.foreach_get('color',arr)
        base*=arr.reshape(-1,4)
        attrs.remove(attrs['Pigment'])
    ink=attrs.new(name='Tint',type='BYTE_COLOR',domain='POINT')
    ink.data.foreach_set('color',base.ravel())
    attrs.active_color_index=attrs.find('Tint')
    for i,m in enumerate(mats):
        mesh.materials[i]=paint[m]
    for layer in mesh.uv_layers:
        layer.name='Fabric'
    out=bpy.data.objects.new('Player | '+obj.name,mesh)
    game.objects.link(out)
    skin(out,obj,cat)
    made.append(out)

bpy.ops.object.select_all(action='DESELECT')
for o in made: o.select_set(True)
bpy.context.view_layer.objects.active=made[0]
bpy.ops.object.join()
body=bpy.context.active_object
body.name='Earl'
body.data.name='Earl | game skin'
body.data.validate(clean_customdata=False)
mats=list(body.data.materials)
unique=list(dict.fromkeys(mats))
lookup=np.array([unique.index(m) for m in mats],dtype='i')
ids=np.zeros(len(body.data.polygons),dtype='i')
body.data.polygons.foreach_get('material_index',ids)
body.data.materials.clear()
for m in unique:body.data.materials.append(m)
body.data.polygons.foreach_set('material_index',lookup[ids])
body.data.color_attributes.active_color_index=body.data.color_attributes.find('Tint')
body.data.color_attributes.render_color_index=body.data.color_attributes.find('Tint')
body.select_set(False)

arm=bpy.data.armatures.new("Earl | movement rig")
rig=bpy.data.objects.new("EarlRig",arm)
game.objects.link(rig)
bpy.context.view_layer.objects.active=rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')


def bone(name,start,end,parent=None):
    b=arm.edit_bones.new(name)
    b.head=start; b.tail=end
    if parent:b.parent=arm.edit_bones[parent]


bone('Pelvis',(0,0,.916),(0,0,1.02))
bone('Chest',(0,0,1.02),(0,0,1.631),'Pelvis')
bone('Head',(0,0,1.631),(0,-.025,1.881),'Chest')
for s,side in [(-1,'R'),(1,'L')]:
    hip=(s*.089,0,.924)
    knee=(s*.109,-.008,.516)
    ankle=(s*.126,.008,.203)
    elbow=(s*.249,.012,1.222)
    bone('Thigh'+side,hip,knee,'Pelvis')
    bone('Shin'+side,knee,ankle,'Thigh'+side)
    bone('Foot'+side,ankle,(s*.138,-.13,.13),'Shin'+side)
    bone('Upper'+side,(s*.216,.001,1.484),elbow,'Chest')
    bone('Lower'+side,elbow,(s*.263,-.067,.942),'Upper'+side)
bpy.ops.object.mode_set(mode='OBJECT')
body.parent=rig
body.modifiers.new('Pose','ARMATURE').object=rig
body.select_set(True)
rig.show_in_front=False
rig.display_type='WIRE'
for n in ('EARL  /  character','STUDIO  /  lights, cameras & floor'):
    scene.collection.children.unlink(bpy.data.collections[n])
bpy.context.view_layer.update()
print('Player:',len(body.data.loop_triangles),'triangles;',len(arm.bones),'bones;',len(body.data.materials),'materials')
assert len(arm.bones)==13 and len(body.vertex_groups)==13
assert len(body.data.loop_triangles)<200000
assert all(v.groups for v in body.data.vertices)
bpy.data.libraries.write(str(OUT/'player.blend'), {game}, compress=True)
bpy.ops.export_scene.gltf(filepath=str(OUT/'earl.glb'),export_format='GLB',
    use_selection=True,export_animations=False,export_skins=True,export_yup=True,
    export_vertex_color='NAME',export_vertex_color_name='Tint',export_morph=False,
    export_lights=False,export_cameras=False)
