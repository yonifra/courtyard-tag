// Optional rendering features for the browser view. Low keeps the direct forward render used on phones.
import * as T from 'three';
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js';

// The highlight shoulder of Khronos PBR Neutral, without its black offset, keeps the authored midtones and team colors.
const stub='vec3 CustomToneMapping( vec3 color ) { return color; }';
T.ShaderChunk.tonemapping_pars_fragment=T.ShaderChunk.tonemapping_pars_fragment.replace(stub,/* glsl */`
vec3 CustomToneMapping( vec3 color ) {
	color *= vec3( 1.018, 1.0, .978 ) * toneMappingExposure;
	float peak = max( color.r, max( color.g, color.b ) );
	if ( peak > .8 ) {
		float next = 1.0 - .04 / ( peak - .6 );
		color *= next / peak;
		color = mix( color, vec3( next ), 1.0 - 1.0 / ( .15 * ( peak - next ) + 1.0 ) );
	}
	float luma = dot( color, vec3( .2126, .7152, .0722 ) );
	color = max( mix( vec3( luma ), color, 1.07 ), 0.0 );
	color *= mix( vec3( .978, .996, 1.03 ), vec3( 1.024, 1.0, .962 ), smoothstep( .04, .55, luma ) );
	vec3 g = pow( clamp( color, 0.0, 1.0 ), vec3( 1.0 / 2.2 ) );
	g = mix( g, g * g * ( 3.0 - 2.0 * g ), .14 );
	return pow( g * .992 + .006, vec3( 2.2 ) );
}`);

export const SURFACES={
  lawn:{relief:2.3,rough:.93,spread:.1,tone:.2,scale:.085,grain:.06,dry:.4},
  aggregate:{relief:2.6,rough:.86,spread:.18,tone:.15,scale:.11,grain:.12},
  brick:{relief:3.1,rough:.8,spread:.22,tone:.13,scale:.12,grain:.14},
  loam:{relief:2.4,rough:.96,spread:.08,tone:.18,scale:.1,grain:.05},
  lime:{relief:1.5,rough:.7,spread:.2,tone:.09,scale:.08,grain:.12},
  chalk:{relief:1.9,rough:.82,spread:.15,tone:.13,scale:.1,grain:.1},
  kurkar:{relief:3.3,rough:.84,spread:.2,tone:.11,scale:.13,grain:.12},
  bark:{relief:3.6,rough:.9,spread:.1,tone:.11,scale:.3,grain:.06},
  wood:{relief:1.6,rough:.72,spread:.2,tone:.09,scale:.2,grain:.1},
  paint:{rough:.84,tone:.09,scale:.09,grain:.1},
  aluminium:{rough:.36,metal:.72,tone:.04,scale:.2,grain:.12},
  iron:{rough:.52,metal:.58,tone:.07,scale:.2,grain:.14},
  chrome:{rough:.15,metal:.95,tone:.02,scale:.2,grain:.05},
  'green enamel':{rough:.33,metal:.08,tone:.05,scale:.2,grain:.08},
  glazing:{rough:.045,tone:0,scale:.1},
  beacon:{rough:.5,tone:0,scale:.1},
  shrub:{rough:.64,tone:.17,scale:.12,grain:.08,leaf:1},
  foliage:{rough:.62,tone:.17,scale:.1,grain:.08,leaf:1},
  jacaranda:{rough:.62,tone:.15,scale:.1,grain:.08,leaf:1},
  palm:{rough:.58,tone:.12,scale:.1,grain:.08,leaf:1},
  tuft:{rough:.7,tone:.18,scale:.12,grain:.06,leaf:.8},
  sign:{rough:.58,tone:.03,scale:.2,grain:.05}
};
export const METALS=new Set(['aluminium','iron','chrome','green enamel']);
const surface=kind=>SURFACES[kind]??(['lettering','memorial','shop','dogs'].includes(kind)?SURFACES.sign:SURFACES.paint);

export function detectGraphics(renderer) {
  const gl=renderer.getContext();
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  const name=String(gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER));
  const software=/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  return !software&&renderer.extensions.has('EXT_color_buffer_float')&&!matchMedia('(pointer:coarse)').matches?'high':'low';
}

const quadVertex=/* glsl */`
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;
const ign=/* glsl */`
float gfxIgn( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( .06711056, .00583715 ) ) ) ); }`;

function pass(renderer,material,target) {
  const quad=new FullScreenQuad(material);
  return {material,run(out=target) {
    const previous=renderer.getRenderTarget();
    renderer.setRenderTarget(out);
    quad.render(renderer);
    renderer.setRenderTarget(previous);
  },dispose(){quad.dispose();material.dispose();}};
}

// The photographic sky becomes a linear HDR panorama with a circumsolar glow and, for the backdrop, the sun disc.
export function hdrSky(renderer,jpeg,sun,width) {
  const target=new T.WebGLRenderTarget(width,width/2,{type:T.HalfFloatType,depthBuffer:false,
    magFilter:T.LinearFilter,minFilter:T.LinearFilter,generateMipmaps:false});
  target.texture.mapping=T.EquirectangularReflectionMapping;
  target.texture.colorSpace=T.LinearSRGBColorSpace;
  const material=new T.ShaderMaterial({toneMapped:false,depthTest:false,depthWrite:false,
    uniforms:{map:{value:jpeg},sun:{value:sun.clone().normalize()},disk:{value:0},ground:{value:0},neutral:{value:0}},
    vertexShader:quadVertex,fragmentShader:/* glsl */`
