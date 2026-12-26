import { Vector3 } from 'three';
import { Race } from './race';
import { at, clamp, finishLine, gridStart, length, roadFrame, sprint } from './track';
import type { DrivingInput } from './vehicle';
import { Vehicle } from './vehicle';

const drivers = [
  { name: 'Mara', color: 0xe55336, pace: 27.5, lane: -2.7 },
  { name: 'Kai', color: 0x3f83d1, pace: 26, lane: 2.7 },
  { name: 'Jules', color: 0xe7b54c, pace: 24.5, lane: -.8 },
  { name: 'Noor', color: 0x9673d7, pace: 28.2, lane: 1.9 },
];

export class Rival {
  car = new Vehicle();
  race = new Race();
  lane: number;
  private stalled = 0;
  private decisionIn = 0;
  private command: DrivingInput = { steer: 0, throttle: 0, brake: false, handbrake: false };

  constructor(readonly driver: (typeof drivers)[number], slot: number) {
    this.lane = driver.lane;
    const start = gridStart() + (slot < 2 ? 3.2 : -5.5);
    this.car.reset(start);
    this.car.position.addScaledVector(at(start).n, slot % 2 ? 3.1 : -3.1);
    this.race.lastS = this.car.s;
  }

  step(dt: number, traffic: Vehicle[]) {
    const car = this.car;
    this.decisionIn -= dt;
    if (this.decisionIn <= 0) {
      this.decisionIn += 1 / 30;
      this.command = this.chooseLine(traffic);
    }
    car.step(dt, this.command);
    this.race.step(dt, car);
    this.stalled = car.speed < 3 ? this.stalled + dt : 0;
    if (this.stalled > 4.5 && !this.race.finished) {
      this.race.resetCar(car);
      car.position.addScaledVector(at(car.s).n, this.driver.lane);
      this.stalled = 0;
    }
  }

  private chooseLine(traffic: Vehicle[]): DrivingInput {
    const car = this.car;
    const here = roadFrame(car.s);
    const ahead = roadFrame(car.s + 5);
    const distant = roadFrame(car.s + 28 + car.speed * .38);
    const bend = Math.acos(clamp(ahead.t.dot(distant.t), -1, 1));
    let lane = this.driver.lane * (bend > .45 ? .45 : 1);
    let speed = this.driver.pace + 10 * Math.max(0, 1 - bend * 1.8) - Math.min(14, bend * 16);
    if (sprint && car.s < finishLine() && car.s > finishLine() - 35) speed = Math.min(speed, 19);
    for (const other of traffic) {
      if (other === car) continue;
      const relative = other.position.clone().sub(car.position);
      const gap = relative.dot(here.t);
      const side = relative.dot(here.n);
      if (gap < 1 || gap > 13 || Math.abs(side) > 2.6) continue;
      lane = side > 0 ? -4.1 : 4.1;
      if (gap < 6) speed = Math.min(speed, other.speed + 1.5);
    }
    this.lane += (lane - this.lane) / 12;
    const target = roadFrame(car.s + 8 + car.speed * .34);
    const offset = target.p.addScaledVector(target.n, this.lane).sub(car.position);
    const error = Math.atan2(offset.x, -offset.z) - car.yaw;
    const heading = Math.atan2(Math.sin(error), Math.cos(error));
    const braking = car.speed > speed + 2;
    return {
      steer: clamp(heading * 2.4, -1, 1),
      throttle: this.race.finished ? 0 : clamp(.28 + (speed - car.speed) * .43, 0, 1),
      brake: this.race.finished ? car.speed > 2 : braking,
      handbrake: !this.race.finished && Math.abs(heading) > .68 && bend > .48 && car.speed > 15,
    };
  }
}

export function makeRivals(count: number) {
  return drivers.slice(0, count).map((driver, slot) => new Rival(driver, slot));
}

export function resolveTraffic(cars: Vehicle[]) {
  const axis = new Vector3();
  const offset = new Vector3();
  for (let i = 0; i < cars.length; i++) {
    const car = cars[i];
    axis.set(Math.sin(car.yaw), 0, -Math.cos(car.yaw));
    for (let j = i + 1; j < cars.length; j++) {
      const other = cars[j];
      offset.subVectors(other.position, car.position);
      if (offset.lengthSq() > 19 || offset.lengthSq() < .01) continue;
      const along = offset.dot(axis);
      const acrossSq = Math.max(0, offset.lengthSq() - along ** 2);
      const overlap = 1 - Math.hypot(along / 4.1, Math.sqrt(acrossSq) / 2.07);
      if (overlap <= 0) continue;
      offset.normalize();
      const push = Math.min(.32, overlap * .62);
      car.position.addScaledVector(offset, -push);
      other.position.addScaledVector(offset, push);
      const closing = (car.velocity.x - other.velocity.x) * offset.x + (car.velocity.z - other.velocity.z) * offset.z;
      if (closing < .35) continue;
      car.velocity.addScaledVector(offset, -closing * .54).multiplyScalar(.92);
      other.velocity.addScaledVector(offset, closing * .45).multiplyScalar(.96);
      car.impact = Math.max(car.impact, closing);
      other.impact = Math.max(other.impact, closing);
    }
  }
}

function progress(car: Vehicle, race: Race) {
  if (sprint) return car.s;
  const distance = race.checkpoint === 0 && car.s > length * .9 ? car.s - length : car.s;
  return (race.lap - 1) * length + distance;
}

export function raceOrder(car: Vehicle, race: Race, rivals: Rival[]) {
  const competitors = [
    { name: 'You', car, race, player: true },
    ...rivals.map(rival => ({ name: rival.driver.name, car: rival.car, race: rival.race, player: false })),
  ];
  return competitors.sort((a, b) => {
    if (a.race.finished && b.race.finished) return a.race.time - b.race.time;
    if (a.race.finished !== b.race.finished) return a.race.finished ? -1 : 1;
    return progress(b.car, b.race) - progress(a.car, a.race);
  });
}

export function standing(car: Vehicle, race: Race, rivals: Rival[]) {
  return raceOrder(car, race, rivals).findIndex(entry => entry.player) + 1;
}
