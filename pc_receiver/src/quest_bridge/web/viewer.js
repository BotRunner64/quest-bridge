import { Stage } from "./scene.js";

const $ = (id) => document.getElementById(id);
const definitions = [
  [
    "head",
    "头显",
    "朝向",
    "#a95432",
    "#ffebe1",
    "M3 8 Q3 6 6 6 H18 Q21 6 21 9 V14 Q21 17 18 17 H15 L12 14 L9 17 H6 Q3 17 3 14 Z M6 10 H9 M15 10 H18",
  ],
  [
    "controllers",
    "手柄",
    "指向",
    "#5379aa",
    "#e7f0fb",
    "M5 10 Q3 5 8 4 Q13 3 14 7 Q15 11 11 13 L9 20 Q8 22 6 21 Q5 20 6 17 L7 13 Z M15 6 Q21 3 21 10 L18 19",
  ],
  [
    "hands",
    "双手",
    "手指关节",
    "#8c722b",
    "#faf1d1",
    "M6 14 L4 11 Q2 10 2 12 L5 18 Q7 22 12 22 Q18 22 19 16 L20 9 Q20 7 18 8 L17 13 L17 5 Q16 3 15 5 L14 12 L14 3 Q13 1 12 3 L11 12 L10 4 Q9 2 8 5 L8 13 L7 7 Q5 5 5 8 Z",
  ],
  [
    "body",
    "身体",
    "骨架",
    "#358875",
    "#dcf3ea",
    "M14 4 A2 2 0 1 1 10 4 A2 2 0 1 1 14 4 M12 7 L12 14 M4 9 L12 8 L20 9 M12 14 L7 21 M12 14 L17 21",
  ],
];
const pose = {};
let liveScene = null,
  displayed = null,
  paused = false,
  state = "connecting",
  ws = null,
  outstanding = false;
let lastPacket = 0,
  lastPanel = 0,
  metrics = null,
  transport = null;
