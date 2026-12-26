import './style.css';
import { defaults, HOLD_MS, Input, LOSS_MS, Webcam } from './input';
import type { Settings } from './input';
import { LAPS, PENALTY, Race, STEP, timeText } from './race';
import { at, careerOrder, checkpoints, circuit, circuitId, circuits, finishLine, gridStart, length, setCircuit, sprint, stations } from './track';
import type { CircuitId } from './track';
import { makeRivals, raceOrder, resolveTraffic, standing } from './opponents';
import type { Rival } from './opponents';
import { TOP_SPEED, Vehicle } from './vehicle';
import { View } from './view';
import { Sound } from './sound';
import { WebcamRaceTest } from './webcam-test';

type Screen = 'home' | 'choose' | 'controls' | 'settings' | 'calibrate' | 'countdown' | 'race' | 'paused' | 'lost' | 'results';
type Bests = { time: number; lap: number; score: number };

const get = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
function load<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T ?? fallback; }
  catch { return fallback; }
}
function save(key: string, data: unknown) {
  try { localStorage.setItem(key, JSON.stringify(data)); }
  catch { /* Private or restricted browser storage. */ }
}

const game = get('game');
const testMode = new URLSearchParams(location.search).has('webcam-test');
const webcamTest = testMode ? new WebcamRaceTest(game) : null;
const completedLevels = new Set(load<CircuitId[]>('nexus-career', []).filter(id => careerOrder.includes(id)));
const unlocked = (id: CircuitId) => careerOrder.slice(0, careerOrder.indexOf(id)).every(level => completedLevels.has(level));
const nextStage = () => careerOrder[careerOrder.indexOf(circuitId) + 1];
const eventSettings = load<{ track: CircuitId; opponents: number }>('nexus-event', { track: 'afterdark', opponents: 3 });
if (!Object.hasOwn(circuits, eventSettings.track)) eventSettings.track = 'afterdark';
if (![0, 1, 2, 3, 4].includes(eventSettings.opponents)) eventSettings.opponents = 3;
if (testMode) eventSettings.opponents = 4;
setCircuit(eventSettings.track);
const vehicle = new Vehicle();
let race = new Race();
let view = new View(game);
let rivals: Rival[] = [];
let traffic = [vehicle];
const input = new Input();
const webcam = new Webcam(get('video'), get('hands'));
const sound = new Sound();
const settings = { ...defaults, ...load<Partial<Settings>>('nexus-settings', {}) };
if (!load('nexus-controls-v4', false)) {
  if (settings.smoothing === .085 || settings.smoothing === .06) settings.smoothing = defaults.smoothing;
  save('nexus-settings', settings);
  save('nexus-controls-v4', true);
}
const bestKey = () => `nexus-bests-${sprint ? 'career-' : ''}${circuitId}-${eventSettings.opponents ? 'race' : 'solo'}`;
const readBest = () => load<Bests | null>(bestKey(), !sprint && circuitId === 'afterdark' && eventSettings.opponents === 0
  ? load<Bests | null>('nexus-bests', null) : null);
let best = readBest();
let screen: Screen = 'home';
let settingsBack: Screen = 'home';
let mode: 'keyboard' | 'webcam' = 'keyboard';
let resumeTo: 'race' | 'countdown' = 'race';
let inEvent = false;
let cameraReady = false;
let cameraRequest = 0;
let calibrationStatus = '';
let countdown = 3;
let previousCount = 0;
let goUntil = 0;
let noticeUntil = 0;
let accumulator = 0;
let last = performance.now();
let lastDraw = -Infinity;
let lastDrawnScreen: Screen | undefined;
let lastImpact = -Infinity;
let mapUpdatedAt = 0;
let lastHud = 0;
let mapProject = (x: number, z: number): readonly [number, number] => [x, z];
const mapBase = document.createElement('canvas');
mapBase.width = 192;
mapBase.height = 108;

const status = (id: string, value: string) => {
  const element = get(id);
  if (element && element.textContent !== value) element.textContent = value;
};
const show = (id: string, visible: boolean) => get(id).classList.toggle('hidden', !visible);
const button = (action: string, text: string, primary = false) =>
  `<button class="${primary ? 'primary' : ''}" data-action="${action}">${text}</button>`;
