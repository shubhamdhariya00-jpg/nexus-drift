let detector;
let createDetector;
let delegate = 'CPU';
let failedFrames = 0;
let averageMs = 0;
let lastTwoHands = -Infinity;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const { FilesetResolver, HandLandmarker } = await import(data.module);
      const fileset = await FilesetResolver.forVisionTasks(data.wasm);
      delegate = data.delegate === 'GPU' ? 'GPU' : 'CPU';
      createDetector = () => HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: data.model, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: .50,
        minHandPresenceConfidence: .44,
        minTrackingConfidence: .43,
      });
      try { detector = await createDetector(); }
      catch (error) {
        if (delegate === 'CPU') throw error;
        delegate = 'CPU';
        detector = await createDetector();
      }
      self.postMessage({ type: 'ready', delegate });
    } catch (error) {
      self.postMessage({ type: 'error', message: String(error) });
    }
    return;
  }

  const { frame, time, aspect } = data;
  let resized;
  try {
    const start = performance.now();
    if (data.resize) {
      const width = Math.min(frame.displayWidth, averageMs > 33 && time - lastTwoHands < 360 ? 352 : 448);
      const height = Math.max(1, Math.round(width / aspect));
      resized = await createImageBitmap(frame, { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' });
    }
    const { landmarks } = detector.detectForVideo(resized || frame, time);
    failedFrames = 0;
    if (landmarks.length === 2) lastTwoHands = time;
    const computeMs = performance.now() - start;
    averageMs += (computeMs - averageMs) * .12;
    self.postMessage({ type: 'hands', landmarks, time, aspect, computeMs });
  } catch {
    if (++failedFrames >= 3 && delegate === 'GPU') {
      delegate = 'CPU';
      try {
        detector.close();
        detector = await createDetector();
        self.postMessage({ type: 'delegate-change', delegate });
      } catch (error) {
        self.postMessage({ type: 'error', message: String(error) });
      }
    }
    self.postMessage({ type: 'frame-error' });
  } finally {
    resized?.close();
    frame.close();
  }
};
