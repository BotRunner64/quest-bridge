// Body surfaces are fitted to available joint pairs. Nothing is inferred for a missing limb.
const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const diff = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const mix = (a, b, t) => plus(a, mul(diff(b, a), t));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const pearl = [0.84, 0.865, 0.88], graphite = [0.24, 0.28, 0.33], ink = [0.105, 0.13, 0.17];
const sides = [[0.13, 0.46, 0.74], [0.95, 0.43, 0.17]];

// Each profile describes the radius along the local axis (fraction of bone length).
const profiles = {
  oval: Array.from({ length: 17 }, (_, i) => [(1 - Math.cos(i * Math.PI / 16)) / 2, Math.sin(i * Math.PI / 16)]),
  shell: [[0, 0], [0, 0.76], [0.03, 0.92], [0.13, 1], [0.83, 1], [0.96, 0.95], [1, 0.81], [1, 0]],
  chest: [[0, 0], [0.01, 0.50], [0.035, 0.62], [0.24, 0.71], [0.52, 0.91], [0.73, 1], [0.85, 0.98], [0.93, 0.8], [1, 0.35], [1, 0]],
  hip: [[0, 0], [0.05, 0.65], [0.24, 0.92], [0.54, 1], [0.82, 0.94], [0.98, 0.72], [1, 0]],
  upper: [[0, 0], [0.03, 0.61], [0.12, 0.93], [0.25, 1], [0.54, 0.89], [0.85, 0.69], [0.98, 0.55], [1, 0]],
  lower: [[0, 0], [0.03, 0.62], [0.18, 0.98], [0.31, 1], [0.55, 0.8], [0.86, 0.56], [0.98, 0.53], [1, 0]],
  shoe: [[0, 0], [0.05, 0.82], [0.18, 1], [0.54, 0.94], [0.82, 0.85], [0.95, 0.6], [1, 0]],
  rod: [[0, 0], [0, 0.8], [0.08, 1], [0.92, 1], [1, 0.8], [1, 0]],
};

const vertex = `#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec3 norm;
uniform vec3 origin, axis, right, across, size;
uniform vec3 target, camX, camY, camZ;
uniform vec4 lens;
out vec3 N, P;
vec3 orient(vec3 v) { return v.x * right + v.y * axis + v.z * across; }
vec3 view(vec3 v) { return vec3(dot(v,camX),dot(v,camY),dot(v,camZ)); }
void main() {
  P = view(origin - target + orient(pos * size));
  N = view(orient(norm / size));
  float depth = lens.z - P.z;
  gl_Position = vec4(P.xy * lens.xy + vec2(0.0, lens.w * depth), depth - 0.1, depth);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 N, P;
uniform vec3 tint;
uniform bool facets;
out vec4 color;
void main() {
  vec3 n = normalize(N);
  if (facets) {
    vec3 face = normalize(cross(dFdx(P),dFdy(P)));
    n = dot(n,face) >= 0.0 ? face : -face;
  }
  vec3 l = normalize(vec3(-0.65,0.85,0.55));
  float key = max(0.0, dot(n,l));
  float edge = pow(1.0 - clamp(n.z,0.0,1.0),3.0);
  float spec = pow(max(0.0, dot(n,normalize(l + vec3(0,0,1)))),32.0);
  float fill = 0.68 + 0.12*n.y + 0.36*key;
  color = vec4(tint*fill + vec3(0.08,0.09,0.10)*edge + 0.09*spec, 1.0);
}`;

// Revolve once, then instance by changing the bone frame and scale.
function mesh(gl, profile, count, power) {
  const vertices = [], indices = [];
  const normal = (v) => Math.sign(v) * Math.abs(v) ** (2 / power - 1);
  const shape = (x) => Math.sign(x) * Math.abs(x) ** power;
  profile.forEach(([t, r], j) => {
    const [a, ra] = profile[Math.max(0, j - 1)];
    const [b, rb] = profile[Math.min(profile.length - 1, j + 1)];
    for (let i = 0; i < count; i++) {
      const angle = 2 * Math.PI * i / count;
      const x = shape(Math.cos(angle)), z = shape(Math.sin(angle));
      vertices.push(x * r, t, z * r, normal(x) * (b - a), ra - rb, normal(z) * (b - a));
      if (j === 0) continue;
      const p = j * count + i, q = j * count + (i + 1) % count;
      indices.push(p - count, p, q, p - count, q, q - count);
    }
  });
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  for (let i = 0; i < 2; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, 12 * i);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  return { vao, size: indices.length };
}