uniform sampler2D map;
uniform vec3 sun;
uniform float disk, ground, neutral;
varying vec2 vUv;
void main() {
	float phi = ( vUv.x - .5 ) * 6.28318530718;
	float lat = ( vUv.y - .5 ) * 3.14159265359;
	vec3 dir = vec3( cos( phi ) * cos( lat ), sin( lat ), sin( phi ) * cos( lat ) );
	vec3 sky = texture2D( map, vUv ).rgb;
	float angle = acos( clamp( dot( dir, sun ), -1.0, 1.0 ) );
	float above = smoothstep( -.03, .1, dir.y );
	vec3 warm = vec3( 1.0, .93, .8 );
	vec3 color = sky * ( .96 + .28 * smoothstep( .05, 1.0, dir.y ) );
	color += warm * sky * ( .85 * exp( - angle * angle * 80.0 ) + .3 * exp( - angle * 3.0 ) ) * above;
	color += warm * disk * smoothstep( .0062, .0046, angle ) * above;
	// Image lighting sees warm ground bounce below the horizon instead of the bright haze band.
	color = mix( color, mix( color, vec3( .24, .21, .16 ), .62 ), ground * ( 1.0 - above ) );
	// The lighting copy trades some of the sky's blue for the warm white of the authored hemisphere light.
	color = mix( color, dot( color, vec3( .2126, .7152, .0722 ) ) * vec3( 1.04, 1.0, .93 ), neutral );
	gl_FragColor = vec4( color, 1.0 );
}`});
  const painter=pass(renderer,material,target);
  return {texture:target.texture,paint(disk,ground,neutral=0) {
    material.uniforms.disk.value=disk;
    material.uniforms.ground.value=ground;
    material.uniforms.neutral.value=neutral;
    painter.run();
  },dispose(){painter.dispose();target.dispose();}};
}

// Tangent-space normals and roughness are derived on the GPU from each repeating detail map.
export function surfaceMaps(renderer,map,kind) {
  const s=surface(kind);
  const {width,height}=map.image;
  const options={depthBuffer:false,wrapS:T.RepeatWrapping,wrapT:T.RepeatWrapping,anisotropy:8,
    magFilter:T.LinearFilter,minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true};
  const normal=new T.WebGLRenderTarget(width,height,options);
  const roughness=new T.WebGLRenderTarget(Math.max(1,width>>1),Math.max(1,height>>1),options);
  const common=/* glsl */`
uniform sampler2D map;
uniform vec2 texel;
varying vec2 vUv;
float height( vec2 offset ) { return dot( sqrt( texture2D( map, vUv + offset * texel ).rgb ), vec3( .299, .587, .114 ) ); }`;
  const uniforms={map:{value:map},texel:{value:new T.Vector2(1/width,1/height)},relief:{value:s.relief??2},
    rough:{value:new T.Vector2(s.rough??.85,s.spread??.15)}};
  const make=fragmentShader=>pass(renderer,new T.ShaderMaterial({uniforms,vertexShader:quadVertex,
    fragmentShader:common+fragmentShader,toneMapped:false,depthTest:false,depthWrite:false}));
  const normals=make(/* glsl */`
uniform float relief;
void main() {
	float a = height( vec2( -1, 1 ) ), b = height( vec2( 0, 1 ) ), c = height( vec2( 1, 1 ) );
	float d = height( vec2( -1, 0 ) ), f = height( vec2( 1, 0 ) );
	float g = height( vec2( -1, -1 ) ), i = height( vec2( 0, -1 ) ), j = height( vec2( 1, -1 ) );
	vec2 fine = vec2( ( c + 2.0 * f + j ) - ( a + 2.0 * d + g ), ( a + 2.0 * b + c ) - ( g + 2.0 * i + j ) ) * .25;
	vec2 broad = vec2( height( vec2( 3, 0 ) ) - height( vec2( -3, 0 ) ), height( vec2( 0, 3 ) ) - height( vec2( 0, -3 ) ) ) * .5;
	vec3 n = normalize( vec3( - ( fine + broad ) * relief, 1.0 ) );
	gl_FragColor = vec4( n * .5 + .5, 1.0 );
}`);
  const rough=make(/* glsl */`
