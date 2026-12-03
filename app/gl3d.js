// Minimal WebGL renderer for the 3D views (no libraries): lathe-turned pieces, an extruded knight
// head, tiles/cells as boxes, orbit camera (drag / wheel / pinch), and ID-buffer picking.
// Used by the classic 3D board and by the 3D/4D variants (generic scene of cells + pieces).
(function (S) {
  "use strict";
  const UI = S.UI;

  // ---------- math (column-major 4x4) ----------
  const M4 = {
    persp(fovy, asp, n, f) {
      const t = 1 / Math.tan(fovy / 2), nf = 1 / (n - f);
      return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * nf, -1, 0, 0, 2 * f * n * nf, 0]);
    },
    lookAt(e, c, u) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
      let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
      let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
      l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
        o[i * 4 + j] = s;
      }
      return o;
    },
    // translate * rotateY(ry) * scale
    trs(tx, ty, tz, sx, sy, sz, ry = 0) {
      const c = Math.cos(ry), s = Math.sin(ry);
      return new Float32Array([c * sx, 0, -s * sx, 0, 0, sy, 0, 0, s * sz, 0, c * sz, 0, tx, ty, tz, 1]);
    },
  };

  // ---------- geometry ----------
  function lathe(profile, seg = 28) {
    // profile: [[r, y], ...] bottom to top; smooth normals from the profile tangent
    const pos = [], nor = [], idx = [];
    const n = profile.length;
    const pn = profile.map((p, i) => {
      const a = profile[Math.max(0, i - 1)], b = profile[Math.min(n - 1, i + 1)];
      const dr = b[0] - a[0], dy = b[1] - a[1];
      const l = Math.hypot(dr, dy) || 1;
      return [dy / l, -dr / l]; // outward normal in (r, y)
    });
    for (let i = 0; i < n; i++) for (let j = 0; j <= seg; j++) {
      const t = j / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      pos.push(profile[i][0] * c, profile[i][1], profile[i][0] * s);
      nor.push(pn[i][0] * c, pn[i][1], pn[i][0] * s);
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j, b = a + seg + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    return { pos, nor, idx };
  }
  function box() {
    const pos = [], nor = [], idx = [];
    const faces = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const f of faces) {
      const [nx, ny, nz] = f, base = pos.length / 3;
      const u = nx ? [0, 1, 0] : [1, 0, 0], v = nz ? [0, 1, 0] : ny ? [0, 0, 1] : [0, 0, 1];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        pos.push(0.5 * (nx + a * u[0] + b * v[0]), 0.5 * (ny + a * u[1] + b * v[1]), 0.5 * (nz + a * u[2] + b * v[2]));
        nor.push(nx, ny, nz);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return { pos, nor, idx };
  }
  // Extrude a 2D polygon (x, y) along z by depth, centred on z=0.
  function extrude(poly, depth) {
    const pos = [], nor = [], idx = [];
    // ear clipping triangulation
    const pts = poly.map(p => p.slice());
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area < 0) pts.reverse();
    const tri = [], rem = pts.map((_, i) => i);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const inside = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
    let guard = 0;
    while (rem.length > 3 && guard++ < 2000) {
      let cut = false;
      for (let i = 0; i < rem.length; i++) {
        const ia = rem[(i + rem.length - 1) % rem.length], ib = rem[i], ic = rem[(i + 1) % rem.length];
        const a = pts[ia], b = pts[ib], c = pts[ic];
        if (cross(a, b, c) <= 0) continue;
        let ok = true;
        for (const j of rem) if (j !== ia && j !== ib && j !== ic && inside(pts[j], a, b, c)) { ok = false; break; }
        if (!ok) continue;
        tri.push(ia, ib, ic); rem.splice(i, 1); cut = true; break;
      }
      if (!cut) break;
    }
    if (rem.length === 3) tri.push(rem[0], rem[1], rem[2]);
    const h = depth / 2;
    for (const [z, nz] of [[h, 1], [-h, -1]]) {
      const base = pos.length / 3;
      for (const p of pts) { pos.push(p[0], p[1], z); nor.push(0, 0, nz); }
      for (let i = 0; i < tri.length; i += 3) nz > 0 ? idx.push(base + tri[i], base + tri[i + 1], base + tri[i + 2]) : idx.push(base + tri[i], base + tri[i + 2], base + tri[i + 1]);
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      let nx = b[1] - a[1], ny = -(b[0] - a[0]);
      const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      const base = pos.length / 3;
      pos.push(a[0], a[1], h, b[0], b[1], h, b[0], b[1], -h, a[0], a[1], -h);
      for (let k = 0; k < 4; k++) nor.push(nx, ny, 0);
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    return { pos, nor, idx };
  }
  function merge(...parts) {
    const out = { pos: [], nor: [], idx: [] };
    for (const p of parts) {
      const base = out.pos.length / 3;
      out.pos.push(...p.pos); out.nor.push(...p.nor);
      for (const i of p.idx) out.idx.push(i + base);
    }
    return out;
  }
  function transform(g, tx, ty, tz, s = 1) {
    return { pos: g.pos.map((v, i) => v * s + (i % 3 === 0 ? tx : i % 3 === 1 ? ty : tz)), nor: g.nor, idx: g.idx };
  }
  function rotZ(g, a) { // rotate a mesh about the Z axis
    const c = Math.cos(a), s = Math.sin(a), rot = arr => arr.map((v, i) => i % 3 === 0 ? v * c - arr[i + 1] * s : i % 3 === 1 ? arr[i - 1] * s + v * c : v);
    return { pos: rot(g.pos), nor: rot(g.nor), idx: g.idx };
  }
  function scaleXYZ(g, sx, sy, sz) { return { pos: g.pos.map((v, i) => v * (i % 3 === 0 ? sx : i % 3 === 1 ? sy : sz)), nor: g.nor, idx: g.idx }; }

  const BASE = [[0, 0], [0.37, 0], [0.38, 0.05], [0.35, 0.09], [0.3, 0.11], [0.31, 0.15], [0.25, 0.18]];
  const PROFILES = {
    1: BASE.concat([[0.16, 0.24], [0.12, 0.36], [0.11, 0.42], [0.19, 0.45], [0.2, 0.48], [0.12, 0.5], [0.15, 0.54], [0.19, 0.61], [0.18, 0.67], [0.13, 0.72], [0.06, 0.75], [0, 0.76]]),
    4: BASE.concat([[0.2, 0.24], [0.18, 0.5], [0.17, 0.62], [0.26, 0.66], [0.27, 0.72], [0.25, 0.85], [0.25, 0.9], [0.19, 0.9], [0.19, 0.84], [0.12, 0.84], [0, 0.84]]),
    3: BASE.concat([[0.16, 0.26], [0.11, 0.5], [0.1, 0.62], [0.2, 0.66], [0.21, 0.69], [0.12, 0.71], [0.17, 0.78], [0.19, 0.86], [0.16, 0.95], [0.09, 1.02], [0.06, 1.04], [0.08, 1.07], [0.07, 1.1], [0.03, 1.12], [0, 1.12]]),
    5: BASE.concat([[0.17, 0.26], [0.12, 0.6], [0.11, 0.75], [0.22, 0.8], [0.23, 0.84], [0.14, 0.86], [0.18, 0.94], [0.27, 1.06], [0.2, 1.09], [0.12, 1.1], [0.09, 1.14], [0.1, 1.18], [0.07, 1.22], [0.03, 1.23], [0, 1.23]]),
    7: BASE.concat([[0.15, 0.26], [0.1, 0.55], [0.1, 0.66], [0.2, 0.7], [0.2, 0.74], [0.12, 0.77], [0.17, 0.85], [0.16, 0.94], [0.09, 1.0], [0.05, 1.08], [0.025, 1.3], [0, 1.33]]),
    8: BASE.concat([[0.21, 0.24], [0.15, 0.5], [0.14, 0.62], [0.25, 0.67], [0.26, 0.72], [0.17, 0.77], [0.21, 0.88], [0.15, 0.98], [0.07, 1.03], [0, 1.04]]),
    6: BASE.concat([[0.18, 0.26], [0.13, 0.64], [0.12, 0.78], [0.23, 0.83], [0.24, 0.87], [0.15, 0.89], [0.19, 0.98], [0.25, 1.1], [0.2, 1.14], [0.12, 1.16], [0, 1.16]]),
  };
  // knight head silhouette (side view), standing on its base
  const HEAD = [[-0.2, 0.18], [0.22, 0.18], [0.24, 0.32], [0.2, 0.5], [0.24, 0.66], [0.2, 0.82], [0.12, 0.92], [0.14, 1.0], [0.06, 0.96],
    [-0.02, 0.98], [-0.14, 0.9], [-0.3, 0.74], [-0.38, 0.62], [-0.36, 0.55], [-0.26, 0.56], [-0.12, 0.62], [-0.08, 0.56], [-0.18, 0.44], [-0.22, 0.32]];
  function pieceGeometry(type) {
    if (type === 2) return merge(lathe(BASE.concat([[0.22, 0.2], [0, 0.2]])), extrude(HEAD, 0.3));
    const g = lathe(PROFILES[type]);
    if (type === 8) { // dragon: squat body with two raised wings
      const b = box(), wing = scaleXYZ(b, 0.42, 0.09, 0.05);
      return merge(lathe(PROFILES[8]), transform(rotZ(wing, 0.55), 0.24, 0.82, 0), transform(rotZ(wing, -0.55), -0.24, 0.82, 0));
    }
    if (type === 6) { // cross on the king
      const b = box();
      return merge(g, transform(scaleXYZ(b, 0.07, 0.26, 0.07), 0, 1.28, 0), transform(scaleXYZ(b, 0.2, 0.07, 0.07), 0, 1.3, 0));
    }
    return g;
  }

  // ---------- renderer ----------
  const VS = `attribute vec3 aPos; attribute vec3 aNor; uniform mat4 uModel, uVP; varying vec3 vN, vW;
    void main(){ vec4 w = uModel * vec4(aPos, 1.0); vW = w.xyz; vN = (uModel * vec4(aNor, 0.0)).xyz; gl_Position = uVP * w; }`;
  const FS = `precision mediump float; uniform vec4 uColor; uniform vec3 uEye; uniform float uFlat; varying vec3 vN, vW;
    void main(){
      if (uFlat > 0.5) { gl_FragColor = uColor; return; }
      vec3 n = normalize(vN); vec3 L = normalize(vec3(0.4, 1.0, 0.6)); vec3 V = normalize(uEye - vW);
      if (dot(n, V) < 0.0) n = -n;
      float d = max(dot(n, L), 0.0); vec3 H = normalize(L + V); float s = pow(max(dot(n, H), 0.0), 36.0);
      float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
      vec3 c = uColor.rgb * (0.38 + 0.72 * d) + vec3(0.28) * s + rim * 0.18 * vec3(0.6, 0.7, 1.0);
      gl_FragColor = vec4(c, uColor.a);
    }`;
  const hex = (s, a = 1) => { const n = parseInt(s.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, a]; };

  class View3D {
    // opts: { onPick(id) }  id = pickable id given in the scene (-1 = nothing)
    constructor(opts = {}) {
      this.opts = opts;
      this.canvas = UI.h("canvas", { class: "view3d" });
      this.labelsEl = UI.h("div", { class: "v3-labels" });
      this.el = UI.h("div", { class: "mboard" }, this.canvas, this.labelsEl);
      this.labels = []; this.labelKey = "";
      const gl = this.canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: false }) || this.canvas.getContext("experimental-webgl");
      if (!gl) throw new Error("WebGL не поддерживается");
      this.gl = gl;
      this.prog = this._program(VS, FS);
      this.loc = {
        aPos: gl.getAttribLocation(this.prog, "aPos"), aNor: gl.getAttribLocation(this.prog, "aNor"),
        uModel: gl.getUniformLocation(this.prog, "uModel"), uVP: gl.getUniformLocation(this.prog, "uVP"),
        uColor: gl.getUniformLocation(this.prog, "uColor"), uEye: gl.getUniformLocation(this.prog, "uEye"), uFlat: gl.getUniformLocation(this.prog, "uFlat"),
      };
      this.meshes = {};
      this.mesh("box", box());
      this.mesh("disc", lathe([[0, 0], [1, 0], [1, 0.02], [0, 0.02]], 32));
      this.mesh("ring", lathe([[0.78, 0], [1, 0], [1, 0.03], [0.78, 0.03], [0.78, 0]], 32));
      this.mesh("band", lathe([[0.95, 0], [1.05, 0.03], [1.05, 0.08], [0.95, 0.11]], 28));
      for (let t = 1; t <= 8; t++) this.mesh("p" + t, pieceGeometry(t));
      this.cam = { yaw: 0, pitch: 0.85, dist: 11, target: [0, 0, 0], fov: 0.75 };
      this.scene = { items: [], center: [0, 0, 0], radius: 6 };
      this.bounds = null; this.autoFit = true; this.needFit = true;
      this.running = false; this.dirty = true;
      this._bindInput();
      this._frame = () => this._loop();
    }
    _program(vs, fs) {
      const gl = this.gl;
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    }
    mesh(name, g) {
      const gl = this.gl;
      if (g.pos.length / 3 > 65535) throw new Error("mesh too big");
      const buf = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); return b; };
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(g.idx), gl.STATIC_DRAW);
      this.meshes[name] = { pos: buf(g.pos), nor: buf(g.nor), idx: ib, count: g.idx.length };
    }

    // ----- input: orbit / zoom / pick -----
    _bindInput() {
      const c = this.canvas, pts = new Map();
      let start = null, pinch = null;
      c.addEventListener("pointerdown", e => {
        c.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, [e.clientX, e.clientY]);
        if (pts.size === 1) start = { x: e.clientX, y: e.clientY, yaw: this.cam.yaw, pitch: this.cam.pitch, moved: false };
        if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), dist: this.cam.dist }; start = null; }
      });
      c.addEventListener("pointermove", e => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, [e.clientX, e.clientY]);
        if (pinch && pts.size === 2) {
          const [a, b] = [...pts.values()];
          this.cam.dist = Math.max(3, Math.min(60, pinch.dist * pinch.d / Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1]))));
          this.autoFit = false;
          this.dirty = true; return;
        }
        if (!start) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (Math.hypot(dx, dy) > 6) start.moved = true;
        if (start.moved) {
          this.cam.yaw = start.yaw - dx * 0.008;
          this.cam.pitch = Math.max(0.08, Math.min(1.52, start.pitch + dy * 0.006));
          this.dirty = true;
        }
      });
      const end = e => {
        const wasClick = start && !start.moved && pts.size === 1;
        pts.delete(e.pointerId);
        if (pts.size < 2) pinch = null;
        if (wasClick && e.type === "pointerup") {
          const r = c.getBoundingClientRect();
          const id = this.pick(e.clientX - r.left, e.clientY - r.top);
          if (this.opts.onPick) this.opts.onPick(id);
        }
        if (!pts.size) start = null;
      };
      c.addEventListener("pointerup", end);
      c.addEventListener("pointercancel", end);
      c.addEventListener("dblclick", () => this.resetView());
      c.addEventListener("wheel", e => { e.preventDefault(); this.autoFit = false; this.cam.dist = Math.max(3, Math.min(60, this.cam.dist * Math.exp(e.deltaY * 0.0012))); this.dirty = true; }, { passive: false });
      c.addEventListener("contextmenu", e => e.preventDefault());
    }

    start() { if (!this.running) { this.running = true; this.dirty = true; requestAnimationFrame(this._frame); } }
    stop() { this.running = false; }
    destroy() { this.stop(); const ext = this.gl.getExtension("WEBGL_lose_context"); if (ext) ext.loseContext(); }
    _loop() {
      if (!this.running) return;
      const c = this.canvas, dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(c.clientWidth * dpr)), hh = Math.max(1, Math.round(c.clientHeight * dpr));
      if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; this.dirty = true; this.needFit = true; }
      if (this.needFit && this.autoFit && this.bounds) { this.fit(); this.dirty = true; }
      this.needFit = false;
      if (this.dirty) { this.dirty = false; this.draw(false); this._placeLabels(); }
      requestAnimationFrame(this._frame);
    }
    // default orbit for the scene; called on start, flip and double-click
    resetView(yaw = this.homeYaw || 0, pitch = this.homePitch || 0.9) {
      this.homeYaw = yaw; this.homePitch = pitch;
      this.cam.yaw = yaw; this.cam.pitch = pitch;
      this.autoFit = true; this.needFit = true; this.dirty = true;
    }
    // smallest camera distance at which the scene's bounding box fits the canvas
    fit() {
      const b = this.bounds, cs = [];
      this.cam.target = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
      for (const x of [b[0], b[3]]) for (const y of [b[1], b[4]]) for (const z of [b[2], b[5]]) cs.push([x, y, z]);
      let lo = 1, hi = 300;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        this.cam.dist = mid;
        const { vp } = this.camera();
        let ok = true;
        for (const p of cs) {
          const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
          const x = (vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w, y = (vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w;
          if (w < 0.2 || Math.abs(x) > 0.97 || Math.abs(y) > 0.95) { ok = false; break; }
        }
        if (ok) hi = mid; else lo = mid;
      }
      this.cam.dist = hi;
    }
    camera() {
      const { yaw, pitch, dist, target } = this.cam;
      const eye = [target[0] + dist * Math.cos(pitch) * Math.sin(yaw), target[1] + dist * Math.sin(pitch), target[2] + dist * Math.cos(pitch) * Math.cos(yaw)];
      const asp = this.canvas.width / Math.max(1, this.canvas.height);
      const vp = M4.mul(M4.persp(this.cam.fov, asp, 0.1, 400), M4.lookAt(eye, target, [0, 1, 0]));
      return { eye, vp };
    }
    // text labels pinned to scene points: [{ p: [x, y, z], text }]
    setLabels(list) {
      const key = list.map(l => l.text + "@" + l.p.join(",")).join("|");
      if (key === this.labelKey) return;
      this.labelKey = key; this.labels = list;
      UI.clear(this.labelsEl);
      for (const l of list) { l.el = UI.h("div", { class: "v3-label" }, l.text); this.labelsEl.append(l.el); }
      this.dirty = true;
    }
    _placeLabels() {
      if (!this.labels.length) return;
      const { vp } = this.camera(), W = this.canvas.clientWidth, H = this.canvas.clientHeight;
      for (const l of this.labels) {
        const p = l.p, w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
        if (w < 0.1) { l.el.style.display = "none"; continue; }
        const x = (vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w, y = (vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w;
        l.el.style.display = "";
        l.el.style.left = ((x * 0.5 + 0.5) * W).toFixed(1) + "px";
        l.el.style.top = ((0.5 - y * 0.5) * H).toFixed(1) + "px";
      }
    }
    // scene items: { mesh, m (model matrix), color [r,g,b,a], id (pick id or 0) }
    setItems(items) { this.scene.items = items; this.dirty = true; }
    // generic scene with its bounding box [minx, miny, minz, maxx, maxy, maxz]; refits the camera when the box changes
    setScene(items, bounds) {
      if (!this.bounds || bounds.some((v, i) => Math.abs(v - this.bounds[i]) > 1e-6)) { this.bounds = bounds; this.needFit = true; }
      this.setItems(items);
    }
    draw(pick, minPri = 0) {
      const gl = this.gl, L = this.loc;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(this.prog);
      const { eye, vp } = this.camera();
      gl.uniformMatrix4fv(L.uVP, false, vp);
      gl.uniform3fv(L.uEye, eye);
      gl.uniform1f(L.uFlat, pick ? 1 : 0);
      const items = this.scene.items;
      const opaque = items.filter(i => i.color[3] >= 1), trans = items.filter(i => i.color[3] < 1);
      const dist2 = i => { const m = i.m; return (m[12] - eye[0]) ** 2 + (m[13] - eye[1]) ** 2 + (m[14] - eye[2]) ** 2; };
      trans.sort((a, b) => dist2(b) - dist2(a));
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      let bound = null;
      const drawItem = it => {
        if (pick && (!it.id || (it.pri || 0) < minPri)) return;
        const me = this.meshes[it.mesh];
        if (bound !== me) {
          gl.bindBuffer(gl.ARRAY_BUFFER, me.pos); gl.enableVertexAttribArray(L.aPos); gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, me.nor); gl.enableVertexAttribArray(L.aNor); gl.vertexAttribPointer(L.aNor, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, me.idx);
          bound = me;
        }
        gl.uniformMatrix4fv(L.uModel, false, it.m);
        if (pick) gl.uniform4f(L.uColor, (it.id & 255) / 255, ((it.id >> 8) & 255) / 255, ((it.id >> 16) & 255) / 255, 1);
        else gl.uniform4fv(L.uColor, it.color);
        gl.drawElements(gl.TRIANGLES, me.count, gl.UNSIGNED_SHORT, 0);
      };
      opaque.forEach(drawItem);
      if (!pick) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
      trans.forEach(drawItem);
      gl.depthMask(true);
    }
    pick(x, y) {
      const gl = this.gl, c = this.canvas;
      const w = c.width, hh = c.height;
      if (!this.fbo || this.fboW !== w || this.fboH !== hh) {
        if (this.fbo) { gl.deleteFramebuffer(this.fbo); gl.deleteTexture(this.fboTex); gl.deleteRenderbuffer(this.fboDepth); }
        this.fbo = gl.createFramebuffer(); this.fboTex = gl.createTexture(); this.fboDepth = gl.createRenderbuffer();
        gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, hh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.bindRenderbuffer(gl.RENDERBUFFER, this.fboDepth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, hh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.fboDepth);
        this.fboW = w; this.fboH = hh;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      const px = new Uint8Array(4), dpr = w / Math.max(1, c.clientWidth);
      let id = 0;
      // move targets first, then pieces, then the rest: what matters can be clicked through other levels
      for (const pri of [2, 1, 0]) {
        this.draw(true, pri);
        gl.readPixels(Math.round(x * dpr), Math.round(hh - y * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        id = px[0] | (px[1] << 8) | (px[2] << 16);
        if (id) break;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.dirty = true;
      return id ? id - 1 : -1;
    }

    // ----- helpers to build scenes -----
    static piece(type, x, y, z, s, color, id, rot = 0) {
      return { mesh: "p" + type, m: M4.trs(x, y, z, s, s, s, rot), color, id };
    }
    static box(x, y, z, sx, sy, sz, color, id = 0) { return { mesh: "box", m: M4.trs(x, y, z, sx, sy, sz), color, id }; }
    static disc(x, y, z, r, color, mesh = "disc") { return { mesh, m: M4.trs(x, y, z, r, 1, r), color, id: 0 }; }

    // Classic 8x8 board from the 2D render state (see classic.js)
    renderClassic(st) {
      if (this.lastFlip !== st.flipped) { this.lastFlip = st.flipped; this.resetView(st.flipped ? Math.PI : 0, 0.92); }
      this.bounds = [-4.5, -0.6, -4.5, 4.5, 1.15, 4.5];
      const items = [], b = st.board;
      const LIGHT = hex("#eed7b0"), DARK = hex("#a8754e");
      const mix = (c, d, k) => [c[0] * (1 - k) + d[0] * k, c[1] * (1 - k) + d[1] * k, c[2] * (1 - k) + d[2] * k, 1];
      items.push(View3D.box(0, -0.35, 0, 9, 0.5, 9, hex("#3b2a1e")));
      for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
        const sq = r * 16 + f, x = f - 3.5, z = 3.5 - r;
        let col = (f + r) & 1 ? LIGHT : DARK;
        if (st.last && (st.last.from === sq || st.last.to === sq)) col = mix(col, [1, 0.86, 0.3], 0.45);
        if (st.sel === sq) col = mix(col, [1, 0.8, 0.1], 0.65);
        if (st.check === sq) col = mix(col, [1, 0.15, 0.1], 0.7);
        items.push(View3D.box(x, -0.06, z, 1, 0.12, 1, col, sq + 1));
        if (st.targets && st.targets.has(sq)) items.push(View3D.disc(x, 0.005, z, st.targets.get(sq) ? 0.46 : 0.17, [0.1, 0.55, 0.25, 0.75], st.targets.get(sq) ? "ring" : "disc"));
        const p = b.sq[sq];
        if (p) {
          const white = (p >> 3) === 0;
          items.push(View3D.disc(x, 0.003, z, 0.36, [0, 0, 0, 0.28]));
          items.push(View3D.piece(p & 7, x, 0, z, 0.92, white ? hex("#f1e9d8") : hex("#2b2522"), sq + 1, (p & 7) === 2 ? (white ? -0.6 : Math.PI - 0.6) : 0));
        }
      }
      for (const a of st.arrows || []) {
        const x1 = (a.from & 7) - 3.5, z1 = 3.5 - (a.from >> 4), x2 = (a.to & 7) - 3.5, z2 = 3.5 - (a.to >> 4);
        const len = Math.hypot(x2 - x1, z2 - z1), ang = Math.atan2(x2 - x1, z2 - z1);
        items.push({ mesh: "box", m: M4.trs((x1 + x2) / 2, 0.03, (z1 + z2) / 2, 0.14, 0.04, len, ang), color: hex(a.color, 0.8), id: 0 });
      }
      this.cam.target = [0, 0, 0];
      this.setItems(items);
    }
  }
  View3D.M4 = M4;
  View3D.hex = hex;
  S.View3D = View3D;
})(globalThis.Sokol);
