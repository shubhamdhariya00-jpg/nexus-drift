import { CatmullRomCurve3, Vector3 } from 'three';

const afterdark = [
  [0, 48], [0, -36], [12, -109], [60, -151], [128, -151],
  [170, -115], [166, -65], [130, -37], [97, -57], [71, -77],
  [47, -57], [53, -17], [99, 18], [126, 71], [95, 128],
  [34, 142], [-22, 113], [-25, 78],
];
export const circuits = {
  afterdark: {
    name: 'Afterdark', location: 'City streets at night', layout: afterdark, width: 10,
    surface: 0x292b39, shoulder: 0x53465d, ground: 0x1b1928, fog: 0x211a34, density: .0058,
    mist: [0.12, .047, .13], zenith: [.009, .012, .038], sun: [.9, .44, .36],
    ambient: 0xc9bcff, key: 0xb5ccff, edge: [0xff3c87, 0x9dffce],
  },
  breakwater: {
    name: 'Breakwater', location: 'Coastal highway at sunset', width: 10.5,
    layout: [[0, 50], [0, -45], [36, -145], [112, -202], [218, -204],
      [290, -156], [272, -77], [202, -22], [118, -28], [92, 29], [146, 110],
      [123, 184], [45, 200], [-17, 139], [-28, 92]],
    surface: 0x474650, shoulder: 0x827063, ground: 0x51544c, fog: 0x968994, density: .0039,
    mist: [.45, .27, .26], zenith: [.073, .13, .24], sun: [1, .68, .39],
    ambient: 0xb3c7ea, key: 0xffc4a3, edge: [0xffab7f, 0xfff0ca],
  },
  quarry: {
    name: 'Red Mesa', location: 'Desert quarry in daylight', width: 10,
    layout: [[0, 85], [0, -26], [-36, -108], [16, -184], [103, -183],
      [173, -146], [216, -175], [279, -148], [291, -69], [245, -18],
      [207, 38], [224, 111], [171, 179], [81, 184], [26, 148]],
    surface: 0x474449, shoulder: 0x967660, ground: 0xa16f51, fog: 0xc9a481, density: .0034,
    mist: [.66, .52, .39], zenith: [.13, .36, .67], sun: [1, .92, .68],
    ambient: 0xcce3ff, key: 0xffddb0, edge: [0xffcb70, 0xfff0dd],
  },
};
export type CircuitId = keyof typeof circuits;
const careerRoutes: Record<CircuitId, number[][]> = {
  afterdark: [[0,48],[0,-36],[14,-121],[81,-189],[211,-206],[329,-166],[389,-78],[412,41],
    [491,108],[625,126],[689,67],[693,-63],[743,-161],[884,-197],[1034,-195],
    [1130,-134],[1159,-22],[1220,72],[1387,108],[1500,106]],
  breakwater: [[0,60],[0,-45],[40,-162],[150,-229],[267,-219],[355,-148],[384,-28],[440,105],
    [575,173],[714,153],[785,62],[797,-66],[850,-178],[987,-235],[1152,-218],
    [1280,-131],[1305,21],[1406,131],[1550,147],[1740,120],[1850,120]],
  quarry: [[0,80],[0,-54],[-47,-176],[29,-276],[171,-291],[290,-230],[342,-108],
    [460,-45],[579,-77],[631,-207],[749,-278],[876,-233],[932,-100],[1030,15],
    [1178,53],[1300,-19],[1321,-165],[1422,-282],[1594,-299],[1724,-211],
    [1811,-75],[1926,-4],[2100,-9]],
};
export const careerOrder: CircuitId[] = ['afterdark', 'breakwater', 'quarry'];
export let circuitId: CircuitId = 'afterdark';
export let circuit = circuits[circuitId];
export let sprint = false;
let curve: CatmullRomCurve3;
export let length: number;
export let count: number;
export let halfWidth: number;
export let checkpoints: number[];
export let stations: ReturnType<typeof at>[];

export const gridStart = () => sprint ? 12 : 0;
export const finishLine = () => sprint ? length - 12 : 0;

export function setCircuit(id: CircuitId, pointToPoint = false) {
  sprint = pointToPoint;
  circuitId = id;
  circuit = circuits[id];
  const layout = sprint ? careerRoutes[id] : circuit.layout;
  curve = new CatmullRomCurve3(layout.map(([x, z]) => new Vector3(x, 0, z)), !sprint);
  curve.arcLengthDivisions = 2400;
  length = curve.getLength();
  count = Math.ceil(length / 2);
  halfWidth = circuit.width;
  checkpoints = [0.15, 0.31, 0.46, 0.62, 0.78, 0.9].map(f => f * length);
  stations = Array.from({ length: count + Number(sprint) }, (_, i) => at(i / count * length));
}
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const wrap = (s: number) => sprint ? clamp(s, 0, length) : (s % length + length) % length;
export function at(s: number) {
  const u = wrap(s) / length;
  const p = curve.getPointAt(u);
  const t = curve.getTangentAt(u);
  return { p, t, n: new Vector3(-t.z, 0, t.x) };
}

setCircuit('afterdark');

export function roadFrame(s: number) {
  const sample = wrap(s) * count / length;
  const index = Math.min(count - 1, Math.floor(sample));
  const a = stations[index];
  const b = stations[sprint ? index + 1 : (index + 1) % count];
  const t = a.t.clone().lerp(b.t, sample - index).normalize();
  return { p: a.p.clone().lerp(b.p, sample - index), t, n: new Vector3(-t.z, 0, t.x) };
}

export function locate(position: Vector3, previous: number) {
  const index = Math.round(wrap(previous) / length * count);
  let best = Infinity;
  let s = previous;
  for (let offset = -9; offset <= 9; offset++) {
    const i = index + offset;
    if (sprint && (i < 0 || i > count)) continue;
    const { p, t } = stations[sprint ? i : (i + count) % count];
    const along = clamp((position.x - p.x) * t.x + (position.z - p.z) * t.z, -1.1, 1.1);
    const distance = (position.x - p.x - t.x * along) ** 2 + (position.z - p.z - t.z * along) ** 2;
    if (distance >= best) continue;
    best = distance;
    s = wrap(i / count * length + along);
  }
  const frame = roadFrame(s);
  const lateral = (position.x - frame.p.x) * frame.n.x + (position.z - frame.p.z) * frame.n.z;
  return { ...frame, s, lateral };
}
