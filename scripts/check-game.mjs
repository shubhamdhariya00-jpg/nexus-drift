// Run against Vite dev on 5173 and a production preview on 4173.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const profile = await mkdtemp(join(tmpdir(), 'nexus-chrome-'));
const debuggingPort = Number(process.env.NEXUS_DEBUG_PORT || 9228);
assert(Number.isInteger(debuggingPort) && debuggingPort > 1023 && debuggingPort <= 65535);
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--no-first-run', `--remote-debugging-port=${debuggingPort}`, '--window-size=1100,760',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore', windowsHide: true });
let ws;
try {
  let target;
  for (let attempt = 0; attempt < 60 && !target; attempt++) {
    try { target = (await (await fetch(`http://127.0.0.1:${debuggingPort}/json/list`)).json()).find(tab => tab.type === 'page'); }
    catch { await delay(150); }
  }
  assert(target, 'Chrome debugging endpoint did not start');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  const errors = [];
  const resourceErrors = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      resourceErrors.push(message.params.entry.text);
    }
    if (!pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async fn => {
    const result = await call('Runtime.evaluate', { expression: typeof fn === 'string' ? fn : `(${fn})()`, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, timeout = 12000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return;
      await delay(180);
    }
    const state = await evaluate(() => ({
      screen: document.querySelector('#game')?.dataset.screen,
      frames: window.handFrames,
      latency: window.lastCameraDelay,
      hold: document.querySelector('#calibration-progress')?.value,
    }));
    throw new Error(`Timed out waiting for ${expression} (state: ${JSON.stringify(state)}; browser errors: ${[...errors, ...resourceErrors].join(' | ')})`);
  };
  const click = action => evaluate(`document.querySelector('[data-action="${action}"]').click()`);
  const select = (id, value) => evaluate(`{
    const select = document.getElementById(${JSON.stringify(id)});
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  const press = code => evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', {code: "${code}"})); window.dispatchEvent(new KeyboardEvent('keyup', {code: "${code}"}));`);
  const page = async url => {
    const navigation = await call('Page.navigate', { url });
    assert(!navigation.errorText, navigation.errorText);
    await waitFor(`location.origin === "${url}" && document.querySelector('#game')?.dataset.screen === 'home'`, 38000);
  };
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Log.enable');

  await page('http://127.0.0.1:4173');
  assert.equal(await evaluate('typeof window.nexusDrift'), 'undefined');
  await delay(450);
  if (process.env.NEXUS_SCREENSHOT) {
    const image = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.NEXUS_SCREENSHOT, Buffer.from(image.data, 'base64'));
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 940, height: 620, mobile: false, deviceScaleFactor: .44 });
  await click('play');
  await select('event-track', 'breakwater');
  await waitFor("document.querySelector('#game').dataset.circuit === 'breakwater'");
  await click('keyboard');
  await waitFor("document.querySelector('#game').dataset.screen === 'race'", 30000);
  assert.match(await evaluate("document.querySelector('#position').textContent"), /\/ 4$/);
  await call('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
  await waitFor("Number(document.querySelector('#speed').textContent) > 25");
  if (process.env.NEXUS_RACE_SCREENSHOT) {
    const image = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.NEXUS_RACE_SCREENSHOT, Buffer.from(image.data, 'base64'));
  }
  await call('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
  await press('Escape');
  await waitFor("document.querySelector('#game').dataset.screen === 'paused'");
  console.log('Production in Chrome: Breakwater selection, three-rival grid, countdown, physical-key dispatch, acceleration, pause.');
  await click('home');
  await click('career');
  assert(await evaluate("document.querySelector('#event-track option[value=breakwater]').disabled"));
  await evaluate(() => {
    const NativeWorker = window.Worker;
    window.handFrames = 0;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', ({ data }) => {
          if (data.type !== 'hands') return;
          window.handFrames++;
          window.lastCameraDelay = Math.round(performance.now() - data.time);
        });
      }
    };
  });
  await click('camera');
  await waitFor("document.querySelector('#calibration-status')?.textContent.includes('comfortable wheel')", 38000);
  await waitFor("document.querySelector('video').readyState >= 2");
  await waitFor('window.handFrames >= 3', 15000);
  await click('home');
  assert.equal(await evaluate("document.querySelector('video').srcObject"), null);
  console.log('Production in Chrome: camera worker processed synthetic video and stopped on exit.');

  await page('http://127.0.0.1:5173');
  await click('settings');
  await evaluate(() => {
    const quality = document.querySelector('[data-setting=high]');
    quality.value = 'low';
    quality.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('settings-back');
  await click('career');
  await select('event-grid', '0');
  assert(await evaluate("document.querySelector('#event-track option[value=breakwater]').disabled"));
  await click('keyboard');
  await waitFor("nexusDrift.screen === 'race'", 22000);
  await evaluate(() => {
    const { at, checkpoints, finishLine, length } = nexusDrift.track;
    if (length < 1700) throw new Error('Career route is too short');
    const { race, vehicle } = nexusDrift;
    for (const gate of checkpoints) {
      race.lastS = gate - .1;
      vehicle.s = gate + .1;
      race.step(1 / 120, vehicle);
    }
    const finish = finishLine();
    vehicle.reset(finish - .035);
    vehicle.velocity.copy(at(finish).t).multiplyScalar(24);
    race.lastS = vehicle.s;
  });
  await waitFor("nexusDrift.screen === 'results'");
  assert(await evaluate("JSON.parse(localStorage.getItem('nexus-career')).includes('afterdark')"));
  await click('next-stage');
  await waitFor("nexusDrift.screen === 'countdown' && document.querySelector('#game').dataset.circuit === 'breakwater'");
  await press('Escape');
  await click('home');
  console.log('Career: locked levels, valid sprint finish, saved unlock, and progression to Breakwater.');
  // Browser camera permission and inference are replaced by a simulated landmark source.
  await evaluate(() => {
    const accept = nexusDrift.tracker.accept.bind(nexusDrift.tracker);
    nexusDrift.tracker.accept = (hands, now, aspect) => {
      if (hands.length) accept(hands, now, aspect);
    };
    let angle = 0;
    let dropout = false;
    let left = 'open';
    let right = 'open';
    window.simulatedHands = {
      set tilted(value) { angle = value ? 0.17 : 0; },
      set lost(value) { dropout = value; },
      set left(value) { left = value; },
      set right(value) { right = value; },
      timer: setInterval(() => {
        const palm = (x, y, pose) => {
          const points = Array.from({ length: 21 }, () => ({ x, y }));
          points[0] = { x, y: y + .047 };
          for (let finger = 0; finger < 4; finger++) {
            const base = 5 + finger * 4;
            const horizontal = x + (.027 - finger * .018);
            points[base] = { x: horizontal, y: y - .013 };
            points[base + 3] = { x: horizontal, y: y + (pose === 'fist' ? .005 : -.063) };
          }
          points[4] = pose === 'pinch' ? points[8] : { x: x + .067, y: y + .019 };
          return points;
        };
        const hands = [palm(.71, .5 - angle, left), palm(.29, .5 + angle, right)];
        accept(dropout ? hands.slice(0, 1) : hands, performance.now(), 4 / 3);
      }, 40),
    };
  });
  await click('play');
  await select('event-track', 'quarry');
  await waitFor("document.querySelector('#game').dataset.circuit === 'quarry'");
  await select('event-track', 'afterdark');
  await select('event-grid', '4');
  await click('camera');
  await waitFor('nexusDrift.webcam.sample.sequence >= 3', 40000);
  await waitFor('nexusDrift.tracker.calibrated');
  await evaluate("simulatedHands.right = 'pinch'");
  await waitFor("nexusDrift.screen === 'countdown'");
  await evaluate("simulatedHands.right = 'open'");
  await waitFor("nexusDrift.screen === 'race'");
  assert.equal(await evaluate('nexusDrift.rivals.length'), 4);
  assert(await evaluate("document.querySelector('#preview').classList.contains('quiet-video')"));
  const framesAtRaceStart = await evaluate('nexusDrift.webcam.sample.sequence');
  await waitFor(`nexusDrift.webcam.sample.sequence > ${framesAtRaceStart + 2}`, 18000);
  await waitFor("nexusDrift.vehicle.speed > 5");
  await evaluate(() => {
    const { tracker } = nexusDrift;
    const palm = (x, y) => Array.from({ length: 21 }, () => ({ x, y }));
    tracker.accept([palm(.71, .35), palm(.29, .65)], performance.now(), 4 / 3);
    if (Math.abs(tracker.angle - tracker.neutral) > .09) throw new Error('One noisy frame shifted neutral steering');
  });
  await evaluate("simulatedHands.right = 'fist'");
  await waitFor("nexusDrift.tracker.gestures.pedals === 'coast'");
  await evaluate("simulatedHands.left = 'fist'");
  await waitFor("nexusDrift.tracker.gestures.pedals === 'drift'");
  await evaluate("simulatedHands.right = 'open'");
  console.log('Webcam race in Chrome: four rivals and real inference work from synthetic video, with fixture hand inputs and the preview hidden.');
  await waitFor("nexusDrift.tracker.gestures.pedals === 'brake'");
  await waitFor("nexusDrift.vehicle.velocity.z > 0.5");
  await evaluate("simulatedHands.left = 'pinch'");
  await waitFor("document.querySelector('#notice').textContent.includes('RESET')");
  await evaluate("simulatedHands.left = 'open'; simulatedHands.right = 'pinch'");
  await waitFor("nexusDrift.screen === 'paused'");
  await evaluate("simulatedHands.right = 'open'");
  await waitFor('nexusDrift.tracker.gestures.progress === 0');
  await evaluate("simulatedHands.right = 'pinch'");
  await waitFor("nexusDrift.screen === 'race'");
  await evaluate("simulatedHands.right = 'open'");
  await evaluate('simulatedHands.tilted = true');
  await waitFor('nexusDrift.tracker.steer > .65');
  const steerBeforeLoss = await evaluate('nexusDrift.tracker.steer');
  await evaluate('simulatedHands.lost = true');
  await waitFor("nexusDrift.screen === 'race' && nexusDrift.tracker.steer < .45");
  assert(steerBeforeLoss > .65);
  await waitFor("nexusDrift.screen === 'lost'");
  const frozen = await evaluate('nexusDrift.race.time');
  await delay(400);
  assert.equal(await evaluate('nexusDrift.race.time'), frozen);
  assert(await evaluate("document.querySelector('[data-action=resume]').disabled"));
  await evaluate('simulatedHands.lost = false; simulatedHands.tilted = false');
  await waitFor("!document.querySelector('[data-action=resume]').disabled");
  assert.equal(await evaluate('nexusDrift.race.time'), frozen);
  await click('resume');
  await waitFor("nexusDrift.screen === 'race' && nexusDrift.race.time > " + frozen);
  await press('Escape');
  await click('recalibrate');
  await waitFor('nexusDrift.tracker.calibrated');
  await click('keyboard');
  await waitFor("nexusDrift.screen === 'race'");
  console.log('Simulated landmarks: hand start, throttle, coast, brake/reverse, drift, reset, pause/resume, clockwise steering, tracking-loss pause, and keyboard fallback.');

  await evaluate(async () => {
    const { Race, STEP } = await import('/src/race.ts');
    const { checkpoints, length } = await import('/src/track.ts');
    const model = new Race();
    const car = { s: .2, speed: 20, slip: 0, impact: 0 };
    const advance = s => { car.s = s; model.step(STEP, car); };
    advance(length - .2);
    advance(.2);
    if (model.lap !== 1 || model.checkpoint !== 0) throw Error('Reverse or incomplete lap accepted');
    const outOfOrder = checkpoints[1];
    advance(outOfOrder - .1);
    advance(outOfOrder + .1);
    if (model.checkpoint !== 0) throw Error('Out-of-order checkpoint accepted');
    model.resetCar({ reset(s) { car.s = s; }, s: 0 });
    if (model.lap !== 1 || model.checkpoint !== 0) throw Error('Reset advanced the lap');
    car.slip = .5;
    for (let i = 0; i < 165; i++) advance(car.s);
    if (model.multiplier < 2 || model.drift <= 0) throw Error('Drift chain did not build');
    car.impact = 5;
    advance(car.s);
    if (model.bank || model.drift) throw Error('Impact did not cancel drift');
    car.impact = 0;
    for (let i = 0; i < 80; i++) advance(car.s);
    car.slip = .03;
    advance(car.s);
    if (model.bank <= 0 || model.drift) throw Error('Drift did not bank');
  });
  console.log('Race rules: reverse, missing and out-of-order gates rejected; reset preserves lap; drift multiplies, banks and cancels on impact.');

  await press('Escape');
  await click('home');
  await click('play');
  await select('event-grid', '0');
  await click('keyboard');
  await waitFor("nexusDrift.screen === 'race'");
  await evaluate(() => {
    const dispatch = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
    const vehicle = nexusDrift.vehicle;
    const steerFrom = vehicle.yaw;
    const step = vehicle.step;
    let turned = false;
    dispatch('KeyW', true);
    window.hit = false;
    vehicle.step = function (...args) {
      step.apply(this, args);
      window.hit ||= this.impact > 3;
    };
    window.restoreStep = () => { vehicle.step = step; };
    window.wallWatcher = setInterval(() => {
      if (!turned && vehicle.speed > 8.5) {
        turned = true;
        dispatch('KeyD', true);
      }
      if (vehicle.yaw - steerFrom > .69) dispatch('KeyD', false);
    }, 20);
  });
  await waitFor('window.hit === true', 45000);
  await evaluate('clearInterval(window.wallWatcher); restoreStep()');
  await press('KeyD');
  await press('KeyW');
  const beforeReset = await evaluate('nexusDrift.race.time');
  await press('KeyR');
  assert(await evaluate('nexusDrift.race.time') - beforeReset >= 2.99);
  assert.equal(await evaluate('nexusDrift.vehicle.speed'), 0);
  assert.match(await evaluate("document.querySelector('#notice').textContent"), /\+3s/);
  console.log('Keyboard race: outside wall slowed the car and R applied the visible three-second penalty.');

  await evaluate(() => {
    const { at } = nexusDrift.track;
    const pressed = new Set();
    const key = (code, down) => {
      if (pressed.has(code) === down) return;
      if (down) pressed.add(code);
      else pressed.delete(code);
      window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
    };
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const follow = () => {
      const { vehicle, screen } = nexusDrift;
      if (screen !== 'race') {
        for (const code of pressed) key(code, false);
        return;
      }

      const near = at(vehicle.s + 4);
      const far = at(vehicle.s + 25);
      const curve = Math.acos(Math.min(1, Math.max(-1, near.t.dot(far.t))));
      const targetSpeed = 26 - Math.min(13, curve * 15);
      const target = at(vehicle.s + 7 + vehicle.speed * .26).p.sub(vehicle.position);
      const angle = wrap(Math.atan2(target.x, -target.z) - vehicle.yaw);
      const right = angle > .065;
      const left = angle < -.065;
      const braking = vehicle.speed > targetSpeed + 1.9;
      key('KeyW', !braking);
      key('KeyS', braking);
      key('KeyA', left);
      key('KeyD', right);
      key('Space', Math.abs(angle) > .44 && vehicle.speed > 13 && vehicle.speed < 22);
      requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  });

  const limit = Date.now() + 220000;
  while (Date.now() < limit) {
    const progress = await evaluate(() => ({
      screen: nexusDrift.screen, lap: nexusDrift.race.lap, time: Math.round(nexusDrift.race.time),
      score: nexusDrift.race.bank, checkpoint: nexusDrift.race.checkpoint, distance: Math.round(nexusDrift.vehicle.s),
    }));
    console.log('Playthrough', progress);
    if (progress.screen === 'results') break;
    await delay(9000);
  }
  assert.equal(await evaluate('nexusDrift.screen'), 'results');
  assert.equal(await evaluate('nexusDrift.race.lap'), 2);
  assert(await evaluate("JSON.parse(localStorage.getItem('nexus-bests-afterdark-solo')).time > 0"));
  await click('restart');
  await waitFor("nexusDrift.screen === 'countdown'");
  assert.equal(await evaluate('nexusDrift.race.lap'), 1);
  assert.equal(await evaluate('nexusDrift.race.time'), 0);
  assert.deepEqual(errors, []);
  console.log('Complete keyboard playthrough reached Results, saved a personal best and restarted.');
} finally {
  ws?.close();
  chrome.kill();
  await delay(650);
  if (/^nexus-chrome-[\w-]+$/.test(relative(resolve(tmpdir()), resolve(profile)))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
