export type Point = { x: number; y: number; z?: number };
export type Pedals = 'throttle' | 'coast' | 'brake' | 'drift';
type Command = 'confirm' | 'reset';
type Pose = { fist: boolean; pinch: boolean };
const pedalDwell = 14;
const commandDwell = 750;

function pose(hand: Point[], aspect: number, previous?: Pose): Pose {
  const distance = (a: number, b: number) =>
    Math.hypot((hand[a].x - hand[b].x) * aspect, hand[a].y - hand[b].y,
      ((hand[a].z ?? 0) - (hand[b].z ?? 0)) * aspect * .68);
  const palm = Math.max(distance(5, 17), distance(0, 9) * .92);
  if (palm < .013) return { fist: false, pinch: false };
  let extended = 0;
  for (const base of [9, 13, 17]) {
    const extension = (distance(0, base + 3) - distance(0, base)) / palm;
    if (extension > (previous?.fist ? .31 : .20)) extended++;
  }
  const fist = extended < 2;
  return { fist, pinch: !fist && distance(4, 8) < palm * (previous?.pinch ? .48 : .32) };
}

export class GestureReader {
  pedals: Pedals = 'coast';
  progress = 0;
  action?: Command;
  private candidate: Pedals = 'coast';
  private pedalStart = 0;
  private pinch?: Command;
  private pinchStart = 0;
  private latched = false;
  private left?: Pose;
  private right?: Pose;
  private samples = 0;
  private lastSample = -Infinity;

  accept(left: Point[], right: Point[], now: number, aspect: number) {
    if (now - this.lastSample > 215) this.clear();
    this.lastSample = now;
    const l = this.left = pose(left, aspect, this.left);
    const r = this.right = pose(right, aspect, this.right);
    const pedal = l.fist ? r.fist ? 'drift' : 'brake' : r.fist ? 'coast' : 'throttle';
    const command = l.pinch === r.pinch ? undefined : l.pinch ? 'reset' : 'confirm';
    if (this.candidate !== pedal) {
      this.candidate = pedal;
      this.pedalStart = now;
      this.samples = 0;
    }
    this.samples++;
    if (this.samples > 1 && now - this.pedalStart >= pedalDwell) this.pedals = pedal;
    if (command !== this.pinch) {
      this.pinch = command;
      this.pinchStart = now;
      this.action = undefined;
      this.latched = false;
    }
    this.progress = command ? Math.min(1, (now - this.pinchStart) / commandDwell) : 0;
    if (command && this.progress === 1 && !this.latched) {
      this.action = command;
      this.latched = true;
    }
  }

  takeAction() {
    const action = this.action;
    this.action = undefined;
    return action;
  }

  clear() {
    this.pedals = this.candidate = 'coast';
    this.pinch = this.action = undefined;
    this.progress = 0;
    this.latched = false;
    this.left = this.right = undefined;
    this.samples = 0;
    this.lastSample = -Infinity;
  }
}
