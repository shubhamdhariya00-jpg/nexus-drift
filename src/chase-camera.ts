import { PerspectiveCamera, Vector3 } from 'three';
import { clamp, halfWidth, locate, roadFrame } from './track';
import type { Vehicle } from './vehicle';

const angleDelta = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class ChaseCamera {
  private ready = false;
  private cinematic = false;
  private heading = 0;
  private pace = 0;
  private sideCorrection = 0;
  private anchor = new Vector3();
  private forward = new Vector3();
  private right = new Vector3();
  private aim = new Vector3();

  reset() { this.ready = false; }

  update(camera: PerspectiveCamera, car: Vehicle, position: Vector3, yaw: number, dt: number, cinematic: boolean) {
    const snap = !this.ready || cinematic !== this.cinematic || this.anchor.distanceToSquared(position) > 625;
    this.ready = true;
    this.cinematic = cinematic;
    const ahead = roadFrame(car.s + Math.min(11, car.speed * .18));
    const roadYaw = Math.atan2(ahead.t.x, -ahead.t.z);
    const roadDifference = angleDelta(yaw, roadYaw);
    const blend = !cinematic && Math.abs(roadDifference) < 1.58 ? .45 + .20 * Math.min(1, Math.abs(car.slip)) : 0;
    const goal = yaw + roadDifference * blend;
    const turn = angleDelta(this.heading, goal);
    this.heading = snap ? goal : this.heading + clamp(turn * (1 - Math.exp(-dt * 4.7)), -2.5 * dt, 2.5 * dt);
    this.pace = snap ? car.speed : this.pace + (car.speed - this.pace) * (1 - Math.exp(-dt * 2.9));
    this.anchor.lerp(position, snap ? 1 : 1 - Math.exp(-dt * 18));

    const fast = clamp(this.pace / 60, 0, 1);
    const forward = this.forward.set(Math.sin(this.heading), 0, -Math.cos(this.heading));
    const right = this.right.set(-forward.z, 0, forward.x);
    const offset = cinematic && camera.aspect > 1.1 ? -4.8 : 0;
    const back = cinematic ? 8.8 : 7.1 + fast * 1.75;
    camera.position.copy(this.anchor).addScaledVector(forward, -back).addScaledVector(right, offset + (cinematic ? 2.2 : 0));
    camera.position.y = cinematic ? 3.25 : 3.32 + fast * .5;

    if (!cinematic) {
      // Keep the chase rig near the roadway when the car runs wide or starts a drift.
      const frame = locate(camera.position, car.s - back);
      const edge = halfWidth - .65;
      const correction = clamp(frame.lateral, -edge, edge) - frame.lateral;
      this.sideCorrection += (correction - this.sideCorrection) * (snap ? 1 : 1 - Math.exp(-dt * 8));
      camera.position.addScaledVector(frame.n, this.sideCorrection);
    } else {
      this.sideCorrection = 0;
    }

    this.aim.copy(this.anchor).addScaledVector(forward, cinematic ? 3 : 6.7 + fast * 4.8).addScaledVector(right, offset);
    this.aim.y = cinematic ? 1.5 : 1.16 + fast * .27;
    camera.lookAt(this.aim);
    const fov = cinematic ? 57 : 59 + 11 * fast;
    if (Math.abs(camera.fov - fov) > .075) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }
}