const actions = (...buttons: string[]) => `<div class="actions">${buttons.join('')}</div>`;
const field = (name: keyof Settings, label: string, min?: number, max?: number, step?: number, suffix = '') => {
  const value = settings[name];
  const control = typeof value === 'boolean'
    ? `<input data-setting="${name}" type="checkbox" ${value ? 'checked' : ''}>`
    : `<output id="out-${name}">${value}${suffix}</output><input data-setting="${name}" data-suffix="${suffix}" type="range" min="${min}" max="${max}" step="${step}" value="${value}">`;
  return `<label class="setting"><span>${label}</span>${control}</label>`;
};

function dialog(label: string, title: string, body: string) {
  status('panel-label', label);
  status('panel-title', title);
  get('panel-body').innerHTML = body;
}

function eventPicker() {
  const tracks = careerOrder.map((id, index) =>
    `<option value="${id}" ${id === circuitId ? 'selected' : ''} ${sprint && !unlocked(id) ? 'disabled' : ''}>${sprint ? `Level ${index + 1} · ` : ''}${circuits[id].name}${sprint && !unlocked(id) ? ' (locked)' : ''}</option>`).join('');
  const grids = [0, 1, 2, 3, 4].map(count =>
    `<option value="${count}" ${count === eventSettings.opponents ? 'selected' : ''}>${count ? `${count} AI ${count === 1 ? 'rival' : 'rivals'}` : 'Solo time trial'}</option>`).join('');
  return `<div class="event-options"><label class="setting">Circuit <select id="event-track">${tracks}</select></label>
    <p id="event-location">${circuit.location}${sprint ? ` · ${((finishLine() - gridStart()) / 1000).toFixed(2)} km` : ''}</p>
    ${sprint ? '<p>Finish each sprint to unlock the next route.</p>' : ''}
    <label class="setting">Grid <select id="event-grid">${grids}</select></label></div>`;
}

function finishOrder() {
  if (!rivals.length) return '';
  const rows = raceOrder(vehicle, race, rivals).map((entry, index) =>
    `<div><span>${index + 1}. ${entry.name}</span><strong>${entry.race.finished ? timeText(entry.race.time) : 'On track'}</strong></div>`);
  return `<h3>Standings</h3><div class="results">${rows.join('')}</div>`;
}

