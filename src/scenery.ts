import * as T from 'three';
import { circuitId, halfWidth, sprint, stations } from './track';

function randomSource(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function asphaltTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  const random = randomSource(122);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const grit = 177 + random() * 67;
    pixels.data.set([grit, grit, grit, 255], index);
  }
  ctx.putImageData(pixels, 0, 0);
  ctx.strokeStyle = '#25273342';
  ctx.lineWidth = 1;
  for (let i = 0; i < 45; i++) {
    const x = random() * 384;
    const y = random() * 384;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + random() * 11, y + 3);
    ctx.lineTo(x + random() * 16, y + 12);
    ctx.stroke();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function headlightTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const fade = ctx.createRadialGradient(80, 169, 0, 80, 169, 84);
  fade.addColorStop(0, 'rgba(224,225,236,.85)');
  fade.addColorStop(.5, 'rgba(180,194,213,.22)');
  fade.addColorStop(1, 'rgba(180,194,213,0)');
  ctx.save();
  ctx.translate(80, 169);
  ctx.scale(.72, 1.42);
  ctx.translate(-80, -169);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 18, 160, 230);
  ctx.restore();
  return new T.CanvasTexture(canvas);
}

export function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const fade = ctx.createRadialGradient(48, 48, 22, 48, 48, 47);
  fade.addColorStop(0, 'rgba(255,255,255,0.92)');
  fade.addColorStop(.55, 'rgba(255,255,255,0.7)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 96, 96);
  return new T.CanvasTexture(canvas);
}

function addBlock(scene: T.Object3D, color: number, width: number, height: number, depth: number, position: T.Vector3) {
  const mesh = new T.Mesh(new T.BoxGeometry(width, height, depth), new T.MeshStandardMaterial({ color }));
  mesh.position.copy(position);
  scene.add(mesh);
}

export function addLandscape(scenery: T.Object3D) {
  if (circuitId === 'afterdark') return;
  const coast = circuitId === 'breakwater';
  const random = randomSource(coast ? 49 : 82);
  const rocks = new T.InstancedMesh(new T.DodecahedronGeometry(1, 0), new T.MeshStandardMaterial({ roughness: .97 }), 155);
  const stamp = new T.Object3D();
  const color = new T.Color();
  let count = 0;
  for (let i = 0; i < 400 && count < 155; i++) {
    const x = random() * (sprint ? (coast ? 2050 : 2380) : 580) - 140;
    const z = random() * (sprint ? 680 : 600) - (sprint ? 390 : 295);
    if (coast && (sprint ? z < -265 : x > 309)) continue;
    const nearby = stations.some(({ p }) => (p.x - x) ** 2 + (p.z - z) ** 2 < (halfWidth + 17) ** 2);
    if (nearby) continue;
    const height = coast ? 2 + random() ** 2 * 16 : 4 + random() ** 2 * 34;
    const width = height * (.67 + random() * .9);
    const isLarge = stations.some(({ p }) => (p.x - x) ** 2 + (p.z - z) ** 2 < (width + halfWidth + 9) ** 2);
    if (isLarge) continue;
    stamp.position.set(x, height * .37 - .25, z);
    stamp.rotation.y = random() * Math.PI;
    stamp.scale.set(width, height, width * (.48 + random() * .65));
    stamp.updateMatrix();
    rocks.setMatrixAt(count, stamp.matrix);
    rocks.setColorAt(count++, color.setHex(coast ? 0x4c524f : 0xb37349).multiplyScalar(.6 + random() * .44));
  }
  rocks.count = count;
  scenery.add(rocks);

  if (coast) {
    const water = new T.Mesh(new T.PlaneGeometry(sprint ? 3700 : 850, 1250, 64, 54), new T.MeshPhongMaterial({
      color: 0x325c70, specular: 0xe0bd9d, shininess: 48,
    }));
    const vertices = water.geometry.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      vertices.setZ(i, .15 * Math.sin(vertices.getX(i) * .09 + vertices.getY(i) * .16));
    }
    water.geometry.computeVertexNormals();
    water.rotation.x = -Math.PI / 2;
    water.position.set(sprint ? 1000 : 733, -.71, sprint ? -891 : 0);
    scenery.add(water);
    const shoreline = new T.Mesh(new T.PlaneGeometry(sprint ? 3500 : 10, sprint ? 11 : 1100), new T.MeshStandardMaterial({ color: 0x9c8f74 }));
    shoreline.rotation.x = -Math.PI / 2;
    shoreline.position.set(sprint ? 1000 : 304, -.04, sprint ? -263 : 0);
    scenery.add(shoreline);
    const lighthouse = new T.Group();
    lighthouse.position.set(sprint ? 1040 : 303, 0, sprint ? -248 : -101);
    const stone = new T.Mesh(new T.CylinderGeometry(2.3, 3.6, 25, 18), new T.MeshStandardMaterial({ color: 0xd0beb1 }));
    stone.position.y = 12.5;
    lighthouse.add(stone);
    for (const y of [6, 13, 20]) {
      const band = new T.Mesh(new T.CylinderGeometry(3.64 - y * .051, 3.76 - y * .051, 2.8, 18),
        new T.MeshStandardMaterial({ color: 0x913d32 }));
      band.position.y = y;
      lighthouse.add(band);
    }
    const lantern = new T.Mesh(new T.CylinderGeometry(2.8, 2.8, 2, 18), new T.MeshBasicMaterial({ color: 0xffe3b1 }));
    lantern.position.y = 25.8;
    lighthouse.add(lantern);
    const roof = new T.Mesh(new T.ConeGeometry(3.3, 3.4, 18), new T.MeshStandardMaterial({ color: 0x453238 }));
    roof.position.y = 28;
    lighthouse.add(roof);
    scenery.add(lighthouse);
  } else {
    const buildings = sprint ? [[186, -204], [216, -214], [230, -198], [1120, -115], [1147, -99], [1180, -105], [1650, -188]]
      : [[112, -130], [134, -135], [139, -105]];
    for (const [x, z] of buildings) {
      if (stations.some(({ p }) => (p.x - x) ** 2 + (p.z - z) ** 2 < 28 ** 2)) continue;
      addBlock(scenery, 0x877563, 14, 6, 13, new T.Vector3(x, 3, z));
      addBlock(scenery, 0x5c5147, 15, 1, 14, new T.Vector3(x, 6.3, z));
    }
  }
}
