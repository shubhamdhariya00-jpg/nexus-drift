import { checkpoints, finishLine, gridStart, length, sprint } from './track';
import type { Vehicle } from './vehicle';

export const LAPS = 2;
export const STEP = 1 / 120;
export const PENALTY = 3;
export const timeText = (duration: number) => {
  const ms = Math.floor(Math.max(0, duration) * 1000 + 1e-6);
  return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};

export class Race {
  time = 0;
  lap = 1;
  lapStart = 0;
  bestLap = Infinity;
  checkpoint = 0;
  lastS = gridStart();
  recoverAt = gridStart();
  finished = false;
  bank = 0;
  drift = 0;
  chain = 0;
  multiplier = 1;

  clearDrift() {
    this.drift = this.chain = 0;
    this.multiplier = 1;
  }

  resetCar(car: Vehicle) {
    this.time += PENALTY;
    this.clearDrift();
    car.reset(this.recoverAt);
    this.lastS = car.s;
  }

  step(dt: number, car: Vehicle) {
    if (this.finished) return;
    this.time += dt;
    const from = this.lastS;
    const to = car.s;
    this.lastS = to;
    const advance = sprint ? to - from : (to - from + length * 1.5) % length - length * 0.5;
    if (advance > 0 && advance < 4) {
      const gate = checkpoints[this.checkpoint];
      if (gate !== undefined && from < gate && to >= gate) {
        this.checkpoint++;
        this.recoverAt = gate + 1;
      }
      const crossed = sprint ? from < finishLine() && to >= finishLine() : to < from;
      if (crossed && this.checkpoint === checkpoints.length) {
        this.bestLap = Math.min(this.bestLap, this.time - this.lapStart);
        this.lapStart = this.time;
        this.checkpoint = 0;
        this.recoverAt = gridStart();
        if (sprint || this.lap === LAPS) {
          this.finished = true;
        } else {
          this.lap++;
        }
      }
    }

    const angle = Math.abs(car.slip);
    if (car.impact > 4) {
      this.clearDrift();
    } else if (car.speed > 10 && angle > 0.2 && angle < 1.15) {
      this.chain += dt;
      this.multiplier = Math.min(5, 1 + Math.floor(this.chain * 0.8));
      this.drift += dt * car.speed * angle * 18 * this.multiplier;
    } else if (angle < 0.14 && this.drift > 0) {
      this.bank += Math.floor(this.drift);
      this.clearDrift();
    }
  }
}
