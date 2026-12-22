/**
 * <fold-sim> — Reusable Web Component for 3D Cardboard / Rabbet-Joint Fold Simulation
 *
 * Usage:
 *   <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
 *   <script src="./fold-sim-component.js"></script>
 *   <fold-sim id="sim" fold="90" explode="0" camera="bottom">
 *     <script type="application/json">
 *       {
 *         "name": "Boat Bow",
 *         "thickness": 3.0,
 *         "skinThickness": 0.22,
 *         "wallHeight": 9.0,
 *         "deck": [[0, 39.5], [4.8, 37.7], [9.5, 33.5], [15.7, 25.5], [19, 16], [19, 0], [-19, 0], [-19, 16], [-15.7, 25.5], [-9.5, 33.5], [-4.8, 37.7]],
 *         "edges": [
 *           { "id": "bow-r0", "from": 0, "to": 1, "targetAngle": 90, "rabbetWidth": 3.0, "miter": "auto" },
 *           { "id": "bow-r1", "from": 1, "to": 2, "targetAngle": 90, "rabbetWidth": 3.0, "miter": "auto" }
 *         ]
 *       }
 *     </script>
 *   </fold-sim>
 *
 * Agent-Observable API:
 *   el.spec = jsonObject          // Set or replace geometry JSON spec
 *   el.setFold(angleDeg)          // Jump to specific fold angle (0..180)
 *   el.setThickness(t)            // Override material thickness (mm)
 *   el.setExplode(mm)             // Separate pure outer skin A from inner core+B (mm)
 *   el.setCamera(presetOrObj)     // 'top' | 'bottom' | 'iso' | { yaw, pitch, dist, target }
 *   el.inspect()                  // Returns structured JSON collision report at current angle
 *   el.sweepAudit(steps = 10)     // Sweeps 0 -> max targetAngle; returns worst-case JSON report
 *   el.capture(angleDeg, cam)     // Synchronous render & returns PNG dataURL for vision agents
 */

class FoldSimElement extends HTMLElement {
  static get observedAttributes() {
    return ['fold', 'explode', 'camera', 'spec'];
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._spec = null;
    this._fold = 90;
    this._explode = 0;
    this._yaw = -0.65;
    this._pitch = -0.65;
    this._dist = 95;
    this._target = { x: 0, y: 0, z: -2 };
    this._dragMode = 'rotate';
    this._orthoMode = false;
    this._ptrs = new Map();
    this._lastPinchDist = null;
    this._lastPinchMid = null;
    this._dragging = false;
    this._lx = 0;
    this._ly = 0;
    this._animId = null;
    this._renderedOnce = false;
  }

