import visionModule from '../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs?url';
import { clamp } from './track';
import type { DrivingInput } from './vehicle';
import { GestureReader } from './gestures';
import type { Pedals, Point } from './gestures';

export interface Settings {
  mute: boolean;
  high: boolean;
  preview: boolean;
  racePreview: boolean;
  throttle: boolean;
  handPedals: boolean;
  assist: boolean;
  deadZone: number;
  smoothing: number;
  maxAngle: number;
  assistAngle: number;
  assistSpeed: number;
}

export const defaults: Settings = {
  mute: false, high: true, preview: true, racePreview: false, throttle: true, handPedals: true, assist: false,
  deadZone: 4, smoothing: .03, maxAngle: 32, assistAngle: 22, assistSpeed: 58,
};

const palmIndices = [5, 9, 13, 17];
const radians = Math.PI / 180;
export const LOSS_MS = 720;
const freshMs = 180;
export const HOLD_MS = 950;

export class WheelTracker {
  gestures = new GestureReader();
  palms: Point[] = [];
  angle = 0;
  neutral = 0;
  steer = 0;
  lastHands = -Infinity;
  calibrated = false;
  hold = 0;
  private neutralSum = 0;
  private neutralSamples = 0;
  private previousAngle = 0;
  private previousSample = -Infinity;
  private lastMeasurement = -Infinity;
  private lastControl = -Infinity;
  private sampleGap = 33;
  private missingSince = Infinity;
  private pendingAngle?: number;
  private rawAngle = 0;

  begin() {
    this.calibrated = false;
    this.hold = this.neutralSum = this.neutralSamples = this.steer = 0;
    this.previousSample = -Infinity;
    this.lastMeasurement = -Infinity;
    this.lastControl = -Infinity;
    this.sampleGap = 33;
    this.missingSince = Infinity;
    this.pendingAngle = undefined;
    this.lastHands = -Infinity;
    this.gestures.clear();
  }

  accept(hands: Point[][], now: number, aspect: number, arrived = now) {
    if (now <= this.lastMeasurement) return;
    const sorted = hands.filter(hand => hand.length >= 21).map(hand => {
      let x = 0, y = 0;
      for (const index of palmIndices) {
        x += 1 - hand[index].x;
        y += hand[index].y;
      }
      return { x: x / palmIndices.length, y: y / palmIndices.length, hand };
    }).sort((a, b) => a.x - b.x);
    const [left, right] = sorted;
    if (!left || !right || right.x - left.x < .085) {
      this.missingSince = Math.min(this.missingSince, arrived);
      if (!this.present(now)) {
        this.palms = [];
        this.gestures.clear();
      }
      if (!this.calibrated) this.begin();
      return;
    }

    const rawAngle = Math.atan2(right.y - left.y, (right.x - left.x) * aspect);
    const intervalMs = now - this.lastMeasurement;
    const continuous = intervalMs < freshMs;
    if (continuous) this.sampleGap += (clamp(intervalMs, 12, 115) - this.sampleGap) * .18;
    this.lastMeasurement = this.lastHands = now;
    this.lastControl = arrived;
    this.missingSince = Infinity;
    this.gestures.accept(left.hand, right.hand, now, aspect);

    // Confirm isolated implausible jumps once. Normal movement and centering use the newest frame.
    const centering = this.calibrated && Math.abs(rawAngle - this.neutral) < .058;
    const confirmed = this.pendingAngle !== undefined && Math.abs(rawAngle - this.pendingAngle) < .24;
    const jumpLimit = clamp(intervalMs * .0084, .42, .86);
    if (this.calibrated && continuous && !centering && !confirmed && Math.abs(rawAngle - this.rawAngle) > jumpLimit) {
      this.pendingAngle = rawAngle;
      if ((this.angle - this.neutral) * (rawAngle - this.neutral) < 0) this.angle = this.neutral;
      return;
    }
    this.pendingAngle = undefined;
    this.rawAngle = rawAngle;

    const previewBlend = continuous ? .7 : 1;
    this.palms = sorted.map(({ x, y }, index) => {
      const prior = this.palms[index];
      return prior ? { x: prior.x + (x - prior.x) * previewBlend, y: prior.y + (y - prior.y) * previewBlend } : { x, y };
    });
    if (continuous && !centering) {
      const difference = rawAngle - this.angle;
      const timeConstant = confirmed ? .009 : .012 + .073 / (1 + (Math.abs(difference) / .055) ** 3);
      this.angle += difference * (1 - Math.exp(-intervalMs / (1000 * timeConstant)));
    } else {
      this.angle = rawAngle;
    }
    if (this.calibrated) return;
    const interval = now - this.previousSample;
    if (interval > freshMs || Math.abs(rawAngle - this.previousAngle) > .105) {
      this.hold = this.neutralSum = this.neutralSamples = 0;
    } else {
      this.hold += interval;
    }
    this.previousSample = now;
    this.previousAngle = rawAngle;
    this.neutralSum += rawAngle;
    this.neutralSamples++;
    if (this.hold >= HOLD_MS) {
      this.neutral = this.neutralSum / this.neutralSamples;
      this.calibrated = true;
    }
  }

