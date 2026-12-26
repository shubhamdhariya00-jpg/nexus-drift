# NEXUS DRIFT

NEXUS DRIFT is a 3D arcade racer for desktop Chrome on Windows 11. Race two laps around Afterdark's city streets, Breakwater's coast, or Red Mesa's desert quarry. Choose a solo time trial or add up to four AI rivals. Each circuit, coupe, and effect is generated in Three.js. Web Audio generates the engine, tire and countdown sounds.

## Career

Select **Career** for three longer point-to-point stages, starting with Afterdark at 2.24 km. Finish the event to unlock Breakwater at 2.74 km, then Red Mesa at 3.18 km. Finishing in any position unlocks the next stage. Progress is saved in the current browser. Select **Next level** on Results, or hold a right pinch with hands-only mode active. **Quick race** opens the two-lap circuits without career locks.

## Graphics and frame pacing

The coupe uses curved bodywork, shaped glass, wheel arches, multi-spoke wheels, and separate lamp and trim geometry. On High, reflective paint and a small moving shadow map light the cars and nearby road. Contact shadows remain visible at every quality level. Long-route scenery is grouped into sections for camera culling. When frame times rise, dynamic resolution lowers the rendering load and turns off the directional shadows if needed. Low also lowers the resolution ceiling and disables environmental reflections.

The chase camera interpolates the simulation pose, looks ahead along the road, and gradually widens its field of view at speed. The faster powertrain is paired with stronger braking and less sensitive high-speed steering. Webcam steering follows deliberate motion quickly, filters small landmark noise, and recenters early if observations stop arriving. Brief tracking gaps coast. Long gaps pause the event.

Webcam mode starts with a lower pixel budget and uses contact shadows while racing. On a hardware-accelerated browser, the hand model uses the GPU with a CPU fallback. The live video shows during calibration. Enable **Show camera video while racing** in Settings to display it in the race too. Add `?webcam-test=1` to start with four rivals and see frame pacing, camera-to-result delay, and detected gestures. **Run camera benchmark** drives automatically for 25 seconds and turns the camera off afterward. Add `&camera-delegate=cpu` or `&camera-delegate=gpu` to compare processing paths.

## Run on Windows

Install Node.js 22 or newer and desktop Chrome. In PowerShell, open the project directory and install dependencies once:

```powershell
npm.cmd ci
```

Stop any running Vite development or preview servers with Ctrl+C before reinstalling. Windows can lock Rollup's native module while Vite uses it. Once dependencies are installed, start the game:

```powershell
npm.cmd run dev -- --host 127.0.0.1 --port 5173
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) in Chrome. To check the production build, open a second PowerShell window in the same directory:

```powershell
npm.cmd run build
npm.cmd run preview -- --host 127.0.0.1 --port 4173
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). Vite writes the static build to `dist`. The game runs in the browser and needs no backend or account.

## Drive

| Action | Keyboard | Webcam |
| --- | --- | --- |
| Steer | A and D or Left and Right | Hold both hands apart and tilt them like a wheel |
| Accelerate | W or Up | Open both hands |
| Coast | Release W or Up | Close your right hand only |
| Brake and reverse | S or Down | Close your left hand only. Hold it closed to reverse |
| Handbrake | Space | Close both hands |
| Reset at last cleared checkpoint | R, with a 3-second penalty | Hold a left thumb–index pinch |
| Confirm, pause, resume, or restart | Menu buttons or Esc to pause | Hold a right thumb–index pinch |

Choose **Webcam Controls**, allow the camera, and hold your hands still in a relaxed two-handed wheel pose. Then select **Continue** or hold a right pinch for roughly three-quarters of a second. For pinch commands, keep the other hand visible and unpinched. Left and right refer to the two sides of the mirrored preview. The preview displays the current pedal and pinch progress. Standard keyboard pedals and Space are also available in webcam mode.

Turn off **Hands-only controls** in **Settings** for wheel-only steering and optional auto-throttle. Settings also include the dead zone, steering smoothing, maximum wheel angle, preview visibility, and optional Drift Assist. Drift Assist has separate speed and angle thresholds.

After losing a hand, steering returns toward center. Sustained loss pauses the race and timer. Put both hands back in view and select **Resume**. **Recalibrate** and **Switch to Keyboard** are available in the pause menu. Camera permission or model errors offer Retry and Keyboard.

Carry some speed into a turn and tap Space or close both hands while steering to start sliding. Countersteer and straighten out to bank the chain. Hard impacts clear unbanked points. Finish each lap through every checkpoint in order, then cross the finish forward. Race position and the live map help track rivals. Personal bests are saved locally by circuit and event type.

## Webcam runtime and privacy

The application asks for camera permission after **Webcam Controls** is chosen. MediaPipe processes the local camera stream in the browser. The game never uploads, records or stores webcam frames. In hands-only mode the camera stays active on Results so a right pinch can restart the event. **Main menu**, **Change event**, and switching to Keyboard stop the camera. Chrome requires a secure context for camera access. Both loopback URLs above qualify.

The JavaScript API is installed from npm as `@mediapipe/tasks-vision` `0.10.22-rc.20250304` and loaded by a dedicated worker when you choose Webcam. The game transfers one video frame at a time. The worker scales it, runs the model, and sends back the landmarks and processing time. The API fetches the matching WASM loader and binaries from [jsDelivr](https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm/) and the Float16 v1 [Hand Landmarker model](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) from Google. Keyboard mode needs neither download. See the [Google AI Edge Hand Landmarker guide](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web) and [MediaPipe license](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE).

## Verification

With the dev and preview servers running on the ports above, open another PowerShell window and run:

```powershell
node.exe scripts/check-game.mjs
```

The check starts headless Chrome with a temporary profile and uses local port 9228. Set `$env:CHROME_PATH` if Chrome is installed outside the default location. The script checks circuit selection and a rival grid in the production build, then drives the complete solo event through keyboard events on the dev server. It also exercises ordered checkpoints, drift banking and cancellation, and the new hand gestures and tracking-loss flow using synthetic landmarks. Physical camera recognition and responsiveness require a separate hands-on check.

## Source layout

- `src/vehicle.ts` applies shared fixed-step driving physics and wall collisions.
- `src/race.ts` handles timing, checkpoints, lap validation, resets and drift scoring.
- `src/track.ts` defines the circuit and converts positions to track coordinates.
- `src/opponents.ts` drives AI rivals through the same physics and race rules and computes the running order.
- `src/input.ts` handles keyboard input, the hand tracker and configurable steering.
- `src/gestures.ts` interprets palm and finger landmarks as pedals and commands.
- `src/view.ts` builds scenery, the car, the chase camera and the bounded visual effects.
- `src/scenery.ts` generates road materials, light falloff, coastal scenery and quarry formations.
- `src/sound.ts` generates the game audio.
- `src/main.ts` connects the menus, input, simulation and HUD.