const viewButtons = [...document.querySelectorAll("[data-view]")];
function selectView(name) {
  viewButtons.forEach((b) =>
    b.setAttribute("aria-pressed", b.dataset.view === name),
  );
}
const stage = new Stage($("scene"), () => selectView("orbit"));
for (const [id, name, signal, color, tint, path] of definitions) {
  const b = document.createElement("button");
  b.className = "layer";
  b.setAttribute("aria-label", name + "图层");
  b.setAttribute("aria-pressed", "true");
  b.style.setProperty("--tint", tint);
  b.style.setProperty("--color", color);
  b.innerHTML =
    '<span class="layerIcon"><canvas width="44" height="44"></canvas></span><span class="layerText"><strong></strong><small></small></span><span class="switch" aria-hidden="true"></span>';
  const c = b.querySelector("canvas").getContext("2d");
  c.scale(44 / 24, 44 / 24);
  c.lineWidth = 1.6;
  c.lineJoin = c.lineCap = "round";
  c.strokeStyle = color;
  c.stroke(new Path2D(path));
  b.querySelector("strong").textContent = name;
  pose[id] = b.querySelector("small");
  pose[id].textContent = "无信号";
  b.onclick = () => {
    stage.layers[id] = !stage.layers[id];
    b.setAttribute("aria-pressed", stage.layers[id]);
    stage.dirty = true;
    panel();
  };
  $("layers").append(b);
}
viewButtons.forEach(
  (b) =>
    (b.onclick = () => {
      selectView(b.dataset.view);
      stage.view(b.dataset.view);
    }),
);
$("center").onclick = () => stage.center();
$("pause").onclick = () => {
  paused = !paused;
  if (!paused) show(liveScene);
  panel();
};
function show(data) {
  displayed = data;
  stage.update(data);
}
function chart(values = []) {
  const canvas = $("chart"),
    w = canvas.clientWidth,
    h = canvas.clientHeight,
    r = Math.min(devicePixelRatio, 2);
  if (!w || !h) return;
  if (
    canvas.width !== Math.round(w * r) ||
    canvas.height !== Math.round(h * r)
  ) {
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
  }
  const c = canvas.getContext("2d");
  c.setTransform(r, 0, 0, r, 0, 0);
  c.clearRect(0, 0, w, h);
  c.strokeStyle = "#e1e8e2";
  c.lineWidth = 1;
  for (const y of [0.22, 0.6, 0.98]) {
    c.beginPath();
    c.moveTo(0, h * y);
    c.lineTo(w, h * y);
    c.stroke();
  }
  if (values.length < 2) return;
  const max = Math.max(30, ...values) * 1.12;
  c.beginPath();
  values.forEach((v, i) => {
    const x = (i * w) / (values.length - 1),
      y = h - 2 - ((h - 4) * v) / max;
    i ? c.lineTo(x, y) : c.moveTo(x, y);
  });
  c.strokeStyle = "#428a76";
  c.lineWidth = 1.65;
  c.stroke();
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.closePath();
  c.fillStyle = "#70b69b22";
  c.fill();
}
function panel() {
  const live = state === "live";
  const label = {
    connecting: "连接接收器…",
    lost: "接收器离线",
    offline: "等待头显",
    waiting: "等待新帧",
    live: "实时连接",
  };
  $("status").textContent = label[state];
  $("stateDot").className = live ? "live" : "";
  $("streamDot").classList.toggle("live", live);
  $("transport").textContent = transport || "";
  $("transport").hidden = !transport;
  $("pause").disabled = !displayed && !paused;
  $("pauseLabel").textContent = paused ? "继续观看" : "暂停画面";
  $("pauseIcon").textContent = paused ? "▶" : "Ⅱ";
  $("pause").setAttribute("aria-pressed", paused);
  const d = displayed;
  const signals = {
    head: d?.head ? "朝向追踪" : null,
    controllers: d?.controllers.some(Boolean)
      ? ["左", "右"].filter((_, i) => d.controllers[i]).join(" / ") + "手柄"
      : null,
    hands: d?.hands.some((h) => h.some(Boolean))
      ? ["左", "右"].filter((_, i) => d.hands[i].some(Boolean)).join(" / ") +
        "手"
      : null,
    body: d?.body.some(Boolean)
      ? d.body.filter(Boolean).length + " 个关节"
      : null,
  };
  for (const [key] of definitions)
    pose[key].textContent = signals[key] || "无信号";
  $("active").textContent =
    Object.values(signals).filter(Boolean).length + " / 4";
  ["x", "y", "z"].forEach(
    (key, i) => ($(key).textContent = d?.head ? d.head[i].toFixed(3) : "—"),
  );
  $("empty").hidden = Boolean(
    Object.values(signals).some(Boolean) &&
      Object.keys(signals).some((k) => signals[k] && stage.layers[k]),
  );
  const allOff = Object.values(signals).some(Boolean);
  $("emptyTitle").textContent = allOff
    ? "可用图层已隐藏"
    : live
      ? "等待有效姿态"
      : "等待追踪数据";
  $("emptyNote").textContent = allOff
    ? "在追踪图层中选择要观察的部位"
    : live
      ? "头显尚未返回有效的部位姿态"
      : "请在头显中打开 Quest Bridge";
  $("hz").textContent =
    live && metrics?.hz != null ? metrics.hz.toFixed(1) : "—";
  $("age").textContent = live && metrics?.age != null ? metrics.age : "—";
  const gaps = live && metrics ? metrics.gaps : [];
  $("peak").textContent = gaps.length
    ? "峰值 " + Math.max(...gaps).toFixed(0) + " ms"
    : "—";
  chart(gaps);
}
function connect() {
  ws = new WebSocket("ws://" + location.host + "/stream");
  outstanding = false;
  ws.onopen = () => {
    lastPacket = performance.now();
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    lastPacket = performance.now();
    if (m.parents) {
      stage.parents = m.parents;
      return;
    }
    outstanding = false;
    state = m.state;
    transport = m.transport;
    if (m.metrics) metrics = m.metrics;
    if (m.scene) {
      liveScene = m.scene;
      if (!paused) show(liveScene);
    }
    if (state !== "live") {
      liveScene = null;
      if (!paused && displayed) show(null);
    }
  };
  ws.onclose = () => {
    state = "lost";
    transport = null;
    metrics = null;
    liveScene = null;
    if (!paused) show(null);
    panel();
    setTimeout(connect, 850);
  };
}
function animate(now) {
  if (ws?.readyState === WebSocket.OPEN) {
    if (outstanding && now - lastPacket > 3000) ws.close();
    else if (!outstanding) {
      ws.send("next");
      outstanding = true;
    }
  }
  stage.draw();
  if (now - lastPanel > 160) {
    panel();
    lastPanel = now;
  }
  requestAnimationFrame(animate);
}
connect();
requestAnimationFrame(animate);
