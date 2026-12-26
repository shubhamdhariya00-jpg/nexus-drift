import { Vector3 } from 'three';
import { at, clamp, halfWidth, length, locate, sprint } from './track';

export interface DrivingInput {
  steer: number;
  steeringResponse?: number;
  throttle: number;
  brake: boolean;
  handbrake: boolean;
}

export const TOP_SPEED = 62;

export class Vehicle {
  position = new Vector3();
  previousPosition = new Vector3();
  velocity = new Vector3();
  yaw = 0;
  previousYaw = 0;
  yawRate = 0;
  s = 0;
  slip = 0;
  speed = 0;
  impact = 0;
  private forward = new Vector3();
  private right = new Vector3();

  constructor() { this.reset(0); }

  reset(s: number) {
    const { p, t } = at(s);
    this.s = s;
    this.position.copy(p);
    this.previousPosition.copy(p);
    this.velocity.set(0, 0, 0);
    this.speed = this.slip = this.impact = this.yawRate = 0;
    this.yaw = Math.atan2(t.x, -t.z);
    this.previousYaw = this.yaw;
  }

  step(dt: number, input: DrivingInput) {
    this.previousPosition.copy(this.position);
    this.previousYaw = this.yaw;
    const forward = this.forward.set(Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = this.right.set(-forward.z, 0, forward.x);
    let longitudinal = this.velocity.dot(forward);
    let lateral = this.velocity.dot(right);
    const speed = Math.abs(longitudinal);
    this.impact = 0;

    if (input.brake) {
      longitudinal -= (longitudinal > 0.9 ? 35 : 8.5) * dt;
    } else {
      const power = 22 * Math.max(.08, 1 - Math.max(0, longitudinal) / 76);
      longitudinal += input.throttle * power * dt;
    }
    longitudinal *= Math.exp(-(.085 + (input.handbrake ? .58 : 0)) * dt);
    longitudinal = clamp(longitudinal, -10, TOP_SPEED);
    const steering = Math.min(speed / 5, 1) * (1.58 - .75 * clamp(speed / TOP_SPEED, 0, 1));
    const targetYawRate = Math.sign(longitudinal) * input.steer * steering * (input.handbrake ? 1.38 : 1);
    this.yawRate += (targetYawRate - this.yawRate) * (1 - Math.exp(-(input.steeringResponse ?? 12) * dt));
    this.yaw += this.yawRate * dt;
    lateral *= Math.exp(-(input.handbrake ? 1.08 : 5.6) * dt);
    this.velocity.copy(forward).multiplyScalar(longitudinal).addScaledVector(right, lateral);
    this.position.addScaledVector(this.velocity, dt);

    const frame = locate(this.position, this.s);
    this.s = frame.s;
    if (sprint && (this.s < .05 || this.s > length - .05)) {
      const forwardDistance = (this.position.x - frame.p.x) * frame.t.x + (this.position.z - frame.p.z) * frame.t.z;
      if (forwardDistance * (this.s < .05 ? -1 : 1) > .25) {
        this.position.addScaledVector(frame.t, -forwardDistance);
        this.velocity.addScaledVector(frame.t, -this.velocity.dot(frame.t) * 1.1);
      }
    }
    const limit = halfWidth - 0.92;
    if (Math.abs(frame.lateral) > limit) {
      const sign = Math.sign(frame.lateral);
      this.position.addScaledVector(frame.n, sign * limit - frame.lateral);
      const outwardSpeed = this.velocity.dot(frame.n) * sign;
      if (outwardSpeed > 0) {
        this.impact = outwardSpeed;
        this.velocity.addScaledVector(frame.n, -1.32 * outwardSpeed * sign)
          .multiplyScalar(clamp(1 - outwardSpeed * 0.055, 0.33, 0.98));
      }
    }
    this.speed = this.velocity.length();
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.slip = Math.atan2(this.velocity.x * cos + this.velocity.z * sin,
      Math.max(0.01, this.velocity.x * sin - this.velocity.z * cos));
  }
}
