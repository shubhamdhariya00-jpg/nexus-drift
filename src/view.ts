import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { at, circuit, circuitId, count, finishLine, gridStart, halfWidth, length, sprint, stations } from './track';
import { addLandscape, asphaltTexture, headlightTexture } from './scenery';
import { createCar } from './car-model';
import { ChaseCamera } from './chase-camera';
import type { Rival } from './opponents';
import type { Vehicle } from './vehicle';

const cyan = 0x9dffce;
const pink = 0xff3c87;
const paint = (color: number, roughness = 0.65, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });
const glow = (color: number) => new T.MeshBasicMaterial({ color });
const cast = (g: T.BufferGeometry, m: T.Material, root: T.Object3D, x = 0, y = 0, z = 0) => {
  const mesh = new T.Mesh(g, m);
  mesh.position.set(x, y, z);
  root.add(mesh);
  return mesh;
};
const box = (root: T.Object3D, m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) =>
  cast(new T.BoxGeometry(w, h, d), m, root, x, y, z);

function batchScenery(scenery: T.Group) {
  scenery.updateMatrixWorld(true);
  const batches = new Map<string, T.Mesh[]>();
  scenery.traverse(node => {
    if (!(node instanceof T.Mesh) || node instanceof T.InstancedMesh || Array.isArray(node.material)) return;
    const x = node.matrixWorld.elements[12];
    const z = node.matrixWorld.elements[14];
    const tile = sprint ? `${Math.floor(x / 145)},${Math.floor(z / 145)}` : '';
    const key = node.material.uuid + tile;
    const batch = batches.get(key) ?? [];
    batch.push(node);
    batches.set(key, batch);
  });
  for (const meshes of batches.values()) {
    if (meshes.length < 2) continue;
    const geometries = meshes.map(mesh => mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
    const merged = mergeGeometries(geometries);
    for (const geometry of geometries) geometry.dispose();
    if (!merged) continue;
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    cast(merged, meshes[0].material as T.Material, scenery);
  }
}

function strip(scene: T.Scene, material: T.Material, inner: number, outer: number, y: number) {
  const positions: number[] = [];
  const indices: number[] = [];
  const uv: number[] = [];
  for (let i = 0; i <= count; i++) {
    const { p, n } = stations[sprint ? i : i % count];
    for (const edge of [inner, outer]) {
      const x = p.x + n.x * edge;
      const z = p.z + n.z * edge;
      positions.push(x, y, z);
      uv.push(x / 5, z / 5);
    }
    if (i < count) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  material.side = T.DoubleSide;
  return cast(geometry, material, scene);
}

function billboard(label: string, sub: string, accent: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#121826';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 5;
  ctx.strokeRect(5, 5, 502, 118);
  ctx.fillStyle = accent;
  ctx.font = 'italic 900 57px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(label, 256, 73, 470);
  ctx.font = '700 17px monospace';
  ctx.fillText(sub, 256, 105, 470);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshBasicMaterial({ map, side: T.DoubleSide });
}

export class View {
  scene = new T.Scene();
  camera = new T.PerspectiveCamera(61, 1, .1, 620);
  renderer: T.WebGLRenderer;
  readonly preferGpuCamera: boolean;
  car = createCar(this.scene);
  quality = true;
  private chase = new ChaseCamera();
  private position = new T.Vector3();
  private forward = new T.Vector3();
  private right = new T.Vector3();
  private wheel = 0;
  private effectTick = 0;
  private skidIndex = 0;
  private smokeIndex = 0;
  private skids: T.InstancedMesh;
  private skidPose = new T.Object3D();
  private smoke: { sprite: T.Sprite; age: number }[] = [];
  private rivalCars: ReturnType<typeof createCar>[] = [];
  private skyLayer: T.Mesh;
  private headlight: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  private environment: T.WebGLRenderTarget;
  private webcamBudget = false;
  private roadMaterial: T.MeshStandardMaterial;
  private roadTexture: T.Texture;
  private renderScale = 1;
  private averageFrame = 1 / 60;
  private resizeCooldown = 1.5;
  private sun: T.DirectionalLight;
  private sunOffset: T.Vector3;
  private shadowTick = 0;
  private onResize = () => this.resize();

  constructor(host: HTMLElement) {
    this.renderer = new T.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    const gl = this.renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const chip = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : '';
    this.preferGpuCamera = chip.length > 0 && !/swiftshader|llvmpipe|softpipe|basic render|software|warp/i.test(chip);
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    host.prepend(this.renderer.domElement);
    const room = new RoomEnvironment();
    const pmrem = new T.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(room, .035);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = .83;
    room.dispose();
    pmrem.dispose();
    const fill = new T.HemisphereLight(circuit.ambient, circuit.ground, circuitId === 'afterdark' ? 1.58 : 1.89);
    this.scene.add(fill);
    this.sun = new T.DirectionalLight(circuit.key, circuitId === 'afterdark' ? 2.5 : 3.46);
    this.sunOffset = new T.Vector3(circuitId === 'afterdark' ? -16 : 19, circuitId === 'breakwater' ? 13 : 29, -21);
    this.sun.position.copy(this.sunOffset);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(768, 768);
    const shadowCamera = this.sun.shadow.camera;
    shadowCamera.left = shadowCamera.bottom = -19;
    shadowCamera.right = shadowCamera.top = 19;
    shadowCamera.near = 1;
    shadowCamera.far = 76;
    shadowCamera.updateProjectionMatrix();
    this.sun.shadow.normalBias = .024;
    this.sun.shadow.bias = -.00016;
    this.sun.shadow.intensity = circuitId === 'afterdark' ? .37 : .72;
    this.scene.add(this.sun, this.sun.target);
    const rim = new T.DirectionalLight(circuitId === 'afterdark' ? 0xff66a1 : 0xdce8ff, .88);
    rim.position.set(40, 20, 30);
    this.scene.add(rim);

    this.scene.fog = new T.FogExp2(circuit.fog, circuit.density);
    const sky = new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false,
      uniforms: {
        horizon: { value: new T.Vector3(...circuit.mist as [number, number, number]) },
        zenith: { value: new T.Vector3(...circuit.zenith as [number, number, number]) },
        sunlight: { value: new T.Vector3(...circuit.sun as [number, number, number]) },
        nighttime: { value: circuitId === 'afterdark' ? 1 : 0 },
        elevation: { value: circuitId === 'quarry' ? .53 : .20 },
      },
      vertexShader: 'varying vec3 direction; void main(){direction=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 direction; uniform vec3 horizon,zenith,sunlight; uniform float nighttime,elevation;
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        void main(){
          vec3 d=normalize(direction);
          vec3 c=mix(horizon,zenith,smoothstep(-.08,.67,d.y));
          vec3 moon=normalize(vec3(.31,elevation,-.95));
          float r=distance(d,moon);
          c+=sunlight*.30*exp(-r*6.);
          c+=sunlight*(1.-smoothstep(.063,.067,r))*mix(1.,.52+.48*smoothstep(.0,.04,mod(d.y,.016)),nighttime);
          vec2 grid=vec2(atan(d.x,-d.z),d.y)*280.;
          float point=hash(floor(grid));
          c+=nighttime*vec3(.42,.55,.72)*step(.984,point)*(1.-smoothstep(.03,.20,length(fract(grid)-.5)))*smoothstep(.08,.24,d.y);
          gl_FragColor=vec4(c,1.);
        }`,
    });
    this.skyLayer = cast(new T.SphereGeometry(440, 40, 20), sky, this.scene);

    const coast = circuitId === 'breakwater';
    const ground = sprint
      ? cast(new T.PlaneGeometry(4200, coast ? 1040 : 1800), paint(circuit.ground), this.scene, 1000, -.09, coast ? 253 : 0)
      : cast(new T.PlaneGeometry(coast ? 1130 : 1400, 1400), paint(circuit.ground), this.scene, coast ? -256 : 0, -.09);
    ground.rotation.x = -Math.PI / 2;
    strip(this.scene, paint(circuit.shoulder), -halfWidth - .85, halfWidth + .85, -.005);
    this.roadMaterial = paint(circuit.surface, .87);
    this.roadTexture = asphaltTexture();
    this.roadMaterial.map = this.roadTexture;
    this.roadMaterial.bumpMap = this.roadTexture;
    this.roadMaterial.bumpScale = .019;
    strip(this.scene, this.roadMaterial, -halfWidth + .43, halfWidth - .43, .01).receiveShadow = true;
    const stripe = glow(0x888097);
    const edge = paint(0x8c718a);
    const scenery = new T.Group();
    this.scene.add(scenery);
    for (const side of [-1, 1]) {
      strip(this.scene, stripe, side * (halfWidth - 1.35) - .065, side * (halfWidth - 1.35) + .065, .024);
      strip(this.scene, edge, side * (halfWidth - .29) - .35, side * (halfWidth - .29) + .35, .23);
      strip(this.scene, paint(0x534854), side * halfWidth - .28, side * halfWidth + .28, .56);
      strip(this.scene, glow(circuit.edge[side < 0 ? 0 : 1]), side * halfWidth - .045, side * halfWidth + .045, .574);
    }
    const barrier = paint(0x474159);
    const pale = paint(0xb1aac2);
    const dark = paint(0x323342);
    const lampMetal = paint(0x62626e, .55, .42);
    const lampGlass = glow(0xffd5a3);
    for (let i = 0; i < count; i += 4) {
      const { p, n, t } = stations[i];
      const rot = Math.atan2(-t.x, -t.z);
      box(scenery, pale, p.x, .026, p.z, .1, .025, 2.7).rotation.y = rot;
      for (const side of [-1, 1]) {
        const offset = side * halfWidth;
        const rail = box(scenery, barrier, p.x + n.x * offset, .25, p.z + n.z * offset, .48, .52, .54);
        rail.rotation.y = rot;
        const curb = box(scenery, i % 3 === 0 ? pale : dark, p.x + n.x * (offset - side * .83), .045,
          p.z + n.z * (offset - side * .83), .52, .09, 3.7);
        curb.rotation.y = rot;
      }
      if (i % 24 === 12 && circuitId !== 'quarry') {
        const side = i % 48 === 12 ? 1 : -1;
        const pole = new T.Group();
        pole.position.copy(p).addScaledVector(n, side * (halfWidth + 2.1));
        pole.rotation.y = rot;
        scenery.add(pole);
        box(pole, lampMetal, 0, 3.4, 0, .13, 6.8, .13);
        box(pole, lampMetal, side * -1.1, 6.72, 0, 2.23, .11, .12);
        box(pole, lampGlass, side * -2.03, 6.66, 0, .61, .085, .27);
      }
    }
    const start = at(gridStart());
    const gate = new T.Group();
    gate.position.copy(start.p);
    gate.rotation.y = Math.atan2(-start.t.x, -start.t.z);
    this.scene.add(gate);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 22; i++) {
      box(gate, (j + i) % 2 ? dark : pale, (i - 10.5) * .81, .041, j * .54, .81, .03, .54);
    }
    const metal = paint(0x39384e);
    for (const side of [-1, 1]) {
      box(gate, metal, side * 10.4, 3, -12, .47, 6, .6);
      box(gate, glow(side < 0 ? pink : cyan), side * 10.35, 3, -11.67, .085, 5.8, .025);
    }
    box(gate, metal, 0, 6.07, -12, 21.1, .33, .45);
    cast(new T.PlaneGeometry(7.5, 1.875), billboard(circuit.name.toUpperCase(), 'START / FINISH', '#acffd6'), gate, 0, 6.03, -11.72);
    if (sprint) {
      const frame = at(finishLine());
      const finish = new T.Group();
      finish.position.copy(frame.p);
      finish.rotation.y = Math.atan2(-frame.t.x, -frame.t.z);
      this.scene.add(finish);
      for (let i = 0; i < 23; i++) {
        for (let row = 0; row < 2; row++) box(finish, (i + row) % 2 ? dark : pale, (i - 11) * .79, .041, row * .53, .79, .03, .53);
      }
      for (const side of [-1, 1]) {
        box(finish, metal, side * (halfWidth + .35), 3, 0, .56, 6, .67);
        box(finish, glow(circuit.edge[side < 0 ? 0 : 1]), side * (halfWidth + .35), 3, .36, .15, 5.65, .03);
      }
      box(finish, metal, 0, 6, 0, halfWidth * 2 + 1, .28, .55);
      cast(new T.PlaneGeometry(6.7, 1.675), billboard('FINISH', circuit.name.toUpperCase(), '#dafff0'), finish, 0, 6, .3);
    }

    const tunnelDark = paint(0x2b293c);
    const tunnelLights = [glow(pink), glow(cyan)];
    const tunnelEnd = circuitId === 'breakwater' ? .32 : .41;
    for (let s = length * .31; s < length * tunnelEnd; s += 3.2) {
      const { p, t } = at(s);
      const bay = new T.Group();
      bay.position.copy(p);
      bay.rotation.y = Math.atan2(-t.x, -t.z);
      scenery.add(bay);
      box(bay, tunnelDark, 0, 5.4, 0, 21.6, .34, 3.6);
      for (const side of [-1, 1]) {
        box(bay, tunnelDark, side * 10.5, 2.6, 0, .5, 5.4, 3.65);
        if (Math.round(s / 3.2) % 2) box(bay, tunnelLights[side < 0 ? 0 : 1], side * 9.93, 4.55, 0, .08, .14, 2.8);
      }
    }
    const chevrons = [
      billboard('‹ ‹ ‹', 'BRAKE', '#ff679d'),
      billboard('› › ›', 'BRAKE', '#acffd6'),
    ];
    for (let i = 15; i < count - 15; i += 9) {
      const { p, t, n } = stations[i];
      const next = stations[i + 9].t.dot(n);
      if (Math.abs(next) < .17) continue;
      const side = Math.sign(next);
      const sign = cast(new T.PlaneGeometry(3.6, .9), chevrons[side > 0 ? 1 : 0], scenery,
        p.x - n.x * side * 10.6, 1.54, p.z - n.z * side * 10.6);
      sign.rotation.y = Math.atan2(-t.x, -t.z);
    }

    const tower = [paint(0x1a1729), paint(0x201d31), paint(0x292138)];
    const windows = [glow(0x503b65), glow(0x80505f), glow(0x3e5b70)];
    let seed = 19;
    const random = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; circuitId === 'afterdark' && i < (sprint ? 292 : 153); i++) {
      const x = sprint ? random() * 1930 - 160 : (random() - .5) * 650 + 35;
      const z = sprint ? random() * 620 - 320 : (random() - .5) * 630 - 38;
      const w = 4 + random() * 9;
      const h = 6 + random() ** 2 * 53;
      const d = 5 + random() * 10;
      if (stations.some(({ p }) => (p.x - x) ** 2 + (p.z - z) ** 2 < (19 + Math.hypot(w, d) * .5) ** 2)) continue;
      box(scenery, tower[i % 3], x, h / 2, z, w, h, d);
      if (h > 24) {
        box(scenery, tower[(i + 1) % 3], x - w * .11, h + 1.8, z, w * .7, 3.6, d * .65);
        box(scenery, windows[(i + 1) % 3], x, h * .68, z + d / 2 + .03, .12, h * .54, .045);
      }
      for (let y = 3; y < h - 1; y += 3.6) {
        box(scenery, windows[i % 3], x - w * .32, y, z + d / 2 + .02, .32, .35, .03);
        if (i % 2) box(scenery, windows[(i + 1) % 3], x + w * .25, y, z + d / 2 + .02, .65, .35, .03);
      }
    }

    addLandscape(scenery);
    batchScenery(scenery);

    const beams = new T.PlaneGeometry(9.3, 20);
    beams.rotateX(-Math.PI / 2);
    this.headlight = new T.Mesh(beams, new T.MeshBasicMaterial({
      map: headlightTexture(), transparent: true, depthWrite: false, opacity: .31,
      blending: T.AdditiveBlending,
    }));
    this.scene.add(this.headlight);
    const smokeMap = document.createElement('canvas');
    smokeMap.width = smokeMap.height = 64;
    const context = smokeMap.getContext('2d')!;
    const fade = context.createRadialGradient(32, 32, 1, 32, 32, 32);
    fade.addColorStop(0, 'rgba(240,220,255,.72)');
    fade.addColorStop(1, 'rgba(240,220,255,0)');
    context.fillStyle = fade;
    context.fillRect(0, 0, 64, 64);
    const texture = new T.CanvasTexture(smokeMap);
    const skidMaterial = new T.MeshBasicMaterial({ color: 0x11121c, transparent: true, opacity: .66 });
    const skidGeometry = new T.PlaneGeometry(.18, .94);
    skidGeometry.rotateX(-Math.PI / 2);
    this.skids = new T.InstancedMesh(skidGeometry, skidMaterial, 260);
    this.skids.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.skids.count = 0;
    this.skids.frustumCulled = false;
    this.scene.add(this.skids);
    for (let i = 0; i < 58; i++) {
      const sprite = new T.Sprite(new T.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
      sprite.visible = false;
      this.scene.add(sprite);
      this.smoke.push({ sprite, age: 2 });
    }
    window.addEventListener('resize', this.onResize);
    this.resize();
  }

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.far = this.webcamBudget ? 335 : 620;
    this.skyLayer.scale.setScalar(this.webcamBudget ? .63 : 1);
    this.camera.updateProjectionMatrix();
    const fullEffects = this.quality && !this.webcamBudget;
    this.scene.environment = fullEffects ? this.environment.texture : null;
    const bump = fullEffects ? this.roadTexture : null;
    if (bump !== this.roadMaterial.bumpMap) {
      this.roadMaterial.bumpMap = bump;
      this.roadMaterial.needsUpdate = true;
    }
    this.renderer.shadowMap.enabled = fullEffects && this.renderScale >= .82;
    this.renderer.shadowMap.needsUpdate = true;
    const targetPixels = this.webcamBudget ? 850_000 : this.quality ? 2_600_000 : 1_200_000;
    const maxRatio = this.webcamBudget ? .83 : this.quality ? 1.45 : .88;
    const ratio = Math.min(devicePixelRatio, maxRatio, Math.sqrt(targetPixels / (width * height)));
    this.renderer.setPixelRatio(ratio * this.renderScale);
    this.renderer.setSize(width, height);
  }

  setWebcamBudget(active: boolean) {
    if (this.webcamBudget === active) return;
    this.webcamBudget = active;
    this.renderScale = 1;
    this.averageFrame = 1 / 60;
    this.resizeCooldown = .75;
    this.resize();
  }

  freeFrameBudget(dt: number, active: boolean) {
    if (!active || dt <= 0 || document.hidden) return;
    if (this.webcamBudget && dt >= .12 && this.renderScale > .49) {
      this.renderScale = .49;
      this.averageFrame = Math.min(dt, .2);
      this.resizeCooldown = 2;
      this.resize();
      return;
    }
    this.averageFrame += (Math.min(dt, .20) - this.averageFrame) * .08;
    this.resizeCooldown -= dt;
    if (this.resizeCooldown > 0) return;
    const next = this.averageFrame > 1 / 48 ? Math.max(this.webcamBudget ? .42 : .65, this.renderScale * .84)
      : this.averageFrame < 1 / 59 ? Math.min(1, this.renderScale + .055) : this.renderScale;
    if (next !== this.renderScale) {
      this.renderScale = next;
      this.resize();
    }
    this.resizeCooldown = next < 1 && this.averageFrame > 1 / 48 ? 1.15 : 2.7;
  }

  reset() {
    this.chase.reset();
    this.skids.count = 0;
    this.skidIndex = 0;
    for (const particle of this.smoke) {
      particle.age = 2;
      particle.sprite.visible = false;
    }
  }

  setRivals(rivals: Rival[]) {
    for (const model of this.rivalCars) {
      this.release(model.shell);
      this.release(model.shadow);
    }
    this.rivalCars = rivals.map(rival => createCar(this.scene, rival.driver.color));
  }

  private release(root: T.Object3D) {
    const materials = new Set<T.Material>();
    root.traverse(node => {
      if (node instanceof T.Mesh) node.geometry.dispose();
      if (node instanceof T.Mesh || node instanceof T.Sprite) {
        const list = Array.isArray(node.material) ? node.material : [node.material];
        list.forEach(material => materials.add(material));
      }
    });
    const maps = new Set<T.Texture>();
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof T.Texture) maps.add(value);
      material.dispose();
    }
    maps.forEach(map => map.dispose());
    root.removeFromParent();
  }

  dispose() {
    window.removeEventListener('resize', this.onResize);
    this.release(this.scene);
    this.environment.dispose();
    this.sun.shadow.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  render(vehicle: Vehicle, dt: number, cinematic: boolean, driving: boolean, braking: boolean, rivals: Rival[], alpha: number) {
    const position = this.position.lerpVectors(vehicle.previousPosition, vehicle.position, alpha);
    const yaw = T.MathUtils.lerp(vehicle.previousYaw, vehicle.yaw, alpha);
    const forward = this.forward.set(Math.sin(yaw), 0, -Math.cos(yaw));
    const right = this.right.set(-forward.z, 0, forward.x);
    const { shell, wheels, brake, shadow } = this.car;
    shell.position.copy(position);
    shell.rotation.y = -yaw;
    shadow.position.copy(position).setY(.035);
    shadow.rotation.z = yaw;
    brake.color.setHex(braking ? 0xff2946 : 0xba2638);
    if (driving) this.wheel += vehicle.velocity.dot(forward) * dt / .41;
    for (const wheel of wheels) {
      wheel.rotation.x = -this.wheel;
      wheel.rotation.y = wheel.position.z < 0 ? -vehicle.yawRate * .24 : 0;
    }
    this.headlight.visible = this.quality && circuitId === 'afterdark' && (!this.webcamBudget || this.renderScale > .8);
    this.headlight.position.copy(position).addScaledVector(forward, 11).setY(.038);
    this.headlight.rotation.y = -yaw;
    for (let i = 0; i < rivals.length; i++) {
      const opponent = rivals[i].car;
      const model = this.rivalCars[i];
      model.shell.position.lerpVectors(opponent.previousPosition, opponent.position, alpha);
      model.shell.rotation.y = -T.MathUtils.lerp(opponent.previousYaw, opponent.yaw, alpha);
      model.shadow.position.copy(model.shell.position).setY(.035);
      model.shadow.rotation.z = -model.shell.rotation.y;
      model.brake.color.setHex(opponent.impact > 2 || Math.abs(opponent.slip) > .26 ? 0xff2946 : 0xba2638);
      const close = model.shell.position.distanceToSquared(position) < 25 ** 2;
      for (const caster of model.casters) caster.castShadow = close;
      for (const wheel of model.wheels) {
        if (driving) wheel.rotation.x -= opponent.speed * dt / .41;
        wheel.rotation.y = wheel.position.z < 0 ? -opponent.yawRate * .24 : 0;
      }
    }
    this.chase.update(this.camera, vehicle, position, yaw, dt, cinematic);
    this.shadowTick += dt;
    if (this.renderer.shadowMap.enabled && this.shadowTick >= 1 / 30) {
      this.shadowTick %= 1 / 30;
      this.sun.target.position.copy(position);
      this.sun.position.copy(position).add(this.sunOffset);
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.skyLayer.position.copy(this.camera.position);

    this.effectTick += dt;
    if (driving && this.effectTick > .046 && vehicle.speed > 9 && Math.abs(vehicle.slip) > .21) {
      this.effectTick = 0;
      for (const side of [-1, 1]) {
        const patch = vehicle.position.clone().addScaledVector(forward, -1.45).addScaledVector(right, side);
        const slot = this.skidIndex++ % this.skids.instanceMatrix.count;
        this.skidPose.position.copy(patch).setY(.043);
        this.skidPose.rotation.y = -yaw + vehicle.slip;
        this.skidPose.updateMatrix();
        this.skids.setMatrixAt(slot, this.skidPose.matrix);
        this.skids.count = Math.max(this.skids.count, slot + 1);
        if (this.quality && !this.webcamBudget && this.renderScale > .71) {
          const particle = this.smoke[this.smokeIndex++ % this.smoke.length];
          particle.age = 0;
          particle.sprite.position.copy(patch).setY(.36);
        }
      }
      this.skids.instanceMatrix.needsUpdate = true;
    }
    for (const { sprite, age } of this.smoke) {
      sprite.visible = this.quality && !this.webcamBudget && age < .88;
      if (!sprite.visible) continue;
      sprite.position.y += dt * .8;
      sprite.scale.setScalar(.85 + age * 2.2);
      sprite.material.opacity = .52 * (1 - age / .88);
    }
    for (const particle of this.smoke) particle.age += dt;
    this.renderer.render(this.scene, this.camera);
  }
}