  connectedCallback() {
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          position: relative;
          width: 100%;
          height: 360px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          touch-action: none;
        }
        #stage { width: 100%; height: 100%; display: block; }
        .hud {
          position: absolute; right: 8px; top: 8px;
          display: flex; flex-direction: column; gap: 5px; z-index: 4;
        }
        .hud button {
          width: 32px; height: 32px; padding: 0;
          border-radius: 7px; border: 1px solid #cbd5e1;
          background: rgba(255,255,255,0.92); color: #0f172a;
          font-size: 13px; font-weight: 700; cursor: pointer;
        }
        .hud button.active { background: #0f4c81; color: #fff; border-color: #0f4c81; }
        .badge {
          position: absolute; left: 8px; top: 8px; z-index: 4;
          padding: 3px 9px; border-radius: 999px;
          font-size: 11px; font-weight: 700; pointer-events: none;
          background: #d1fae5; color: #065f46;
        }
        .badge.err { background: #fee2e2; color: #991b1b; }
      </style>
      <div id="stage"></div>
      <div id="badge" class="badge">Ready</div>
      <div class="hud">
        <button id="zi" title="Zoom In">+</button>
        <button id="zo" title="Zoom Out">-</button>
        <button id="dm" title="Toggle Rotate/Pan">R</button>
        <button id="ex" title="Explode Skin">L</button>
        <button id="rs" title="Reset View">↺</button>
      </div>
    `;

    this._stage = this.shadowRoot.getElementById('stage');
    this._badge = this.shadowRoot.getElementById('badge');

    if (this.hasAttribute('fold')) this._fold = parseFloat(this.getAttribute('fold')) || 0;
    if (this.hasAttribute('explode')) this._explode = parseFloat(this.getAttribute('explode')) || 0;
    if (this.hasAttribute('camera')) this._applyCameraPreset(this.getAttribute('camera'));

    this._initThree();
    this._bindEvents();
    this._tryLoadInlineSpec();

    // Custom element connectedCallback() can fire before child <script type="application/json"> finishes parsing
    if (!this._spec) {
      queueMicrotask(() => { if (!this._spec) this._tryLoadInlineSpec(); });
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { if (!this._spec) this._tryLoadInlineSpec(); }, { once: true });
      }
      this._mo = new MutationObserver(() => {
        if (!this._spec && this._tryLoadInlineSpec()) {
          this._mo.disconnect();
        }
      });
      this._mo.observe(this, { childList: true, subtree: true });
    }
  }

  _tryLoadInlineSpec() {
    const jsonEl = this.querySelector('script[type="application/json"]');
    if (jsonEl && jsonEl.textContent.trim()) {
      try {
        this._spec = JSON.parse(jsonEl.textContent);
        this._rebuild();
        return true;
      } catch (e) {
        console.error('[fold-sim] Invalid inline JSON:', e);
      }
    }
    if (this.hasAttribute('spec') && !this._spec) {
      try {
        this._spec = JSON.parse(this.getAttribute('spec'));
        this._rebuild();
        return true;
      } catch (e) {
        console.error('[fold-sim] Invalid spec attr:', e);
      }
    }
    if (this._spec) {
      this._rebuild();
      return true;
    }
    return false;
  }

  disconnectedCallback() {
    if (this._animId) cancelAnimationFrame(this._animId);
    if (this._ro) this._ro.disconnect();
    if (this._mo) this._mo.disconnect();
    if (this._renderer) this._renderer.dispose();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (oldVal === newVal) return;
    if (name === 'fold') { this._fold = parseFloat(newVal) || 0; this._rebuild(); }
    if (name === 'explode') { this._explode = parseFloat(newVal) || 0; this._rebuild(); }
    if (name === 'camera') { this._applyCameraPreset(newVal); this._render(); }
    if (name === 'spec') {
      try { this._spec = JSON.parse(newVal); this._rebuild(); } catch (_) {}
    }
  }

  // --- Public JS API ---
  get spec() { return this._spec; }
  set spec(val) {
    this._spec = val;
    this._rebuild();
  }

  setFold(deg) {
    this._fold = Math.max(0, Math.min(180, Number(deg) || 0));
    this._rebuild();
    return this.inspect();
  }

  setProgress(p) {
    const clamped = Math.max(0, Math.min(1, Number(p) || 0));
    const maxA = this._spec?.edges?.reduce((m, e) => Math.max(m, Number(e.targetAngle ?? 90)), 90) ?? 90;
    this._fold = clamped * maxA;
    this._rebuild();
    return this.inspect();
  }

  setThickness(t) {
    if (!this._spec) return null;
    this._spec = { ...this._spec, thickness: Number(t) };
    this._rebuild();
    return this.inspect();
  }

  setExplode(mm) {
    this._explode = Math.max(0, Number(mm) || 0);
    this._rebuild();
  }

  setCamera(cam) {
    if (typeof cam === 'string') this._applyCameraPreset(cam);
    else if (cam && typeof cam === 'object') {
      if (cam.yaw != null) this._yaw = cam.yaw;
      if (cam.pitch != null) this._pitch = cam.pitch;
      if (cam.dist != null) this._dist = cam.dist;
      if (cam.target) this._target = { ...this._target, ...cam.target };
    }
    this._render();
  }

  animate(fromDeg = 0, toDeg = 90, durationMs = 1200) {
    if (this._animId) cancelAnimationFrame(this._animId);
    const start = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - start) / durationMs);
      this._fold = fromDeg + (toDeg - fromDeg) * p;
      this._rebuild();
      if (p < 1) this._animId = requestAnimationFrame(step);
      else this._animId = null;
    };
    this._animId = requestAnimationFrame(step);
  }

  /**
   * Synchronously moves to angleDeg + optional camera preset and returns PNG dataURL
   * so vision-capable Agents can directly inspect any fold state.
   */
  capture(angleDeg, cam) {
    if (angleDeg != null) this._fold = Number(angleDeg);
    this._rebuild();
    if (cam) this.setCamera(cam);
    this._render();
    return this._renderer ? this._renderer.domElement.toDataURL('image/png') : null;
  }

  captureAll() {
    const saved = { fold: this._fold, explode: this._explode, yaw: this._yaw, pitch: this._pitch, dist: this._dist, ortho: this._orthoMode, target: { ...this._target } };
    const flatTop0 = this.capture(0, 'top');
    const flatBottom0 = this.capture(0, 'bottom');
    const bottom90 = this.capture(90, 'bottom');
    const top90 = this.capture(90, 'top');
    this._explode = 2.6;
    const explodedIso = this.capture(90, 'bottom-iso');
    // Restore state
    this._fold = saved.fold; this._explode = saved.explode;
    this._yaw = saved.yaw; this._pitch = saved.pitch; this._dist = saved.dist;
    this._orthoMode = saved.ortho; this._target = saved.target;
    this._rebuild(); this._render();
    return { flatTop0, flatBottom0, flat0: flatTop0, bottom90, top90, explodedIso };
  }

  /**
   * Computes exact numerical collision metrics for current fold angle & spec.
   */
  inspect() {
    if (!this._spec || !Array.isArray(this._spec.deck) || this._spec.deck.length < 3) {
      return { ok: false, error: 'Missing or invalid deck in spec (need at least 3 [x,y] points)' };
    }
    const { deck, edges, t, H } = this._normalizeSpec(this._spec);
    const geo = this._analyzeEdges(deck, edges, t);
    let maxDeck = 0;
    let maxMiter = 0;
    const details = geo.map(e => {
      const theta = Math.min(this._fold, e.targetAngle);
      const deckArea = this._deckWallOverlap(t, H, e.rabbetWidth, theta);
      const mCol0 = this._miterOverlap(t, e.ang0, e.m0, theta);
      const mCol1 = this._miterOverlap(t, e.ang1, e.m1, theta);
      const miterArea = Math.max(mCol0, mCol1);
      if (deckArea > maxDeck) maxDeck = deckArea;
      if (miterArea > maxMiter) maxMiter = miterArea;
      return {
        id: e.id,
        length: +e.len.toFixed(3),
        foldAngle: +theta.toFixed(2),
        rabbetWidth: +e.rabbetWidth.toFixed(3),
        miter0: +e.m0.toFixed(3),
        miter1: +e.m1.toFixed(3),
        innerCoreLen: +(e.len - e.m0 - e.m1).toFixed(3),
        deckOverlapMm2: +deckArea.toFixed(4),
        miterOverlapMm2: +miterArea.toFixed(4),
        ok: deckArea < 0.01 && miterArea < 0.01 && (e.len - e.m0 - e.m1) > 0
      };
    });

    const report = {
      name: this._spec.name || 'unnamed',
      thickness: t,
      wallHeight: H,
      foldAngle: +this._fold.toFixed(2),
      maxDeckOverlapMm2: +maxDeck.toFixed(4),
      maxMiterOverlapMm2: +maxMiter.toFixed(4),
      ok: details.every(d => d.ok),
      edges: details
    };
    this.dispatchEvent(new CustomEvent('collision-report', { detail: report, bubbles: true, composed: true }));
    return report;
  }

  /**
   * Sweeps 0° -> maxAngle across `steps` frames and returns worst-case collision summary.
   */
  sweepAudit(steps = 10) {
    const saved = this._fold;
    const maxA = this._spec?.edges?.reduce((m, e) => Math.max(m, e.targetAngle ?? 90), 90) ?? 90;
    let worstDeck = 0, worstMiter = 0, worstAngle = 0;
    const frames = [];
    for (let i = 0; i <= steps; i++) {
      const a = (maxA * i) / steps;
      this._fold = a;
      const r = this.inspect();
      frames.push({ angle: +a.toFixed(1), maxDeck: r.maxDeckOverlapMm2, maxMiter: r.maxMiterOverlapMm2, ok: r.ok });
      if (r.maxDeckOverlapMm2 > worstDeck) { worstDeck = r.maxDeckOverlapMm2; worstAngle = a; }
      if (r.maxMiterOverlapMm2 > worstMiter) { worstMiter = r.maxMiterOverlapMm2; worstAngle = a; }
    }
    this._fold = saved;
    this._rebuild();
    return {
      ok: worstDeck < 0.01 && worstMiter < 0.01,
      worstAngle: +worstAngle.toFixed(1),
      worstDeckOverlapMm2: +worstDeck.toFixed(4),
      worstMiterOverlapMm2: +worstMiter.toFixed(4),
      frames
    };
  }

  // --- Internal geometry & collision math ---
  _normalizeSpec(spec) {
    const t = Number(spec.thickness ?? 3.0);
    const skinT = Number(spec.skinThickness ?? 0.22);
    const H = Number(spec.wallHeight ?? (6.0 + t));
    const deck = spec.deck.map(p => ({ x: p[0], y: p[1] }));
    const n = deck.length;
    const edges = (spec.edges && spec.edges.length)
      ? spec.edges
      : deck.map((_, i) => ({ id: `e${i}`, from: i, to: (i + 1) % n, targetAngle: 90, rabbetWidth: 'auto', miter: 'auto' }));
    return { deck, edges, t, skinT, H };
  }

  _analyzeEdges(deck, edges, t) {
    // Compute signed area to orient outward normals consistently (CCW -> outward right-hand)
    let area2 = 0;
    for (let i = 0; i < deck.length; i++) {
      const a = deck[i], b = deck[(i + 1) % deck.length];
      area2 += a.x * b.y - b.x * a.y;
    }
    const isCCW = area2 > 0;

    const raw = edges.map(e => {
      const p0 = deck[e.from];
      const p1 = deck[e.to];
      const dx = p1.x - p0.x, dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy) || 1e-6;
      const tx = dx / len, ty = dy / len;
      const nx = isCCW ? ty : -ty;
      const ny = isCCW ? -tx : tx;
      return {
        id: e.id ?? `e${e.from}-${e.to}`,
        from: e.from, to: e.to, p0, p1, len, tx, ty, nx, ny,
        targetAngle: Number(e.targetAngle ?? 90),
        rabbetSpec: e.rabbetWidth ?? 'auto',
        rabbetWidth: (e.rabbetWidth == null || e.rabbetWidth === 'auto')
          ? t * Math.tan((Math.max(0, Math.min(170, Number(e.targetAngle ?? 90))) * Math.PI) / 360)
          : Number(e.rabbetWidth),
        miterSpec: e.miter ?? 'auto'
      };
    });

    // Build adjacency map by vertex index to auto-compute exact turning angles & miter trims
    const byFrom = new Map(raw.map(e => [e.from, e]));
    const byTo = new Map(raw.map(e => [e.to, e]));

    for (const e of raw) {
      const prev = byTo.get(e.from);
      const next = byFrom.get(e.to);
      let ang0 = 0, ang1 = 0;
      if (prev) {
        const d = Math.max(-1, Math.min(1, prev.nx * e.nx + prev.ny * e.ny));
        ang0 = Math.acos(d);
      }
      if (next) {
        const d = Math.max(-1, Math.min(1, e.nx * next.nx + e.ny * next.ny));
        ang1 = Math.acos(d);
      }
      e.ang0 = ang0;
      e.ang1 = ang1;
      if (e.miterSpec === 'auto') {
        const s0 = prev ? Math.sin(Math.min(e.targetAngle, prev.targetAngle) * Math.PI / 180) : Math.sin(e.targetAngle * Math.PI / 180);
        const s1 = next ? Math.sin(Math.min(e.targetAngle, next.targetAngle) * Math.PI / 180) : Math.sin(e.targetAngle * Math.PI / 180);
        e.m0 = t * s0 * Math.tan(ang0 / 2);
        e.m1 = t * s1 * Math.tan(ang1 / 2);
      } else if (typeof e.miterSpec === 'number') {
        e.m0 = e.miterSpec;
        e.m1 = e.miterSpec;
      } else if (e.miterSpec && typeof e.miterSpec === 'object') {
        e.m0 = Number(e.miterSpec.start ?? 0);
        e.m1 = Number(e.miterSpec.end ?? 0);
      } else {
        e.m0 = 0;
        e.m1 = 0;
      }
    }
    return raw;
  }

  _deckWallOverlap(t, H, rabbetW, thetaDeg) {
    const th = thetaDeg * Math.PI / 180;
    if (th < 1e-4) return 0;
    const sinT = Math.sin(th), cosT = Math.cos(th);
    const nv = 24, nu = 12;
    const vMin = rabbetW, vMax = H;
    if (vMax <= vMin) return 0;
    const dv = (vMax - vMin) / nv;
    const du = t / nu;
    let hits = 0;
    for (let iv = 0; iv < nv; iv++) {
      const v = vMin + (iv + 0.5) * dv;
      for (let iu = 0; iu < nu; iu++) {
        const u = (iu + 0.5) * du;
        const y = v * cosT - u * sinT;
        const z = -v * sinT - u * cosT;
        if (y < -1e-4 && z > -t + 1e-4 && z < -1e-4) hits++;
      }
    }
    return hits * dv * du;
  }

  _miterOverlap(t, alphaRad, actualTrim, thetaDeg) {
    if (alphaRad < 1e-4) return 0;
    const th = thetaDeg * Math.PI / 180;
    const needed = t * Math.sin(th) * Math.tan(alphaRad / 2);
    const deficit = Math.max(0, needed - actualTrim);
    return deficit > 0.001 ? deficit * t * Math.sin(th) : 0;
  }

  // --- Three.js rendering ---
  _initThree() {
    if (typeof THREE === 'undefined') {
      this._badge.className = 'badge err';
      this._badge.textContent = 'Missing Three.js';
      return;
    }
    this._renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this._renderer.setClearColor(0xf8fafc, 1);
    this._stage.appendChild(this._renderer.domElement);

    this._scene = new THREE.Scene();
    this._perspCam = new THREE.PerspectiveCamera(38, 1, 0.5, 500);
    this._orthoCam = new THREE.OrthographicCamera(-40, 40, 40, -40, 0.5, 500);
    this._camera = this._perspCam;
    this._scene.add(new THREE.AmbientLight(0xffffff, 0.78));
    const d1 = new THREE.DirectionalLight(0xffffff, 0.55);
    d1.position.set(40, 60, 70);
    this._scene.add(d1);
    const d2 = new THREE.DirectionalLight(0xdbeafe, 0.35);
    d2.position.set(-40, -30, -50);
    this._scene.add(d2);

    this._group = new THREE.Group();
    this._scene.add(this._group);

    this._ro = new ResizeObserver(() => this._render());
    this._ro.observe(this);
  }

  _makeHex(pts8, colorHex, opacity = 1, edgeHex = 0x1e293b) {
    const pos = [];
    const quads = [[0,1,2,3],[7,6,5,4],[0,4,5,1],[3,2,6,7],[0,3,7,4],[1,5,6,2]];
    for (const [a,b,c,d] of quads) {
      for (const i of [a,b,c, a,c,d]) pos.push(pts8[i][0], pts8[i][1], pts8[i][2]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
      color: colorHex, side: THREE.DoubleSide, transparent: opacity < 1, opacity
    }));
    const line = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 22),
      new THREE.LineBasicMaterial({ color: edgeHex })
    );
    const grp = new THREE.Group();
    grp.add(mesh); grp.add(line);
    return grp;
  }

  _rebuild() {
    if (!this._renderer || !this._spec) return;
    while (this._group.children.length) {
      const ch = this._group.children[0];
      this._group.remove(ch);
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material) ch.material.dispose();
    }

    const { deck, edges, t, skinT, H } = this._normalizeSpec(this._spec);
    const analyzed = this._analyzeEdges(deck, edges, t);

    // Center deck around origin
    const cx = deck.reduce((s, p) => s + p.x, 0) / deck.length;
    const cy = deck.reduce((s, p) => s + p.y, 0) / deck.length;
    if (!this._renderedOnce) {
      this._target = { x: 0, y: 0, z: -t * 0.5 };
      this._renderedOnce = true;
    }

    const exp = this._explode;
    const shape = new THREE.Shape();
    deck.forEach((p, idx) => {
      if (idx === 0) shape.moveTo(p.x - cx, p.y - cy);
      else shape.lineTo(p.x - cx, p.y - cy);
    });
    shape.closePath();

    // Layer 1: Pure outer skin A (deck)
    const skinGeo = new THREE.ExtrudeGeometry(shape, { depth: skinT, bevelEnabled: false });
    skinGeo.translate(0, 0, exp);
    this._group.add(new THREE.Mesh(skinGeo, new THREE.MeshLambertMaterial({ color: 0xfef9c3 })));
    this._group.add(new THREE.LineSegments(new THREE.EdgesGeometry(skinGeo, 20), new THREE.LineBasicMaterial({ color: 0xca8a04 })));

    // Layer 2: Inner deck core + B-paper
    const coreGeo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.2, t - skinT), bevelEnabled: false });
    coreGeo.translate(0, 0, -t);
    this._group.add(new THREE.Mesh(coreGeo, new THREE.MeshLambertMaterial({ color: 0x7dd3fc })));
    this._group.add(new THREE.LineSegments(new THREE.EdgesGeometry(coreGeo, 20), new THREE.LineBasicMaterial({ color: 0x0369a1 })));

    // Walls
    for (const e of analyzed) {
      const th = Math.min(this._fold, e.targetAngle) * Math.PI / 180;
      const cosA = Math.cos(th), sinA = Math.sin(th);
      const p0 = [e.p0.x - cx, e.p0.y - cy, 0];
      const p1 = [e.p1.x - cx, e.p1.y - cy, 0];
      const ox = e.nx * cosA, oy = e.ny * cosA, oz = -sinA;
      const bx = -e.nx * sinA, by = -e.ny * sinA, bz = -cosA;
      const P = (base, u, v, w) => [
        base[0] + e.tx * u + ox * v + bx * w,
        base[1] + e.ty * u + oy * v + by * w,
        base[2] + oz * v + bz * w
      ];
      const rab = e.rabbetWidth;

      // Pure outer skin hinge = one-sided rabbet groove (blue)
      if (rab > 0.01) {
        this._group.add(this._makeHex([
          P(p0, 0, 0, -exp - skinT), P(p1, 0, 0, -exp - skinT), P(p1, 0, rab, -exp - skinT), P(p0, 0, rab, -exp - skinT),
          P(p0, 0, 0, -exp),         P(p1, 0, 0, -exp),         P(p1, 0, rab, -exp),         P(p0, 0, rab, -exp)
        ], 0x2563eb, 1.0, 0x1d4ed8));
      }
      // Outer skin over wall face
      this._group.add(this._makeHex([
        P(p0, 0, rab, -exp - skinT), P(p1, 0, rab, -exp - skinT), P(p1, 0, H, -exp - skinT), P(p0, 0, H, -exp - skinT),
        P(p0, 0, rab, -exp),         P(p1, 0, rab, -exp),         P(p1, 0, H, -exp),         P(p0, 0, H, -exp)
      ], 0xfef9c3, 1.0, 0xca8a04));

      // Inner wall core + B-paper
      const deckCol = this._deckWallOverlap(t, H, rab, Math.min(this._fold, e.targetAngle));
      const cCol = deckCol > 0.01 ? 0xfca5a5 : 0xfcd34d;
      const cEdge = deckCol > 0.01 ? 0x991b1b : 0xb45309;
      this._group.add(this._makeHex([
        P(p0, 0, rab, skinT),    P(p1, 0, rab, skinT),    P(p1, 0, H, skinT),    P(p0, 0, H, skinT),
        P(p0, e.m0, rab, t),     P(p1, -e.m1, rab, t),    P(p1, -e.m1, H, t),    P(p0, e.m0, H, t)
      ], cCol, 1.0, cEdge));

      // Shade B-side miter bevel faces in purple so cut zones are unmistakable on B-side
      const addBevel = (pts4) => {
        const pos = new Float32Array([...pts4[0],...pts4[1],...pts4[2], ...pts4[0],...pts4[2],...pts4[3]]);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.computeVertexNormals();
        this._group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x7c3aed, side: THREE.DoubleSide })));
      };
      if (e.m0 > 0.05) {
        addBevel([P(p0, 0, rab, skinT), P(p0, 0, H, skinT), P(p0, e.m0, H, t), P(p0, e.m0, rab, t)]);
      }
      if (e.m1 > 0.05) {
        addBevel([P(p1, 0, rab, skinT), P(p1, 0, H, skinT), P(p1, -e.m1, H, t), P(p1, -e.m1, rab, t)]);
      }

      // Highlight real collision slab in bright red
      if (deckCol > 0.01) {
        const pen = Math.min(t, t * sinA);
        this._group.add(this._makeHex([
          P(p0, 0, 0, 0.02), P(p1, 0, 0, 0.02), P(p1, 0, pen, 0.02), P(p0, 0, pen, 0.02),
          P(p0, 0, 0, t + 0.05), P(p1, 0, 0, t + 0.05), P(p1, 0, pen, t + 0.05), P(p0, 0, pen, t + 0.05)
        ], 0xdc2626, 0.92, 0x7f1d1d));
      }
    }

    const rep = this.inspect();
    if (rep.ok) {
      this._badge.className = 'badge';
      this._badge.textContent = `0.00 mm² (${Math.round(this._fold)}°)`;
    } else {
      this._badge.className = 'badge err';
      this._badge.textContent = `HIT ${Math.max(rep.maxDeckOverlapMm2, rep.maxMiterOverlapMm2).toFixed(2)} mm²`;
    }
    this._render();
    this.dispatchEvent(new CustomEvent('fold-change', { detail: { fold: this._fold, report: rep }, bubbles: true, composed: true }));
  }

  _applyCameraPreset(p) {
    const t = this._spec ? Number(this._spec.thickness ?? 3.0) : 3.0;
    if (this._group && this._group.children.length > 0 && typeof THREE !== 'undefined') {
      const box = new THREE.Box3().setFromObject(this._group);
      const center = new THREE.Vector3();
      box.getCenter(center);
      this._target = { x: center.x, y: center.y, z: center.z };
    } else {
      this._target = { x: 0, y: 0, z: -t * 0.5 };
    }
    if (p === 'top') {
      this._orthoMode = true;
      this._yaw = 0;
      this._pitch = Math.PI / 2;
      this._dist = 100;
    } else if (p === 'bottom') {
      this._orthoMode = true;
      this._yaw = 0;
      this._pitch = -Math.PI / 2;
      this._dist = 100;
    } else if (p === 'bottom-iso') {
      this._orthoMode = false;
      this._yaw = -0.65;
      this._pitch = -0.65;
      this._dist = 92;
    } else {
      this._orthoMode = false;
      this._yaw = -0.65;
      this._pitch = 0.58;
      this._dist = 95;
    }
  }

  _render() {
    if (!this._renderer) return;
    const w = this.clientWidth || 400;
    const h = this.clientHeight || 360;
    const aspect = w / h;
    this._renderer.setSize(w, h, false);

    const isPole = Math.abs(Math.abs(this._pitch) - Math.PI / 2) < 0.02;
    if (this._orthoMode) {
      this._camera = this._orthoCam;
      // Fit bounding box tightly with margin — zero perspective distortion
      const box = new THREE.Box3().setFromObject(this._group);
      const size = new THREE.Vector3();
      box.getSize(size);
      const span = Math.max(size.x / Math.max(aspect, 0.2), size.y, 40) * 0.62 * (this._dist / 100);
      this._orthoCam.left = -span * aspect;
      this._orthoCam.right = span * aspect;
      this._orthoCam.top = span;
      this._orthoCam.bottom = -span;
      this._orthoCam.updateProjectionMatrix();
    } else {
      this._camera = this._perspCam;
      this._perspCam.aspect = aspect;
      this._perspCam.updateProjectionMatrix();
    }

    const cp = Math.cos(this._pitch), sp = Math.sin(this._pitch);
    const cy = Math.cos(this._yaw), sy = Math.sin(this._yaw);
    this._camera.position.set(
      this._target.x + this._dist * cp * sy,
      this._target.y - this._dist * cp * cy,
      this._target.z + this._dist * sp
    );
    if (isPole) {
      this._camera.up.set(0, 1, 0);
    } else {
      this._camera.up.set(0, 0, 1);
    }
    this._camera.lookAt(this._target.x, this._target.y, this._target.z);
    this._renderer.render(this._scene, this._camera);
  }

  _pan(dx, dy) {
    if (!this._camera) return;
    const s = this._dist * 0.0022;
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(this._camera.quaternion);
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(this._camera.quaternion);
    this._target.x -= r.x * dx * s - u.x * dy * s;
    this._target.y -= r.y * dx * s - u.y * dy * s;
    this._target.z -= r.z * dx * s - u.z * dy * s;
  }

  _bindEvents() {
    const s = this._stage;
    const sr = this.shadowRoot;
    const clampD = d => Math.max(20, Math.min(180, d));

    sr.getElementById('zi').addEventListener('click', () => { this._dist = clampD(this._dist * 0.82); this._render(); });
    sr.getElementById('zo').addEventListener('click', () => { this._dist = clampD(this._dist * 1.22); this._render(); });
    sr.getElementById('dm').addEventListener('click', (e) => {
      this._dragMode = this._dragMode === 'rotate' ? 'pan' : 'rotate';
      e.target.textContent = this._dragMode === 'rotate' ? 'R' : 'P';
      e.target.classList.toggle('active', this._dragMode === 'pan');
    });
    sr.getElementById('ex').addEventListener('click', (e) => {
      this._explode = this._explode > 0.1 ? 0 : 2.5;
      e.target.classList.toggle('active', this._explode > 0.1);
      this._rebuild();
    });
    sr.getElementById('rs').addEventListener('click', () => {
      this._applyCameraPreset('bottom');
      this._target = { x: 0, y: 0, z: -1.5 };
      this._render();
    });

    s.addEventListener('pointerdown', e => {
      this._ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { s.setPointerCapture(e.pointerId); } catch (_) {}
      if (this._ptrs.size === 1) { this._dragging = true; this._lx = e.clientX; this._ly = e.clientY; }
      else if (this._ptrs.size === 2) {
        this._dragging = false;
        const pts = Array.from(this._ptrs.values());
        this._lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        this._lastPinchMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      }
    });
    s.addEventListener('pointermove', e => {
      if (!this._ptrs.has(e.pointerId)) return;
      this._ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._ptrs.size === 2) {
        const pts = Array.from(this._ptrs.values());
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const mx = (pts[0].x + pts[1].x) * 0.5, my = (pts[0].y + pts[1].y) * 0.5;
        if (this._lastPinchDist > 5) this._dist = clampD(this._dist * (this._lastPinchDist / d));
        if (this._lastPinchMid) this._pan(mx - this._lastPinchMid.x, my - this._lastPinchMid.y);
        this._lastPinchDist = d; this._lastPinchMid = { x: mx, y: my };
        this._render(); return;
      }
      if (this._ptrs.size === 1 && this._dragging) {
        const dx = e.clientX - this._lx, dy = e.clientY - this._ly;
        if (this._dragMode === 'pan' || e.shiftKey || e.buttons === 2) this._pan(dx, dy);
        else {
          this._orthoMode = false;
          this._yaw -= dx * 0.01;
          this._pitch = Math.max(-1.45, Math.min(1.45, this._pitch + dy * 0.01));
        }
        this._lx = e.clientX; this._ly = e.clientY;
        this._render();
      }
    });
    const end = e => {
      this._ptrs.delete(e.pointerId);
      if (this._ptrs.size < 2) { this._lastPinchDist = null; this._lastPinchMid = null; }
      if (this._ptrs.size === 1) {
        const rem = Array.from(this._ptrs.values())[0];
        this._dragging = true; this._lx = rem.x; this._ly = rem.y;
      } else this._dragging = false;
    };
    s.addEventListener('pointerup', end);
    s.addEventListener('pointercancel', end);
    s.addEventListener('wheel', e => {
      e.preventDefault();
      this._dist = clampD(this._dist * (e.deltaY > 0 ? 1.08 : 0.92));
      this._render();
    }, { passive: false });
    s.addEventListener('contextmenu', e => e.preventDefault());
  }
}

if (!customElements.get('fold-sim')) {
  customElements.define('fold-sim', FoldSimElement);
}