function setScreen(next: Screen) {
  screen = next;
  game.dataset.screen = next;
  view.setWebcamBudget(mode === 'webcam');
  const active = next === 'race' || next === 'countdown';
  show('home', next === 'home');
  show('hud', active);
  show('pause-button', active);
  show('panel', next !== 'home' && !active);
  show('countdown', false);
  accumulator = 0;

  switch (next) {
    case 'home':
      status('personal', best ? `BEST  ${timeText(best.time)}   /   DRIFT  ${best.score.toLocaleString()}` : '');
      break;
    case 'choose':
      dialog(sprint ? 'POINT-TO-POINT' : '2 LAPS', sprint ? 'Career' : 'Quick race', eventPicker() + actions(button('camera', 'Webcam Controls', true), button('keyboard', 'Keyboard'), button('home', 'Back')));
      break;
    case 'controls':
      dialog('DRIVING', 'Controls', `<div class="bindings">
        <div>Accelerate <strong>W / ↑</strong></div><div>Brake / reverse <strong>S / ↓</strong></div>
        <div>Steer <strong>A D / ← →</strong></div><div>Handbrake <strong>SPACE</strong></div>
        <div>Reset car (+${PENALTY}s) <strong>R</strong></div><div>Pause <strong>ESC</strong></div>
        </div><h3>Webcam</h3><div class="bindings gesture-bindings">
        <div>Steer <strong>Tilt your hands</strong></div><div>Accelerate <strong>Open both hands</strong></div>
        <div>Coast <strong>Close your right hand</strong></div><div>Brake / reverse <strong>Close your left hand</strong></div>
        <div>Handbrake <strong>Close both hands</strong></div><div>Reset (+${PENALTY}s) <strong>Hold a left pinch</strong></div>
        <div>Start / pause / resume / restart <strong>Hold a right pinch</strong></div>
        </div>${actions(button('home', 'Back'))}`);
      break;
    case 'settings':
      dialog('PREFERENCES', 'Settings', `<div class="settings">
        <label class="setting">Graphics <select data-setting="high"><option value="high" ${settings.high ? 'selected' : ''}>High</option><option value="low" ${!settings.high ? 'selected' : ''}>Low</option></select></label>
        ${field('mute', 'Mute audio')}${field('preview', 'Show calibration preview')}${field('racePreview', 'Show camera video while racing')}
        ${field('handPedals', 'Hands-only controls')}
        ${field('throttle', 'Auto-throttle with wheel only')}
        ${field('assist', 'Hands-only drift assist')}${field('deadZone', 'Steering dead zone', 0, 12, 1, '°')}
        ${field('smoothing', 'Steering smoothing', .015, .23, .005, ' s')}${field('maxAngle', 'Maximum wheel angle', 15, 50, 1, '°')}
        ${field('assistAngle', 'Drift assist angle', 10, 40, 1, '°')}${field('assistSpeed', 'Drift assist speed', 30, 100, 1, ' km/h')}
        </div>${actions(button('settings-back', 'Back', true))}`);
      break;
    case 'calibrate':
      dialog('WEBCAM CONTROLS', 'Calibrate', `<p id="calibration-status" aria-live="polite"></p>
        ${settings.handPedals ? '<p>Once calibrated, hold a right thumb–index pinch to continue. Keep your left hand visible.</p>' : ''}
        <progress class="progress" id="calibration-progress" max="${HOLD_MS}" value="0" aria-label="Calibration progress"></progress>
        ${actions(button('calibrated', 'Continue', true), ...(testMode ? [button('camera-benchmark', 'Run camera benchmark')] : []),
          button('camera', 'Retry camera'), button('keyboard', 'Switch to Keyboard'), button(inEvent ? 'calibration-back' : 'home', 'Back'))}`);
      status('calibration-status', calibrationStatus);
      break;
    case 'paused':
    case 'lost':
      dialog(inEvent ? circuit.name.toUpperCase() : 'WEBCAM CONTROLS', next === 'lost' ? 'Tracking paused' : 'Paused',
        `<p id="pause-status" aria-live="polite"></p>${actions(button('resume', 'Resume', true),
        ...(mode === 'webcam' ? [button('recalibrate', 'Recalibrate'), button('keyboard', 'Switch to Keyboard')] : [button('camera', 'Switch to Webcam')]),
        button('settings', 'Settings'), button('restart', 'Restart race'), button('home', 'Main menu'))}`);
      break;
    case 'results':
      dialog(`${circuit.name.toUpperCase()} · EVENT COMPLETE`, 'Results', `<div class="results">
        ${rivals.length ? `<div>Finish position <strong>${standing(vehicle, race, rivals)} / ${rivals.length + 1}</strong></div>` : ''}
        <div>Total time <strong>${timeText(race.time)}</strong></div>
        ${sprint ? '' : `<div>Best lap <strong>${timeText(race.bestLap)}</strong></div>`}
        <div>Drift score <strong>${race.bank.toLocaleString()}</strong></div>
        <div>Personal best <strong>${timeText(best!.time)}</strong></div>
        ${sprint ? '' : `<div>Personal best lap <strong>${timeText(best!.lap)}</strong></div>`}
        <div>Personal best drift <strong>${best!.score.toLocaleString()}</strong></div></div>${finishOrder()}
        ${sprint ? `<p>${nextStage() ? `${circuits[nextStage()].name} unlocked.` : 'Career complete.'}</p>` : ''}
        ${mode === 'webcam' && settings.handPedals ? `<p>Hold a right pinch to ${sprint && nextStage() ? 'start the next level' : 'race again'}.</p>` : ''}
        ${actions(...(sprint && nextStage() ? [button('next-stage', `Next level · ${circuits[nextStage()].name}`, true)] : []),
          button('restart', 'Restart race', !sprint || !nextStage()), button(sprint ? 'career' : 'play', 'Change event'), button('home', 'Main menu'))}`);
      break;
  }
  if (!active) {
    input.keys.clear();
    const region = next === 'home' ? get('home') : get('panel');
    region.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }
}

