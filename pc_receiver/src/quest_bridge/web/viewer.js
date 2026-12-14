import { Stage } from "./scene.js";

const $ = (id) => document.getElementById(id);
const model = new URLSearchParams(location.search).get("model") || "studio";
const stage = new Stage($("scene"), model);
const messages = {
  connecting: "正在连接…",
  lost: "接收器未运行",
  offline: "在头显中打开 Quest Bridge",
  waiting: "等待头显数据",
  empty: "已连接，暂无有效姿态",
};
const SPIKE_MS = 40;

let ws = null,
  outstanding = false,
  lastPacket = 0,
  state = "connecting",
  metrics = null,
  lastStatus = 0;

function drawGaps(gaps) {
  const canvas = $("gaps"),
    w = canvas.clientWidth,
    h = canvas.clientHeight,
    r = Math.min(devicePixelRatio || 1, 2);
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * r)) {
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
  }
  const c = canvas.getContext("2d");
  c.setTransform(r, 0, 0, r, 0, 0);
  c.clearRect(0, 0, w, h);
  const recent = gaps.slice(-48),
    step = w / 48,
    cap = 80;
  recent.forEach((gap, i) => {
    const bar = Math.max(2, (Math.min(gap, cap) / cap) * h);
    c.fillStyle = gap > SPIKE_MS ? "#c43d31" : "#89949f";
    c.fillRect(w - (recent.length - i) * step, h - bar, step * 0.6, bar);
  });
}

function renderStatus() {
  const live = state === "live";
  $("status").classList.toggle("live", live);
  $("label").textContent = live
    ? `${metrics?.hz != null ? Math.round(metrics.hz) : "—"} Hz`
    : messages[state];
  if (live) drawGaps(metrics?.gaps || []);
}

function connect() {
  ws = new WebSocket(`ws://${location.host}/stream`);
  outstanding = false;
  ws.onopen = () => (lastPacket = performance.now());
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    lastPacket = performance.now();
    if (m.parents) {
      stage.parents = m.parents;
      return;
    }
    outstanding = false;
    if (m.state !== "live") {
      metrics = null;
      stage.update(null);
    } else {
      if (m.metrics) metrics = m.metrics;
      if (m.scene) stage.update(m.scene);
    }
    const next = m.state === "live" && !stage.data ? "empty" : m.state;
    if (state !== next) {
      state = next;
      renderStatus();
    }
  };
  ws.onclose = () => {
    state = "lost";
    metrics = null;
    stage.update(null);
    renderStatus();
    setTimeout(connect, 850);
  };
}

function frame(now) {
  if (ws?.readyState === WebSocket.OPEN) {
    if (outstanding && now - lastPacket > 3000) ws.close();
    else if (!outstanding) {
      ws.send("next");
      outstanding = true;
    }
  }
  stage.draw(now);
  if (now - lastStatus > 200) {
    renderStatus();
    lastStatus = now;
  }
  requestAnimationFrame(frame);
}

connect();
requestAnimationFrame(frame);
