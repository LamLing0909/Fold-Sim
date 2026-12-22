# `<fold-sim>` Web Component

Reusable 3D WebGL folding simulator for corrugated cardboard / architectural rabbet-joint (`留皮半切`) models. Accepts a declarative JSON geometry spec, separates the pure outer skin (`A` paper / one-sided rabbet groove) from the inner core + `B` paper, supports mobile touch pinch-zoom & pan, and exposes Agent-observable inspection and capture APIs.

## Quick Start

```html
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script src="./fold-sim-component.js"></script>

<fold-sim id="sim" fold="90" explode="0" camera="bottom">
  <script type="application/json">
    {
      "name": "Boat Bow",
      "thickness": 3.0,
      "skinThickness": 0.22,
      "wallHeight": 9.0,
      "deck": [[0, 39.5], [4.8, 37.7], [9.5, 33.5], [15.74, 25.5], [19, 16], [19, 0], [-19, 0]]
    }
  </script>
</fold-sim>
```

Open `demo.html` in any browser to test interactively.

## JSON Schema

- `name` *(string, optional)*: Display label in reports.
- `thickness` *(number, default `3.0`)*: Total board thickness in mm.
- `skinThickness` *(number, default `0.22`)*: Pure outer skin A layer thickness in mm.
- `wallHeight` *(number, default `6.0 + thickness`)*: Wall flap height in mm.
- `deck` *(array of `[x, y]`)*: Closed polygon vertices in mm.
- `edges` *(optional array)*: `{ id, from, to, targetAngle, rabbetWidth, miter }`. Defaults to `targetAngle: 90`, `rabbetWidth: thickness`, `miter: "auto"` (`t * tan(alpha / 2)`).

## Agent-Observable API

- `el.spec = jsonObject` — Load or swap geometry.
- `el.setFold(angleDeg)` — Jump to a fold angle (`0..180`) and return `inspect()`.
- `el.setThickness(t)` — Override thickness and return `inspect()`.
- `el.setExplode(mm)` — Separate pure outer skin A from inner core+B.
- `el.setCamera('top' | 'bottom' | 'iso' | { yaw, pitch, dist, target })`
- `el.inspect()` — Return structured JSON collision report for current angle.
- `el.sweepAudit(steps = 10)` — Sweep `0° -> maxTargetAngle` and return worst-case collision JSON.
- `el.capture(angleDeg, cam)` — Synchronous render returning PNG `dataURL` for vision inspection.

## Events

- `fold-change`: `{ fold, report }`
- `collision-report`: `{ ok, maxDeckOverlapMm2, maxMiterOverlapMm2, edges }`

## Push to GitHub

```bash
unzip fold-sim-web-component.zip
cd fold-sim
git remote add origin https://github.com/<your-user>/<your-repo>.git
git branch -M main
git push -u origin main
```

## License

Non-Commercial, No-Claude License — see [LICENSE](./LICENSE). Commercial use or any use involving Anthropic / Claude requires prior written permission from M.N Ling (`lamling0909@gmail.com`).