function newRace() {
  race = new Race();
  vehicle.reset(gridStart());
  rivals = makeRivals(eventSettings.opponents);
  traffic = [vehicle, ...rivals.map(rival => rival.car)];
  view.setRivals(rivals);
  view.reset();
  countdown = 3;
  previousCount = 0;
  noticeUntil = goUntil = 0;
  show('notice', false);
  inEvent = true;
  resumeTo = 'countdown';
  if (mode === 'webcam' && !webcamTest?.automatic && (!webcam.tracker.calibrated || !webcam.tracker.present(performance.now()))) {
    if (cameraReady) calibrate();
    else void startCamera();
  } else setScreen('countdown');
}

function finish() {
  inEvent = false;
  if (mode === 'webcam' && !settings.handPedals) disconnectCamera();
  best = {
    time: Math.min(best?.time ?? Infinity, race.time),
    lap: Math.min(best?.lap ?? Infinity, race.bestLap),
    score: Math.max(best?.score ?? 0, race.bank),
  };
  save(bestKey(), best);
  if (sprint) {
    completedLevels.add(circuitId);
    save('nexus-career', [...completedLevels]);
  }
  setScreen('results');
}

function changeRoute(id: CircuitId, career: boolean) {
  if (id === circuitId && career === sprint) return;
  setCircuit(id, career);
  vehicle.reset(gridStart());
  rivals = [];
  traffic = [vehicle];
  view.dispose();
  view = new View(game);
  view.quality = settings.high;
  view.resize();
  updateCircuit();
  best = readBest();
}

function advanceCareer() {
  const next = nextStage();
  if (!sprint || !next || !unlocked(next)) return;
  changeRoute(next, true);
  newRace();
}

function cameraStatus(message: string) {
  calibrationStatus = message;
  status('calibration-status', message);
}

function calibrate() {
  if (!cameraReady || !webcam.running) {
    void startCamera();
    return;
  }
  webcam.tracker.begin();
  cameraStatus('Hold both hands at a comfortable wheel angle.');
  setScreen('calibrate');
}
async function startCamera() {
  const request = ++cameraRequest;
  mode = 'webcam';
  cameraReady = false;
  cameraStatus('Requesting camera access…');
  setScreen('calibrate');
  const profile = testMode ? new URLSearchParams(location.search).get('camera-delegate') : null;
  const preferGpu = profile === 'gpu' || (profile !== 'cpu' && view.preferGpuCamera);
  const ready = await webcam.start(cameraStatus, preferGpu ? 'GPU' : 'CPU');
  if (request === cameraRequest) cameraReady = ready;
}
function disconnectCamera() {
  if (webcamTest) webcamTest.automatic = false;
  cameraRequest++;
  webcam.stop();
  cameraReady = false;
}
function pause(lost = false) {
  if (screen === 'countdown' || screen === 'race') resumeTo = screen;
  setScreen(lost ? 'lost' : 'paused');
}
function resume() {
  if (mode === 'webcam' && !webcamTest?.automatic && (!webcam.tracker.present(performance.now()) || !webcam.tracker.calibrated)) return;
  setScreen(resumeTo);
}
function keyboard() {
  const switching = mode === 'webcam' && inEvent;
  mode = 'keyboard';
  disconnectCamera();
  if (switching) resume();
  else newRace();
}