  present(now: number) { return now - this.lastHands <= freshMs; }

  private controlWeight(now: number) {
    if (!this.calibrated) return 0;
    const sinceValid = Math.max(now - this.lastControl - clamp(this.sampleGap * 1.6 + 10, 49, 132), now - this.lastHands - 165);
    const sinceMissing = now - this.missingSince - clamp(this.sampleGap * .5, 13, 33);
    const staleFor = Math.max(0, sinceValid, sinceMissing);
    return Math.max(0, 1 - staleFor / 48);
  }

  steeringFresh(now: number) { return this.controlWeight(now) > .62; }

  pedalsAt(now: number): Pedals {
    return this.steeringFresh(now) ? this.gestures.pedals : 'coast';
  }

  wheelAt(now: number) {
    return (this.angle - this.neutral) * this.controlWeight(now);
  }

  update(dt: number, now: number, settings: Settings) {
    const wheel = this.wheelAt(now);
    const magnitude = Math.abs(wheel) / radians;
    const linear = clamp((magnitude - settings.deadZone) / Math.max(1, settings.maxAngle - settings.deadZone), 0, 1);
    const target = Math.sign(wheel) * linear ** 1.08;
    const releasing = Math.abs(target) < Math.abs(this.steer) || target * this.steer < 0;
    const response = target === 0 ? .009
      : Math.max(.009, settings.smoothing / (1 + Math.abs(target - this.steer) * 1.7)) * (releasing ? .66 : 1);
    this.steer += (target - this.steer) * (1 - Math.exp(-dt / response));
    if (target === 0 && Math.abs(this.steer) < .008) this.steer = 0;
    return this.steer;
  }
}

