"use strict";
/* 主页逻辑：未连接时展示合成示例；连接后显示实时画面，拍照检测由本机演示程序完成。 */
const $ = (id) => document.getElementById(id);
const PORT = new URLSearchParams(location.search).get("port") || "7870";
const servedLocally = location.protocol === "http:";          // 由演示程序直接提供的页面
const API = servedLocally ? "" : `http://127.0.0.1:${/^\d+$/.test(PORT) ? PORT : "7870"}`;
const COLOUR = { tamper: "#ff4d55", normal: "#4fd1a0", review: "#ffb547", skip: "#b7c2cc", unknown: "#b7c2cc" };

let mode = "sample";        // sample 示例 / live 实时画面 / result 拍照结果
let connected = false, busy = false, liveRun = 0, photoUrl = null;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/* ---------------- 结论区 ---------------- */
// 上：识别出的号牌；下：同一比例的红外牌面。两者逐位对齐，有问题的一位用红线连起来。
function pairSvg(p) {
  const [w, h] = p.face_size, top = 22, gap = 46, y2 = top + h + gap;
  const cy = (b) => top + (b[1] + b[3]) / 2;
  const nev = p.kind === "nev", ink = nev ? "#14181c" : "#fff", face = nev ? "url(#nev)" : "#0f4aa3";   // 绿牌黑字，蓝牌白字
  let chars = "", marks = "";
  p.chars.forEach((c, k) => {
    const [x0, y0, x1, y1] = c.box, cx = (x0 + x1) / 2;
    if (c.flagged) {
      chars += `<rect x="${x0 - 3}" y="${top + y0 - 3}" width="${x1 - x0 + 6}" height="${y1 - y0 + 6}" rx="3" fill="#fff"/>
        <text x="${cx}" y="${cy(c.box) + 25}" font-size="70" text-anchor="middle" fill="#d3222a">?</text>`;
      marks += `<path class="guide" pathLength="1" d="M${x0 - 3} ${top + y1 + 6}V${y2 + y1 + 5}H${x1 + 3}V${top + y1 + 6}"/>
        <text class="cap" x="${cx}" y="${y2 - 14}" text-anchor="middle" style="fill:#d3222a;font-weight:600">第 ${k + 1} 位</text>`;
    } else if (c.char) {
      const han = /[^\x00-\x7f]/.test(c.char);
      chars += `<text x="${cx}" y="${cy(c.box) + (han ? 17 : 35)}" font-size="${han ? 47 : 98}" text-anchor="middle" fill="${ink}"
        ${/[A-HJ-Z02-9]/.test(c.char) ? `textLength="${x1 - x0 - 1}" lengthAdjust="spacingAndGlyphs"` : ""}>${esc(c.char)}</text>`;
    }
  });
  const label = `识别号牌 ${p.chars.map((c) => (c.flagged ? "？" : c.char)).join("")}`;
  return `<svg class="pair" viewBox="0 0 ${w} ${y2 + h + 4}" role="img" aria-label="${esc(label)}">
    <text class="cap" x="0" y="12">识别号码</text>
    ${nev ? `<defs><linearGradient id="nev" x2="0" y2="1"><stop offset="0" stop-color="#eef7f1"/><stop offset="1" stop-color="#5fc48c"/></linearGradient></defs>` : ""}
    <rect x="0" y="${top}" width="${w}" height="${h}" rx="9" fill="${face}"/>
    <rect x="4" y="${top + 4}" width="${w - 8}" height="${h - 8}" rx="6" fill="none" stroke="${ink}" stroke-width="2"/>
    ${nev ? "" : `<circle cx="${(p.chars[1].box[2] + p.chars[2].box[0]) / 2}" cy="${top + h / 2}" r="5" fill="#fff"/>`}${chars}
    <text class="cap" x="0" y="${y2 - 10}">红外牌面</text>
    <image href="${p.face}" x="0" y="${y2}" width="${w}" height="${h}" preserveAspectRatio="none"/>${marks}</svg>`;
}

function plateHtml(p, many) {
  const why = p.chars.map((c, k) => (c.flagged ? `<li><b>第 ${k + 1} 位</b>　${esc(c.reasons.join("；"))}</li>` : "")).join("");
  return `<article class="plate-result ${esc(p.level)}">
    <p class="verdict">${many ? `${p.index} 号牌：` : ""}${esc(p.title)}</p>
    <p class="where">${esc(p.detail)}</p>${pairSvg(p)}
    ${why ? `<ul class="why">${why}</ul>` : ""}</article>`;
}