game.addEventListener('click', event => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!target) return;
  sound.start();
  switch (target.dataset.action) {
    case 'play':
    case 'career':
      disconnectCamera();
      mode = 'keyboard';
      if (target.dataset.action === 'career') {
        changeRoute(careerOrder.find(id => !completedLevels.has(id) && unlocked(id)) ?? careerOrder[0], true);
      } else changeRoute(eventSettings.track, false);
      setScreen('choose');
      break;
    case 'next-stage': advanceCareer(); break;
    case 'controls': setScreen('controls'); break;
    case 'settings': settingsBack = screen; setScreen('settings'); break;
    case 'settings-back': setScreen(settingsBack); break;
    case 'camera': void startCamera(); break;
    case 'camera-benchmark':
      if (!webcamTest || !cameraReady || screen !== 'calibrate') break;
      webcamTest.startAutomatic();
      eventSettings.opponents = 4;
      newRace();
      break;
    case 'calibrated':
      if (!webcam.tracker.calibrated || !webcam.tracker.present(performance.now())) break;
      if (inEvent) resume();
      else newRace();
      break;
    case 'keyboard': keyboard(); break;
    case 'resume': resume(); break;
    case 'recalibrate': calibrate(); break;
    case 'calibration-back': if (cameraReady) pause(true); else keyboard(); break;
    case 'restart': newRace(); break;
    case 'home':
      disconnectCamera();
      inEvent = false;
      mode = 'keyboard';
      vehicle.reset(gridStart());
      rivals = [];
      traffic = [vehicle];
      view.setRivals(rivals);
      view.reset();
      setScreen('home');
      break;
    default: if (target.id === 'pause-button') pause();
  }
});
game.addEventListener('input', event => {
  const target = event.target as HTMLInputElement | HTMLSelectElement;
  if (target.id === 'event-track') {
    const id = target.value as CircuitId;
    if (!Object.hasOwn(circuits, id) || id === circuitId || (sprint && !unlocked(id))) return;
    if (!sprint) eventSettings.track = id;
    changeRoute(id, sprint);
    status('event-location', circuit.location + (sprint ? ` · ${((finishLine() - gridStart()) / 1000).toFixed(2)} km` : ''));
    save('nexus-event', eventSettings);
    return;
  }
  if (target.id === 'event-grid') {
    eventSettings.opponents = Number(target.value);
    best = readBest();
    save('nexus-event', eventSettings);
    return;
  }
  const name = target.dataset.setting as keyof Settings | undefined;
  if (!name) return;
  const value = target instanceof HTMLSelectElement ? target.value === 'high'
    : target.type === 'checkbox' ? target.checked : Number(target.value);
  Object.assign(settings, { [name]: value });
  if (name === 'high') {
    view.quality = settings.high;
    view.resize();
  }
  status(`out-${name}`, `${value}${target.dataset.suffix || ''}`);
  save('nexus-settings', settings);
});

const drivingKeys = ['KeyW', 'ArrowUp', 'KeyA', 'ArrowLeft', 'KeyS', 'ArrowDown', 'KeyD', 'ArrowRight', 'Space', 'KeyR', 'Escape'];
window.addEventListener('keydown', event => {
  const active = screen === 'race' || screen === 'countdown';
  if (active && drivingKeys.includes(event.code)) {
    event.preventDefault();
    input.keys.add(event.code);
  }
  if (event.repeat) return;
  if (event.code === 'Escape') {
    if (active) pause();
    else if (screen === 'paused' || screen === 'lost') resume();
    else if (screen === 'settings') setScreen(settingsBack);
  }
  if (event.code === 'KeyR' && screen === 'race') resetPosition(performance.now());
});
window.addEventListener('keyup', event => input.keys.delete(event.code));
window.addEventListener('blur', () => input.keys.clear());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (screen === 'race' || screen === 'countdown')) pause();
});
window.addEventListener('pagehide', disconnectCamera);

function resetPosition(now: number) {
  race.resetCar(vehicle);
  view.reset();
  noticeUntil = now + 1650;
  status('notice', `RESET  +${PENALTY}s`);
}

function prepareMap() {
  const map = mapBase;
  const ctx = map.getContext('2d')!;
  const xs = stations.map(({ p }) => p.x);
  const zs = stations.map(({ p }) => p.z);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const zMin = Math.min(...zs);
  const zMax = Math.max(...zs);
  const scale = Math.min((map.width - 17) / (xMax - xMin), (map.height - 17) / (zMax - zMin));
  mapProject = (x: number, z: number) => [map.width / 2 + (x - (xMin + xMax) / 2) * scale, map.height / 2 + (z - (zMin + zMax) / 2) * scale];
  ctx.clearRect(0, 0, map.width, map.height);
  ctx.beginPath();
  stations.forEach(({ p }, index) => index ? ctx.lineTo(...mapProject(p.x, p.z)) : ctx.moveTo(...mapProject(p.x, p.z)));
  if (!sprint) ctx.closePath();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#94b4a7';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(...mapProject(stations[0].p.x, stations[0].p.z), 4, 0, 2 * Math.PI);
  ctx.fillStyle = '#b8ffd8';
  ctx.fill();
  if (sprint) {
    const { p } = stations[stations.length - 1];
    const [x, y] = mapProject(p.x, p.z);
    ctx.fillRect(x - 3, y - 3, 6, 6);
  }
}