const VERSION = '0.10.22-rc.20250304';
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export class Webcam {
  tracker = new WheelTracker();
  sample = { sequence: 0, hands: 0, delay: 0, compute: 0 };
  delegate: 'CPU' | 'GPU' = 'CPU';
  private worker?: Worker;
  private stream?: MediaStream;
  private generation = 0;
  private captureId?: number;
  private busy = false;
  private abortInit?: () => void;
  private previewAt = -Infinity;
  private lastCapture = -Infinity;
  private directFrames = typeof VideoFrame === 'function';
  private slowFrames = 0;
  private canvas: CanvasRenderingContext2D;

  constructor(private video: HTMLVideoElement, canvas: HTMLCanvasElement) {
    this.canvas = canvas.getContext('2d')!;
  }

  get running() { return !!this.worker && !!this.stream?.getVideoTracks().some(track => track.readyState === 'live'); }

  async start(status: (message: string) => void, delegate: 'CPU' | 'GPU' = 'CPU') {
    this.stop();
    const generation = this.generation;
    this.tracker.begin();
    try {
      status('Requesting camera access…');
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires localhost or HTTPS.');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 60, max: 60 } },
        audio: false,
      });
      if (generation !== this.generation) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      if (generation !== this.generation) return false;
      status('Loading hand tracking…');
      await this.loadWorker(generation, delegate);
      if (generation !== this.generation) return false;
      this.capture(generation);
      status('Hold both hands at a comfortable wheel angle.');
      return true;
    } catch (error) {
      if (generation === this.generation) {
        this.stop();
        const denied = error instanceof DOMException && error.name === 'NotAllowedError';
        status(denied ? 'Camera access was denied. Retry or choose Keyboard.' : 'Camera or hand model unavailable. Retry or choose Keyboard.');
      }
      return false;
    }
  }

  stop() {
    this.generation++;
    this.abortInit?.();
    this.worker?.terminate();
    this.worker = undefined;
    this.busy = false;
    this.lastCapture = -Infinity;
    if (this.captureId !== undefined) this.video.cancelVideoFrameCallback(this.captureId);
    this.captureId = undefined;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = undefined;
    this.video.srcObject = null;
    this.tracker.lastHands = -Infinity;
    this.tracker.palms = [];
  }

  private loadWorker(generation: number, delegate: 'CPU' | 'GPU') {
    return new Promise<void>((resolve, reject) => {
      const worker = this.worker = new Worker(import.meta.env.BASE_URL + 'hand-worker.js');
      const cleanup = () => {
        clearTimeout(timeout);
        this.abortInit = undefined;
      };
      const fail = (message: string) => {
        cleanup();
        reject(new Error(message));
      };
      const timeout = window.setTimeout(() => fail('Hand tracking timed out'), 35000);
      this.abortInit = () => fail('Camera stopped');
      worker.onerror = event => {
        if (this.abortInit) fail(event.message);
        else if (generation === this.generation) this.stop();
      };
      worker.onmessage = ({ data }) => {
        if (generation !== this.generation) return;
        if (data.type === 'error') {
          if (this.abortInit) fail(data.message);
          else this.stop();
          return;
        }
        if (data.type === 'ready') {
          this.delegate = data.delegate;
          cleanup();
          resolve();
        }
        if (data.type === 'delegate-change') this.delegate = data.delegate;
        if (data.type === 'frame-error') {
          this.busy = false;
          this.directFrames = false;
        }
        if (data.type === 'hands') {
          this.busy = false;
          const now = performance.now();
          this.sample.sequence++;
          this.sample.hands = data.landmarks.length;
          this.sample.delay = now - data.time;
          this.sample.compute = data.computeMs;
          if (this.directFrames) {
            this.slowFrames = this.sample.delay > 135 ? this.slowFrames + 1 : 0;
            if (this.slowFrames >= 2) this.directFrames = false;
          }
          if (now - data.time < 165) this.tracker.accept(data.landmarks, data.time, data.aspect, now);
        }
      };
      worker.postMessage({ type: 'init', module: new URL(visionModule, location.href).href, wasm: WASM, model: MODEL, delegate });
    });
  }

  private capture(generation: number) {
    this.captureId = this.video.requestVideoFrameCallback(now => {
      const worker = this.worker;
      if (generation !== this.generation || !worker) return;
      this.capture(generation);
      if (this.busy || !this.video.videoWidth || now - this.lastCapture < 15) return;
      this.busy = true;
      this.lastCapture = now;
      const aspect = this.video.videoWidth / this.video.videoHeight;
      if (this.directFrames) {
        let frame: VideoFrame | undefined;
        try {
          frame = new VideoFrame(this.video, { timestamp: Math.round(now * 1000) });
          worker.postMessage({ type: 'frame', frame, time: now, aspect, resize: true }, [frame]);
          return;
        } catch {
          frame?.close();
          this.directFrames = false;
        }
      }
      const width = Math.min(448, this.video.videoWidth);
      void createImageBitmap(this.video, { resizeWidth: width, resizeHeight: Math.round(width / aspect), resizeQuality: 'low' })
        .then(frame => {
          if (generation !== this.generation) {
            frame.close();
            return;
          }
          try { worker.postMessage({ type: 'frame', frame, time: now, aspect }, [frame]); }
          catch {
            frame.close();
            this.busy = false;
          }
        }).catch(() => { if (generation === this.generation) this.busy = false; });
    });
  }

  poll(now: number, preview: boolean) {
    if (preview && now - this.previewAt >= 45) {
      this.previewAt = now;
      this.draw();
    }
  }

  private draw() {
    const ctx = this.canvas;
    const { width, height } = ctx.canvas;
    ctx.fillStyle = '#121827';
    ctx.fillRect(0, 0, width, height);
    const [left, right] = this.tracker.palms;
    if (!left || !right) return;
    ctx.strokeStyle = '#a8ffd1';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(left.x * width, left.y * height);
    ctx.lineTo(right.x * width, right.y * height);
    ctx.stroke();
    for (const hand of [left, right]) {
      ctx.beginPath();
      ctx.arc(hand.x * width, hand.y * height, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#d2ffea';
      ctx.fill();
    }
  }
}

export class Input {
  keys = new Set<string>();
  assistActive = false;

  read(webcam: boolean, steering: number, speed: number, settings: Settings, wheelAngle: number,
    pedals: Pedals = 'coast', tracking = true): DrivingInput {
    const held = (...codes: string[]) => codes.some(code => this.keys.has(code));
    const handPedals = webcam && settings.handPedals;
    const brake = held('KeyS', 'ArrowDown') || (handPedals && pedals === 'brake');
    const throttle = handPedals ? pedals === 'throttle' ? 1 : pedals === 'drift' && speed > 7 ? .55 : 0
      : Number(webcam && tracking && settings.throttle);
    const assist = webcam && settings.assist;
    const factor = this.assistActive ? .77 : 1;
    this.assistActive = assist && Math.abs(wheelAngle) / radians >= settings.assistAngle * factor
      && speed * 3.6 >= settings.assistSpeed * factor;

    return {
      steer: webcam ? steering : Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft')),
      steeringResponse: webcam ? 23 : undefined,
      throttle: brake ? 0 : held('KeyW', 'ArrowUp') ? 1 : throttle,
      brake,
      handbrake: held('Space') || this.assistActive || (handPedals && pedals === 'drift'),
    };
  }
}
