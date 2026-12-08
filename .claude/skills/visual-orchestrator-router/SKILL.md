---
name: visual-orchestrator-router
description: Decide and build the visuals of a LiveBoard part: which visual mode, which 3D teaching primitives, when the 3D model takes the screen, camera and label rules for phones and desktops, and how everything is prepared ahead so a class never waits. Use when editing MODEL_PROMPT, the 3D model schema (shared/model3d.ts), the engine (web/src/engine3d.ts), or the Live Tutor's preparation and view switching.
---

# Visual orchestrator: one JSON scene, our own engine

**The AI never writes Three.js, React Three Fiber or video code.** It returns JSON. `parseModel`
(`liveboard/shared/model3d.ts`) checks it, dropping bad parts, clamping numbers and limiting counts, and
`Engine3D` (`liveboard/web/src/engine3d.ts`) renders it. This keeps phones safe and fast, and nothing the AI
writes can run in the page.

## Teaching primitives (prefer them for abstract topics)
| shape | teaches | key fields |
|---|---|---|
| `grid` | tensors, matrices, images, embeddings | `dims:[x,y,z]` 1-16, `cell`, `gap`, `color`→`color2` gradient |
| `stack` | network layers, OSI, CSS boxes, memory | `layers` 2-24 (clamped), `size` of one layer, `gap` |
| `surface` | loss surfaces, any f(x,z), terrain | `fn`: bowl, saddle, plane, ripple, hill, valley, waves |
| anim `roll` | gradient descent on a `surface` | `to`: the start point; the path is real descent |
| `colorspace` | RGB / HSL / HSV | `space`, `count`, `radius` |
| `panel` | the key code or formula beside the model | `lines`: up to 16 short lines |
| `tube` / `arrow` + anim `flow` | anything that moves: data, blood, air | path points, `count` |
| `particles` + `expand` / `orbit` | energy, stars, reactions, waves | `spread`, `glow`, `backdrop:"space"` |

Keep a model to about 25 parts, so it stays light on phones.

## When 3D appears
- **Scheduled:** the plan marks a part `3d` or `video3d`, and the scene sets `view3d` to the step where 3D helps
  most. The model is made in the background while earlier parts play, so at that step the player switches to 3D at once.
- **Live:** "🧊 Explain in 3D" (key X) builds a model of the step on screen, using its narration as context. It
  jumps the 3D queue. Expect about 5-15 s with a real AI; the teacher keeps talking meanwhile.
- `draw` and `code` parts get no model and no video: cheaper, and nothing to wait for.

## Ahead of time, never in the way
- The current part and the next two are prepared at once: drawings (3 at a time), 3D models (3 at a time) and
  video for `video3d` parts. "⚡ Prepare class" prepares every part.
- "✅ Ready to present" lights up when the part on screen is fully made. Nothing plays until the teacher presses
  Start (Space).
- Everything made is saved on the server. With "♻️ Reuse saved designs" on, a later class gets it at no cost.
  Off, each part gets a `variant`: a new design and a new way of teaching, saved as its own copy.

## Devices
- **Tier from the device** (coarse pointer, CPU cores, memory):
  - low (phones): pixel ratio 1, no shadows or glow, 35% particles;
  - mid: ratio 1.5, shadows at 1024;
  - high: ratio 2, full glow.
- **Portrait screens:** the camera pulls back, up to 1.9× (`fit`), so the model fits.
- **Labels** are light DOM tags placed by projection, at most 5 on screens under 600 px wide.
- **One installable web app** (manifest and iOS meta tags) for Android, iOS, Windows and Mac. No store, no download.

## Rules when changing this
- Only add new shapes or fields. Old saved models must still parse.
- Add a `parseModel` test (`liveboard/tests/model3d.test.ts`), and look at the result in a desktop and a phone
  viewport. A Playwright screenshot with swiftshader is enough.
- Glow uses bloom with threshold 0.95: only `glow` parts and emissive effects should bloom. Never flood the frame.