function showOutcome(r, note) {
  $("outcome").innerHTML = r.plates.length
    ? r.plates.map((p) => plateHtml(p, r.plates.length > 1)).join("") + `<p class="meta">${esc(note)}</p>`
    : `<div class="none"><h2>没有找到车牌</h2><p>让车牌完整地出现在画面里，宽度占画面四分之一以上，再拍一次。</p></div>`;
  $("outcome").scrollTop = 0;
}

/* ---------------- 画面区 ---------------- */
function setPhoto(src) {
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = src.startsWith("blob:") ? src : null;
  $("photo").src = src;
}
// 取景框跟随画面比例（MV-CS050-60GM 为 2448×2048，合成示例为 16:9）
$("photo").addEventListener("load", (e) => {
  $("screen").style.aspectRatio = `${e.target.naturalWidth} / ${e.target.naturalHeight}`;
});

function drawBoxes(r) {
  const [w, h] = r.size, svg = $("overlay");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.innerHTML = r.plates.map((p) => {
    const c = COLOUR[p.level] || "#fff", fs = w / 42;
    const x = Math.min(...p.corners.map((q) => q[0])), y = Math.min(...p.corners.map((q) => q[1]));
    return `<polygon points="${p.corners.map((q) => q.join(",")).join(" ")}" fill="none" stroke="${c}" stroke-width="${w / 380}" stroke-linejoin="round"/>
      ${r.plates.length > 1 ? `<text x="${x}" y="${Math.max(fs, y - fs * 0.5)}" font-size="${fs}" font-weight="600" fill="${c}">${p.index}</text>` : ""}`;
  }).join("");
}

function showResult(r, tag, note) {
  setPhoto(r.image);
  drawBoxes(r);
  $("tag").textContent = tag;
  message("");
  showOutcome(r, note);
}

function message(text) {
  $("screenMsg").textContent = text;
  $("screenMsg").hidden = !text;
}

function notice(title, detail = "") {
  $("notice").hidden = !title;
  $("notice").innerHTML = title ? `<p>${esc(title)}</p>${detail && `<p>${detail}</p>`}` : "";
}

/* ---------------- 与演示程序通信 ---------------- */
class ApiError extends Error {}

// Chrome 访问本机需要用户允许；拒绝过一次后不会再询问，要告诉使用者去哪里改
async function deniedByBrowser() {
  for (const name of ["loopback-network", "local-network-access"]) {
    try { if ((await navigator.permissions.query({ name })).state === "denied") return true; } catch { /* 浏览器没有这项权限 */ }
  }
  return false;
}

async function api(path, opt = {}) {
  const res = await fetch(API + path, { cache: "no-store", ...opt });
  if (!res.ok) {
    let msg = `演示程序返回错误 ${res.status}`;
    try { msg = (await res.json()).error || msg; } catch { /* 非 JSON 的错误 */ }
    throw new ApiError(msg);
  }
  return res;
}

function setCamera(state, text) {
  $("cam").dataset.state = state;
  $("camText").textContent = text;
}

function lost(e) {
  if (e instanceof ApiError) {
    setCamera("error", "红外相机不可用");
    notice(e.message);
    return;
  }
  connected = false; mode = mode === "live" ? "sample" : mode;
  setCamera("off", "相机未连接");
  const cmd = "在连着相机的电脑上运行 <code>python server.py</code>，再点“连接相机”。";
  notice("没有连上本机的演示程序。", servedLocally ? "演示程序可能已经关闭，请重新启动后刷新页面。"
    : `${cmd}如果浏览器询问是否允许访问本机设备，请选择允许。Safari 不支持这种连接，请直接打开 <a href="http://127.0.0.1:7870/">http://127.0.0.1:7870</a>。`);
  if (!servedLocally) deniedByBrowser().then((no) => no && !connected && notice("浏览器没有允许本页访问本机设备。",
    `点地址栏左侧的图标，把访问本机设备（本地网络）改为允许，然后刷新页面。也可以直接打开 <a href="http://127.0.0.1:7870/">http://127.0.0.1:7870</a>。`));
}