uniform vec2 rough;
void main() {
	float center = height( vec2( 0 ) ), mean = 0.0;
	for ( int y = -2; y <= 2; y ++ ) for ( int x = -2; x <= 2; x ++ ) mean += height( vec2( x, y ) * 3.0 );
	mean /= 25.0;
	float r = clamp( rough.x + ( mean - center ) * rough.y * 2.0 + abs( mean - center ) * rough.y, .06, 1.0 );
	gl_FragColor = vec4( r, r, r, 1.0 );
}`);
  normals.run(normal);
  rough.run(roughness);
  normals.dispose();rough.dispose();
  return {normal:normal.texture,roughness:roughness.texture,dispose(){normal.dispose();roughness.dispose();}};
}

const noise=/* glsl */`
varying vec3 vGfxWorld;
uniform vec4 gfxNoise;
float gfxHash( vec2 p ) {
	vec3 q = fract( p.xyx * .1031 );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float gfxValue( vec2 p ) {
	vec2 i = floor( p ), f = fract( p ), u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( gfxHash( i ), gfxHash( i + vec2( 1, 0 ) ), u.x ), mix( gfxHash( i + vec2( 0, 1 ) ), gfxHash( i + vec2( 1, 1 ) ), u.x ), u.y );
}
float gfxField( vec3 w, float scale ) {
	vec2 p = ( w.xz + w.y * vec2( .61, -.37 ) ) * scale;
	return gfxValue( p ) * .62 + gfxValue( p * 3.7 + 17.1 ) * .38;
}
`;
const tone=/* glsl */`
	float gfxTone = gfxField( vGfxWorld, gfxNoise.y );
	diffuseColor.rgb *= 1.0 + gfxNoise.x * ( gfxTone - .5 ) * 2.0;
	diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.12, 1.03, .7 ),
		gfxNoise.w * smoothstep( .55, .8, gfxField( vGfxWorld + 41.3, gfxNoise.y * .43 ) ) );`;
const translucency=type=>/* glsl */`
uniform float gfxLeaf;
void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ${type}Material material, inout ReflectedLight reflectedLight ) {
	RE_Direct_${type}( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	// Thin leaves pass light to the shaded side, strongest when looking toward the sun.
	float back = saturate( - dot( geometryNormal, directLight.direction ) );
	float forward = pow( saturate( dot( geometryViewDir, - directLight.direction ) ), 5.0 );
	reflectedLight.directDiffuse += directLight.color * material.diffuseColor * RECIPROCAL_PI * ( .62 * back + 1.5 * forward ) * gfxLeaf;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf`;
// Percentage-closer soft shadows with a receiver-plane bias: contact edges stay sharp, tall canopies soften.
const softShadow=/* glsl */`
uniform vec3 gfxPcss;
const vec2 gfxDisk[ 16 ] = vec2[](
	vec2( -.94201624, -.39906216 ), vec2( .94558609, -.76890725 ), vec2( -.094184101, -.9293887 ), vec2( .34495938, .2938776 ),
	vec2( -.91588581, .45771432 ), vec2( -.81544232, -.87912464 ), vec2( -.38277543, .27676845 ), vec2( .97484398, .75648379 ),
	vec2( .44323325, -.97511554 ), vec2( .53742981, -.4737342 ), vec2( -.26496911, -.41893023 ), vec2( .79197514, .19090188 ),
	vec2( -.2418884, .99706507 ), vec2( -.81409955, .9143759 ), vec2( .19984126, .78641367 ), vec2( .14383161, -.1410079 ) );
float gfxSoftShadow( sampler2D depths, vec4 coord ) {
	vec3 dx = dFdx( coord.xyz ), dy = dFdy( coord.xyz );
	float det = dx.x * dy.y - dx.y * dy.x;
	vec2 slope = abs( det ) > 1e-12 ? clamp( vec2( dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z ) / det, -3.0, 3.0 ) : vec2( 0.0 );
	float angle = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) );
	mat2 spin = mat2( cos( angle ), sin( angle ), - sin( angle ), cos( angle ) );
	float blockers = 0.0, count = 0.0;
	for ( int i = 0; i < 16; i ++ ) {
		vec2 offset = spin * gfxDisk[ i ] * gfxPcss.y;
		float depth = unpackRGBAToDepth( textureLod( depths, coord.xy + offset, 0.0 ) );
		if ( depth < coord.z + dot( slope, offset ) - .0006 ) { blockers += depth; count += 1.0; }
	}
	if ( count == 0.0 ) return 1.0;
	float penumbra = clamp( ( coord.z - blockers / count ) * gfxPcss.x, gfxPcss.z, gfxPcss.y );
	float lit = 0.0;
	for ( int i = 0; i < 16; i ++ ) {
		vec2 offset = spin * gfxDisk[ i ] * penumbra;
		lit += step( coord.z + dot( slope, offset ) - .00025, unpackRGBAToDepth( textureLod( depths, coord.xy + offset, 0.0 ) ) );
	}
	return lit / 16.0;
}
`;
const softChunk=()=>T.ShaderChunk.shadowmap_pars_fragment
  .replace('float getShadow(',softShadow+/* glsl */`
	float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
		shadowCoord.xyz /= shadowCoord.w;
		shadowCoord.z += shadowBias;
		bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
		float shadow = inFrustum && shadowCoord.z <= 1.0 ? gfxSoftShadow( shadowMap, shadowCoord ) : 1.0;
		return mix( 1.0, shadow, shadowIntensity );
	}
	float getShadowPcf(`);

// Adds world-space procedural variation and, when requested, leaf translucency, PCSS or a planar reflection.
export function patch(material,kind,{high=false,soft=null,mirror=null}={}) {
  const s=surface(kind);
  const key=`gfx:${kind}:${high}:${!!soft}:${!!mirror}`;
  material.customProgramCacheKey=()=>key;
  material.onBeforeCompile=shader=>{
    shader.uniforms.gfxNoise={value:new T.Vector4(s.tone??0,s.scale??.1,high?s.grain??0:0,s.dry??0)};
    shader.uniforms.gfxLeaf={value:s.leaf??0};
    if(soft)shader.uniforms.gfxPcss=soft;
    if(mirror)Object.assign(shader.uniforms,mirror);
    const type=high?'Physical':'Lambert';
    let v=shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n\tvGfxWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    let f=shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\n'+tone);
    v='varying vec3 vGfxWorld;\n'+v;
    f=noise+f;
    if(high)f=f.replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\n\troughnessFactor = clamp( roughnessFactor + gfxNoise.z * ( gfxTone - .5 ), .03, 1.0 );');
    if(s.leaf)f=f.replace(`#include <lights_${type.toLowerCase()}_pars_fragment>`,m=>m+'\n'+translucency(type));
    if(soft)f=f.replace('#include <shadowmap_pars_fragment>',softChunk);
    if(mirror) {
      v='uniform mat4 gfxMirrorMatrix;\nvarying vec4 vGfxMirror;\n'+v.replace('#include <project_vertex>',
        '#include <project_vertex>\n\tvGfxMirror = gfxMirrorMatrix * modelMatrix * vec4( transformed, 1.0 );');
      f='uniform sampler2D gfxMirrorMap;\nuniform float gfxMirror;\nuniform vec4 gfxMirrorPlane;\nvarying vec4 vGfxMirror;\n'+f.replace('#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
	float gfxOnPane = gfxMirror * step( abs( dot( vGfxWorld, gfxMirrorPlane.xyz ) - gfxMirrorPlane.w ), .15 );
	radiance = mix( radiance, texture2DProj( gfxMirrorMap, vGfxMirror ).rgb, gfxOnPane );`);
    }
    shader.vertexShader=v;
    shader.fragmentShader=f;
  };
  return material;
}

// Physically based twin of a Lambert batch material.
export function fine(kind,low,maps,soft,mirror=null) {
  const s=surface(kind);
  const Type=kind==='glazing'?T.MeshPhysicalMaterial:T.MeshStandardMaterial;
  const m=new Type({map:low.map,vertexColors:true,side:T.DoubleSide,alphaTest:low.alphaTest,color:low.color,
    emissive:low.emissive,emissiveMap:low.emissiveMap,roughness:maps?1:s.rough??.8,metalness:s.metal??0,
    normalMap:maps?.normal??null,roughnessMap:maps?.roughness??null});
  if(kind==='glazing')m.reflectivity=.74;
  return patch(m,kind,{high:true,soft,mirror});
}

// Groups coplanar glass so the pane most in view can carry a planar reflection while the glass stays one batch.
export function glassPlanes(geometry,minimum=2.5) {
  const p=geometry.attributes.position,index=geometry.index;
  const count=(index?index.count:p.count)/3;
  const corner=(t,k,v)=>v.fromBufferAttribute(p,index?index.getX(t*3+k):t*3+k);
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),n=new T.Vector3(),e=new T.Vector3();
  const buckets=new Map();
  for(let i=0;i<count;i++) {
    corner(i,0,a);corner(i,1,b);corner(i,2,c);
    n.subVectors(b,a).cross(e.subVectors(c,a));
    const area=n.length()/2;
    if(area<1e-6)continue;
    n.normalize();
    const key=[n.x,n.y,n.z].map(v=>Math.round(v*20)).join()+':'+Math.round(n.dot(a)*4);
    if(!buckets.has(key))buckets.set(key,{area:0,normal:new T.Vector3(),center:new T.Vector3(),box:new T.Box3(),tris:[],areas:[]});
    const k=buckets.get(key);
    k.area+=area;k.normal.addScaledVector(n,area);
    k.center.addScaledVector(e.copy(a).add(b).add(c),area/3);
    k.box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    k.tris.push(i);k.areas.push(k.area);
  }
  const planes=[];
  for(const k of buckets.values()) {
    if(k.area<minimum)continue;
    const normal=k.normal.normalize(),center=k.center.divideScalar(k.area);
    // Stratified points spread by area estimate how much of the pane is on screen and unobstructed.
    const count=Math.min(64,Math.max(6,Math.ceil(k.area/1.2))),samples=[];
    for(let j=0,t=0;j<count;j++) {
      const target=(j+.5)/count*k.area;
      while(t<k.tris.length-1&&k.areas[t]<target)t++;
      let u=(j*.7548776662)%1,v=(j*.5698402910)%1;
      if(u+v>1){u=1-u;v=1-v;}
      corner(k.tris[t],0,a);corner(k.tris[t],1,b);corner(k.tris[t],2,c);
      samples.push(a.clone().addScaledVector(e.subVectors(b,a),u).addScaledVector(n.subVectors(c,a),v));
    }
    planes.push({normal,center,area:k.area,sphere:k.box.getBoundingSphere(new T.Sphere()),samples,weight:k.area/count});
  }
  return planes;
}
// One planar reflection per frame, on the most prominent facing pane near the camera.
export class Mirrors {
  constructor(renderer) {
    this.renderer=renderer;
    this.target=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:2});
    this.matrix=new T.Matrix4();
    this.camera=new T.PerspectiveCamera();
    this.blank=new T.DataTexture(new Uint8Array(4),1,1);
    this.blank.needsUpdate=true;
    this.uniforms={gfxMirrorMap:{value:this.blank},gfxMirrorMatrix:{value:this.matrix},gfxMirror:{value:0},
      gfxMirrorPlane:{value:new T.Vector4()}};
    this.planes=[];this.active=null;this.frustum=new T.Frustum();
    this.v=[new T.Vector3(),new T.Vector3(),new T.Vector3(),new T.Vector3()];
    this.plane=new T.Plane();this.clip=new T.Vector4();this.q=new T.Vector4();this.m=new T.Matrix4();
    this.scores=null;this.pending=false;this.clock=0;this.probe=null;
  }
  setSize(w,h) {this.target.setSize(Math.max(1,w>>1),Math.max(1,h>>1));}
  add(mesh,plane) {this.planes.push({mesh,...plane});this.probe?.dispose();this.probe=null;this.scores=null;}
  // Tests each pane's samples against the scene depth, so glass behind shutters or trees is not chosen.
  measure(camera,depth,dt) {
    this.clock-=dt;
    if(this.pending||this.clock>0||!this.planes.length)return;
    this.clock=.2;
    const count=this.planes.length;
    if(!this.probe) {
      const width=Math.max(...this.planes.map(p=>p.samples.length));
      const points=new Float32Array(width*count*4),normals=new Float32Array(count*4);
      this.planes.forEach((p,i)=>{
        p.normal.toArray(normals,i*4);
        p.samples.forEach((s,j)=>{s.toArray(points,(i*width+j)*4);points[(i*width+j)*4+3]=p.weight;});
      });
      const texture=(data,w,h)=>Object.assign(new T.DataTexture(data,w,h,T.RGBAFormat,T.FloatType),{needsUpdate:true});
      const target=new T.WebGLRenderTarget(count,1,{type:T.FloatType,depthBuffer:false,magFilter:T.NearestFilter,minFilter:T.NearestFilter});
      const samples=texture(points,width,count),faces=texture(normals,count,1);
      const test=pass(this.renderer,new T.ShaderMaterial({toneMapped:false,depthTest:false,depthWrite:false,
        uniforms:{tSamples:{value:samples},tNormals:{value:faces},tDepth:{value:null},viewProjection:{value:new T.Matrix4()},
          eye:{value:new T.Vector3()},near:{value:.1},far:{value:100},width:{value:width}},
        vertexShader:quadVertex,fragmentShader:/* glsl */`
#include <packing>
uniform sampler2D tSamples, tNormals, tDepth;
uniform mat4 viewProjection;
uniform vec3 eye;
uniform float near, far;
uniform int width;
void main() {
	int pane = int( gl_FragCoord.x );
	vec3 n = texelFetch( tNormals, ivec2( pane, 0 ), 0 ).xyz;
	float score = 0.0;
	for ( int i = 0; i < 64; i ++ ) {
		if ( i >= width ) break;
		vec4 s = texelFetch( tSamples, ivec2( i, pane ), 0 );
		if ( s.w <= 0.0 ) break;
		vec3 toEye = eye - s.xyz;
		float d2 = dot( toEye, toEye ), facing = dot( toEye, n ) * inversesqrt( d2 );
		vec4 clip = viewProjection * vec4( s.xyz, 1.0 );
		if ( clip.w <= 0.0 || facing <= 0.0 || d2 > 13225.0 ) continue;
		vec3 ndc = clip.xyz / clip.w;
		if ( any( greaterThan( abs( ndc ), vec3( 1.0 ) ) ) ) continue;
		float scene = - perspectiveDepthToViewZ( textureLod( tDepth, ndc.xy * .5 + .5, 0.0 ).x, near, far );
		if ( scene > clip.w - .06 - .004 * clip.w ) score += s.w * facing / ( d2 + 4.0 );
	}
	gl_FragColor = vec4( score * 100.0, 0.0, 0.0, 1.0 );
}`}),target);
      this.probe={test,target,buffer:new Float32Array(count*4),dispose(){test.dispose();target.dispose();samples.dispose();faces.dispose();}};
    }
    const {test,target,buffer}=this.probe,u=test.material.uniforms;
    u.tDepth.value=depth;
    u.viewProjection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.near.value=camera.near;u.far.value=camera.far;
    test.run();
    this.pending=true;
    const probe=this.probe;
    this.renderer.readRenderTargetPixelsAsync(target,0,0,count,1,buffer).then(()=>{
      if(this.probe===probe)this.scores=buffer.filter((_,i)=>i%4===0);
    }).catch(()=>{this.scores=null;}).finally(()=>{this.pending=false;});
  }
  update(scene,camera,enabled) {
    const [view,eye,target,look]=this.v;
    let best=null,score=0;
    if(enabled) {
      this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      eye.setFromMatrixPosition(camera.matrixWorld);
      this.planes.forEach((p,i)=>{
        if(!p.mesh.parent?.visible)return;
        if(view.subVectors(eye,p.center).dot(p.normal)<.3||!this.frustum.intersectsSphere(p.sphere))return;
        let s=0;
        if(this.scores)s=this.scores[i]/100;
        else for(const point of p.samples) {
          view.subVectors(eye,point);
          const d2=view.lengthSq();
          if(d2>13225)continue;
          const facing=view.dot(p.normal)/Math.sqrt(d2);
          if(facing<=0)continue;
          target.copy(point).project(camera);
          if(Math.abs(target.x)<=1&&Math.abs(target.y)<=1&&Math.abs(target.z)<=1)s+=p.weight*facing/(d2+4);
        }
        if(p===this.active)s*=1.35;
        if(s>score){score=s;best=p;}
      });
    }
    const u=this.uniforms;
    this.active=best;
    u.gfxMirror.value=0;
    u.gfxMirrorMap.value=this.blank;
    if(!best)return;
    // Mirror the camera across the pane with an oblique near plane (after three.js Reflector).
    const {normal,center}=best,cam=this.camera;
    eye.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(center,eye).reflect(normal).negate().add(center);
    const rotation=this.m.extractRotation(camera.matrixWorld);
    look.set(0,0,-1).applyMatrix4(rotation).add(eye);
    target.subVectors(center,look).reflect(normal).negate().add(center);
    cam.position.copy(view);
    cam.up.set(0,1,0).applyMatrix4(rotation).reflect(normal);
    cam.lookAt(target);
    cam.far=camera.far;
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    this.matrix.set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // Clip just in front of the pane so glass grouped into it never appears in its own reflection.
    this.plane.setFromNormalAndCoplanarPoint(normal,look.copy(normal).multiplyScalar(.15).add(center)).applyMatrix4(cam.matrixWorldInverse);
    const {clip,q}=this,e=cam.projectionMatrix.elements;
    clip.set(this.plane.normal.x,this.plane.normal.y,this.plane.normal.z,this.plane.constant);
    q.set((Math.sign(clip.x)+e[8])/e[0],(Math.sign(clip.y)+e[9])/e[5],-1,(1+e[10])/e[14]);
    clip.multiplyScalar(2/clip.dot(q));
    e[2]=clip.x;e[6]=clip.y;e[10]=clip.z+1;e[14]=clip.w;
    const r=this.renderer,previous=r.getRenderTarget();
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene,cam);
    r.setRenderTarget(previous);
    u.gfxMirrorMap.value=this.target.texture;
    u.gfxMirrorPlane.value.set(normal.x,normal.y,normal.z,normal.dot(center));
    u.gfxMirror.value=.88;
  }
  dispose() {this.target.dispose();this.blank.dispose();this.probe?.dispose();}
}

// Dust and pollen drift around the camera and catch the light only where the sun reaches them.
export function motes(capacity) {
  const geometry=new T.BufferGeometry();
  const position=new Float32Array(capacity*3),seed=new Float32Array(capacity);
  for(let i=0;i<capacity;i++) {
    position.set([Math.random(),Math.random(),Math.random()],i*3);
    seed[i]=Math.random();
  }
  geometry.setAttribute('position',new T.BufferAttribute(position,3));
  geometry.setAttribute('seed',new T.BufferAttribute(seed,1));
  const material=new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    uniforms:{center:{value:new T.Vector3()},time:{value:0},scale:{value:300},speed:{value:1},opacity:{value:.5},
      size:{value:new T.Vector3(26,9,26)},shadowMatrix:{value:new T.Matrix4()},tShadow:{value:null},hasShadow:{value:0},
      sunColor:{value:new T.Color(2.1,1.85,1.5)},shade:{value:new T.Color(.2,.22,.24)}},
    vertexShader:/* glsl */`
#include <packing>
uniform vec3 center, size;
uniform float time, scale, speed, hasShadow;
uniform mat4 shadowMatrix;
uniform sampler2D tShadow;
attribute float seed;
varying float vLight, vFade;
void main() {
	float t = time * speed;
	vec3 p = position * size + vec3( .31, .05, .13 ) * t * ( .35 + .65 * seed ) + .22 * sin( t * vec3( .71, .53, .61 ) + seed * vec3( 31.0, 17.0, 23.0 ) );
	vec3 low = center - size * vec3( .5, .28, .5 );
	vec3 rel = mod( p - low, size );
	vec3 edge = min( rel, size - rel ) / ( size * .5 );
	vFade = smoothstep( 0.0, .3, min( edge.x, min( edge.y, edge.z ) ) );
	p = low + rel;
	vLight = 1.0;
	if ( hasShadow > .5 ) {
		vec4 s = shadowMatrix * vec4( p, 1.0 );
		if ( s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0 ) vLight = step( s.z - .002, unpackRGBAToDepth( texture2D( tShadow, s.xy ) ) );
	}
	vec4 mv = viewMatrix * vec4( p, 1.0 );
	gl_Position = projectionMatrix * mv;
	float pixels = scale * ( .6 + .8 * seed ) / max( - mv.z, .1 );
	vFade *= clamp( pixels, 0.0, 1.0 );
	gl_PointSize = max( pixels, 1.0 );
}`,
    fragmentShader:/* glsl */`
uniform vec3 sunColor, shade;
uniform float opacity;
varying float vLight, vFade;
void main() {
	vec2 c = gl_PointCoord - .5;
	float a = smoothstep( .25, 0.0, dot( c, c ) ) * vFade * opacity;
	if ( a < .004 ) discard;
	gl_FragColor = vec4( mix( shade, sunColor, vLight ), a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`});
  const points=new T.Points(geometry,material);
  points.frustumCulled=false;
  points.renderOrder=3;
  return points;
}

// Leaves detach from nearby canopies, tumble down on the breeze and rest briefly on the ground.
export function fallingLeaves(capacity,canopies,ground) {
  const shape=new T.BufferGeometry();
  shape.setAttribute('position',new T.Float32BufferAttribute([0,-.05,0, .03,-.01,0, 0,.055,0, 0,-.05,0, 0,.055,0, -.03,-.01,0],3));
  shape.computeVertexNormals();
  const material=new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.7});
  const leaves=new T.InstancedMesh(shape,material,capacity);
  leaves.frustumCulled=false;
  const palette=[0x6f8a35,0x8a9a3c,0xa49446,0xb98b43,0x7c6a3a,0x5f7b2f].map(c=>new T.Color(c));
  const state=Array.from({length:capacity},(_,i)=>{
    leaves.setColorAt(i,palette[i%palette.length]);
    return {p:new T.Vector3(0,-999,0),rest:Math.random()*4,phase:Math.random()*99,fall:.45+Math.random()*.4,
      spin:new T.Vector3(Math.random()-.5,Math.random()-.5,Math.random()-.5).normalize(),turn:Math.random()*6};
  });
  const near=[],matrix=new T.Matrix4(),q=new T.Quaternion(),scale=new T.Vector3(1,1,1);
  const flat=new T.Euler();
  let refresh=0,time=0;
  function spawn(s,eye) {
    if(!near.length){s.p.set(0,-999,0);s.rest=1;return;}
    const c=near[Math.floor(Math.random()*near.length)];
    const r=c.radius*Math.sqrt(Math.random())*.8,a=Math.random()*Math.PI*2;
    s.p.set(c.center.x+r*Math.cos(a),c.center.y-Math.random()*c.radius*.35,c.center.z+r*Math.sin(a));
    if(s.p.distanceTo(eye)>44)s.p.set(0,-999,0);
    s.rest=0;
  }
  leaves.update=(dt,eye,active)=>{
    leaves.visible=active;
    if(!active)return;
    time+=dt;refresh-=dt;
    if(refresh<=0) {
      refresh=.6;near.length=0;
      for(const c of canopies)if(c.center.distanceTo(eye)<36)near.push(c);
    }
    for(let i=0;i<leaves.count;i++) {
      const s=state[i];
      if(s.rest>0) {
        s.rest-=dt;
        if(s.rest<=0)spawn(s,eye);
      } else {
        const sway=Math.sin(time*1.7+s.phase);
        s.p.x+=(.38+.55*sway)*dt;
        s.p.z+=(.14+.4*Math.cos(time*1.3+s.phase))*dt;
        s.p.y-=s.fall*(.75+.4*Math.abs(sway))*dt;
        s.turn+=dt*(2.2+s.fall*3);
        const floor=ground(s.p.x,-s.p.z)+.012;
        if(s.p.y<=floor){s.p.y=floor;s.rest=1.5+Math.random()*3.5;}
        else if(s.p.distanceTo(eye)>46)spawn(s,eye);
      }
      if(s.rest>0)q.setFromEuler(flat.set(-Math.PI/2,0,s.phase));
      else q.setFromAxisAngle(s.spin,s.turn);
      scale.setScalar(s.p.y<-900?0:1);
      matrix.compose(s.p,q,scale);
      leaves.setMatrixAt(i,matrix);
    }
    leaves.instanceMatrix.needsUpdate=true;
  };
  return leaves;
}

const kernel=(()=>{
  let seed=7;
  const rand=()=>(seed=(seed*16807)%2147483647)/2147483647;
  return Array.from({length:12},(_,i)=>{
    const v=new T.Vector3(rand()*2-1,rand()*2-1,rand()*.85+.15).normalize();
    return v.multiplyScalar((.12+.88*((i+1)/12)**2)*(.5+.5*rand()));
  });
})();

// HDR scene render, then half-resolution AO and shadow-map light shafts, then blur and a grading composite.
export class Post {
  constructor(renderer) {
    this.renderer=renderer;
    this.hdr=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:4,depthTexture:new T.DepthTexture(1,1)});
    this.fx=[0,1].map(()=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false}));
    this.previous=new T.Matrix4();this.viewProjection=new T.Matrix4();
    this.last={position:new T.Vector3(),quaternion:new T.Quaternion(),valid:false};
    const shared={tDepth:{value:this.hdr.depthTexture},projectionInverse:{value:new T.Matrix4()},
      viewInverse:{value:new T.Matrix4()},resolution:{value:new T.Vector2(1,1)}};
    this.shared=shared;
    this.effects=pass(renderer,new T.ShaderMaterial({toneMapped:false,depthTest:false,depthWrite:false,
      uniforms:{...shared,tShadow:{value:null},projection:{value:new T.Matrix4()},shadowMatrix:{value:new T.Matrix4()},
        kernel:{value:kernel},sun:{value:new T.Vector3(0,1,0)},hasShadow:{value:0},halfSize:{value:new T.Vector2(1,1)}},
      vertexShader:quadVertex,fragmentShader:/* glsl */`
#include <packing>
uniform sampler2D tDepth, tShadow;
uniform mat4 projection, projectionInverse, viewInverse, shadowMatrix;
uniform vec3 kernel[ 12 ];
uniform vec3 sun;
uniform vec2 halfSize;
uniform float hasShadow;
varying vec2 vUv;
${ign}
vec3 viewAt( vec2 uv ) {
	vec4 p = projectionInverse * vec4( vec3( uv, texture2D( tDepth, uv ).x ) * 2.0 - 1.0, 1.0 );
	return p.xyz / p.w;
}
void main() {
	float depth = texture2D( tDepth, vUv ).x;
	vec3 P = viewAt( vUv );
	float noise = gfxIgn( gl_FragCoord.xy );
	float ao = 1.0;
	if ( depth < 1.0 && - P.z < 75.0 ) {
		vec2 t = 1.0 / halfSize;
		vec3 r = viewAt( vUv + vec2( t.x, 0 ) ), l = viewAt( vUv - vec2( t.x, 0 ) );
		vec3 u = viewAt( vUv + vec2( 0, t.y ) ), b = viewAt( vUv - vec2( 0, t.y ) );
		vec3 dx = abs( r.z - P.z ) < abs( P.z - l.z ) ? r - P : P - l;
		vec3 dy = abs( u.z - P.z ) < abs( P.z - b.z ) ? u - P : P - b;
		vec3 N = normalize( cross( dx, dy ) );
		float a = 6.2831853 * noise;
		vec3 spin = vec3( cos( a ), sin( a ), 0.0 );
		vec3 T = normalize( spin - N * dot( spin, N ) );
		mat3 basis = mat3( T, cross( N, T ), N );
		float radius = .85, occlusion = 0.0;
		for ( int i = 0; i < 12; i ++ ) {
			vec3 s = P + basis * kernel[ i ] * radius;
			vec4 o = projection * vec4( s, 1.0 );
			vec2 uv = clamp( o.xy / o.w * .5 + .5, vec2( .001 ), vec2( .999 ) );
			float z = viewAt( uv ).z;
			occlusion += step( s.z + .035, z ) * smoothstep( 0.0, 1.0, radius / abs( P.z - z ) );
		}
		ao = mix( 1.0 - occlusion / 12.0, 1.0, smoothstep( 40.0, 75.0, - P.z ) );
	}
	float light = 0.0;
	if ( hasShadow > .5 ) {
		float far = min( length( P ), 80.0 );
		vec3 dir = normalize( P );
		float stride = far / 14.0, lit = 0.0;
		for ( int i = 0; i < 14; i ++ ) {
			vec4 w = viewInverse * vec4( dir * ( float( i ) + noise ) * stride, 1.0 );
			vec4 s = shadowMatrix * w;
			if ( s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0 ) lit += 1.0;
			else lit += step( s.z - .0015, unpackRGBAToDepth( texture2D( tShadow, s.xy ) ) );
		}
		float mu = dot( normalize( ( viewInverse * vec4( dir, 0.0 ) ).xyz ), sun );
		float phase = .12 + .88 * ( 1.0 - .3025 ) / pow( 1.3025 - 1.1 * mu, 1.5 );
		light = lit / 14.0 * far / 80.0 * phase;
	}
	gl_FragColor = vec4( ao, light, 0.0, 1.0 );
}`}));
    this.blur=pass(renderer,new T.ShaderMaterial({toneMapped:false,depthTest:false,depthWrite:false,
      uniforms:{tDepth:shared.tDepth,tFx:{value:null},direction:{value:new T.Vector2()},near:{value:.04},far:{value:225}},
      vertexShader:quadVertex,fragmentShader:/* glsl */`
#include <packing>
uniform sampler2D tDepth, tFx;
uniform vec2 direction;
uniform float near, far;
varying vec2 vUv;
float linear( vec2 uv ) { return - perspectiveDepthToViewZ( texture2D( tDepth, uv ).x, near, far ); }
void main() {
	float center = linear( vUv ), total = 0.0;
	vec4 sum = vec4( 0.0 );
	for ( int i = -3; i <= 3; i ++ ) {
		vec2 uv = vUv + direction * float( i );
		float w = exp( - float( i * i ) / 6.0 ) * max( 0.0, 1.0 - abs( linear( uv ) - center ) / ( .06 * center + .08 ) );
		sum += texture2D( tFx, uv ) * w;
		total += w;
	}
	gl_FragColor = total > 0.0 ? sum / total : texture2D( tFx, vUv );
}`}));
    this.composite=pass(renderer,new T.ShaderMaterial({toneMapped:false,depthTest:false,depthWrite:false,
      uniforms:{...shared,tColor:{value:this.hdr.texture},tFx:{value:this.fx[0].texture},previous:{value:this.previous},
        blur:{value:0},keep:{value:6},ao:{value:.62},volume:{value:.055},sunColor:{value:new T.Color(1,.92,.79)},vignette:{value:.14},
        fogColor:{value:new T.Color()},fogDensity:{value:0},toneMappingExposure:{value:1}},
      vertexShader:quadVertex,fragmentShader:/* glsl */`
uniform sampler2D tColor, tDepth, tFx;
uniform mat4 projectionInverse, viewInverse, previous;
uniform vec2 resolution;
uniform vec3 sunColor, fogColor;
uniform float blur, keep, ao, volume, vignette, fogDensity;
varying vec2 vUv;
#include <tonemapping_pars_fragment>
${ign}
void main() {
	vec3 color = texture2D( tColor, vUv ).rgb;
	float depth = texture2D( tDepth, vUv ).x;
	vec4 v = projectionInverse * vec4( vec3( vUv, depth ) * 2.0 - 1.0, 1.0 );
	v /= v.w;
	if ( blur > 0.0 ) {
		vec4 last = previous * ( viewInverse * v );
		if ( last.w > 0.0 ) {
			vec2 velocity = ( vUv - ( last.xy / last.w * .5 + .5 ) ) * blur * smoothstep( keep, keep + 4.0, - v.z );
			float pixels = length( velocity * resolution );
			if ( pixels > .6 ) {
				velocity *= min( 1.0, 28.0 / pixels );
				float jitter = gfxIgn( gl_FragCoord.xy ) - .5;
				vec3 sum = vec3( 0.0 );
				for ( int i = 0; i < 8; i ++ ) sum += texture2D( tColor, vUv + velocity * ( ( float( i ) + .5 + jitter ) / 8.0 - .5 ) ).rgb;
				color = sum / 8.0;
			}
		}
	}
	vec4 fx = texture2D( tFx, vUv );
	color *= mix( 1.0, fx.r, ao );
	color = color * ( 1.0 - .55 * volume * fx.g ) + sunColor * fx.g * volume;
	gl_FragColor = sRGBTransferOETF( vec4( CustomToneMapping( color ), 1.0 ) );
	// Fog blends after output encoding, as three.js does on the direct low-quality path.
	if ( depth < 1.0 ) gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, 1.0 - exp( - fogDensity * fogDensity * v.z * v.z ) );
	vec2 q = ( vUv - .5 ) * vec2( resolution.x / resolution.y, 1.0 );
	gl_FragColor.rgb *= 1.0 - vignette * smoothstep( .45, 1.2, length( q ) );
	gl_FragColor.rgb += ( gfxIgn( gl_FragCoord.xy + 17.0 ) - .5 ) / 255.0;
}`}));
  }
  setSize(w,h) {
    this.hdr.setSize(w,h);
    const hw=Math.max(1,Math.ceil(w/2)),hh=Math.max(1,Math.ceil(h/2));
    for(const t of this.fx)t.setSize(hw,hh);
    this.shared.resolution.value.set(w,h);
    this.effects.material.uniforms.halfSize.value.set(hw,hh);
  }
  reset() {this.last.valid=false;}
  render(scene,camera,{sun,shadow,dt,motion,keep=6,fog=null}) {
    const r=this.renderer;
    r.setRenderTarget(this.hdr);
    r.render(scene,camera);
    const s=this.shared;
    s.projectionInverse.value.copy(camera.projectionMatrixInverse);
    s.viewInverse.value.copy(camera.matrixWorld);
    const fx=this.effects.material.uniforms;
    fx.projection.value.copy(camera.projectionMatrix);
    fx.sun.value.copy(sun);
    fx.hasShadow.value=shadow?.map?1:0;
    fx.tShadow.value=shadow?.map?.texture??null;
    if(shadow)fx.shadowMatrix.value.copy(shadow.matrix);
    this.effects.run(this.fx[0]);
    const b=this.blur.material.uniforms,[w,h]=[this.fx[0].width,this.fx[0].height];
    b.near.value=camera.near;b.far.value=camera.far;
    b.tFx.value=this.fx[0].texture;b.direction.value.set(1/w,0);this.blur.run(this.fx[1]);
    b.tFx.value=this.fx[1].texture;b.direction.value.set(0,1/h);this.blur.run(this.fx[0]);
    const c=this.composite.material.uniforms,last=this.last;
    const jump=!last.valid||last.position.distanceTo(camera.position)>4||last.quaternion.angleTo(camera.quaternion)>.6;
    c.keep.value=keep;
    c.fogDensity.value=fog?.density??0;
    if(fog)c.fogColor.value.copy(fog.color);
    c.blur.value=motion&&!jump?Math.min(1.2,Math.max(.2,1/100/Math.max(dt,1e-3))):0;
    this.viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.composite.run(null);
    r.setRenderTarget(null);
    this.previous.copy(this.viewProjection);
    last.position.copy(camera.position);last.quaternion.copy(camera.quaternion);last.valid=true;
  }
  dispose() {
    this.hdr.depthTexture.dispose();this.hdr.dispose();
    for(const t of this.fx)t.dispose();
    this.effects.dispose();this.blur.dispose();this.composite.dispose();
  }
}