export function createModel(style, base) {
  if (!["studio", "facet", "rig"].includes(style)) return null;
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn(gl.getProgramInfoLog(program));
    return null;
  }
  // Composite in the browser. Copying a full WebGL frame back into 2D stalls the GPU.
  canvas.className = "model";
  canvas.setAttribute("aria-hidden", "true");
  base.after(canvas);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const u = {};
  for (const key of ["origin", "right", "axis", "across", "size", "camX", "camY", "camZ", "lens", "target", "facets", "tint"])
    u[key] = gl.getUniformLocation(program, key);
  const facet = style === "facet", rig = style === "rig";
  gl.uniform1i(u.facets, facet);
  const shapes = {};
  for (const [name, profile] of Object.entries(profiles))
    shapes[name] = mesh(gl, profile, facet ? 8 : 24, name === "shell" ? 0.5 : 1);

  function part(shape, a, b, w, color, depth = w, horizontal = X) {
    if (!a || !b) return;
    const delta = diff(b, a), length = Math.hypot(...delta);
    if (length < 0.0001) return;
    const axis = mul(delta, 1 / length);
    let across = cross(horizontal, axis);
    if (Math.hypot(...across) < 0.001) across = cross(Math.abs(axis[1]) < 0.9 ? Y : Z, axis);
    across = unit(across);
    gl.uniform3fv(u.right, cross(axis, across));
    gl.uniform3fv(u.axis, axis);
    gl.uniform3fv(u.across, across);
    gl.uniform3fv(u.origin, a.slice(0, 3));
    gl.uniform3f(u.size, w, length, depth);
    gl.uniform3fv(u.tint, color);
    const geometry = shapes[shape];
    gl.bindVertexArray(geometry.vao);
    gl.drawElements(gl.TRIANGLES, geometry.size, gl.UNSIGNED_SHORT, 0);
  }
  function joint(p, r, color) {
    if (p) part("oval", diff(p, mul(Y, r)), plus(p, mul(Y, r)), r, color);
  }

  function render(view, d, parents, transform, handBones, jointSides) {
    if (gl.isContextLost()) return false;
    const { w, h, f, eye, cyScreen, viewDir, target, right } = view;
    if (canvas.width !== base.width || canvas.height !== base.height) {
      canvas.width = base.width;
      canvas.height = base.height;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform3fv(u.target, target);
    gl.uniform3fv(u.camZ, viewDir);
    gl.uniform3fv(u.camX, right);
    gl.uniform3fv(u.camY, cross(viewDir, right));
    gl.uniform4f(u.lens, 2 * f / w, 2 * f / h, eye, 1 - 2 * cyScreen / h);

    const b = d.body;
    const head = d.head ? transform(d.head, [0, 0.01, 0.07]) : b[15];
    const spanVector = (l, r) => b[l] && b[r] ? diff(b[r], b[l]) : X;
    const shoulders = spanVector(16, 17), hips = spanVector(1, 2);
    const suit = facet ? graphite : pearl;
    if (rig) {
      b.forEach((p, i) => {
        if (!p || i === 15) return;
        const color = sides[jointSides[i]] || graphite;
        part("rod", b[parents[i]], p, 0.014, graphite);
        joint(p, 0.032, color);
      });
    } else {
      if (b[0] && b[12]) {
        const waist = b[3] || mix(b[0], b[12], 0.2);
        const span = Math.min(0.215, Math.max(0.155, Math.hypot(...shoulders) * 0.47));
        part("hip", mix(b[0], waist, -0.78), mix(b[0], waist, 1.08), 0.158, suit, 0.111, hips);
        part("rod", b[0], mix(waist, b[12], 0.28), 0.095, facet ? ink : graphite, 0.065, shoulders);
        part("chest", mix(waist, b[12], 0.035), b[12], span, suit, 0.115, shoulders);
      } else {
        for (const i of [0, 3, 6, 9, 12]) {
          part("rod", b[parents[i]], b[i], 0.03, suit);
          joint(b[i], 0.032, suit);
        }
      }
      for (let side = 0; side < 2; side++) {
        const color = sides[side];
        const shoulder = b[16 + side], elbow = b[18 + side], wrist = b[20 + side];
        const hip = b[1 + side], knee = b[4 + side], ankle = b[7 + side], foot = b[10 + side];
        function limb(start, mid, end, r) {
          joint(start, r * 0.91, suit);
          joint(mid, r * 0.62, graphite);
          joint(end, r * 0.44, graphite);
          part("upper", start, mid, r, facet ? color : pearl);
          part("lower", mid, end, r * 0.83, suit);
          if (mid && end) part("rod", mix(mid, end, 0.79), mix(mid, end, 0.9), r * 0.515, color);
        }
        part("rod", b[13 + side], shoulder, 0.038, suit);
        limb(shoulder, elbow, wrist, 0.061);
        limb(hip, knee, ankle, 0.085);
        if (ankle && foot) {
          const heel = mix(ankle, foot, -0.28);
          heel[1] -= Math.min(0.04, Math.max(0, (ankle[1] - foot[1]) * 0.65));
          const toe = mix(ankle, foot, 1.23);
          toe[1] = foot[1] + 0.01;
          part("rod", ankle, heel, 0.034, graphite);
          part("shoe", heel, toe, 0.054, graphite, 0.048, hips);
        }
        if (!d.hands[side].some(Boolean))
          part("oval", wrist, b[22 + side], 0.042, suit, 0.035);
      }
    }
    part("rod", b[12], head, rig ? 0.018 : 0.051, graphite);
    if (head) {
      const at = (v) => d.head ? transform(d.head, plus(v, [0, 0.01, 0.07])) : plus(head, v);
      const localX = diff(at(X), head);
      part("oval", at([0, -0.119, 0]), at([0, 0.102, 0]), 0.087, rig ? graphite : suit, 0.094, localX);
      if (d.head) {
        part("shell", at([0, 0, -0.06]), at([0, 0, 0.035]), 0.092, graphite, 0.019, localX);
        part("shell", at([0, 0, -0.113]), at([0, 0, -0.04]), 0.1, ink, 0.048, localX);
      }
    }
    d.hands.forEach((hand, side) => {
      for (const [i, j] of handBones) part("rod", hand[i], hand[j], 0.0045, sides[side]);
      hand.forEach(p => joint(p, 0.0065, sides[side]));
    });
    d.controllers.forEach((pose, side) => {
      if (!pose) return;
      const at = (v) => transform(pose, v);
      part("rod", at([0, -0.085, 0.046]), at([0, 0, 0]), 0.019, graphite);
      part("shell", at([0, -0.022, 0]), at([0, 0.014, 0]), 0.035, sides[side], 0.038, diff(at(X), pose));
    });
    return true;
  }
  return { canvas, render };
}