async function connect() {
  const s = await (await api("/api/status")).json();
  connected = true;
  try { localStorage.setItem("plate-connected", "1"); } catch { /* 隐私模式 */ }
  setCamera(s.state, s.state === "sim" ? "模拟相机（样例图，不是实拍）" : s.state === "ok" ? `红外相机 ${s.camera}` : "红外相机不可用");
  notice(s.state === "error" ? s.camera : "");
  startLive();
}

/* 实时画面：取一帧、显示、再取下一帧 */
async function startLive() {
  mode = "live";
  const run = ++liveRun;
  $("overlay").innerHTML = "";
  $("tag").textContent = "实时画面";
  $("outcome").innerHTML = `<div class="none"><h2>把车牌放到画面里</h2><p>点“拍照并检测”，或按空格键。</p></div>`;
  sync();
  message("正在取图…");
  while (run === liveRun && mode === "live") {
    if (document.hidden) { await sleep(300); continue; }
    try {
      const blob = await (await api("/api/preview")).blob();
      if (run !== liveRun || mode !== "live") return;
      setPhoto(URL.createObjectURL(blob));
      message("");
      if ($("cam").dataset.state === "error") await refreshStatus();
      await sleep(120);
    } catch (e) {
      if (run !== liveRun || mode !== "live") return;
      lost(e);
      if (!connected) { showSample(0); return; }
      message("相机没有画面，正在重试…");
      await sleep(2500);
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function refreshStatus() {
  const s = await (await api("/api/status")).json();
  if (s.state !== "error") {
    setCamera(s.state, s.state === "sim" ? "模拟相机（样例图，不是实拍）" : `红外相机 ${s.camera}`);
    notice("");
  }
}

async function detect(path, opt, tag) {
  mode = "result"; liveRun++;
  $("overlay").innerHTML = "";
  const r = await (await api(path, opt)).json();
  notice("");
  const kind = r.simulated ? "模拟相机的样例图，不是实拍。" : "";
  showResult(r, tag(r), `${kind}检测用时 ${Math.round(r.ms)} 毫秒`);
}

async function guarded(work) {
  if (busy) return;
  busy = true; sync();
  try { await work(); }
  catch (e) {
    lost(e);
    if (connected) startLive(); else showSample(0);
  } finally { busy = false; sync(); }
}

const press = () => guarded(async () => {
  if (!connected) return connect();
  await detect("/api/capture", { method: "POST" }, (r) => (r.simulated ? "模拟拍照" : "刚拍的照片"));
});

/* ---------------- 示例 ---------------- */
function showSample(k) {
  mode = "sample"; liveRun++;
  const r = window.SAMPLES[k];
  showResult(r, "合成示例，不是实拍", "号牌是虚构的，结果由同一套算法算出。");
  [...$("samples").querySelectorAll("button")].forEach((b, i) => b.setAttribute("aria-pressed", i === k));
  sync();
}

function sync() {
  document.body.classList.toggle("busy", busy);
  $("main").disabled = busy;
  $("main").textContent = busy ? (connected ? "正在检测" : "正在连接") : connected ? "拍照并检测" : "连接相机";
  $("live").hidden = !connected || mode === "live";
  $("uploadLabel").hidden = !connected;
  $("samples").hidden = connected;
}

$("samples").innerHTML = "<span>先看示例</span>" + window.SAMPLES.map((s) => `<button type="button">${esc(s.name)}</button>`).join("");
$("samples").addEventListener("click", (e) => {
  const k = [...$("samples").querySelectorAll("button")].indexOf(e.target);
  if (k >= 0) { notice(""); showSample(k); }
});
$("main").addEventListener("click", press);
$("live").addEventListener("click", startLive);
$("upload").addEventListener("change", (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) guarded(() => detect("/api/analyse", { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } }, () => file.name));
});
addEventListener("keydown", (e) => {
  if (e.code === "Space" && connected && !e.repeat && !e.target.closest("button,a,input,label")) { e.preventDefault(); press(); }
});

showSample(0);
// 由演示程序打开的页面直接连接；主页只有连过一次才自动连接，避免一打开就弹出权限询问
let before = false;
try { before = localStorage.getItem("plate-connected") === "1"; } catch { /* 隐私模式 */ }
if (servedLocally) guarded(connect);
else if (before) guarded(async () => { try { await connect(); } catch (e) { if (e instanceof ApiError) throw e; showSample(0); } });
