import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { shadowTexture } from './scenery';

const wheelRadius = .41;
const axles = [-1.42, 1.39];
// Z, lower-body half width, upper-body half width, deck height.
const profile = [
  [-2.30, .75, .63, .69], [-2.23, .97, .83, .80], [-2.06, 1.02, .96, .85],
  [-1.84, 1.06, 1.00, .89], [-1.67, 1.10, 1.03, .94], [-1.42, 1.12, 1.04, .96],
  [-1.17, 1.09, 1.01, .94], [-1.00, 1.02, .96, .93], [-.62, 1.00, .93, .93],
  [0, 1.01, .94, .95], [.65, 1.03, .98, .99], [.96, 1.10, 1.02, 1.02],
  [1.14, 1.13, 1.06, 1.04], [1.39, 1.14, 1.07, 1.05], [1.64, 1.11, 1.06, 1.05],
  [1.81, 1.07, 1.02, 1.03], [2.08, 1.04, .98, 1.02], [2.23, .93, .90, .98], [2.28, .80, .81, .91],
];

function skin(rings: number[][][], material: T.Material) {
  const vertices = rings.flat(2);
  const width = rings[0].length;
  const indices: number[] = [];
  for (let row = 0; row < rings.length - 1; row++) {
    for (let col = 0; col < width; col++) {
      const a = row * width + col;
      const b = row * width + (col + 1) % width;
      indices.push(a, b, a + width, b, b + width, a + width);
    }
  }
  for (let i = 1; i < width - 1; i++) {
    const end = (rings.length - 1) * width;
    indices.push(0, i + 1, i, end, end + i, end + i + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new T.Mesh(geometry, material);
}

function mergeParts(group: T.Group) {
  const byMaterial = new Map<T.Material, T.Mesh[]>();
  group.traverse(node => {
    if (!(node instanceof T.Mesh) || Array.isArray(node.material)) return;
    const parts = byMaterial.get(node.material) ?? [];
    parts.push(node);
    byMaterial.set(node.material, parts);
  });
  group.updateMatrixWorld(true);
  for (const [material, parts] of byMaterial) {
    if (parts.length < 2) continue;
    const geometry = parts.map(part => part.geometry.clone().applyMatrix4(part.matrixWorld));
    const merged = mergeGeometries(geometry);
    geometry.forEach(part => part.dispose());
    if (!merged) continue;
    for (const part of parts) {
      part.removeFromParent();
      part.geometry.dispose();
    }
    group.add(new T.Mesh(merged, material));
  }
}

export function createCar(scene: T.Scene, color = 0x83b2bb) {
  const shell = new T.Group();
  const panels = new T.Group();
  const coat = new T.MeshPhysicalMaterial({
    color, metalness: .53, roughness: .25, clearcoat: .78, clearcoatRoughness: .18,
    side: T.DoubleSide,
  });
  const paint = new T.MeshStandardMaterial({ color, roughness: .32, metalness: .52, side: T.DoubleSide });
  const trim = new T.MeshStandardMaterial({ color: 0x151b24, roughness: .59, metalness: .24 });
  const glass = new T.MeshPhysicalMaterial({
    color: 0x142632, metalness: .42, roughness: .13, clearcoat: 1, clearcoatRoughness: .11,
    side: T.DoubleSide,
  });
  const tire = new T.MeshStandardMaterial({ color: 0x15161b, roughness: .87 });
  const alloy = new T.MeshStandardMaterial({ color: 0xbec6ca, roughness: .26, metalness: .83 });
  const brake = new T.MeshBasicMaterial({ color: 0xff243d, toneMapped: false });
  const lens = new T.MeshBasicMaterial({ color: 0xdbf0ff, toneMapped: false });
  const redGlass = new T.MeshStandardMaterial({ color: 0x5e1420, roughness: .26 });
  const plate = new T.MeshStandardMaterial({ color: 0xc2c9bd, roughness: .55 });
  const rotor = new T.MeshStandardMaterial({ color: 0x444b50, roughness: .55, metalness: .58 });
  const add = (group: T.Group, geometry: T.BufferGeometry, material: T.Material, x: number, y: number, z: number) => {
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  const block = (group: T.Group, material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) =>
    add(group, new T.BoxGeometry(w, h, d), material, x, y, z);
  const tube = (material: T.Material, points: number[][], thickness: number) =>
    add(panels, new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p))), 10, thickness, 6), material, 0, 0, 0);

  panels.add(skin(profile.map(([z, w, shoulder, top]) => {
    const nearestAxle = Math.min(...axles.map(axle => Math.abs(z - axle)));
    const cut = nearestAxle < .49 ? .43 + Math.sqrt(.49 ** 2 - nearestAxle ** 2) * .98 : .30;
    const sill = Math.min(top - .085, cut);
    return [[w * .86, .27, z], [w, sill, z], [w * .99, Math.max(.59, sill + .03), z],
      [shoulder, top - .075, z], [shoulder * .78, top, z], [.28, top + .019, z],
      [-.28, top + .019, z], [-shoulder * .78, top, z], [-shoulder, top - .075, z],
      [-w * .99, Math.max(.59, sill + .03), z], [-w, sill, z], [-w * .86, .27, z]];
  }), coat));

  const cabin = [
    [-1.23, .83, .96], [-1.02, .83, 1.06], [-.49, .70, 1.46],
    [-.23, .67, 1.51], [.29, .66, 1.51], [.53, .69, 1.42], [1.14, .88, 1.01],
  ];
  panels.add(skin(cabin.map(([z, w, h]) => [
    [w, .94, z], [w * .92, .94 + (h - .94) * .71, z], [w * .78, h, z], [-w * .78, h, z],
    [-w * .92, .94 + (h - .94) * .71, z], [-w, .94, z],
  ]), glass));
  panels.add(skin([[-.58, .51, 1.43], [-.35, .54, 1.515], [.29, .52, 1.525], [.47, .53, 1.457]].map(([z, w, h]) =>
    [[w, h - .025, z], [w * .79, h, z], [-w * .79, h, z], [-w, h - .025, z], [0, h - .055, z]]), paint));

  block(panels, trim, 0, .62, -2.275, 1.45, .20, .055);
  block(panels, trim, 0, .31, -2.19, 1.78, .065, .21);
  block(panels, trim, 0, .43, 2.19, 1.82, .19, .14);
  block(panels, plate, 0, .67, 2.292, .42, .122, .025);
  block(panels, trim, 0, .675, 2.309, .29, .013, .009);
  for (const side of [-1, 1]) {
    tube(paint, [[side * .83, .97, -1.19], [side * .63, 1.31, -.72], [side * .55, 1.49, -.35]], .036);
    tube(paint, [[side * .54, 1.47, .42], [side * .66, 1.23, .73], [side * .86, 1.02, 1.14]], .047);
    tube(trim, [[side * .69, .99, .18], [side * .63, 1.24, .10], [side * .55, 1.49, .03]], .023);
    tube(trim, [[side * 1.002, .49, -.78], [side * 1.005, .91, -.74], [side * .95, .96, -.66]], .008);
    tube(trim, [[side * 1.01, .48, .50], [side * 1.052, .73, .58], [side * .97, .98, .56]], .008);
    block(panels, trim, side * 1.007, .40, .01, .085, .105, 1.70);
    block(panels, alloy, side * .997, .83, .36, .036, .036, .19);
    block(panels, trim, side * 1.002, 1.02, -.75, .29, .08, .16);
    const mirror = add(panels, new T.SphereGeometry(1, 12, 6), paint, side * 1.11, 1.06, -.75);
    mirror.scale.set(.153, .069, .115);
    tube(lens, [[side * .29, .76, -2.30], [side * .59, .77, -2.28],
      [side * .79, .80, -2.22], [side * .95, .83, -2.06]], .022);
    tube(redGlass, [[side * .24, .86, 2.30], [side * .70, .86, 2.29], [side * .91, .91, 2.23],
      [side * 1.00, .94, 2.09]], .059);
    tube(brake, [[side * .24, .87, 2.352], [side * .71, .87, 2.342], [side * .93, .93, 2.273],
      [side * 1.043, .95, 2.106]], .021);
    const exhaust = add(panels, new T.TorusGeometry(.079, .022, 6, 16), alloy, side * .68, .43, 2.268);
    exhaust.scale.y = .74;
    const hole = add(panels, new T.CircleGeometry(.067, 16), trim, side * .68, .43, 2.266);
    hole.scale.y = .76;
    block(panels, trim, side * .48, 1.028, 1.89, .075, .12, .17);
  }
  const wing = block(panels, trim, 0, 1.106, 1.92, 1.82, .065, .27);
  wing.rotation.x = -.10;
  mergeParts(panels);
  const casters = panels.children.filter(node => node instanceof T.Mesh && (node.material === coat || node.material === glass));
  for (const mesh of casters) mesh.castShadow = true;
  shell.add(panels);

  const wheels: T.Group[] = [];
  for (const side of [-1, 1]) for (const z of axles) {
    const wheel = new T.Group();
    const rubber = new T.LatheGeometry([
      new T.Vector2(.35, -.16), new T.Vector2(.387, -.151), new T.Vector2(wheelRadius, -.112),
      new T.Vector2(wheelRadius, .112), new T.Vector2(.387, .151), new T.Vector2(.35, .16),
    ], 24);
    add(wheel, rubber, tire, 0, 0, 0).rotation.z = Math.PI / 2;
    const ring = add(wheel, new T.TorusGeometry(.30, .026, 6, 24), alloy, side * .15, 0, 0);
    ring.rotation.y = Math.PI / 2;
    const disc = add(wheel, new T.CylinderGeometry(.276, .276, .06, 20), rotor, side * .104, 0, 0);
    disc.rotation.z = Math.PI / 2;
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const spoke = block(wheel, alloy, side * .156, Math.cos(angle) * .153, Math.sin(angle) * .153, .036, .26, .033);
      spoke.rotation.x = angle + .16;
    }
    mergeParts(wheel);
    wheel.position.set(side * .967, wheelRadius, z);
    wheel.rotation.order = 'YXZ';
    shell.add(wheel);
    wheels.push(wheel);
  }
  const shadow = new T.Mesh(new T.PlaneGeometry(3.55, 5.75), new T.MeshBasicMaterial({
    map: shadowTexture(), color: 0x090b12, transparent: true, opacity: .69, depthWrite: false,
  }));
  shadow.rotation.x = -Math.PI / 2;
  scene.add(shell, shadow);
  return { shell, wheels, brake, shadow, casters };
}
