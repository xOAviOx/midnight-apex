import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Garage } from '../ui/Garage';
import { buildCar, type CarVisual } from '../car/CarModel';

const vs = `varying vec2 vUv;
 void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
const noise = `
 float hash(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
 float valueNoise(vec2 uv){
  vec2 b=floor(uv),t=fract(uv);t=t*t*(3.-2.*t);
  return mix(mix(hash(b),hash(b+vec2(1,0)),t.x),mix(hash(b+vec2(0,1)),hash(b+1.),t.x),t.y);
 }
`;
// Cylindrical wall in the service bay. The shutter slats, light coves and
// pillars share the same light falloff as the polished concrete below.
const walls = `varying vec2 vUv;
 ${noise}
 void main(){
 vec2 p=vUv*vec2(10.,7.);
 float y=p.y;
 float x=abs(fract(p.x)-.5)*2.;
 float slot=abs(x-.85);
 float rib=abs(fract(y*9.)-.5);
 float panels=smoothstep(.76,.77,x);
 float lit=.085+.29*pow(1.-x,2.)+.24*exp(-slot*16.);
 float surface=.41+.38*smoothstep(.03,.26,rib)+.21*smoothstep(.42,.45,rib);
 float wall=mix(surface, .3+.22*smoothstep(.8,.81,x)-.4*smoothstep(.935,.946,x),panels);
 wall*=.7+.18*valueNoise(p*vec2(19.,5.))+.12*hash(floor(p*350.));
 float h=exp(-abs(y-2.8)*1.45);
 vec3 c=vec3(.64,.75,.91)*wall*lit*(.18+h);
 c+=vec3(.61,.76,1.)*(1.-panels)*(exp(-abs(y-3.08)*7.)*.45+smoothstep(3.01,3.03,y)*(1.-smoothstep(3.068,3.085,y))*4.);
 c*=1.-smoothstep(3.3,4.8,y);
 float strip=(1.-smoothstep(.011,.017,slot))*smoothstep(.22,.24,y)*(1.-smoothstep(3.18,3.21,y));
 c+=vec3(.77,.86,1.)*(strip*3.+.12*exp(-slot*34.)*exp(-abs(y-1.5)));
 c*=.4+.6*smoothstep(.025,.12,y);

 gl_FragColor=vec4(c,1.);
 }`;
const slab = `varying vec2 vUv;uniform sampler2D reflection;uniform vec2 resolution;
 ${noise}
 void main(){
 vec2 p=(vUv-.5)*32.;
 vec2 q=abs(p);
 float d=length(p);
 vec2 edge=abs(fract((p+.3)/2.45)-.5);
 float seams=1.-.55*(1.-smoothstep(.0002,.0015,min(edge.x,edge.y)));
 float n=valueNoise(p*1.3)*.12+valueNoise(p*11.)*.09+hash(floor(p*420.))*.125;
 float lighting=.07+.32*exp(-.1*d*d)+.04*cos(p.x*1.8);
 vec3 c=vec3(.67,.76,.86)*lighting*(.335+n)*seams;
 vec2 uv=gl_FragCoord.xy/resolution;
 vec4 car=textureLod(reflection,uv+vec2(0.,.017*(n-.17)),3.25);
 c=mix(c,car.rgb*.23,car.a*.62);
 vec2 under=max(q-vec2(.75,1.93),vec2(0.));
 float tire=length((q-vec2(.87,1.34))*vec2(1.2,1.6));
 c*=1.-.96*exp(-dot(under,under)*5.);
 c*=1.-.97*exp(-tire*tire*28.);
 gl_FragColor=vec4(c,1.);
 }`;

function lightTent(renderer: T.WebGLRenderer) {
  const room = new T.Scene();
  room.background = new T.Color(0.071, 0.083, 0.1);
  const geo = new T.BoxGeometry(),
    materials: T.Material[] = [];
  const panel = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    power: number,
    warm = false,
  ) => {
    const mat = new T.MeshBasicMaterial({
      color: new T.Color(warm ? 1 : 0.84, warm ? 0.94 : 0.92, warm ? 0.86 : 1).multiplyScalar(power),
    });
    materials.push(mat);
    const box = new T.Mesh(geo, mat);
    box.position.set(x, y, z);
    box.scale.set(w, h, d);
    room.add(box);
  };
  panel(0, -1, 0, 22, 0.1, 22, 0.086);
  for (const sign of [-1, 1]) {
    panel(sign * 2.6, 4, 0, 1.4, 0.05, 11, 3.5);
    panel(sign * 1.51, 4, 0, 0.15, 0.05, 11, 7);
    panel(sign * 5, 2.55, 0, 0.1, 0.71, 12, 3);
    panel(sign * 5, 0.4, 0, 0.1, 0.26, 12, 0.48);
    panel(0, 3, sign * 6, 9, 0.76, 0.1, 2.3, true);
    panel(0, 5.1, sign * 3.22, 11, 0.05, 0.62, 2.3);
    panel(0, 0.8, sign * 6, 9, 0.17, 0.1, 2);
    for (const z of [-4, 3]) panel(sign * 5, 1.3, z, 0.1, 2.7, 0.6, 4.2, true);
  }
  const gen = new T.PMREMGenerator(renderer);
  const env = gen.fromScene(room, 0.024, 0.1, 30, { size: 256, position: new T.Vector3(0, 0.8, 0) });
  gen.dispose();
  geo.dispose();
  materials.forEach((m) => m.dispose());
  return env;
}

export class Studio {
  private scene = new T.Scene();
  private camera = new T.PerspectiveCamera(32, 1, 0.05, 45);
  private bay = new T.Group();
  private floor = new T.Mesh(
    new T.PlaneGeometry(32, 32),
    new T.ShaderMaterial({
      vertexShader: vs,
      fragmentShader: slab,
      uniforms: { reflection: { value: null }, resolution: { value: new T.Vector2() } },
    }),
  );
  private wall = new T.Mesh(
    new T.CylinderGeometry(10, 10, 7, 96, 1, true),
    new T.ShaderMaterial({ vertexShader: vs, fragmentShader: walls, side: T.BackSide }),
  );
  private image = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: 4 });
  private mirror = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  });
  private present = new FullScreenQuad(
    new T.ShaderMaterial({
      uniforms: { image: { value: this.image.texture } },
      vertexShader: vs,
      fragmentShader: `varying vec2 vUv;uniform sampler2D image;
  void main(){
    gl_FragColor=vec4(texture2D(image,vUv).rgb,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
    }),
  );
  private env: T.WebGLRenderTarget;
  private car?: CarVisual;
  private revision = -1;
  private yaw = 0;
  private pitch = 0;
  constructor(private renderer: T.WebGLRenderer) {
    this.env = lightTent(renderer);
    this.scene.environment = this.env.texture;
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.material.uniforms.reflection.value = this.mirror.texture;
    this.wall.position.y = 3.5;
    this.bay.add(this.floor, this.wall);
    const softbox = new T.DirectionalLight(0xfff5ed, 1.46);
    softbox.position.set(4, 7, 3);
    this.scene.add(this.bay, softbox, new T.HemisphereLight(0xdce9ff, 0x6b6a6e, 0.83));
  }
  render(ui: Garage, dt: number, rev: number) {
    if (this.revision !== ui.revision) {
      if (this.car) {
        this.scene.remove(this.car.group);
        this.car.dispose();
      } else {
        this.yaw = ui.yaw;
        this.pitch = ui.pitch;
      }
      this.car = buildCar(ui.spec, { player: true, look: ui.look });
      this.car.group.getObjectByName('underbody')!.visible = false;
      this.car.group.traverse((o) => {
        if (o instanceof T.Sprite) o.visible = false;
      });
      this.scene.add(this.car.group);
      this.revision = ui.revision;
    }
    const r = this.renderer,
      cam = this.camera,
      car = this.car!.group;
    const { x: w, y: h } = r.getDrawingBufferSize(this.floor.material.uniforms.resolution.value);
    this.image.setSize(w, h);
    this.mirror.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    const diff = ui.yaw - this.yaw;
    const follow = 1 - Math.exp(-15 * dt);
    this.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * follow;
    this.pitch += (ui.pitch - this.pitch) * follow;
    const aspect = w / h,
      portrait = aspect < 1;
    const distance = 8.7;
    const width =
      Math.max(portrait ? 6.4 : 7.8, aspect * (window.innerHeight <= 560 ? 5.12 : 4.36)) / ui.zoom;
    cam.fov = (360 / Math.PI) * Math.atan(width / (distance * aspect * 2));
    cam.setViewOffset(
      w,
      h,
      0,
      h *
        (portrait ? (window.innerHeight <= 710 ? 0.187 : 0.128) : window.innerHeight <= 560 ? 0.115 : 0.072),
      w,
      h,
    );
    const y = 0.72;
    cam.position.set(
      Math.sin(this.yaw) * distance,
      y + distance * Math.tan(this.pitch),
      Math.cos(this.yaw) * distance,
    );
    cam.lookAt(0, y, 0);
    car.rotation.z = rev * 0.002 * Math.sin(performance.now() * 0.09);
    const clear = r.getClearColor(new T.Color()),
      alpha = r.getClearAlpha(),
      auto = r.autoClear;
    r.info.reset();
    r.autoClear = true;
    r.setClearColor(0, 0);
    this.bay.visible = false;
    car.scale.y = -1;
    r.setRenderTarget(this.mirror);
    r.render(this.scene, cam);
    car.scale.y = 1;
    this.bay.visible = true;
    r.setRenderTarget(this.image);
    r.render(this.scene, cam);
    r.setRenderTarget(null);
    this.present.render(r);
    r.setClearColor(clear, alpha);
    r.autoClear = auto;
  }
  dispose() {
    this.env.dispose();
    this.car?.dispose();
    this.image.dispose();
    this.mirror.dispose();
    this.present.material.dispose();
    this.present.dispose();
    for (const obj of [this.wall, this.floor]) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
  }
}