function drawMap(live = false) {
  const map = get<HTMLCanvasElement>(live ? 'race-map' : 'map');
  const ctx = map.getContext('2d')!;
  ctx.clearRect(0, 0, map.width, map.height);
  ctx.drawImage(mapBase, 0, 0);
  if (!live) return;
  for (const car of traffic) {
    ctx.beginPath();
    ctx.arc(...mapProject(car.position.x, car.position.z), car === vehicle ? 5 : 3.8, 0, 2 * Math.PI);
    ctx.fillStyle = car === vehicle ? '#e7fff0' : '#ffaa7d';
    ctx.fill();
  }
}

function updateCircuit() {
  game.dataset.circuit = circuitId;
  status('circuit-name', circuit.name);
  status('event-format', sprint ? 'SPRINT' : '2 LAPS');
  status('distance', ((sprint ? finishLine() - gridStart() : length * LAPS) / 1000).toFixed(2));
  prepareMap();
  drawMap();
}
updateCircuit();
get<HTMLProgressElement>('speed-bar').max = TOP_SPEED * 3.6;
view.quality = settings.high;
view.resize();
setScreen(testMode ? 'choose' : 'home');

const driveFrame = (now: number) => {
  const frameTime = (now - last) / 1000;
  const dt = Math.max(0, Math.min(.15, frameTime));
  last = now;
  view.freeFrameBudget(frameTime, screen === 'race');
  const camera = mode === 'webcam';
  const tracker = webcam.tracker;
  const raceScreen = screen === 'race' || screen === 'countdown';
  const preview = camera && (raceScreen ? settings.racePreview : settings.preview) && (cameraReady || screen === 'calibrate');
  show('preview', camera);
  get('preview').classList.toggle('quiet-video', !preview);
  if (camera) webcam.poll(now, preview);
  const steering = camera ? tracker.update(dt, now, settings) : 0;
  const present = tracker.present(now);
  if (preview) {
    status('steering-angle', present ? `${Math.round((tracker.angle - (tracker.calibrated ? tracker.neutral : 0)) * 180 / Math.PI)}°` : '—');
    get('steer-dot').style.left = `${50 + steering * 49}%`;
    status('pedal-state', present && settings.handPedals ? tracker.gestures.pedals.toUpperCase() : 'STEERING');
    show('gesture-meter', settings.handPedals && tracker.gestures.progress > 0);
    get<HTMLProgressElement>('gesture-meter').value = tracker.gestures.progress;
  }
  if (screen === 'calibrate') {
    const calibrationProgress = get<HTMLProgressElement>('calibration-progress');
    calibrationProgress.value = present ? tracker.hold : 0;
    const ready = tracker.calibrated && present;
    const continueButton = game.querySelector<HTMLButtonElement>('[data-action=calibrated]')!;
    continueButton.disabled = !ready;
    continueButton.classList.toggle('hidden', !ready);
    game.querySelector('[data-action=camera]')!.classList.toggle('hidden', cameraReady || !calibrationStatus.includes('Retry'));
    game.querySelector('[data-action=camera-benchmark]')?.classList.toggle('hidden', !cameraReady);
    if (cameraReady) status('calibration-status', ready ? 'Neutral steering saved.' : 'Hold both hands at a comfortable wheel angle.');
  }
  if (screen === 'paused' || screen === 'lost') {
    const canResume = !camera || webcamTest?.automatic || (present && tracker.calibrated);
    const resumeButton = game.querySelector<HTMLButtonElement>('[data-action=resume]')!;
    resumeButton.disabled = !canResume;
    status('pause-status', camera ? canResume ? settings.handPedals ? 'Both hands detected. Hold a right pinch to resume.' : 'Both hands detected.'
      : 'Bring both hands back into view.' : '');
  }

  if (camera && !webcamTest?.automatic && (screen === 'race' || screen === 'countdown') && now - tracker.lastHands > LOSS_MS) pause(true);

  const gesture = tracker.gestures.takeAction();
  if (camera) webcamTest?.record(now, frameTime, webcam, screen === 'race' && rivals.length === 4, gesture);
  if (webcamTest?.automatic && webcamTest.complete) {
    webcamTest.automatic = false;
    disconnectCamera();
    inEvent = false;
    mode = 'keyboard';
    setScreen('choose');
  }
  if (camera && !webcamTest?.automatic && present && settings.handPedals) {
    if (gesture === 'reset' && screen === 'race') resetPosition(now);
    if (gesture === 'confirm') {
      if (screen === 'calibrate' && tracker.calibrated) inEvent ? resume() : newRace();
      else if (screen === 'race' || screen === 'countdown') pause();
      else if (screen === 'paused' || screen === 'lost') resume();
      else if (screen === 'results') {
        if (sprint && nextStage()) advanceCareer();
        else newRace();
      }
    }
  }

  if (screen === 'countdown') {
    const count = Math.ceil(countdown);
    if (count !== previousCount) {
      previousCount = count;
      sound.beep();
    }
    countdown -= dt;
    status('countdown', String(count));
    show('countdown', true);
    if (countdown <= 0) {
      sound.beep(true);
      setScreen('race');
      goUntil = now + 760;
    }
  }
  const pedals = tracker.pedalsAt(now);
  const command = webcamTest?.automatic ? webcamTest.drive(vehicle)
    : input.read(camera, steering, vehicle.speed, settings, tracker.wheelAt(now), pedals, tracker.steeringFresh(now));
  if (screen === 'race') {
    accumulator += dt;
    while (accumulator >= STEP) {
      vehicle.step(STEP, command);
      for (const rival of rivals) rival.step(STEP, traffic);
      resolveTraffic(traffic);
      race.step(STEP, vehicle);
      accumulator -= STEP;
      if (vehicle.impact > 4 && now - lastImpact > 240) {
        sound.beep(false, true);
        lastImpact = now;
      }
      if (race.finished) {
        finish();
        break;
      }
    }
    if (now < goUntil) status('countdown', 'GO');
    show('countdown', now < goUntil);
  }
  show('notice', screen === 'race' && now < noticeUntil);
  if ((screen === 'race' || screen === 'countdown') && now - lastHud > 48) {
    lastHud = now;
    status('race-time', timeText(race.time));
    status('lap-label', sprint ? 'ROUTE' : 'LAP');
    status('lap', sprint ? `${Math.max(0, Math.min(100, Math.floor((vehicle.s - gridStart()) / (finishLine() - gridStart()) * 100)))}%` : `${race.lap} / ${LAPS}`);
    status('speed', String(Math.round(vehicle.speed * 3.6)).padStart(3, '0'));
    get<HTMLProgressElement>('speed-bar').value = vehicle.speed * 3.6;
    status('score', race.bank.toLocaleString());
    status('chain', `+${Math.floor(race.drift)}  ×${race.multiplier}`);
    show('position-box', rivals.length > 0);
    if (rivals.length) status('position', `${standing(vehicle, race, rivals)} / ${rivals.length + 1}`);
    if (now - mapUpdatedAt > 70) {
      mapUpdatedAt = now;
      drawMap(true);
    }
    status('driving-mode', webcamTest?.automatic ? 'Camera benchmark · Automatic driving' : camera
      ? settings.handPedals ? `Webcam · ${present ? pedals : 'Tracking'} · Right pinch pauses`
        : `Webcam · ${settings.throttle ? 'Auto throttle' : 'Manual throttle'} · ${settings.assist ? 'Drift assist' : 'Space handbrake'}`
      : 'Keyboard · Esc pause');
  }
  sound.update(settings.mute, screen === 'race' || screen === 'countdown', vehicle.speed, Math.abs(vehicle.slip), command.throttle);
  // Menus and calibration cover a stationary scene. Give hand tracking the frame budget.
  if (screen === 'race' || screen === 'countdown' || screen !== lastDrawnScreen || now - lastDraw > 85) {
    const drawDt = Math.min(.12, Math.max(0, (now - lastDraw) / 1000));
    lastDraw = now;
    lastDrawnScreen = screen;
    view.render(vehicle, drawDt, !inEvent, screen === 'race', command.brake || command.handbrake, rivals,
      screen === 'race' ? accumulator / STEP : 1);
  }
  requestAnimationFrame(driveFrame);
};
requestAnimationFrame(driveFrame);

if (import.meta.env.DEV) {
  Object.defineProperty(window, 'nexusDrift', { value: {
    vehicle, webcam, tracker: webcam.tracker,
    get race() { return race; },
    get rivals() { return rivals; },
    get track() { return { at, checkpoints, finishLine, length }; },
    get screen() { return screen; },
  } });
}
