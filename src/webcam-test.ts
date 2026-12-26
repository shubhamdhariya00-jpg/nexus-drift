import type { Webcam } from './input';
import { clamp, roadFrame } from './track';
import type { DrivingInput, Vehicle } from './vehicle';

export class WebcamRaceTest {
  private frames: number[] = [];
  private delays: number[] = [];
  private inference: number[] = [];
  private seen = new Set<string>();
  private samples = 0;
  private samplesWithHands = 0;
  private drops = 0;
  private steadyPeak = 0;
  private lastSample = 0;
  private present = false;
  private elapsed = 0;
  private nextDisplay = 0;
  private panel = document.createElement('aside');
  private duration = 40;
  automatic = false;

  constructor(host: HTMLElement) {
    this.panel.id = 'camera-test';
    this.panel.setAttribute('aria-label', 'Webcam race measurements');
    this.panel.textContent = 'Webcam test · 4 rivals\nDrive for at least 30 seconds to collect a sample.';
    host.append(this.panel);
  }

  startAutomatic() {
    this.frames = [];
    this.delays = [];
    this.inference = [];
    this.seen.clear();
    this.samples = this.samplesWithHands = this.drops = this.steadyPeak = this.elapsed = 0;
    this.present = false;
    this.duration = 25;
    this.automatic = true;
    this.panel.dataset.complete = 'false';
  }

  get complete() { return this.elapsed >= this.duration; }

  drive(vehicle: Vehicle): DrivingInput {
    const ahead = roadFrame(vehicle.s + 9 + vehicle.speed * .3);
    const offset = ahead.p.sub(vehicle.position);
    const difference = Math.atan2(offset.x, -offset.z) - vehicle.yaw;
    const angle = Math.atan2(Math.sin(difference), Math.cos(difference));
    const brake = vehicle.speed > 29 - Math.min(10, Math.abs(angle) * 12);
    return { steer: clamp(angle * 2.6, -1, 1), throttle: brake ? 0 : 1, brake, handbrake: false };
  }

  record(now: number, frameTime: number, webcam: Webcam, active: boolean, gesture?: string) {
    if (this.panel.dataset.complete === 'true') return;
    const recording = active && !this.complete;
    if (recording && frameTime > 0 && !document.hidden) {
      this.elapsed += frameTime;
      this.frames.push(frameTime * 1000);
    }
    if (this.lastSample !== webcam.sample.sequence) {
      this.lastSample = webcam.sample.sequence;
      if (recording) {
        this.samples++;
        this.samplesWithHands += Number(webcam.sample.hands === 2);
        this.delays.push(webcam.sample.delay);
        if (Number.isFinite(webcam.sample.compute)) this.inference.push(webcam.sample.compute);
      }
    }
    const tracker = webcam.tracker;
    const present = tracker.present(now);
    if (recording) {
      if (!present && this.present) this.drops++;
      if (present) {
        this.seen.add(tracker.gestures.pedals);
        if (gesture) this.seen.add(gesture === 'confirm' ? 'right pinch' : 'left pinch');
        if (Math.abs(tracker.angle - tracker.neutral) < .05) {
          this.steadyPeak = Math.max(this.steadyPeak, Math.abs(tracker.steer));
        }
      }
    }
    this.present = present;
    if (now < this.nextDisplay && !this.complete) return;
    this.nextDisplay = now + 750;
    if (!this.frames.length) {
      if (webcam.sample.sequence) {
        this.panel.textContent = `Webcam test · 4 rivals\n`
          + `Camera frame ${webcam.sample.sequence} · Tracking delay ${Math.round(webcam.sample.delay)} ms · Worker ${Math.round(webcam.sample.compute)} ms (${webcam.delegate})\n`
          + `Hands detected ${webcam.sample.hands} / 2`;
      }
      return;
    }
    const percentile = (values: number[], fraction = .95) =>
      [...values].sort((a, b) => a - b)[Math.ceil(fraction * values.length) - 1]?.toFixed(0) ?? '—';
    const fps = Math.round(this.frames.length / this.elapsed);
    const twoHands = this.samples ? Math.round(this.samplesWithHands / this.samples * 100) + '%' : '—';
    const stale = this.delays.filter(delay => delay >= 165).length;
    this.panel.textContent = `Webcam test · 4 rivals · ${Math.floor(this.elapsed)} / ${this.duration} s\n`
      + `Render ${fps} FPS · ${percentile(this.frames)} ms p95 · ${(this.samples / this.elapsed).toFixed(1)} processed camera FPS\n`
      + `Tracking delay ${percentile(this.delays, .5)} ms median · ${percentile(this.delays)} ms p95 · Worker ${percentile(this.inference)} ms p95 (${webcam.delegate}) · ${stale} stale\n`
      + `Two hands ${twoHands} · Tracking dropouts ${this.drops} · Center output ${Math.round(this.steadyPeak * 100)}% peak\n`
      + `Detected ${[...this.seen].join(', ') || '—'}`;
    this.panel.dataset.complete = String(this.complete);
  }
}
