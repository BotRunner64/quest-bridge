// Draws OpenXR poses (metres, floor at y = 0) as a classic motion-capture skeleton.
// The camera follows the person and keeps the whole figure in frame.
// Colour marks side: blue for left, orange for right, graphite for the centre line.
const TAU = Math.PI * 2;
const INK = [29, 29, 31],
  CENTRE = [72, 72, 74],
  SIDES = [
    [37, 99, 235],
    [234, 122, 12],
  ];
// 24-joint SMPL order: which side each joint belongs to (-1 centre, 0 left, 1 right).
const JOINT_SIDE = [-1, 0, 1, -1, 0, 1, -1, 0, 1, -1, 0, 1, -1, 0, 1, -1, 0, 1, 0, 1, 0, 1, 0, 1];
const HEAD_JOINT = 15,
  HEAD_RADIUS = 0.09;
const DEFAULT_VIEW = { yaw: 2.55, pitch: 0.22 };
const handBones = [
  [0, 1],
  ...[
    [2, 3, 4, 5],
    [6, 7, 8, 9, 10],
    [11, 12, 13, 14, 15],
    [16, 17, 18, 19, 20],
    [21, 22, 23, 24, 25],
  ].flatMap((chain) => chain.map((joint, i) => [i ? chain[i - 1] : 1, joint])),
];

const css = (rgb, a = 1) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
const shade = (rgb, k) => rgb.map((v) => Math.round(Math.min(255, v * k)));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function normalize(a) {
  const n = Math.hypot(...a) || 1;
  return scale(a, 1 / n);
}

const LIGHT = normalize([0.35, 0.85, 0.45]);

