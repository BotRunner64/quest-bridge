// Project OpenXR metres into a movable camera. All meshes originate in measured poses.
const TAU = Math.PI * 2;
const colors = {
  head: "#ff9f71",
  body: "#72dac0",
  hands: "#edd579",
  controllers: "#9dc1ff",
};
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
  constructor(canvas, onOrbit) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onOrbit = onOrbit;
    this.target = [0, 0.9, 0];
    this.distance = 3.9;
    this.view("orbit");
    this.layers = { head: true, body: true, hands: true, controllers: true };
    this.parents = [];
    this.framed = false;
    this.dirty = true;
    new ResizeObserver(() => {
      this.dirty = true;
    }).observe(canvas);
    let pointer = null;
    canvas.onpointerdown = (e) => {
      pointer = [e.clientX, e.clientY];
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      if (!pointer) return;
      const dx = e.clientX - pointer[0],
        dy = e.clientY - pointer[1];
      if (e.shiftKey) {
        const scale =
          this.distance /
          Math.min(canvas.clientHeight * 1.35, canvas.clientWidth * 1.2);
        this.target[0] +=
          scale *
          (-dx * Math.cos(this.yaw) -
            dy * Math.sin(this.yaw) * Math.sin(this.pitch));
        this.target[1] += scale * dy * Math.cos(this.pitch);
        this.target[2] +=
          scale *
          (dx * Math.sin(this.yaw) -
            dy * Math.cos(this.yaw) * Math.sin(this.pitch));
        this.dirty = true;
      } else this.rotate(dx * 0.009, dy * 0.007);
      pointer = [e.clientX, e.clientY];
    };
    canvas.onlostpointercapture = () => {
      pointer = null;
    };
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
      if (moves[e.key]) {
        e.preventDefault();
        this.rotate(...moves[e.key]);
      } else if (e.key === "+" || e.key === "=") this.zoom(0.88);
      else if (e.key === "-") this.zoom(1.12);
      else if (e.key === "Home") {
        e.preventDefault();
        this.center();
      }
    };
  }
  view(name) {
    this.yaw = name === "orbit" ? 2.55 : Math.PI;
    this.pitch = name === "top" ? 1.565 : name === "front" ? 0 : 0.19;
    this.dirty = true;
  }
  rotate(x, y) {
    this.yaw -= x;
    this.pitch = Math.max(-1.45, Math.min(1.565, this.pitch + y));
    this.onOrbit();
    this.dirty = true;
  }
  zoom(factor) {
    this.distance = Math.max(0.28, Math.min(18, this.distance * factor));
    this.dirty = true;
  }
  update(data) {
    const bodyAppeared =
      data?.body.some(Boolean) && !this.data?.body.some(Boolean);
    this.data = data;
    this.dirty = true;
    if (!data) this.framed = false;
    else if (!this.framed || bodyAppeared) this.center();
  }
  center() {
    const d = this.data;
    if (!d) return;
    const points = [
      d.head,
      ...d.body,
      ...d.hands.flat(),
      ...d.controllers,
    ].filter(Boolean);
    if (!points.length) return;
    const lo = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])));
    this.target = lo.map((v, i) => (v + hi[i]) / 2);
    const aspect =
      this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    this.distance = Math.max(
      1.05,
      (hi[1] - lo[1]) * 2.25,
      (Math.hypot(hi[0] - lo[0], hi[2] - lo[2]) * 1.85) / Math.min(1, aspect),
    );
    this.framed = true;
    this.dirty = true;
  }
  draw() {
    if (!this.dirty) return;
    this.dirty = false;
    const c = this.ctx,
      canvas = this.canvas,
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const sy = Math.sin(this.yaw),
      cy = Math.cos(this.yaw),
      sp = Math.sin(this.pitch),
      cp = Math.cos(this.pitch);
    const scale = Math.min(h * 1.35, w * 1.2),
      eye = this.distance;
    const project = (p) => {
      const x = p[0] - this.target[0],
        y = p[1] - this.target[1],
        z = p[2] - this.target[2];
      const depth = eye - (x * sy * cp + y * sp + z * cy * cp);
      if (depth < 0.06) return null;
      return {
        x: w * 0.5 + (scale * (x * cy - z * sy)) / depth,
        y: h * 0.51 - (scale * (y * cp - (x * sy + z * cy) * sp)) / depth,
        k: scale / depth,
        z: depth,
      };
    };
    function stroke(a, b, color, width, dash = []) {
      if (!a || !b) return;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.lineWidth = width;
      c.strokeStyle = color;
      c.setLineDash(dash);
      c.stroke();
      c.setLineDash([]);
    }
    // Split floor lines near the camera so the near clipping plane stays clean.
    const gx = Math.floor(this.target[0]),
      gz = Math.floor(this.target[2]),
      r = 5;
    for (let i = -r * 2; i <= r * 2; i++) {
      for (let j = -r; j < r; j++) {
        const t = i * 0.5,
          color = i % 2 === 0 ? "#82a89c38" : "#82a89c1b";
        stroke(
          project([gx + t, 0, gz + j]),
          project([gx + t, 0, gz + j + 1]),
          color,
          0.8,
        );
        stroke(
          project([gx + j, 0, gz + t]),
          project([gx + j + 1, 0, gz + t]),
          color,
          0.8,
        );
      }
    }
    const d = this.data,
      queue = [];
    const add = (z, paint) => queue.push({ z, paint });
    function bone(a, b, color, radius, outlined = false) {
      if (!a || !b) return;
      const p = project(a),
        q = project(b);
      if (!p || !q) return;
      add((p.z + q.z) / 2, () => {
        const width = Math.max(1, (p.k + q.k) * radius);
        c.lineCap = "round";
        if (outlined) stroke(p, q, "#193734", width + 2);
        stroke(p, q, color, width);
      });
    }
    function joint(v, color, radius) {
      if (!v) return;
      const p = project(v);
      if (!p) return;
      add(p.z - 0.003, () => {
        c.beginPath();
        c.arc(p.x, p.y, Math.max(1.5, p.k * radius), 0, TAU);
        c.fillStyle = color;
        c.fill();
        c.lineWidth = 1;
        c.strokeStyle = "#243d3d";
        c.stroke();
      });
    }
    function face(verts, color, edge) {
      const pts = verts.map(project);
      if (pts.some((v) => !v)) return;
      add(pts.reduce((z, v) => z + v.z, 0) / pts.length, () => {
        c.beginPath();
        pts.forEach((v, i) => (i ? c.lineTo(v.x, v.y) : c.moveTo(v.x, v.y)));
        c.closePath();
        c.fillStyle = color;
        c.fill();
        if (edge) {
          c.strokeStyle = edge;
          c.lineWidth = 1;
          c.stroke();
        }
      });
    }
    function sideLabel(position, side, color) {
      if (!position) return;
      const p = project(position);
      if (!p) return;
      add(p.z - 0.06, () => {
        c.font = "bold 10px monospace";
        c.fillStyle = color;
        c.fillText(side === 0 ? "L" : "R", p.x + 9, p.y - 9);
      });
    }
    function device(pose, type, input, side) {
      if (!pose) return;
      const head = type === "head",
        color = colors[type],
        v = (p) => transform(pose, p);
      const rx = head ? 0.105 : 0.033,
        ry = head ? 0.05 : 0.027,
        depth = head ? 0.046 : 0.034;
      // Rounded, bevelled visor and controller face, oriented by the actual quaternion.
      const ring = (z, s) =>
        Array.from({ length: 20 }, (_, i) => {
          const a = (TAU * i) / 20,
            x = Math.cos(a),
            y = Math.sin(a);
          return v([
            rx * s * Math.sign(x) * Math.abs(x) ** 0.55,
            ry * s * Math.sign(y) * Math.abs(y) ** 0.55,
            z,
          ]);
        });
      const front = ring(-depth, 0.91),
        mid = ring(-depth * 0.6, 1),
        back = ring(depth, 0.86);
      for (let i = 0; i < front.length; i++) {
        const j = (i + 1) % front.length;
        face([back[i], back[j], mid[j], mid[i]], head ? "#c58462" : "#718bac");
        face([mid[i], mid[j], front[j], front[i]], color);
      }
      face(back, head ? "#694b3c" : "#596e88");
      face(front, head ? "#ffe0cc" : "#d4e3ff", color);
      if (head) {
        for (const side of [-1, 1]) {
          const a = v([side * 0.055, 0.006, -depth - 0.002]);
          joint(a, "#714e3e", 0.009);
          joint(v([side * 0.073, -0.011, -depth - 0.002]), "#9b6e56", 0.006);
        }
      } else {
        const pressed =
          input.pressed.length ||
          input.axis.trigger > 0.1 ||
          input.axis.grip > 0.1;
        bone(
          v([0, -0.01, 0.005]),
          v([0, -0.084, 0.044]),
          pressed ? "#ffe099" : color,
          0.018,
          true,
        );
        joint(
          v([input.axis.x * 0.012, input.axis.y * 0.012, -depth - 0.001]),
          pressed ? "#b7712d" : "#354d67",
          0.008,
        );
        sideLabel(pose, side, color);
      }
      const tip = v([0, 0, head ? -0.35 : -0.27]),
        p = project(v([0, 0, -depth])),
        q = project(tip);
      if (p && q) add((p.z + q.z) / 2, () => stroke(p, q, color, 1.6, [4, 4]));
      joint(tip, color, 0.005);
    }
    if (d) {
      if (this.layers.body) {
        const b = d.body;
        // The shoulder and hip quadrilateral reads as a torso even in a seated pose.
        if ([16, 17, 1, 2].every((i) => b[i])) {
          face([b[16], b[17], b[2], b[1]], "#478b7e88", "#76cdb28a");
          if (b[9]) face([b[16], b[17], b[9]], "#86d1b65c");
        }
        const limbRadii = {
          4: 0.032,
          5: 0.032,
          7: 0.022,
          8: 0.022,
          18: 0.018,
          19: 0.018,
          20: 0.013,
          21: 0.013,
        };
        b.forEach((p, i) => {
          const parent = this.parents[i];
          if (parent >= 0) {
            if (limbRadii[i]) bone(b[parent], p, "#559c8d", limbRadii[i], true);
            bone(b[parent], p, colors.body, 0.007, !limbRadii[i]);
          }
          joint(p, "#aee9d8", 0.014);
        });
      }
      if (this.layers.hands)
        d.hands.forEach((hand, side) => {
          handBones.forEach(([a, b]) =>
            bone(hand[a], hand[b], colors.hands, 0.0045),
          );
          hand.forEach((p) => joint(p, "#fff1af", 0.0048));
          sideLabel(hand[1] || hand[0], side, colors.hands);
        });
      if (this.layers.controllers)
        d.controllers.forEach((p, i) =>
          device(p, "controllers", d.inputs[i], i),
        );
      if (this.layers.head) device(d.head, "head");
    }
    queue.sort((a, b) => b.z - a.z).forEach((o) => o.paint());
    // Orientation compass follows the camera even when no hardware is connected.
    const base = { x: 52, y: h - 71 };
    for (const [dx, dy, label, color] of [
      [cy, sy * sp, "X", "#f2a88a"],
      [0, -cp, "Y", "#8fd6b2"],
      [-sy, cy * sp, "Z", "#94c6df"],
    ]) {
      const end = { x: base.x + dx * 23, y: base.y + dy * 23 };
      stroke(base, end, color, 1.5);
      c.fillStyle = color;
      c.font = "10px monospace";
      c.fillText(label, end.x - 3, end.y - 4);
    }
  }
}
