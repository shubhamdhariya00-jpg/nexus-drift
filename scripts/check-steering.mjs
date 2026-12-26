import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({ appType: 'custom', server: { middlewareMode: true, hmr: false } });
try {
  const { WheelTracker, defaults } = await vite.ssrLoadModule('/src/input.ts');
  const dt = 1 / 240;
  const radians = Math.PI / 180;
  const aspect = 4 / 3;

  function hands(angle, leftClosed = false, rightClosed = false) {
    const dy = Math.tan(angle * radians) * .42 * aspect / 2;
    return [[.71, .5 - dy, leftClosed], [.29, .5 + dy, rightClosed]].map(([x, y, closed]) => {
      const palm = Array.from({ length: 21 }, () => ({ x, y }));
      palm[0].y += .047;
      for (let i = 0; i < 4; i++) {
        const index = 5 + i * 4;
        const fingerX = x + (.027 - i * .018);
        palm[index] = { x: fingerX, y: y - .013 };
        palm[index + 3] = { x: fingerX, y: y + (closed ? .005 : -.063) };
      }
      palm[4] = { x: x + .067, y: y + .019 };
      return palm;
    });
  }

  function simulate(hz, latency) {
    const tracker = new WheelTracker();
    tracker.begin();
    const stepMs = dt * 1000;
    const period = 1000 / hz;
    let captureAt = 0;
    const response = {};
    for (let now = 0; now < 2580; now += stepMs) {
      if (now + .0001 >= captureAt + latency) {
        let angle = 0;
        if (captureAt >= 1200 && captureAt < 1500) angle = 23;
        if (captureAt >= 1500 && captureAt < 1750) angle = -23;
        if (captureAt >= 1950 && captureAt < 2280) angle = 24;
        // One impossible spike while the player is centered.
        if (captureAt >= 1830 && captureAt < 1830 + period) angle = 49;
        const missing = captureAt >= 2280;
        const pose = captureAt >= 2080 && captureAt < 2280;
        tracker.accept(missing ? [] : hands(angle, pose), captureAt, aspect, now);
        captureAt += period;
      }
      const value = tracker.update(dt, now, defaults);
      if (now > 1200 && now < 1450 && value > .42) response.turn ??= now - 1200;
      if (now > 1500 && now < 1730 && value < -.42) response.reverse ??= now - 1500;
      if (now > 1750 && now < 1825 && Math.abs(value) < .04) response.center ??= now - 1750;
      if (now > 1850 && now < 1945) assert(Math.abs(value) < .025, 'One bad frame leaked into steering');
      if (now > 2080 && now < 2250 && tracker.pedalsAt(now) === 'brake') response.brake ??= now - 2080;
      if (now > 2280 && Math.abs(value) < .05) response.lost ??= now - 2280;
    }
    assert(tracker.calibrated);
    assert(response.turn < (hz === 30 ? 90 : 68), JSON.stringify(response));
    assert(response.reverse < (hz === 30 ? 120 : 88), JSON.stringify(response));
    assert(response.center < 76, JSON.stringify(response));
    assert(response.brake < (hz === 30 ? 100 : 75), JSON.stringify(response));
    assert(response.lost < 145, JSON.stringify(response));
    assert.equal(tracker.pedalsAt(2500), 'coast');
    console.log(`${hz} Hz simulated camera with ${latency} ms processing delay`, Object.fromEntries(
      Object.entries(response).map(([key, value]) => [key, Math.round(value) + ' ms'])));
  }

  simulate(30, 24);
  simulate(60, 14);

  // Replay the cadence and median camera delay measured in the four-rival GPU benchmark.
  const slower = new WheelTracker();
  const gap = 116;
  const arrivalDelay = 65;
  for (let capture = 0; capture <= 1160; capture += gap) {
    slower.accept(hands(0), capture, aspect, capture + arrivalDelay);
  }
  assert(slower.calibrated);
  slower.accept(hands(23), 1276, aspect, 1276 + arrivalDelay);
  for (let now = 1341; now < 1457; now += dt * 1000) slower.update(dt, now, defaults);
  assert(slower.steer > .45);
  const reversedAt = 1392 + arrivalDelay;
  slower.accept(hands(-23), 1392, aspect, reversedAt);
  for (let now = reversedAt; now < reversedAt + 36; now += dt * 1000) slower.update(dt, now, defaults);
  assert(slower.steer < -.42, 'Slow camera needed an extra frame to accept a deliberate reversal');
  console.log('Measured 116 ms camera cadence / 65 ms delay replay: reversal accepted on the first new frame.');
} finally {
  await vite.close();
}