function transform(pose, v) {
  const [x, y, z, qx, qy, qz, qw] = pose,
    [a, b, c] = v;
  const tx = 2 * (qy * c - qz * b),
    ty = 2 * (qz * a - qx * c),
    tz = 2 * (qx * b - qy * a);
  return [
    x + a + qw * tx + qy * tz - qz * ty,
    y + b + qw * ty + qz * tx - qx * tz,
    z + c + qw * tz + qx * ty - qy * tx,
  ];
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.parents = [];
    this.data = null;
    this.yaw = DEFAULT_VIEW.yaw;
    this.pitch = DEFAULT_VIEW.pitch;
    this.zoomBias = 1;
    // Smoothed framing: where the camera looks and how big the person is.
    this.target = [0, 0.9, 0];
    this.radius = 1;
    this.framed = false;
    this.lastTime = null;
    this.dirty = true;
    new ResizeObserver(() => (this.dirty = true)).observe(canvas);

    let pointer = null;
    canvas.onpointerdown = (e) => {
      pointer = [e.clientX, e.clientY];
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      if (!pointer) return;
      this.rotate((e.clientX - pointer[0]) * 0.008, (e.clientY - pointer[1]) * 0.006);
      pointer = [e.clientX, e.clientY];
    };
    canvas.onlostpointercapture = () => (pointer = null);
    canvas.ondblclick = () => this.reset();
    canvas.onwheel = (e) => {
      e.preventDefault();
      this.zoom(Math.exp(Math.max(-2, Math.min(2, e.deltaY * 0.001))));
    };
    canvas.onkeydown = (e) => {
      const moves = {
        ArrowLeft: [-0.12, 0],
        ArrowRight: [0.12, 0],
        ArrowUp: [0, -0.1],
        ArrowDown: [0, 0.1],
      };
      if (moves[e.key]) this.rotate(...moves[e.key]);
      else if (e.key === "+" || e.key === "=") this.zoom(0.88);
      else if (e.key === "-") this.zoom(1.12);
      else if (e.key === "Home") this.reset();
      else return;
      e.preventDefault();
    };
  }

  rotate(x, y) {
    this.yaw -= x;
    this.pitch = Math.max(-0.15, Math.min(1.5, this.pitch + y));
    this.dirty = true;
  }

  zoom(factor) {
    this.zoomBias = Math.max(0.35, Math.min(4, this.zoomBias * factor));
    this.dirty = true;
  }

  reset() {
    Object.assign(this, DEFAULT_VIEW, { zoomBias: 1 });
    this.dirty = true;
  }

  update(data) {
    if (!data && !this.data) return;
    this.data = data;
    if (!data) this.framed = false;
    this.dirty = true;
  }

  // Bounding sphere of everything tracked, with the floor under the feet included.
  bounds() {
    const d = this.data;
    const points = d ? [d.head, ...d.body, ...d.hands.flat(), ...d.controllers].filter(Boolean) : [];
    if (!points.length) return null;
    const lo = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])));
    lo[1] = Math.min(lo[1], 0);
    hi[1] += 0.1; // the head sphere reaches above the headset origin
    const centre = scale(addv(lo, hi), 0.5);
    // Tight sphere around the points and the floor spot under the figure.
    const floor = [centre[0], 0, centre[2]];
    const reach = Math.max(...[...points, floor].map((p) => Math.hypot(...sub(p.slice(0, 3), centre))));
    return { centre, radius: Math.max(0.4, reach + 0.1) };
  }

  follow(now) {
    const dt = this.lastTime == null ? 0 : Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const b = this.bounds();
    if (!b) return;
    if (!this.framed) {
      this.target = b.centre;
      this.radius = b.radius;
      this.framed = true;
      return;
    }
    const ease = (rate) => 1 - Math.exp(-dt * rate);
    this.target = addv(this.target, scale(sub(b.centre, this.target), ease(5)));
    // Grow quickly so limbs never leave the frame; shrink slowly so it does not pump.
    this.radius += (b.radius - this.radius) * ease(b.radius > this.radius ? 8 : 1.2);
    this.dirty = true;
  }

  draw(now = performance.now()) {
    this.follow(now);
    if (!this.dirty) return;
    this.dirty = false;
    const c = this.ctx,
      canvas = this.canvas,
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.lineCap = c.lineJoin = "round";

    // Fit the bounding sphere inside the view, leaving room for the status capsule.
    const f = Math.min(h * 1.3, w * 1.15),
      cx = w / 2,
      cyScreen = (h - 80) / 2,
      half = 0.94 * Math.min(w / 2, cyScreen - 12),
      eye = this.radius * Math.sqrt(1 + (f / half) ** 2) * this.zoomBias;
    const sy = Math.sin(this.yaw),
      cy = Math.cos(this.yaw),
      sp = Math.sin(this.pitch),
      cp = Math.cos(this.pitch),
      [tx, ty, tz] = this.target,
      viewDir = [sy * cp, sp, cy * cp],
      camera = addv(this.target, scale(viewDir, eye));
    const project = (p) => {
      const x = p[0] - tx,
        y = p[1] - ty,
        z = p[2] - tz;
      const depth = eye - (x * viewDir[0] + y * viewDir[1] + z * viewDir[2]);
      if (depth < 0.05) return null;
      return {
        x: cx + (f * (x * cy - z * sy)) / depth,
        y: cyScreen - (f * (y * cp - (x * sy + z * cy) * sp)) / depth,
        k: f / depth,
        z: depth,
      };
    };

    // Floor: a 0.5 m grid that fades out radially, batched by opacity.
    const R = Math.max(3, this.radius * 3),
      gx = Math.round(tx * 2) / 2,
      gz = Math.round(tz * 2) / 2,
      buckets = Array.from({ length: 6 }, () => []);
    const segment = (a, b) => {
      const fade = 1 - Math.hypot((a[0] + b[0]) / 2 - tx, (a[2] + b[2]) / 2 - tz) / R;
      if (fade <= 0) return;
      const p = project(a),
        q = project(b);
      if (p && q) buckets[Math.min(5, Math.floor(fade * fade * 6))].push(p, q);
    };
    const span = Math.ceil(R * 2) / 2;
    for (let i = -span; i <= span; i += 0.5)
      for (let j = -span; j < span; j += 0.25) {
        segment([gx + i, 0, gz + j], [gx + i, 0, gz + j + 0.25]);
        segment([gx + j, 0, gz + i], [gx + j + 0.25, 0, gz + i]);
      }
    c.lineWidth = 1;
    buckets.forEach((pts, level) => {
      if (!pts.length) return;
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        c.moveTo(pts[i].x, pts[i].y);
        c.lineTo(pts[i + 1].x, pts[i + 1].y);
      }
      c.strokeStyle = css(INK, 0.02 + level * 0.02);
      c.stroke();
    });

    const d = this.data;
    if (!d) return;
    const b = d.body;
    const headCentre = d.head ? transform(d.head, [0, 0.01, 0.07]) : b[HEAD_JOINT];

    // A soft contact shadow under the figure.
    c.save();
    c.filter = "blur(8px)";
    c.beginPath();
    for (const [p, r] of [
      ...b.filter(Boolean).map((p) => [p, 0.07]),
      ...d.controllers.filter(Boolean).map((p) => [p, 0.04]),
      ...d.hands.map((hand) => hand[0]).filter(Boolean).map((p) => [p, 0.04]),
      ...(headCentre ? [[headCentre, 0.1]] : []),
    ]) {
      const ring = Array.from({ length: 20 }, (_, i) =>
        project([p[0] + r * Math.cos((TAU * i) / 20), 0, p[2] + r * Math.sin((TAU * i) / 20)]),
      );
      if (ring.some((v) => !v)) continue;
      ring.forEach((v, i) => (i ? c.lineTo(v.x, v.y) : c.moveTo(v.x, v.y)));
      c.closePath();
    }
    c.fillStyle = css(INK, 0.08);
    c.fill("nonzero");
    c.restore();

    const queue = [];
    const add = (z, paint) => queue.push({ z, paint });
    // A flat-shaded 3D triangle, culled when it faces away from the camera.
    const face = (a, bb, cc, rgb) => {
      const n = normalize(cross(sub(bb, a), sub(cc, a)));
      const mid = scale(addv(addv(a, bb), cc), 1 / 3);
      if (dot(n, sub(camera, mid)) <= 0) return;
      const pts = [a, bb, cc].map(project);
      if (pts.some((v) => !v)) return;
      const color = css(shade(rgb, 0.72 + 0.42 * Math.max(0, dot(n, LIGHT))));
      add((pts[0].z + pts[1].z + pts[2].z) / 3, () => {
        c.beginPath();
        c.moveTo(pts[0].x, pts[0].y);
        c.lineTo(pts[1].x, pts[1].y);
        c.lineTo(pts[2].x, pts[2].y);
        c.closePath();
        c.fillStyle = color;
        c.strokeStyle = color;
        c.lineWidth = 0.6;
        c.fill();
        c.stroke();
      });
    };
    // Octahedral bone: wide just past the parent joint, tapering to the child.
    const bone = (from, to, rgb, maxWidth = 0.032) => {
      if (!from || !to) return;
      const axis = sub(to, from),
        length = Math.hypot(...axis);
      if (length < 1e-4) return;
      const u = scale(axis, 1 / length),
        helper = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0],
        e1 = normalize(cross(u, helper)),
        e2 = cross(u, e1),
        r = Math.max(0.008, Math.min(maxWidth, length * 0.13)),
        base = addv(from, scale(axis, 0.18));
      const ring = [e1, e2, scale(e1, -1), scale(e2, -1)].map((e) => addv(base, scale(e, r)));
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        face(from, ring[j], ring[i], rgb);
        face(to, ring[i], ring[j], rgb);
      }
    };
    const ball = (centre, radius, rgb, ring) => {
      const p = centre && project(centre);
      if (!p) return;
      add(p.z - radius, () => {
        const r = Math.max(2, p.k * radius),
          g = c.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, r * 0.1, p.x, p.y, r);
        g.addColorStop(0, css(shade(rgb, 1.35)));
        g.addColorStop(1, css(rgb));
        c.beginPath();
        c.arc(p.x, p.y, r, 0, TAU);
        c.fillStyle = g;
        c.fill();
        if (ring) {
          c.lineWidth = Math.max(1, r * 0.24);
          c.strokeStyle = css(ring);
          c.stroke();
        }
      });
    };
    const polygon = (verts, fill) => {
      const pts = verts.map(project);
      if (pts.some((v) => !v)) return;
      add(pts.reduce((z, v) => z + v.z, 0) / pts.length - 0.005, () => {
        c.beginPath();
        pts.forEach((v, i) => (i ? c.lineTo(v.x, v.y) : c.moveTo(v.x, v.y)));
        c.closePath();
        c.fillStyle = fill;
        c.fill();
      });
    };
    const line = (a, bb, rgb, widthPx) => {
      const p = a && project(a),
        q = bb && project(bb);
      if (!p || !q) return;
      add((p.z + q.z) / 2, () => {
        c.beginPath();
        c.moveTo(p.x, p.y);
        c.lineTo(q.x, q.y);
        c.lineWidth = widthPx;
        c.strokeStyle = css(rgb);
        c.stroke();
      });
    };
    const ray = (pose, from, length, rgb) => {
      const p = project(transform(pose, [0, 0, -from])),
        q = project(transform(pose, [0, 0, -length]));
      if (!p || !q) return;
      add((p.z + q.z) / 2, () => {
        const g = c.createLinearGradient(p.x, p.y, q.x, q.y);
        g.addColorStop(0, css(rgb, 0.6));
        g.addColorStop(1, css(rgb, 0));
        c.beginPath();
        c.moveTo(p.x, p.y);
        c.lineTo(q.x, q.y);
        c.lineWidth = 1.5;
        c.strokeStyle = g;
        c.stroke();
      });
    };
    // A rounded slab oriented by the device quaternion: visor or controller face.
    const slab = (pose, rx, ry, depth, front, side) => {
      const ring = (z, s) =>
        Array.from({ length: 24 }, (_, i) => {
          const a = (TAU * i) / 24,
            x = Math.cos(a),
            y = Math.sin(a);
          return transform(pose, [
            rx * s * Math.sign(x) * Math.abs(x) ** 0.5,
            ry * s * Math.sign(y) * Math.abs(y) ** 0.5,
            z,
          ]);
        });
      const near = ring(-depth, 1),
        far = ring(depth, 0.92);
      for (let i = 0; i < near.length; i++) {
        const j = (i + 1) % near.length;
        polygon([far[i], far[j], near[j], near[i]], side);
      }
      polygon(near, front);
    };
    const sideColor = (side) => (side < 0 ? CENTRE : SIDES[side]);

    // Skeleton: octahedral bones coloured by side, white joint balls ringed in the same colour.
    b.forEach((p, i) => {
      const parent = this.parents[i];
      if (parent >= 0 && i !== HEAD_JOINT) bone(b[parent], p, sideColor(JOINT_SIDE[i]));
    });
    if (b[12] && headCentre) bone(b[12], headCentre, CENTRE, 0.025);
    b.forEach((p, i) => {
      if (p && i !== HEAD_JOINT) ball(p, 0.022, [245, 245, 247], sideColor(JOINT_SIDE[i]));
    });

    // Head: a sphere wearing the headset visor, with a gaze ray.
    if (headCentre) ball(headCentre, HEAD_RADIUS, [210, 210, 215]);
    if (d.head) {
      slab(d.head, 0.092, 0.047, 0.035, css([44, 44, 46]), css([99, 99, 102]));
      ray(d.head, 0.04, 0.6, INK);
    }

    // Hands: thin bones with joint dots, coloured by side.
    d.hands.forEach((hand, side) => {
      const rgb = SIDES[side];
      handBones.forEach(([i, j]) => {
        const p = hand[i] && project(hand[i]);
        line(hand[i], hand[j], rgb, Math.max(1.5, p ? p.k * 0.007 : 1.5));
      });
      hand.forEach((p) => p && ball(p, 0.0055, rgb));
    });

    // Controllers: a small coloured face with a handle and a fading aim ray.
    d.controllers.forEach((pose, side) => {
      if (!pose) return;
      const rgb = SIDES[side];
      slab(pose, 0.032, 0.026, 0.016, css(rgb), css(shade(rgb, 0.75)));
      bone(transform(pose, [0, -0.005, 0.005]), transform(pose, [0, -0.08, 0.045]), rgb, 0.018);
      ray(pose, 0.02, 0.32, rgb);
    });

    queue.sort((p, q) => q.z - p.z).forEach((o) => o.paint());
  }
}
