/* ═══════════ Gacha Studio · 抽卡演出模擬器 ═══════════
   畫面上看到的就是影片內容:預覽與錄製共用同一個 render(ctx, t)。
   render 是純函式 — 同樣的 S + 同樣的 t 一定畫出同一格。
   所有隨機(粒子、裂紋、碎片)由 seed 解析算出,render 路徑內不出現 Math.random()。
   演出順序:charge → omen → burst → [line, reveal] × N → summary
   ══════════════════════════════════════════════════════ */

const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));

const PRESETS = { "9:16": [1080, 1920], "1:1": [1080, 1080], "16:9": [1920, 1080] };
// 輸出畫質:以 1080 為基準放大畫布再編碼(預覽仍用 1080,不影響操作速度)
const QUALITY = {
  std: { label: "標準",   scale: 1,     bitrate: 12e6, tag: "1080p" },
  hq:  { label: "高畫質", scale: 4 / 3, bitrate: 24e6, tag: "1440p" },
  uhd: { label: "4K",     scale: 2,     bitrate: 45e6, tag: "4K" }
};
const QUALITY_ORDER = ["uhd", "hq", "std"];
const UI_KEY = "gacha-ui-scale";     // 只記介面縮放偏好,演出資料一律走 JSON 存讀檔
const MAX_SIDE = 2048;               // 超大圖上傳時等比縮到長邊這個值

const cv = $("#stage");
let ctx = cv.getContext("2d");

/* ═══════════ 狀態 ═══════════ */
// 稀有度固定:R 藍、SR 紫、SSR 金、UR 彩虹
const RARITIES = [
  { id: "R",   label: "R",   color: "#5AA9F0", glow: "#C4E4FF", burst: "beam",    dur: 3.2 },
  { id: "SR",  label: "SR",  color: "#B07CF0", glow: "#E2CCFF", burst: "beam",    dur: 3.8 },
  { id: "SSR", label: "SSR", color: "#F0C24B", glow: "#FFE9A8", burst: "shatter", dur: 5.0 },
  { id: "UR",  label: "UR",  color: "rainbow", glow: "#FFFFFF", burst: "shatter", dur: 6.0 }
];
const S = {
  canvas: { preset: "9:16", w: 1080, h: 1920 },
  seed: 20260902,
  bg: { type: "color", color: "#0A0812", img: null, imgSrc: null, imgName: "", vignette: 0.6 },

  // 卡片庫:{ id, name, fileName, rarityId, img, imgSrc, crop, isNew, line }
  cards: [],

  rarities: RARITIES,   // 固定四階,不開放使用者修改

  // 本次抽卡序列:{ cardId, omenLevel: 0|1|2|"auto" }
  sequence: [],

  flow: {
    mode: "batch",
    pace: "std",          // quick | std | grand
    revealK: 1,           // 卡片段秒數倍率(乘在稀有度 dur 上)
    stages: {
      charge:  { on: true, dur: 1.6, shape: "cardback" },
      omen:    { on: true, dur: 1.4 },
      burst:   { on: true, dur: 0.9 },
      line:    { on: true, dur: 2.2 },
      reveal:  { on: true, dur: 2.4, blurBg: true, blur: 35, blurDim: 46 },
      summary: { on: true, dur: 3.0 }
    }
  },

  theme: "star",
  text: { font: "sans" },

  export: { fps: 30, quality: "std" }
};

// 台詞 / 卡名 / 一覽標題用的字體(最多 5 個,UI 只放這些)
const FONTS = {
  sans:   { label: "黑體",     family: "'Noto Sans TC'",   weight: 500, scale: 1 },
  serif:  { label: "明體",     family: "'Noto Serif TC'",  weight: 500, scale: 1 },
  chenyu: { label: "辰宇落雁", family: "'ChenYuluoyan'",   weight: 400, scale: 1.32 },
  huninn: { label: "粉圓",     family: "'Huninn'",         weight: 400, scale: 1.02 },
  wenkai: { label: "霞鶩文楷", family: "'LXGW WenKai TC'", weight: 400, scale: 1.04 }
};
const FONT_FALLBACK = ",'Noto Sans TC','PingFang TC',sans-serif";
// 整體風格主題:決定底圖、過場的光色、台詞框與結算畫面
const THEMES = {
  star: {
    label: "黑色星辰", light: false,
    bgStops: ["#141A3A", "#0A0D22", "#04050C"],
    aether: "#8FD3FF", aetherGlow: "#DDF2FF",
    cardBack: ["#1E2440", "#121528", "#0B0C18"],
    ink: "#F4F1FA", sub: "#9FB4E0", shadow: "rgba(0,0,0,.6)",
    panel: "rgba(9,8,20,.72)", panelLine: "rgba(255,255,255,.14)", pill: "rgba(10,9,22,.6)",
    dim: "rgba(5,6,16,.7)", white: [255, 255, 255],
    vignette: v => "rgba(0,0,0," + v + ")"
  },
  gold: {
    label: "白金光輝", light: true,
    bgStops: ["#FFFEFA", "#F8F2E6", "#E9DDC6"],
    aether: "#C9A04E", aetherGlow: "#FFF6DE",
    cardBack: ["#FFFDF6", "#F5E9CC", "#E6D2A2"],
    ink: "#3B2E12", sub: "#A57F33", shadow: "rgba(255,250,235,.9)",
    panel: "rgba(255,251,240,.86)", panelLine: "rgba(190,150,70,.45)", pill: "rgba(255,251,240,.85)",
    dim: "rgba(255,248,232,.58)", white: [255, 252, 240],
    vignette: v => "rgba(150,118,64," + v * .32 + ")"
  }
};
function TH(){ return THEMES[S.theme] || THEMES.star; }
function clr0(){ return TH().light ? "rgba(255,248,230,0)" : "rgba(0,0,0,0)"; }
function wht(a){ const c = TH().white; return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }
let curT = 0;   // render 當下的時間,給底圖動畫用(仍由 t 決定,保持確定性)
function curFont(){ return FONTS[S.text.font] || FONTS.sans; }
function textFont(px, bold){
  const f = curFont();
  return (bold ? 700 : f.weight) + " " + (px * f.scale) + "px " + f.family + FONT_FALLBACK;
}
// 中文 webfont 是依字分包載入,canvas 不會自動觸發,
// 所以要把實際會畫到的字(台詞、卡名)丟給 fonts.load,載完再重畫
function usedText(){
  return "本次結果張…0123456789" + S.cards.map(c => (c.name || "") + (c.line || "")).join("");
}
function loadFont(key){
  const f = FONTS[key || S.text.font]; if(!f || !document.fonts) return Promise.resolve();
  return document.fonts.load(f.weight + " 48px " + f.family, usedText()).then(() => { dirty = true; }).catch(() => {});
}
let fontTimer = 0;
function loadFontSoon(){
  clearTimeout(fontTimer);
  fontTimer = setTimeout(() => loadFont(), 250);
}

// 節奏預設:使用者只選一個,各段秒數由這裡決定
const PACE = {
  quick: { charge: .8,  omen: .7,  burst: .6,  line: 1.6, summary: 2.2, revealK: .6 },
  std:   { charge: 1.6, omen: 1.4, burst: .9,  line: 2.2, summary: 3.0, revealK: 1 },
  grand: { charge: 2.4, omen: 2.0, burst: 1.3, line: 2.8, summary: 3.8, revealK: 1.35 }
};
const MODE_HINT = {
  batch: "開場只跑一次,接著連續翻出每一張卡。",
  perCard: "每一張卡都有自己的開場,適合張數少、想慢慢揭曉。"
};
const STAGE_COLOR = { charge: "#7d8fa6", omen: "#a98bd6", burst: "#e0b54a", line: "#6fa3c0", reveal: "#6f9060", summary: "#b9c3be" };

let TL = { total: 0, segs: [], items: [] };
let playing = false, playT = 0, anchor = 0, dirty = true;
let recording = false, recorder = null, recChunks = [], recMime = "";

/* ═══════════ 確定性亂數 ═══════════ */
function mulberry32(a){
  return function(){
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
/* 解析式雜湊:給 (i, k) 直接得出 [0,1),不需要保存狀態 */
function hash01(i, k){
  let t = (S.seed * 374761393 + i * 668265263 + (k || 0) * 2246822519) >>> 0;
  t = Math.imul(t ^ t >>> 13, 1274126177) >>> 0;
  return ((t ^ t >>> 16) >>> 0) / 4294967296;
}
/* ═══════════ 小工具 ═══════════ */
function uid(){ return Math.random().toString(36).slice(2, 9); }   // 只用在建立資料,不在 render 路徑
function clamp(v, a, b){ return v < a ? a : v > b ? b : v; }
function lerp(a, b, t){ return a + (b - a) * t; }
function easeInOutCubic(x){ return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
function easeOutCubic(t){ return 1 - Math.pow(1 - t, 3); }
function easeOutBack(t){ const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }

function loadImage(src){
  return new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
}
function readFile(file){
  return new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(file); });
}
async function decodeImage(src){
  const im = await loadImage(src);
  if(!im) return null;
  const max = Math.max(im.width, im.height);
  if(!window.createImageBitmap) return im;
  if(max > 4096){
    const k = MAX_SIDE / max;
    return await createImageBitmap(im, { resizeWidth: Math.round(im.width * k), resizeHeight: Math.round(im.height * k), resizeQuality: "high" });
  }
  return await createImageBitmap(im);
}
function roundRectOn(c, x, y, w, h, r){
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
function roundRect(x, y, w, h, r){ roundRectOn(ctx, x, y, w, h, r); }
function coverDraw(img, x, y, w, h){
  if(!img) return;
  const ir = img.width / img.height, r = w / h;
  let sw, sh, sx, sy;
  if(ir > r){ sh = img.height; sw = sh * r; sx = (img.width - sw) / 2; sy = 0; }
  else { sw = img.width; sh = sw / r; sx = 0; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
/* 卡片滿版:cover 塞滿框,再套上這張卡自己的縮放 / 位移(crop)
   只讀 crop、不改寫它,render 才能保持純函式 */
function drawCropped(c, img, x, y, w, h, crop){
  if(!img) return;
  const z = crop && crop.zoom ? crop.zoom : 1;
  const k = Math.max(w / img.width, h / img.height) * z;
  const dw = img.width * k, dh = img.height * k;
  const mx = Math.max(0, (dw - w) / 2), my = Math.max(0, (dh - h) / 2);
  const ox = clamp((crop && crop.x || 0) * w, -mx, mx);
  const oy = clamp((crop && crop.y || 0) * h, -my, my);
  c.drawImage(img, x + (w - dw) / 2 + ox, y + (h - dh) / 2 + oy, dw, dh);
}
function defaultCrop(){ return { zoom: 1, x: 0, y: 0 }; }
/* 滿版模糊底很吃效能:同一張圖、同尺寸、同半徑只算一次,之後直接貼快取 */
const blurCache = new Map();
function drawBlurred(img, W, H, radius){
  const key = W + "x" + H + "|" + Math.round(radius);
  let per = blurCache.get(img);
  if(!per){ per = new Map(); blurCache.set(img, per); }
  let c = per.get(key);
  if(!c){
    c = document.createElement("canvas");
    c.width = W; c.height = H;
    const keep = ctx;
    ctx = c.getContext("2d");
    drawBlurredRaw(img, W, H, radius);
    ctx = keep;
    per.set(key, c);
  }
  ctx.drawImage(c, 0, 0);
}
/* 滿版模糊底:優先用 ctx.filter,不支援時退回縮圖再放大 */
let blurCv = null;
function drawBlurredRaw(img, W, H, radius){
  const ov = 1 + (radius * 2) / Math.min(W, H) + .08;   // 放大一點,蓋掉模糊後的透明邊
  const ox = -W * (ov - 1) / 2, oy = -H * (ov - 1) / 2;
  if(ctx.filter !== undefined){
    ctx.save();
    ctx.filter = "blur(" + radius + "px)";
    coverDraw(img, ox, oy, W * ov, H * ov);
    ctx.restore();
    return;
  }
  if(!blurCv) blurCv = document.createElement("canvas");
  const k = Math.max(8, Math.round(radius / 2));
  blurCv.width = Math.max(2, Math.round(W / k));
  blurCv.height = Math.max(2, Math.round(H / k));
  const bx = blurCv.getContext("2d");
  const ir = img.width / img.height, r = blurCv.width / blurCv.height;
  let sw, sh, sx, sy;
  if(ir > r){ sh = img.height; sw = sh * r; sx = (img.width - sw) / 2; sy = 0; }
  else { sw = img.width; sh = sw / r; sx = 0; sy = (img.height - sh) / 2; }
  bx.drawImage(img, sx, sy, sw, sh, 0, 0, blurCv.width, blurCv.height);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(blurCv, ox, oy, W * ov, H * ov);
  ctx.restore();
}
function wrapText(text, maxW){
  const out = [];
  for(const para of String(text).split("\n")){
    let cur = "";
    for(const ch of para){
      if(ctx.measureText(cur + ch).width > maxW && cur){ out.push(cur); cur = ch; }
      else cur += ch;
    }
    out.push(cur);
  }
  return out;
}
function rainbowGrad(x0, y0, x1, y1, t){
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for(let i = 0; i <= 6; i++) g.addColorStop(i / 6, "hsl(" + ((i * 60 + t * 120) % 360) + ",85%,66%)");
  return g;
}
function paint(rar, x0, y0, x1, y1, t){
  return rar.color === "rainbow" ? rainbowGrad(x0, y0, x1, y1, t) : rar.color;
}
function hexA(hex, a){
  const h = String(hex || "#ffffff").replace("#", "");
  const n = h.length === 3 ? h.split("").map(c => c + c).join("") : h;
  const v = parseInt(n, 16) || 0xffffff;
  return "rgba(" + (v >> 16 & 255) + "," + (v >> 8 & 255) + "," + (v & 255) + "," + a + ")";
}
function solid(rar){ return rar.color === "rainbow" ? "#E9D9FF" : rar.color; }

/* ═══════════ 資料查詢 ═══════════ */
const FALLBACK_RARITY = { id: "-", label: "-", color: "#8FA3B8", glow: "#B9CBDC", burst: "beam", dur: 2.0 };
function cardOf(id){ return S.cards.find(c => c.id === id) || null; }
function rarityOf(id){ return S.rarities.find(r => r.id === id) || S.rarities[0] || FALLBACK_RARITY; }
function autoOmen(rarityId){
  const i = S.rarities.findIndex(r => r.id === rarityId);
  return i <= 0 ? 0 : (i === 1 ? 1 : 2);
}
function rcCss(r){   // UI 用的稀有度底色:UR 給彩虹漸層
  return r.color === "rainbow" ? "linear-gradient(90deg,#ff7aa8,#ffc86b,#8be38f,#6cc6ff,#b48cff)" : solid(r);
}
function rarTag(r){
  return '<span class="rar-tag" style="--rc:' + escA(rcCss(r)) + '">' + esc(r.label) + "</span>";
}
// 縮圖照裁切範圍畫,調整卡片範圍後縮圖才會跟著變
const thumbCv = document.createElement("canvas");
thumbCv.width = 120; thumbCv.height = 180;
function thumbOf(c){
  if(!c || !c.img) return c && c.imgSrc ? c.imgSrc : "";
  const cr = c.crop || defaultCrop(), key = cr.zoom + "|" + cr.x + "|" + cr.y;
  if(c._tk !== key){
    const tc = thumbCv.getContext("2d");
    tc.clearRect(0, 0, 120, 180);
    drawCropped(tc, c.img, 0, 0, 120, 180, cr);
    c._thumb = thumbCv.toDataURL("image/jpeg", .82);
    c._tk = key;
  }
  return c._thumb;
}
function refreshThumbs(c){
  const url = "url('" + thumbOf(c) + "')";
  const i = S.cards.indexOf(c);
  const ci = document.querySelector('.card-item[data-i="' + i + '"] .ci-thumb');
  if(ci) ci.style.backgroundImage = url;
  $$('.seq-item[data-id="' + c.id + '"] .sq-thumb').forEach(el => el.style.backgroundImage = url);
}
function hasLine(card){ return !!String(card.line || "").trim(); }

/* ═══════════ 時間軸 ═══════════ */
function buildTimeline(){
  const st = S.flow.stages, segs = [];
  let t = 0;
  const items = S.sequence.map(e => {
    const c = cardOf(e.cardId);
    if(!c) return null;
    const r = rarityOf(c.rarityId);
    const lvl = autoOmen(c.rarityId);   // 預兆一律依稀有度自動決定
    return { card: c, rar: r, lvl };
  }).filter(Boolean);
  if(!items.length) return { total: 0, segs: [], items: [] };

  function push(kind, dur, extra){
    const d = Math.max(.1, +dur || 0);
    segs.push(Object.assign({ kind: kind, t0: t, t1: t + d }, extra || {}));
    t += d;
  }
  function opening(it){
    const lvl = it ? it.lvl : items.reduce((m, x) => Math.max(m, x.lvl), 0);
    const rar = it ? it.rar : items.reduce((m, x) => x.lvl >= m.lvl ? x : m, items[0]).rar;
    if(st.charge.on) push("charge", st.charge.dur, { lvl, rar });
    if(st.omen.on) push("omen", st.omen.dur, { lvl, rar });
    if(st.burst.on) push("burst", st.burst.dur, { lvl, rar });
  }

  if(S.flow.mode === "batch") opening(null);
  items.forEach((it, i) => {
    if(S.flow.mode === "perCard") opening(it);
    if(st.line.on && hasLine(it.card)) push("line", st.line.dur, { i, rar: it.rar });
    if(st.reveal.on) push("reveal", (it.rar.dur || st.reveal.dur) * (S.flow.revealK || 1), { i, rar: it.rar });
  });
  if(st.summary.on && items.length > 1) push("summary", st.summary.dur, {});

  return { total: t, segs, items };
}
function segAt(t){
  for(const s of TL.segs) if(t < s.t1) return s;
  return TL.segs[TL.segs.length - 1];
}
const STAGE_NAME = { charge: "蓄力", omen: "預兆", burst: "爆發", line: "台詞", reveal: "卡片", summary: "一覽" };

/* ═══════════ 背景 ═══════════ */
function drawBg(W, H, extraVig){
  const th = TH();
  if(S.bg.type === "image" && S.bg.img){ coverDraw(S.bg.img, 0, 0, W, H); }
  else drawThemeBg(W, H);
  const v = clamp(S.bg.vignette + (extraVig || 0), 0, 1);
  if(v > 0){
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .18, W / 2, H / 2, Math.max(W, H) * .72);
    g.addColorStop(0, clr0());
    g.addColorStop(1, th.vignette(v));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}
/* 主題底圖:黑色星辰 = 深藍夜空 + 星雲 + 閃爍星點;白金光輝 = 香檳色漸層 + 緩轉金色光芒 */
function drawThemeBg(W, H){
  const th = TH(), R = Math.max(W, H), s = Math.min(W, H), t = curT;
  const g = ctx.createRadialGradient(W / 2, H * .45, 0, W / 2, H * .45, R * .8);
  th.bgStops.forEach((c, k) => g.addColorStop(k / (th.bgStops.length - 1), c));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if(!th.light){
    // 星辰:極淡星雲 + 細小清晰的星點 + 幾組星座細線,不用大光暈
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    glowBlob(W * .25, H * .3, R * .45, "rgba(80,70,170,.08)", "rgba(40,30,110,.03)");
    glowBlob(W * .78, H * .72, R * .45, "rgba(40,110,170,.07)", "rgba(20,60,120,.025)");
    for(let i = 0; i < 220; i++){
      const x = hash01(i, 61) * W, y = hash01(i, 62) * H;
      const tw = .55 + .45 * Math.sin(t * (.6 + hash01(i, 63) * 1.6) + i);
      const a = (.18 + Math.pow(hash01(i, 64), 2) * .8) * tw;
      ctx.fillStyle = "rgba(225,235,255," + a + ")";
      ctx.beginPath(); ctx.arc(x, y, s * (.0008 + Math.pow(hash01(i, 65), 4) * .0026), 0, Math.PI * 2); ctx.fill();
    }
    // 星座:每組 4~5 顆用細線相連
    for(let c = 0; c < 4; c++){
      const ox = hash01(c, 66) * W * .8 + W * .1, oy = hash01(c, 67) * H * .8 + H * .1;
      const pts = [];
      for(let k = 0; k < 5; k++) pts.push([ox + (hash01(c * 9 + k, 68) - .5) * s * .32, oy + (hash01(c * 9 + k, 69) - .5) * s * .32]);
      const ca = .16 + .06 * Math.sin(t * .5 + c);
      ctx.strokeStyle = "rgba(206,220,255," + ca + ")"; ctx.lineWidth = hair(s) * .8;
      ctx.beginPath(); pts.forEach((pt, k) => k ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1])); ctx.stroke();
      pts.forEach(pt => { twinkle(pt[0], pt[1], s * .006, ca * 3); });
    }
    ctx.restore();
    luxeFrame(W, H, t);
  } else luxeBg(W, H, t);
}

/* ═══════════ 精緻路線(兩個主題共用):細線、留白、清晰的小光點 ═══════════ */
const LUXE_GOLD = "#B8924A";
// 細線 / 金粉的顏色:白金 = 香檳金,星辰 = 月光銀藍
function lineA(a){ return TH().light ? "rgba(184,146,74," + a + ")" : "rgba(206,220,255," + a + ")"; }
function hair(s){ return Math.max(1, s * .0022); }
function luxeBg(W, H, t){
  const s = Math.min(W, H);
  // 中央極淡的同心細圓 + 緩轉虛線圈
  ctx.save(); ctx.translate(W / 2, H * .45);
  ctx.strokeStyle = lineA(.16); ctx.lineWidth = hair(s);
  [.32, .46, .62].forEach(k => { ctx.beginPath(); ctx.arc(0, 0, s * k, 0, Math.PI * 2); ctx.stroke(); });
  ctx.rotate(t * .04);
  ctx.setLineDash([s * .004, s * .018]);
  ctx.strokeStyle = lineA(.28);
  ctx.beginPath(); ctx.arc(0, 0, s * .54, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  luxeFrame(W, H, t);
  // 緩慢飄落的金粉(清晰小點,不暈開)
  goldDust(W, H, t, 70, .8);
}
/* 裝飾藝術風的雙線內框 + 四角菱形 + 上下細線飾 */
function luxeFrame(W, H, t){
  const s = Math.min(W, H);
  const m = s * .045, m2 = m + s * .012;
  ctx.strokeStyle = lineA(.55); ctx.lineWidth = hair(s);
  ctx.strokeRect(m, m, W - m * 2, H - m * 2);
  ctx.strokeStyle = lineA(.3);
  ctx.strokeRect(m2, m2, W - m2 * 2, H - m2 * 2);
  [[m, m], [W - m, m], [m, H - m], [W - m, H - m]].forEach(c => {
    ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = TH().light ? "#FFFDF7" : "#0A0D20"; ctx.fillRect(-s * .012, -s * .012, s * .024, s * .024);
    ctx.strokeStyle = lineA(.8); ctx.strokeRect(-s * .012, -s * .012, s * .024, s * .024);
    ctx.fillStyle = lineA(.8); ctx.fillRect(-s * .004, -s * .004, s * .008, s * .008);
    ctx.restore();
  });
  // 上下中央的細線飾
  [m, H - m].forEach(y => {
    const g = ctx.createLinearGradient(W * .3, 0, W * .7, 0);
    g.addColorStop(0, lineA(0)); g.addColorStop(.5, lineA(.9)); g.addColorStop(1, lineA(0));
    ctx.fillStyle = g; ctx.fillRect(W * .3, y - s * .003, W * .4, s * .006);
  });
}
function twinkle(x, y, r, a){
  ctx.fillStyle = lineA(a);
  ctx.beginPath();
  ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}
function goldDust(W, H, t, n, alpha){
  const s = Math.min(W, H);
  for(let i = 0; i < n; i++){
    const life = (hash01(i, 91) + t * (.03 + hash01(i, 92) * .04)) % 1;
    const x = hash01(i, 93) * W + Math.sin(t * .6 + i) * s * .01, y = H * life;
    const a = alpha * Math.sin(life * Math.PI) * (.35 + .65 * Math.abs(Math.sin(t * (1 + hash01(i, 94) * 2) + i)));
    if(hash01(i, 95) > .82) twinkle(x, y, s * (.006 + hash01(i, 96) * .006), a);
    else { ctx.fillStyle = lineA(a * .8); ctx.beginPath(); ctx.arc(x, y, s * (.0012 + hash01(i, 97) * .0018), 0, Math.PI * 2); ctx.fill(); }
  }
}
/* 白金主題的爆發:白光暈 + 金色細線放射 + 細環擴散 + 珍珠白水晶 */
function burstLuxe(W, H, p, t, rar, rank){
  const R = Math.max(W, H), s = Math.min(W, H), cx = W / 2, cy = H / 2;
  const e = easeOutCubic(clamp(p / .7, 0, 1));
  const out = 1 - clamp((p - .55) / .45, 0, 1);
  const col = a => rarCol(rar, a, t, 0);
  const dark = !TH().light;
  ctx.save();
  if(dark) ctx.globalCompositeOperation = "lighter";   // 星辰:光要疊加才會發亮
  // 柔白光暈(星辰帶一點稀有度色)
  glowBlob(cx, cy, R * (.35 + e * .35) * (dark ? .8 : 1), "rgba(255,255,255," + (dark ? .8 : .95) * out + ")", dark ? col(.25 * out) : "rgba(255,252,242," + .5 * out + ")");
  // 金色細線放射(長短交錯,慢轉)
  const rays = 48 + rank * 12;
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(t * .08);
  for(let i = 0; i < rays; i++){
    const a = i / rays * Math.PI * 2;
    const long = i % 4 === 0;
    const r0 = s * (.06 + e * .04), len = R * (long ? .55 : .3 + hash01(i, 31) * .15) * (.3 + e * .7);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, lineA(0)); g.addColorStop(.25, lineA((long ? .85 : .5) * out)); g.addColorStop(1, lineA(0));
    ctx.save(); ctx.rotate(a);
    ctx.fillStyle = g; ctx.fillRect(r0, -hair(s) / 2, len, hair(s) * (long ? 1.2 : .8));
    ctx.restore();
  }
  ctx.restore();
  // 三道細環依序擴散,第二道帶刻度
  ctx.save(); ctx.translate(cx, cy);
  [0, .08, .16].forEach((d, k) => {
    const q = clamp((p - d) / .7, 0, 1); if(q <= 0 || q >= 1) return;
    const rr = R * .62 * easeOutCubic(q), a = (1 - q) * out;
    ctx.strokeStyle = k === 1 ? col(.9 * a) : lineA(.9 * a);
    ctx.lineWidth = hair(s) * (k === 0 ? 1.6 : 1);
    ctx.beginPath(); ctx.arc(0, 0, rr, 0, Math.PI * 2); ctx.stroke();
    if(k === 1){
      for(let j = 0; j < 72; j++){
        const an = j * Math.PI / 36 + t * .1;
        ctx.beginPath(); ctx.moveTo(Math.cos(an) * rr, Math.sin(an) * rr);
        ctx.lineTo(Math.cos(an) * rr * (j % 6 ? .985 : .965), Math.sin(an) * rr * (j % 6 ? .985 : .965)); ctx.stroke();
      }
    }
  });
  ctx.restore();
  if(rar.burst === "shatter"){
    // 珍珠白水晶碎片 + 金色細描邊
    const n = 14 + rank * 4;
    for(let i = 0; i < n; i++){
      const a = hash01(i, 41) * Math.PI * 2, spd = .35 + hash01(i, 42) * .65;
      const d = R * .55 * spd * easeOutCubic(clamp(p / .85, 0, 1));
      const len = s * (.04 + hash01(i, 43) * .06), wid = len * .36;
      const al = out * (.7 + hash01(i, 44) * .3);
      ctx.save();
      ctx.translate(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
      ctx.rotate(a + Math.PI / 2 + p * (hash01(i, 45) - .5) * 6);
      ctx.globalAlpha = al;
      const g = ctx.createLinearGradient(-wid / 2, -len / 2, wid / 2, len / 2);
      if(dark){ g.addColorStop(0, "rgba(255,255,255,.9)"); g.addColorStop(1, col(.35)); }
      else { g.addColorStop(0, "#FFFFFF"); g.addColorStop(.55, "#F7EEDC"); g.addColorStop(1, "#E8D6B2"); }
      ctx.fillStyle = g; shardPath(len, wid); ctx.fill();
      ctx.strokeStyle = col(.95); ctx.lineWidth = hair(s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -len / 2); ctx.lineTo(0, len / 2); ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.stroke();
      ctx.restore();
    }
  } else {
    // 白色光柱 + 兩側金色細線
    const bw = W * (.05 + .12 * (1 - e)) * (.7 + rank * .2);
    const g = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
    g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(.5, "rgba(255,255,255," + .95 * out + ")"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(cx - bw, 0, bw * 2, H);
    const v = ctx.createLinearGradient(0, 0, 0, H);
    v.addColorStop(0, lineA(0)); v.addColorStop(.5, col(.9 * out)); v.addColorStop(1, lineA(0));
    ctx.fillStyle = v;
    ctx.fillRect(cx - bw * .55, 0, hair(s), H); ctx.fillRect(cx + bw * .55, 0, hair(s), H);
  }
  // 金粉迸散(清晰小點 + 四芒星)
  for(let i = 0; i < 50 + rank * 15; i++){
    const a = hash01(i, 51) * Math.PI * 2, d = R * (.08 + hash01(i, 52) * .5) * e;
    const al = out * (.5 + hash01(i, 53) * .5);
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    if(i % 5 === 0) twinkle(x, y, s * (.008 + hash01(i, 54) * .008), al);
    else { ctx.fillStyle = lineA(al); ctx.beginPath(); ctx.arc(x, y, s * .0022, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
  // 開頭白閃(星辰:中心亮、四周不灰)
  const fl = Math.pow(1 - clamp(p / .16, 0, 1), 2);
  if(fl > 0){
    if(dark) additive(() => glowBlob(cx, cy, R * 1.1, "rgba(255,255,255," + fl + ")", col(fl * .35)));
    else { ctx.fillStyle = "rgba(255,255,255," + fl * .9 + ")"; ctx.fillRect(0, 0, W, H); }
  }
}

/* ═══════════ 光效小工具(以太召喚風格)═══════════
   所有發光層一律用 "lighter" 疊加,顏色越疊越亮,才有「在發光」的感覺 */
const AETHER = "#8FD3FF";                   // 平常的以太藍
function rarCol(rar, a, t, k){              // 稀有度色(彩虹會隨時間轉色相)
  const light = TH().light;                 // 白金底上顏色要壓深一點才看得到
  if(rar && rar.color === "rainbow") return "hsla(" + (((k || 0) * 47 + t * 90) % 360) + ",90%," + (light ? 52 : 70) + "%," + a + ")";
  const c = hexA(rar ? rar.color : TH().aether, a);
  if(!light) return c;
  const m = c.match(/[\d.]+/g);
  return "rgba(" + Math.round(m[0] * .78) + "," + Math.round(m[1] * .72) + "," + Math.round(m[2] * .66) + "," + a + ")";
}
function glowCol(rar, a){ return hexA(rar ? rar.glow : "#FFFFFF", a); }
function omenRar(seg){                      // 預兆等級對應的顏色來源
  const lv = clamp(seg.lvl || 0, 0, 2);
  if(lv === 0) return { color: TH().aether, glow: TH().aetherGlow };
  return seg.rar || FALLBACK_RARITY;
}
function additive(fn){
  ctx.save();
  // 黑色星辰:光用疊加;白金光輝:亮底上疊加會看不見,改一般疊色並畫兩次加深
  ctx.globalCompositeOperation = TH().light ? "source-over" : "lighter";
  fn();
  ctx.restore();
}
function glowBlob(x, y, r, inner, outer){
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, inner);
  g.addColorStop(.35, outer);
  g.addColorStop(1, clr0());
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}
/* 以太粒子:從外圈螺旋匯聚到中心(pull 0→1 越來越靠近) */
function aetherMotes(cx, cy, R, t, n, rar, alpha, pull){
  const s = Math.min(S.canvas.w, S.canvas.h);
  for(let i = 0; i < n; i++){
    const life = (hash01(i, 11) + t * (.22 + hash01(i, 12) * .25)) % 1;   // 每顆自己循環
    const k = 1 - Math.pow(life, 1.6) * (.55 + pull * .45);
    const ang = hash01(i, 13) * Math.PI * 2 + life * (2.2 + hash01(i, 14) * 1.6);
    const rad = R * (.25 + hash01(i, 15) * .9) * k + R * .06;
    const x = cx + Math.cos(ang) * rad, y = cy + Math.sin(ang) * rad * .92;
    const a = alpha * Math.sin(life * Math.PI) * (.45 + hash01(i, 16) * .55);
    if(a <= .01) continue;
    const r = s * (.004 + hash01(i, 17) * .007);
    if(true){                            // 清晰的小光點,不暈成一團(星辰另加一點點光)
      if(!TH().light) glowBlob(x, y, r * 2.2, rarCol(rar, a * .5, t, i), rarCol(rar, a * .1, t, i));
      if(i % 6 === 0) twinkle(x, y, r * 1.8, a);
      else { ctx.fillStyle = lineA(a * .9); ctx.beginPath(); ctx.arc(x, y, r * .45, 0, Math.PI * 2); ctx.fill(); }
      continue;
    }
    glowBlob(x, y, r * 5, rarCol(rar, a, t, i), rarCol(rar, a * .25, t, i));
    ctx.fillStyle = wht(a);
    ctx.beginPath(); ctx.arc(x, y, r * .7, 0, Math.PI * 2); ctx.fill();
  }
}
/* 往上飄的光點(預兆 / 卡片周圍) */
function risingSparks(cx, cy, w, h, t, n, rar, alpha){
  const s = Math.min(S.canvas.w, S.canvas.h);
  for(let i = 0; i < n; i++){
    const life = (hash01(i, 21) + t * (.25 + hash01(i, 22) * .3)) % 1;
    const x = cx + (hash01(i, 23) - .5) * w + Math.sin(t * 1.3 + i) * s * .01;
    const y = cy + h / 2 - life * h;
    const a = alpha * Math.sin(life * Math.PI);
    const r = s * (.003 + hash01(i, 24) * .005);
    glowBlob(x, y, r * 6, rarCol(rar, a, t, i), rarCol(rar, a * .2, t, i));
  }
}
/* 魔法陣:同心圓 + 刻度 + 符文點,兩層反向旋轉 */
function magicCircle(cx, cy, R, t, rar, alpha, tilt){
  const s = Math.min(S.canvas.w, S.canvas.h);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, tilt || 1);
  ctx.globalAlpha = alpha;
  ctx.lineCap = "round";
  const lw = s * .0028;
  // 外環
  ctx.strokeStyle = rarCol(rar, .9, t, 0); ctx.lineWidth = lw * 1.6;
  ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = lw * .8;
  ctx.beginPath(); ctx.arc(0, 0, R * .93, 0, Math.PI * 2); ctx.stroke();
  // 刻度環(順轉)
  ctx.save(); ctx.rotate(t * .35);
  for(let k = 0; k < 48; k++){
    const a = k * Math.PI / 24, l = k % 4 === 0 ? .06 : .03;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * R * .93, Math.sin(a) * R * .93);
    ctx.lineTo(Math.cos(a) * R * (.93 - l), Math.sin(a) * R * (.93 - l));
    ctx.stroke();
  }
  ctx.restore();
  // 內圈六芒星(逆轉)
  ctx.save(); ctx.rotate(-t * .5);
  ctx.strokeStyle = rarCol(rar, .75, t, 2); ctx.lineWidth = lw;
  for(let tri = 0; tri < 2; tri++){
    ctx.beginPath();
    for(let k = 0; k < 3; k++){
      const a = tri * Math.PI / 3 + k * Math.PI * 2 / 3 - Math.PI / 2;
      const x = Math.cos(a) * R * .62, y = Math.sin(a) * R * .62;
      k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, 0, R * .62, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, R * .3, 0, Math.PI * 2); ctx.stroke();
  // 符文點
  for(let k = 0; k < 12; k++){
    const a = k * Math.PI / 6 + Math.PI / 12;
    const x = Math.cos(a) * R * .78, y = Math.sin(a) * R * .78;
    ctx.fillStyle = rarCol(rar, .9, t, k);
    ctx.beginPath(); ctx.arc(x, y, s * .006, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  ctx.restore();
}
/* 以太水晶:FF14 風的細長八面體,內部有漸層和高光 */
function crystal(cx, cy, h, t, rar, alpha, spin){
  const w = h * .42;
  const tw = Math.cos(spin || 0);           // 自轉:用寬度變化模擬
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = alpha;
  const ww = w * (.55 + .45 * Math.abs(tw));
  const faces = [
    [[0, -h / 2], [-ww / 2, -h * .06], [0, h * .02]],
    [[0, -h / 2], [ww / 2, -h * .06], [0, h * .02]],
    [[0, h / 2], [-ww / 2, -h * .06], [0, h * .02]],
    [[0, h / 2], [ww / 2, -h * .06], [0, h * .02]]
  ];
  const shade = [.95, .55, .65, .3];
  faces.forEach((f, i) => {
    const g = ctx.createLinearGradient(f[0][0], f[0][1], f[2][0], f[2][1]);
    g.addColorStop(0, wht((shade[i] * .9)));
    g.addColorStop(1, rarCol(rar, shade[i], t, i));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(f[0][0], f[0][1]); ctx.lineTo(f[1][0], f[1][1]); ctx.lineTo(f[2][0], f[2][1]); ctx.closePath(); ctx.fill();
  });
  ctx.strokeStyle = wht(.85);
  ctx.lineWidth = h * .006;
  ctx.beginPath();
  ctx.moveTo(0, -h / 2); ctx.lineTo(-ww / 2, -h * .06); ctx.lineTo(0, h / 2); ctx.lineTo(ww / 2, -h * .06); ctx.closePath();
  ctx.stroke();
  ctx.restore();
}
/* 卡背:深色底 + 金色雙框 + 中央水晶紋章 */
function cardBack(cx, cy, h, t, rar, alpha){
  const w = h / 1.5, s = Math.min(S.canvas.w, S.canvas.h);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = alpha;
  const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  TH().cardBack.forEach((c, k) => g.addColorStop(k / 2, c));
  roundRect(-w / 2, -h / 2, w, h, w * .06);
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = rarCol(rar, .95, t, 0); ctx.lineWidth = s * .005; ctx.stroke();
  roundRect(-w / 2 + w * .06, -h / 2 + w * .06, w * .88, h - w * .12, w * .04);
  ctx.strokeStyle = rarCol(rar, .45, t, 1); ctx.lineWidth = s * .0022; ctx.stroke();
  // 四角裝飾
  ctx.fillStyle = rarCol(rar, .8, t, 2);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(d => {
    ctx.save(); ctx.translate(d[0] * w * .38, d[1] * (h / 2 - w * .12)); ctx.rotate(Math.PI / 4);
    ctx.fillRect(-s * .006, -s * .006, s * .012, s * .012); ctx.restore();
  });
  ctx.restore();
  crystal(cx, cy, h * .42, t, rar, alpha * .95, t * 1.2);
}
/* 依「開場造型」畫中心物件,三種造型共用光暈與粒子 */
function centerPiece(cx, cy, base, t, rar, alpha, energy){
  const shape = S.flow.stages.charge.shape;
  additive(() => glowBlob(cx, cy, base * (1.1 + energy * .9), rarCol(rar, .35 * alpha * (.5 + energy), t, 0), rarCol(rar, .12 * alpha, t, 0)));
  if(shape === "orb"){
    additive(() => {
      glowBlob(cx, cy, base * .55, wht(alpha), rarCol(rar, .7 * alpha, t, 0));
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * .8); ctx.scale(1, .32);
      ctx.strokeStyle = rarCol(rar, .8 * alpha, t, 1); ctx.lineWidth = base * .018;
      ctx.beginPath(); ctx.arc(0, 0, base * .62, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-t * .6 + 1); ctx.scale(1, .32);
      ctx.strokeStyle = rarCol(rar, .5 * alpha, t, 2); ctx.lineWidth = base * .01;
      ctx.beginPath(); ctx.arc(0, 0, base * .74, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    });
  } else if(shape === "circle"){
    additive(() => magicCircle(cx, cy, base * .95, t, rar, alpha, 1));
    crystal(cx, cy, base * .62, t, rar, alpha, t * 1.4);
  } else {
    cardBack(cx, cy + Math.sin(t * 1.6) * base * .03, base * 1.25, t, rar, alpha);
  }
}

/* ═══════════ 段落:charge 蓄力 ═══════════ */
function stageCharge(W, H, p, t, seg, fade){
  const base = Math.min(W, H) * .3;
  const cx = W / 2, cy = H / 2;
  const sc = lerp(.7, 1, easeOutBack(clamp(p / .5, 0, 1)));
  const rar = { color: TH().aether, glow: TH().aetherGlow };
  additive(() => aetherMotes(cx, cy, Math.max(W, H) * .55, t, 70, rar, fade * .9, p));
  ctx.save();
  ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
  centerPiece(cx, cy, base, t, rar, fade, p * .5);
  ctx.restore();
}

/* ═══════════ 段落:omen 預兆 ═══════════ */
/* 0 平常:以太藍繼續匯聚
   1 期待:轉成稀有度色,地面亮起魔法陣,光點上升
   2 確定:魔法陣全開 + 光柱從上方降下 + 邊緣泛光 */
function stageOmen(W, H, p, t, seg, fade){
  const lv = clamp(seg.lvl || 0, 0, 2);
  const rar = omenRar(seg);
  const base = Math.min(W, H) * .3, cx = W / 2, cy = H / 2, R = Math.max(W, H);
  const e = easeOutCubic(p);

  if(lv >= 1){
    additive(() => {
      magicCircle(cx, cy + base * 1.05, base * (1.1 + e * .35), t, rar, fade * .8 * e, .32);
      risingSparks(cx, cy + base * .4, W * .7, H * .7, t, lv >= 2 ? 60 : 32, rar, fade * .9);
    });
  }
  if(lv >= 2){
    if(!TH().light){ ctx.save(); ctx.globalCompositeOperation = "lighter"; }
    // 白金:白色光柱 + 兩側金色細線,不做整片泛光
    const bw = W * lerp(.02, .09, e);
    const g = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
    g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(.5, "rgba(255,255,255," + .95 * fade + ")"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(cx - bw, 0, bw * 2, cy + base * 1.05);
    const v = ctx.createLinearGradient(0, 0, 0, cy + base);
    v.addColorStop(0, lineA(0)); v.addColorStop(1, rarCol(rar, .9 * fade * e, t, 0));
    ctx.fillStyle = v;
    ctx.fillRect(cx - bw * .6, 0, hair(Math.min(W, H)), cy + base * 1.05);
    ctx.fillRect(cx + bw * .6, 0, hair(Math.min(W, H)), cy + base * 1.05);
    if(!TH().light) ctx.restore();
  }
  if(false){
    additive(() => {
      // 光柱從上方降下
      const bw = W * lerp(.04, .2, e) * (1 + Math.sin(t * 9) * .05);
      const g = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
      g.addColorStop(0, clr0());
      g.addColorStop(.5, rarCol(rar, .55 * fade, t, 0));
      g.addColorStop(1, clr0());
      ctx.fillStyle = g;
      ctx.fillRect(cx - bw, 0, bw * 2, cy + base * 1.05);
      const g2 = ctx.createLinearGradient(cx - bw * .25, 0, cx + bw * .25, 0);
      g2.addColorStop(0, wht(0));
      g2.addColorStop(.5, wht((.7 * fade * e)));
      g2.addColorStop(1, wht(0));
      ctx.fillStyle = g2;
      ctx.fillRect(cx - bw * .25, 0, bw * .5, cy + base * 1.05);
      // 畫面四周泛光
      const v = ctx.createRadialGradient(cx, cy, Math.min(W, H) * .35, cx, cy, R * .75);
      v.addColorStop(0, clr0());
      v.addColorStop(1, rarCol(rar, .35 * fade * e, t, 3));
      ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
    });
  }
  additive(() => aetherMotes(cx, cy, R * .5, t, 50 + lv * 30, rar, fade, .6 + p * .4));
  const pulse = 1 + Math.sin(t * (6 + lv * 4)) * .03 * (lv + 1);
  ctx.save();
  ctx.translate(cx, cy); ctx.scale(pulse, pulse); ctx.translate(-cx, -cy);
  centerPiece(cx, cy, base, t, rar, fade, .5 + p * .5 + lv * .3);
  ctx.restore();
}

/* ═══════════ 段落:burst 爆發 ═══════════ */
/* 閃白 → 衝擊波 → 放射光芒 + 光柱(beam)/ 水晶碎片(shatter) */
function shardPath(len, wid){
  ctx.beginPath();
  ctx.moveTo(0, -len / 2); ctx.lineTo(wid / 2, -len * .1); ctx.lineTo(0, len / 2); ctx.lineTo(-wid / 2, -len * .1);
  ctx.closePath();
}
function stageBurst(W, H, p, t, seg, fade){
  const rar = seg.rar || FALLBACK_RARITY;
  const rank = Math.max(0, S.rarities.findIndex(r => r.id === rar.id));
  const power = .55 + Math.min(rank, 3) * .22;           // 稀有度越高越強
  const R = Math.max(W, H), s = Math.min(W, H), cx = W / 2, cy = H / 2;
  const e = easeOutCubic(clamp(p / .7, 0, 1));
  const out = 1 - clamp((p - .55) / .45, 0, 1);           // 後段淡出
  burstLuxe(W, H, p, t, rar, rank); return;

  additive(() => {
    // 核心爆光
    glowBlob(cx, cy, R * (.3 + e * .5) * power, wht((.95 * out)), rarCol(rar, .6 * out, t, 0));
    // 放射光芒(慢慢轉)
    const rays = 14 + rank * 4;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * .25);
    for(let i = 0; i < rays; i++){
      const a = i / rays * Math.PI * 2 + hash01(i, 31) * .2;
      const len = R * (.45 + hash01(i, 32) * .5) * (.4 + e * .6) * power;
      const wd = s * (.012 + hash01(i, 33) * .03);
      ctx.save(); ctx.rotate(a);
      const g = ctx.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, wht((.75 * out)));
      g.addColorStop(.3, rarCol(rar, .45 * out, t, i));
      g.addColorStop(1, clr0());
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(0, -wd * .15); ctx.lineTo(len, -wd); ctx.lineTo(len, wd); ctx.lineTo(0, wd * .15); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    // 衝擊波兩道
    [0, .12].forEach((d, k) => {
      const q = clamp((p - d) / .6, 0, 1); if(q <= 0 || q >= 1) return;
      const rr = R * .75 * easeOutCubic(q);
      ctx.strokeStyle = k ? rarCol(rar, .6 * (1 - q), t, 5) : wht((.9 * (1 - q)));
      ctx.lineWidth = s * (.03 * (1 - q) + .004);
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke();
    });

    if(rar.burst === "shatter"){
      // 水晶碎片向外飛散
      const n = 16 + rank * 4;
      for(let i = 0; i < n; i++){
        const a = hash01(i, 41) * Math.PI * 2;
        const spd = .35 + hash01(i, 42) * .65;
        const d = R * .62 * spd * easeOutCubic(clamp(p / .85, 0, 1));
        const len = s * (.05 + hash01(i, 43) * .09), wid = len * .38;
        const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
        const al = out * (.6 + hash01(i, 44) * .4);
        glowBlob(x, y, len * 1.3, rarCol(rar, .35 * al, t, i), rarCol(rar, .1 * al, t, i));
        ctx.save(); ctx.translate(x, y); ctx.rotate(a + Math.PI / 2 + p * (hash01(i, 45) - .5) * 8);
        const g = ctx.createLinearGradient(0, -len / 2, 0, len / 2);
        g.addColorStop(0, wht(al));
        g.addColorStop(1, rarCol(rar, al * .8, t, i));
        ctx.fillStyle = g; shardPath(len, wid); ctx.fill();
        if(TH().light){ ctx.strokeStyle = rarCol(rar, al, t, i); ctx.lineWidth = s * .003; ctx.stroke(); }
        ctx.restore();
      }
    } else {
      // 光柱:貫穿上下
      const bw = W * (.08 + .22 * (1 - e)) * power;
      const g = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
      g.addColorStop(0, clr0());
      g.addColorStop(.5, rarCol(rar, .7 * out, t, 0));
      g.addColorStop(1, clr0());
      ctx.fillStyle = g; ctx.fillRect(cx - bw, 0, bw * 2, H);
      const g2 = ctx.createLinearGradient(cx - bw * .2, 0, cx + bw * .2, 0);
      g2.addColorStop(0, wht(0));
      g2.addColorStop(.5, wht((.85 * out)));
      g2.addColorStop(1, wht(0));
      ctx.fillStyle = g2; ctx.fillRect(cx - bw * .2, 0, bw * .4, H);
    }
    // 火花
    for(let i = 0; i < 40 + rank * 15; i++){
      const a = hash01(i, 51) * Math.PI * 2, d = R * (.1 + hash01(i, 52) * .6) * e;
      const al = out * (.4 + hash01(i, 53) * .6);
      glowBlob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, s * (.008 + hash01(i, 54) * .012), wht(al), rarCol(rar, al * .4, t, i));
    }
  });
  // 開頭閃白
  // 開頭閃光:中心最亮、往外帶稀有度色,很快退掉(不用整片灰白)
  const fl = Math.pow(1 - clamp(p / .16, 0, 1), 2);
  if(fl > 0) additive(() => glowBlob(cx, cy, R * 1.1, wht(fl), rarCol(rar, fl * .55, t, 0)));
}

/* ═══════════ 段落:line 台詞 ═══════════ */
/* 台詞:置中、可換行、逐字顯示。框的大小用完整台詞先算好,打字時不會跳動 */
const LINE_MAX_ROWS = 8;
function stageLine(W, H, p, t, seg, fade){
  const it = TL.items[seg.i];
  if(!it) return;
  const txt = String(it.card.line || "");
  if(!txt.trim()) return;
  const rar = seg.rar || FALLBACK_RARITY;
  const pad = W * .06, boxW = W - pad * 2, inner = boxW - W * .08;

  ctx.save();
  ctx.globalAlpha = fade;
  ctx.font = textFont(H * .034);
  const rows = Math.min(wrapText(txt, inner).length, LINE_MAX_ROWS);
  const lh = H * .054, boxH = rows * lh + H * .056;
  const by = (H - boxH) / 2;

  roundRect(pad, by, boxW, boxH, W * .018);
  ctx.fillStyle = TH().panel; ctx.fill();
  ctx.strokeStyle = TH().panelLine; ctx.lineWidth = Math.max(1, W * .0016); ctx.stroke();
  // 上緣一條稀有度細線
  ctx.fillStyle = paint(rar, pad, 0, pad + boxW, 0, t);
  ctx.fillRect(pad + W * .018, by, boxW - W * .036, Math.max(1.5, H * .0022));

  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = TH().ink;
  const shown = txt.slice(0, Math.floor(txt.length * clamp(p / .6, 0, 1)));
  wrapText(shown, inner).slice(0, LINE_MAX_ROWS)
    .forEach((s, i) => ctx.fillText(s, W / 2, by + H * .028 + lh / 2 + i * lh));
  ctx.restore();
}

/* ═══════════ 卡面(參考手遊抽卡卡面)═══════════
   切角卡框 + 金屬質感框 + 角落寶石 + 左上大字稀有度 + 星等 + 卡內名牌 + SSR 以上鐳射閃光
   呼叫前已把原點移到卡片中心(翻面縮放也已套用) */
const RAR_STARS = { R: 3, SR: 4, SSR: 5, UR: 6 };
function cardPath(cw, ch, inset){
  const c = cw * .075 - inset * .4, x = cw / 2 - inset, y = ch / 2 - inset;
  ctx.beginPath();
  ctx.moveTo(-x + c, -y); ctx.lineTo(x - c, -y); ctx.lineTo(x, -y + c);
  ctx.lineTo(x, y - c); ctx.lineTo(x - c, y); ctx.lineTo(-x + c, y);
  ctx.lineTo(-x, y - c); ctx.lineTo(-x, -y + c); ctx.closePath();
}
function starPath(x, y, r){
  ctx.beginPath();
  for(let k = 0; k < 10; k++){
    const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * .45 : r;
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath();
}
function gem(x, y, r, rar, t){
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, "#FFFFFF"); g.addColorStop(.45, solidT(rar, t)); g.addColorStop(1, "#1A1530");
  ctx.fillStyle = g; ctx.fillRect(-r, -r, r * 2, r * 2);
  ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = r * .22; ctx.strokeRect(-r, -r, r * 2, r * 2);
  ctx.restore();
}
function solidT(rar, t){ return rar.color === "rainbow" ? "hsl(" + ((t * 90) % 360) + ",85%,62%)" : rar.color; }
function metal(rar, cw, ch, t){
  // 金屬框:稀有度色 + 斜向高光條紋
  const g = ctx.createLinearGradient(-cw / 2, -ch / 2, cw / 2, ch / 2);
  const base = rar.color === "rainbow" ? null : rar.color;
  const stops = base
    ? [[0, "#FFFFFF"], [.12, base], [.35, hexA(base, 1)], [.5, "#FFFFFF"], [.62, base], [.85, hexA(base, 1)], [1, "#FFFFFF"]]
    : [[0, "#ff8fb3"], [.2, "#ffd27a"], [.4, "#a5f0a0"], [.5, "#FFFFFF"], [.6, "#7fd0ff"], [.8, "#c39bff"], [1, "#ff8fb3"]];
  const sh = (t * .12) % 1;
  stops.forEach(st => g.addColorStop((st[0] + sh) % 1, st[1]));
  return g;
}
/* 星等用的小水晶:細長八面體 + 兩側切面明暗 + 中央高光 */
function rankCrystal(x, y, r, col, t){
  const h = r * 3.1;
  ctx.save(); ctx.translate(x, y);
  // 背光
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  const gl = ctx.createRadialGradient(0, 0, 0, 0, 0, h * 1.1);
  gl.addColorStop(0, hexA(col.startsWith("#") ? col : "#FFFFFF", .45)); gl.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gl; ctx.fillRect(-h * 1.1, -h * 1.1, h * 2.2, h * 2.2);
  ctx.restore();
  const top = -h / 2, bot = h / 2, sh = -h * .12;
  // 左半(亮)
  let g = ctx.createLinearGradient(-r, top, 0, bot);
  g.addColorStop(0, "#FFFFFF"); g.addColorStop(.5, col); g.addColorStop(1, col);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(-r, sh); ctx.lineTo(0, bot); ctx.closePath(); ctx.fill();
  // 右半(暗)
  g = ctx.createLinearGradient(r, top, 0, bot);
  g.addColorStop(0, col); g.addColorStop(1, "#1A1430");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(r, sh); ctx.lineTo(0, bot); ctx.closePath(); ctx.fill();
  // 上半切面高光
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(-r, sh); ctx.lineTo(0, sh + h * .06); ctx.closePath(); ctx.fill();
  // 外框
  ctx.strokeStyle = "rgba(15,10,30,.9)"; ctx.lineWidth = r * .16; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(-r, sh); ctx.lineTo(0, bot); ctx.lineTo(r, sh); ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.lineWidth = r * .06;
  ctx.beginPath(); ctx.moveTo(-r, sh); ctx.lineTo(r, sh); ctx.moveTo(0, top); ctx.lineTo(0, bot); ctx.stroke();
  // 閃一下
  const tw = Math.max(0, Math.sin(t * 2.4));
  if(tw > .85){
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = "rgba(255,255,255," + (tw - .85) * 6 + ")";
    starPath(-r * .3, top + h * .25, r * .7); ctx.fill();
  }
  ctx.restore();
}
/* 卡名名牌:半透明暗帶 + 上下漸隱金屬細線 + 中央寶石 + 名字兩側菱形飾線 */
function nameplate(name, rar, cw, ny, t){
  const nh = cw * .15, bw = cw * .86;
  const col = rar.color === "rainbow" ? "#FFFFFF" : rar.color;
  // 暗帶
  const g = ctx.createLinearGradient(-bw / 2, 0, bw / 2, 0);
  g.addColorStop(0, "rgba(8,7,16,0)"); g.addColorStop(.2, "rgba(8,7,16,.6)"); g.addColorStop(.8, "rgba(8,7,16,.6)"); g.addColorStop(1, "rgba(8,7,16,0)");
  ctx.fillStyle = g; ctx.fillRect(-bw / 2, ny - nh / 2, bw, nh);
  // 上下細線(兩端漸隱)
  const line = (y, a) => {
    const lg = ctx.createLinearGradient(-bw / 2, 0, bw / 2, 0);
    if(rar.color === "rainbow"){
      ["rgba(255,143,179,0)", "#ffd27a", "#FFFFFF", "#7fd0ff", "rgba(195,155,255,0)"].forEach((c, k) => lg.addColorStop(k / 4, c));
    } else {
      lg.addColorStop(0, hexA(col, 0)); lg.addColorStop(.3, hexA(col, a)); lg.addColorStop(.5, "rgba(255,255,255," + a + ")"); lg.addColorStop(.7, hexA(col, a)); lg.addColorStop(1, hexA(col, 0));
    }
    ctx.fillStyle = lg; ctx.fillRect(-bw / 2, y, bw, Math.max(1, cw * .006));
  };
  line(ny - nh / 2, .95);
  line(ny + nh / 2 - cw * .006, .95);
  line(ny + nh / 2 + cw * .012, .4);
  gem(0, ny + nh / 2, cw * .016, rar, t);

  // 名字
  let nm = name, nfs = cw * .082;
  ctx.font = textFont(nfs);
  const maxW = cw * .62;
  while(ctx.measureText(nm).width > maxW && nfs > cw * .05){ nfs -= cw * .003; ctx.font = textFont(nfs); }
  while(nm.length > 2 && ctx.measureText(nm + "…").width > maxW) nm = nm.slice(0, -1);
  if(nm !== name) nm += "…";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.shadowColor = hexA(col, .8); ctx.shadowBlur = cw * .025;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(nm, 0, ny + nfs * .04);
  ctx.shadowBlur = 0;

  // 名字兩側:菱形 + 細線
  const half = ctx.measureText(nm).width / 2 + cw * .035;
  [-1, 1].forEach(d => {
    const x0 = d * half;
    ctx.save(); ctx.translate(x0, ny); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = col; ctx.fillRect(-cw * .009, -cw * .009, cw * .018, cw * .018);
    ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = cw * .003; ctx.strokeRect(-cw * .009, -cw * .009, cw * .018, cw * .018);
    ctx.restore();
    const lg = ctx.createLinearGradient(x0, 0, x0 + d * cw * .09, 0);
    lg.addColorStop(0, hexA(col, .9)); lg.addColorStop(1, hexA(col, 0));
    ctx.fillStyle = lg;
    ctx.fillRect(d > 0 ? x0 + cw * .016 : x0 - cw * .016 - cw * .09, ny - cw * .002, cw * .09, Math.max(1, cw * .004));
    ctx.beginPath(); ctx.arc(x0 + d * cw * .03, ny, cw * .004, 0, Math.PI * 2); ctx.fillStyle = "rgba(255,255,255,.8)"; ctx.fill();
  });
}
function drawCardFace(card, rar, cw, ch, t, o){
  const rank = Math.max(0, S.rarities.findIndex(r => r.id === rar.id));
  const fw = cw * .034;                     // 外框粗細
  o = o || {};

  // 底 + 卡圖
  cardPath(cw, ch, 0);
  ctx.fillStyle = "#0E0C16"; ctx.fill();
  ctx.save();
  cardPath(cw, ch, fw * .6); ctx.clip();
  drawCropped(ctx, card.img, -cw / 2, -ch / 2, cw, ch, card.crop);

  // 下方名牌漸層
  const band = ctx.createLinearGradient(0, ch * .12, 0, ch / 2);
  band.addColorStop(0, "rgba(8,7,16,0)");
  band.addColorStop(.6, "rgba(8,7,16,.55)");
  band.addColorStop(1, "rgba(8,7,16,.92)");
  ctx.fillStyle = band; ctx.fillRect(-cw / 2, ch * .12, cw, ch * .4);
  // 左上稀有度底色
  const tl = ctx.createRadialGradient(-cw / 2, -ch / 2, 0, -cw / 2, -ch / 2, cw * .7);
  tl.addColorStop(0, "rgba(8,7,16,.55)"); tl.addColorStop(1, "rgba(8,7,16,0)");
  ctx.fillStyle = tl; ctx.fillRect(-cw / 2, -ch / 2, cw, ch);

  // SSR 以上:鐳射閃光(斜向彩虹帶緩慢移動)
  if(rank >= 2){
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    const off = ((t * .25) % 2 - .5) * cw;
    const g = ctx.createLinearGradient(-cw + off, -ch / 2, off, ch / 2);
    ["#ff6fa0", "#ffd06a", "#8dffb0", "#6fd0ff", "#b98cff", "#ff6fa0"].forEach((c, k) => g.addColorStop(k / 5, c));
    ctx.globalAlpha = rank >= 3 ? .75 : .45;
    ctx.fillStyle = g; ctx.fillRect(-cw / 2, -ch / 2, cw, ch);
    ctx.restore();
    // 閃爍的小亮點
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for(let i = 0; i < 10 + rank * 4; i++){
      const tw = Math.max(0, Math.sin(t * (2 + hash01(i, 81) * 3) + i * 1.7));
      if(tw < .6) continue;
      const x = (hash01(i, 82) - .5) * cw * .85, y = (hash01(i, 83) - .5) * ch * .85;
      const r = cw * (.008 + hash01(i, 84) * .012) * tw;
      ctx.fillStyle = "rgba(255,255,255," + (tw - .5) * 1.6 + ")";
      starPath(x, y, r * 2.2); ctx.fill();
    }
    ctx.restore();
  }

  // 從光裡浮現 / 反光掃過
  if(o.white > 0){ ctx.fillStyle = "rgba(255,255,255," + o.white + ")"; ctx.fillRect(-cw / 2, -ch / 2, cw, ch); }
  if(o.glint > 0 && o.glint < 1){
    ctx.globalCompositeOperation = "lighter";
    ctx.translate(lerp(-cw * 1.2, cw * 1.2, o.glint), 0); ctx.rotate(.35);
    const g = ctx.createLinearGradient(-cw * .18, 0, cw * .18, 0);
    g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(.5, "rgba(255,255,255,.5)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(-cw * .18, -ch, cw * .36, ch * 2);
  }
  ctx.restore();

  // 外框(金屬)+ 內細線
  cardPath(cw, ch, fw / 2);
  ctx.strokeStyle = metal(rar, cw, ch, t); ctx.lineWidth = fw; ctx.stroke();
  cardPath(cw, ch, fw * 1.55);
  ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = Math.max(1, cw * .005); ctx.stroke();
  cardPath(cw, ch, 0);
  ctx.strokeStyle = "rgba(10,8,20,.8)"; ctx.lineWidth = Math.max(1, cw * .006); ctx.stroke();

  // 角落寶石 + 上方徽記
  const gx = cw / 2 - cw * .075 * .5 - fw * .1, gy = ch / 2 - cw * .075 * .5 - fw * .1;
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(d => gem(d[0] * gx, d[1] * gy, cw * .022, rar, t));
  if(o.detail){
    gem(0, -ch / 2 + fw * .5, cw * .03, rar, t);
    gem(0, ch / 2 - fw * .5, cw * .026, rar, t);
  }

  // 左上稀有度大字
  ctx.save();
  const fs = cw * (o.detail ? .17 : .2);
  ctx.translate(-cw / 2 + fw * 2.2, -ch / 2 + fw * 1.6 + fs * .5);
  ctx.transform(1, 0, -.18, 1, 0, 0);       // 斜體
  ctx.font = "900 " + fs + "px 'Fraunces','Noto Serif TC',serif";
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(10,8,20,.9)"; ctx.lineWidth = fs * .16; ctx.strokeText(rar.label, 0, 0);
  const lg = ctx.createLinearGradient(0, -fs / 2, 0, fs / 2);
  if(rar.color === "rainbow"){ ["#ffb3cf", "#fff0a8", "#b0ffc4", "#a8dcff", "#d6b8ff"].forEach((c, k) => lg.addColorStop(k / 4, c)); }
  else { lg.addColorStop(0, "#FFFFFF"); lg.addColorStop(.55, rar.color); lg.addColorStop(1, hexA(rar.color, 1)); }
  ctx.fillStyle = lg; ctx.fillText(rar.label, 0, 0);
  ctx.restore();

  // 水晶星等 + 卡名名牌(卡內下方)
  const nCry = RAR_STARS[rar.id] || 3;
  const cr = cw * (o.detail ? .028 : .04);                 // 水晶半寬
  const ny = ch / 2 - fw * 2 - ch * .06;                   // 名牌中心
  const cyy = o.detail ? ny - cw * .15 : ch / 2 - fw * 2 - cr * 2.6;
  for(let k = 0; k < nCry; k++){
    const x = (k - (nCry - 1) / 2) * cr * 2.7;
    const col = rar.color === "rainbow" ? "hsl(" + ((t * 90 + k * 50) % 360) + ",85%,62%)" : rar.color;
    rankCrystal(x, cyy, cr, col, t + k * .4);
  }
  if(o.detail) nameplate(card.name || "未命名", rar, cw, ny, t);
  // NEW 斜角緞帶(右上)
  if(card.isNew && o.showNew !== false){
    ctx.save();
    cardPath(cw, ch, fw * .6); ctx.clip();
    ctx.translate(cw / 2 - cw * .13, -ch / 2 + cw * .13); ctx.rotate(Math.PI / 4);
    const rh = cw * .085, rw = cw * .6;
    const rg = ctx.createLinearGradient(0, -rh / 2, 0, rh / 2);
    rg.addColorStop(0, "#FF6A6A"); rg.addColorStop(1, "#C81E3A");
    ctx.fillStyle = rg; ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
    ctx.strokeStyle = "rgba(255,230,160,.9)"; ctx.lineWidth = rh * .08;
    ctx.beginPath(); ctx.moveTo(-rw / 2, -rh * .38); ctx.lineTo(rw / 2, -rh * .38); ctx.moveTo(-rw / 2, rh * .38); ctx.lineTo(rw / 2, rh * .38); ctx.stroke();
    ctx.fillStyle = "#FFFFFF"; ctx.font = "800 " + (rh * .62) + "px 'Noto Sans TC',sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("NEW", 0, rh * .04);
    ctx.restore();
  }
}

/* ═══════════ 段落:reveal 卡片 ═══════════ */
function stageReveal(W, H, p, t, seg, fade){
  const it = TL.items[seg.i];
  if(!it) return;
  const rar = seg.rar || FALLBACK_RARITY, card = it.card;
  const st = S.flow.stages.reveal;

  // 底:同一張卡圖滿版模糊 + 壓暗,讓卡片浮起來
  if(st.blurBg && card.img){
    ctx.save();
    ctx.globalAlpha = fade;
    drawBlurred(card.img, W, H, H * (st.blur || 0) / 1000);
    ctx.fillStyle = TH().dim;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 先完整展示整張截圖(SS),再收進卡框變成卡面
  //   0   ~ .42 完整圖片:白光淡入 + 緩慢推近
  //   .42 ~ .6  變形:圖片從完整版面縮放、裁切成卡片
  //   .6  ~ 1   卡面:外框、水晶、名牌淡入,反光掃過
  const ch = Math.min(H * .64, W * 1.12), cw = ch / 1.5;
  const rank = Math.max(0, S.rarities.findIndex(r => r.id === rar.id));
  const s = Math.min(W, H);
  const cy = H * .47;
  const img = card.img;
  const mp = easeInOutCubic(clamp((p - .42) / .18, 0, 1));   // 變形進度
  const cf = clamp((p - .58) / .1, 0, 1);                      // 卡面淡入

  if(img){
    const iw = img.width, ih = img.height;
    // 起點:整張圖滿版鋪滿畫面(cover,置中),並緩慢推近
    const d0 = [0, 0, W, H];
    // 終點:卡片位置 + 卡片裁切範圍
    const d1 = [W / 2 - cw / 2, cy - ch / 2, cw, ch];
    const cr = card.crop || defaultCrop(), z = cr.zoom || 1;
    const k = Math.max(cw / iw, ch / ih) * z;
    const dw = iw * k, dh = ih * k;
    const mx = Math.max(0, (dw - cw) / 2), my = Math.max(0, (dh - ch) / 2);
    const ox = clamp((cr.x || 0) * cw, -mx, mx), oy = clamp((cr.y || 0) * ch, -my, my);
    const s1 = [-((cw - dw) / 2 + ox) / k, -((ch - dh) / 2 + oy) / k, cw / k, ch / k];
    const push = 1 + .04 * easeOutCubic(clamp(p / .42, 0, 1));
    let s0w = iw, s0h = iw * H / W;
    if(s0h > ih){ s0h = ih; s0w = ih * W / H; }
    s0w /= push; s0h /= push;
    // 滿版裁切的位置:以「卡片裁切範圍」的中心為準,讓卡片那一塊落在畫面中央(超出圖片邊界就貼邊)
    const fcx = s1[0] + s1[2] / 2, fcy = s1[1] + s1[3] / 2;
    const s0 = [clamp(fcx - s0w / 2, 0, iw - s0w), clamp(fcy - s0h / 2, 0, ih - s0h), s0w, s0h];
    const L = (u, v) => u.map((x, j) => lerp(x, v[j], mp));
    const dd = L(d0, d1);
    // 來源框跟著目的框的比例走,避免變形時拉伸
    const scx = lerp(s0[0] + s0[2] / 2, s1[0] + s1[2] / 2, mp), scy = lerp(s0[1] + s0[3] / 2, s1[1] + s1[3] / 2, mp);
    let sh2 = lerp(s0[3], s1[3], mp), sw2 = sh2 * dd[2] / dd[3];
    if(sw2 > iw){ sw2 = iw; sh2 = sw2 * dd[3] / dd[2]; }

    if(cf < 1){
      ctx.save();
      ctx.globalAlpha = fade * (1 - cf);
      ctx.shadowColor = "rgba(0,0,0," + (.5 * mp) + ")"; ctx.shadowBlur = s * .04 * mp;
      ctx.drawImage(img, clamp(scx - sw2 / 2, 0, iw - sw2), clamp(scy - sh2 / 2, 0, ih - sh2), sw2, sh2, dd[0], dd[1], dd[2], dd[3]);
      ctx.shadowBlur = 0;
      // 開場白光
      const white = 1 - clamp(p / .16, 0, 1);
      if(white > 0){ ctx.fillStyle = "rgba(255,255,255," + white + ")"; ctx.fillRect(dd[0], dd[1], dd[2], dd[3]); }
      ctx.restore();
    }
  }
  if(cf <= 0) return;

  // 卡片背後的光暈與光芒(稀有度越高越強)
  additive(() => {
    const breathe = 1 + Math.sin(t * 2.2) * .06, a = fade * cf;
    glowBlob(W / 2, cy, ch * (.75 + rank * .12) * breathe, rarCol(rar, (.22 + rank * .08) * a, t, 0), rarCol(rar, (.08 + rank * .03) * a, t, 1));
    if(rank >= 2){
      ctx.save(); ctx.translate(W / 2, cy); ctx.rotate(t * .15);
      // 細線放射(精緻版:不用粗光束)
      for(let i = 0; i < 36; i++){
        ctx.save(); ctx.rotate(i * Math.PI / 18);
        const len = ch * (i % 3 ? .75 : 1.05);
        const g = ctx.createLinearGradient(0, 0, len, 0);
        g.addColorStop(0, lineA(0)); g.addColorStop(.45, rarCol(rar, (i % 3 ? .35 : .7) * a, t, i)); g.addColorStop(1, lineA(0));
        ctx.fillStyle = g; ctx.fillRect(0, -hair(s) / 2, len, hair(s));
        ctx.restore();
      }
      ctx.restore();
    }
    if(rank >= 1) risingSparks(W / 2, cy, cw * 1.6, ch * 1.4, t, 14 + rank * 10, rar, a * .9);
  });

  ctx.save();
  ctx.globalAlpha = fade * cf;
  ctx.translate(W / 2, cy);
  const pop = 1 + .03 * Math.sin(clamp((p - .58) / .14, 0, 1) * Math.PI);   // 卡面成形時輕輕一彈
  ctx.scale(pop, pop);
  drawCardFace(card, rar, cw, ch, t, {
    detail: true,
    white: .6 * (1 - cf),
    glint: clamp((p - .68) / .18, 0, 1),
    showNew: true
  });
  ctx.restore();
}

/* ═══════════ 段落:summary 一覽 ═══════════ */
/* 版面:標題 → 卡片格(最後一排置中)→ 稀有度統計
   背景用本次最高稀有度那張卡模糊鋪底,卡片依序翻面登場 */
function summaryCols(n, W, H){
  const land = W > H * 1.1;
  if(n <= 3) return n;
  if(n === 4) return land ? 4 : 2;
  if(n <= 6) return 3;
  if(n <= 8) return 4;
  return 5;
}
function stageSummary(W, H, p, t, seg, fade){
  const items = TL.items, n = items.length;
  const s = Math.min(W, H);
  const rankOf = it => Math.max(0, S.rarities.findIndex(r => r.id === it.rar.id));
  const dur = Math.max(.0001, seg.t1 - seg.t0), lt = p * dur;

  // 背景:最高稀有度卡圖模糊 + 壓暗 + 稀有度光
  // 底:只用風格主題的顏色(不再疊卡圖模糊色,避免整片被卡圖染色)
  const tr = { color: TH().aether, glow: TH().aetherGlow };
  additive(() => {
    glowBlob(W / 2, H * .5, Math.max(W, H) * .55, rarCol(tr, .14 * fade, t, 0), rarCol(tr, .04 * fade, t, 1));
    aetherMotes(W / 2, H / 2, Math.max(W, H) * .6, t, 40, tr, fade * .5, .2);
  });

  // 版面計算
  const cols = summaryCols(n, W, H), rows = Math.ceil(n / cols);
  const gap = s * .03, nameH = s * .05;
  const availW = W * .9, availH = H * (W > H ? .56 : .5);
  let cw = (availW - gap * (cols - 1)) / cols, chh = cw * 1.5;
  if((chh + nameH) * rows + gap * (rows - 1) > availH){
    chh = (availH - gap * (rows - 1)) / rows - nameH;
    cw = chh / 1.5;
  }
  const gridH = rows * (chh + nameH) + (rows - 1) * gap;
  const titleH = s * .17, statH = s * .1;
  const y0 = (H - (titleH + gridH + statH)) / 2 + titleH;

  // 標題
  const ta = clamp(lt / .4, 0, 1) * fade;
  ctx.save();
  ctx.globalAlpha = ta;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const ty = y0 - titleH * .55;
  ctx.fillStyle = TH().sub;
  ctx.font = "500 " + (s * .026) + "px 'Fraunces',serif";
  const sub = "S U M M O N   R E S U L T";
  ctx.fillText(sub, W / 2, ty - s * .05);
  ctx.fillStyle = TH().ink;
  ctx.shadowColor = TH().shadow; ctx.shadowBlur = s * .02;
  ctx.font = textFont(s * .06);
  ctx.fillText("本次結果", W / 2, ty + s * .012);
  ctx.shadowBlur = 0;
  // 兩側細線 + 菱形
  const lw = s * .2 * easeOutCubic(clamp(lt / .6, 0, 1)), tw = ctx.measureText("本次結果").width / 2 + s * .04;
  ctx.strokeStyle = rarCol(tr, .7, t, 1); ctx.lineWidth = Math.max(1, s * .0025);
  [-1, 1].forEach(d => {
    ctx.beginPath(); ctx.moveTo(W / 2 + d * tw, ty + s * .012); ctx.lineTo(W / 2 + d * (tw + lw), ty + s * .012); ctx.stroke();
    ctx.save(); ctx.translate(W / 2 + d * (tw + lw + s * .012), ty + s * .012); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = rarCol(tr, .9, t, 2); ctx.fillRect(-s * .006, -s * .006, s * .012, s * .012);
    ctx.restore();
  });
  ctx.restore();

  // 卡片:依序翻面登場
  items.forEach((it, i) => {
    const r = Math.floor(i / cols), inRow = Math.min(cols, n - r * cols), c = i % cols;
    const rowW = inRow * cw + (inRow - 1) * gap;
    const x = (W - rowW) / 2 + c * (cw + gap) + cw / 2;
    const y = y0 + r * (chh + nameH + gap) + chh / 2;
    const a = clamp((lt - .25 - i * .09) / .32, 0, 1);
    if(a <= 0) return;
    const rar = it.rar, rank = rankOf(it);
    const flip = Math.sin(easeOutCubic(a) * Math.PI / 2);

    if(rank >= 1) additive(() => glowBlob(x, y, cw * (.9 + rank * .18), rarCol(rar, (.18 + rank * .07) * fade * a, t, i), rarCol(rar, .05 * fade * a, t, i)));

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(x, y + (1 - easeOutCubic(a)) * s * .03);
    ctx.scale(Math.max(.02, flip), 1);
    drawCardFace(it.card, rar, cw, chh, t, {
      detail: false,
      white: 1 - clamp((a - .3) / .5, 0, 1),
      glint: rank >= 2 ? ((lt * .5 + i * .13) % 1.6) / 1.6 * 1.6 - .3 : 0
    });
    ctx.restore();

    // 卡名
    const na = clamp((a - .5) / .5, 0, 1) * fade;
    if(na > 0){
      ctx.save();
      ctx.globalAlpha = na;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = TH().ink;
      let fs = Math.min(nameH * .5, cw * .16), nm = it.card.name || "未命名";
      ctx.font = textFont(fs);
      while(nm.length > 1 && ctx.measureText(nm).width > cw * 1.05) nm = nm.slice(0, -1);
      if(nm !== (it.card.name || "未命名")) nm = nm.slice(0, -1) + "…";
      ctx.fillText(nm, x, y + chh / 2 + nameH * .55);
      ctx.restore();
    }
  });

  // 稀有度統計
  const sa = clamp((lt - .4 - n * .09) / .4, 0, 1) * fade;
  if(sa > 0){
    const counts = S.rarities.map(r => [r, items.filter(it => it.rar.id === r.id).length]).filter(x => x[1] > 0).reverse();
    ctx.save();
    ctx.globalAlpha = sa;
    ctx.font = "600 " + (s * .026) + "px 'Noto Sans TC',sans-serif";
    ctx.textBaseline = "middle"; ctx.textAlign = "center";
    const ph = s * .05, pads = s * .03;
    const ws = counts.map(x => ctx.measureText(x[0].label + "  ×" + x[1]).width + pads * 2);
    const total = ws.reduce((a2, b2) => a2 + b2, 0) + (ws.length - 1) * s * .02;
    let px = W / 2 - total / 2;
    const py = y0 + gridH + statH * .55;
    counts.forEach((x, k) => {
      roundRect(px, py - ph / 2, ws[k], ph, ph / 2);
      ctx.fillStyle = TH().pill; ctx.fill();
      ctx.strokeStyle = paint(x[0], px, 0, px + ws[k], 0, t); ctx.lineWidth = Math.max(1, s * .0025); ctx.stroke();
      ctx.fillStyle = TH().light ? TH().ink : rarCol(x[0], 1, t, k);
      ctx.fillText(x[0].label + "  ×" + x[1], px + ws[k] / 2, py + s * .002);
      px += ws[k] + s * .02;
    });
    ctx.restore();
  }
}

/* ═══════════ render:預覽與錄製唯一的畫圖路徑 ═══════════ */
function render(ctx, t){
  const W = S.canvas.w, H = S.canvas.h;
  curT = t;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, W, H);

  if(!TL.segs.length){
    drawBg(W, H, 0);   // 空狀態的引導改由 #stageEmpty(HTML)顯示
    return;
  }
  const seg = segAt(clamp(t, 0, TL.total - .0001));
  const p = clamp((t - seg.t0) / Math.max(.0001, seg.t1 - seg.t0), 0, 1);
  // 結算是最後一段,停在畫面上不淡出
  const fade = seg.kind === "summary" ? clamp(p / .12, 0, 1) : clamp(Math.min(p / .12, (1 - p) / .12), 0, 1);

  // 預兆 / 爆發的畫面搖動
  let shake = 0;
  if(seg.kind === "omen" && (seg.lvl || 0) >= 1) shake = (seg.lvl >= 2 ? 9 : 4) * (H / 1920);
  if(seg.kind === "burst") shake = 7 * (H / 1920) * (1 - p);

  ctx.save();
  // 震動時底圖不跟著動,只動上面的效果,畫面邊緣才不會露出黑邊
  drawBg(W, H, seg.kind === "charge" ? p * .16 : 0);
  if(shake) ctx.translate(Math.sin(t * 41) * shake, Math.cos(t * 37) * shake);
  if(seg.kind === "charge") stageCharge(W, H, p, t, seg, fade);
  else if(seg.kind === "omen") stageOmen(W, H, p, t, seg, fade);
  else if(seg.kind === "burst") stageBurst(W, H, p, t, seg, fade);
  else if(seg.kind === "line") stageLine(W, H, p, t, seg, fade);
  else if(seg.kind === "reveal") stageReveal(W, H, p, t, seg, fade);
  else if(seg.kind === "summary") stageSummary(W, H, p, t, seg, fade);
  ctx.restore();
}

/* ═══════════ 播放 ═══════════ */
function rebuild(){
  TL = buildTimeline();
  if(playT > TL.total) playT = TL.total;
  const empty = TL.total <= 0;
  $("#btnPlay").disabled = empty;
  $("#btnRecord").disabled = empty;
  $("#scrub").disabled = empty;
  $("#stageEmpty").hidden = !empty;
  $("#addAll").hidden = !S.cards.length;
  $("#paceHint").textContent = empty ? "加入卡片後會顯示影片長度"
    : "全長約 " + TL.total.toFixed(1) + " 秒";
  renderMarks();
  dirty = true;
  syncBar();
}
// 時間軸下方的分段色條,讓人一眼看出整段演出的結構
function renderMarks(){
  const box = $("#tlMarks");
  if(!TL.total){ box.innerHTML = ""; return; }
  box.innerHTML = TL.segs.map(sg => {
    const w = (sg.t1 - sg.t0) / TL.total * 100;
    const name = (STAGE_NAME[sg.kind] || sg.kind) + (sg.i !== undefined ? " " + (sg.i + 1) : "");
    return '<i style="flex-basis:' + w.toFixed(3) + '%;background:' + STAGE_COLOR[sg.kind] + '" title="' + escA(name) + '"></i>';
  }).join("");
}
function applyPace(v){
  const pc = PACE[v]; if(!pc) return;
  const st = S.flow.stages;
  ["charge", "omen", "burst", "line", "summary"].forEach(k => st[k].dur = pc[k]);
  S.flow.revealK = pc.revealK;
  S.flow.pace = v;
}
function syncBar(){
  const t = playT;
  $("#phaseTag").textContent = t.toFixed(2) + " / " + TL.total.toFixed(2) + "s";
  const seg = TL.segs.length ? segAt(clamp(t, 0, Math.max(0, TL.total - .0001))) : null;
  let label = "—";
  if(seg){
    label = STAGE_NAME[seg.kind] || seg.kind;
    if(seg.i !== undefined) label += " " + (seg.i + 1) + "/" + TL.items.length;
  }
  $("#stageTag").textContent = label;
  if(!draggingScrub) $("#scrub").value = TL.total ? Math.round(t / TL.total * 1000) : 0;
}
function tick(){
  if(!recording){
    if(playing){
      playT = (performance.now() - anchor) / 1000;
      if(playT >= TL.total){ playT = TL.total; playing = false; syncPlayBtn(); }
      dirty = true;
    }
    if(dirty){ render(ctx, Math.min(playT, Math.max(0, TL.total - .0001))); syncBar(); dirty = false; }
  }
  requestAnimationFrame(tick);
}
function syncPlayBtn(){ $("#btnPlay").textContent = playing ? "❚❚ 暫停" : "▶ 播放"; }
function togglePlay(){
  if(!TL.total) return;
  if(playing){ playing = false; }
  else {
    if(playT >= TL.total) playT = 0;
    anchor = performance.now() - playT * 1000;
    playing = true;
  }
  syncPlayBtn(); dirty = true;
}
function seekTo(t){
  playT = clamp(t, 0, TL.total);
  if(playing) anchor = performance.now() - playT * 1000;
  dirty = true;
}

/* ═══════════ 卡片庫 UI ═══════════ */
function esc(s){ return String(s === undefined || s === null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function escA(s){ return esc(s).replace(/"/g, "&quot;"); }

function renderCards(){
  const box = $("#cardList");
  if(!S.cards.length){
    box.innerHTML = '<div class="empty">卡片庫是空的<br>把圖片拖到這裡,或點上方按鈕上傳</div>';
    return;
  }
  box.innerHTML = S.cards.map((c, i) => {
    return `
    <div class="card-item" data-i="${i}" draggable="true">
      <div class="ci-top">
        <span class="ci-thumb" style="background-image:url('${thumbOf(c)}')"></span>
        <div class="ci-fields">
          <input type="text" class="f-name" placeholder="卡片名稱" value="${escA(c.name)}">
          <div class="f-rar">${S.rarities.map(r => '<button type="button" data-r="' + escA(r.id) + '" class="' + (r.id === c.rarityId ? "on" : "") + '" style="--rc:' + escA(rcCss(r)) + '">' + esc(r.label) + "</button>").join("")}</div>
          <label class="ck"><input type="checkbox" class="f-new"${c.isNew ? " checked" : ""}> 標記 NEW</label>
        </div>
        <div class="ci-tools">
          <button class="rm" title="從卡片庫刪除">✕</button>
        </div>
      </div>
      <div class="ci-lines">
        <textarea class="f-line" rows="1" placeholder="台詞(選填,可換行)">${esc(c.line)}</textarea>
      </div>
      <button class="btn sm pri ci-add">加入序列 →</button>
    </div>`;
  }).join("");
}

$("#cardList").addEventListener("input", e => {
  const item = e.target.closest(".card-item"); if(!item) return;
  const c = S.cards[+item.dataset.i]; if(!c) return;
  if(e.target.classList.contains("f-name")) c.name = e.target.value;
  else if(e.target.classList.contains("f-line")) c.line = e.target.value;
  loadFontSoon();
  rebuild();
});
$("#cardList").addEventListener("change", e => {
  const item = e.target.closest(".card-item"); if(!item) return;
  const c = S.cards[+item.dataset.i]; if(!c) return;
  if(e.target.classList.contains("f-rarity")) c.rarityId = e.target.value;
  else if(e.target.classList.contains("f-new")) c.isNew = e.target.checked;
  rebuild();
});
$("#cardList").addEventListener("click", e => {
  const item = e.target.closest(".card-item"); if(!item) return;
  const i = +item.dataset.i, c = S.cards[i]; if(!c) return;
  if(e.target.classList.contains("ci-thumb")){ openCrop(i); return; }
  if(e.target.classList.contains("ci-add")){ addToSeq(c.id); return; }
  if(e.target.dataset.r){ c.rarityId = e.target.dataset.r; renderCards(); renderSeq(); rebuild(); return; }
  if(e.target.classList.contains("rm")){ removeCard(i); return; }
  if(e.target.classList.contains("up") && i > 0){ S.cards.splice(i - 1, 0, S.cards.splice(i, 1)[0]); renderCards(); rebuild(); return; }
  if(e.target.classList.contains("dn") && i < S.cards.length - 1){ S.cards.splice(i + 1, 0, S.cards.splice(i, 1)[0]); renderCards(); rebuild(); return; }
});
$("#cardList").addEventListener("dragstart", e => {
  const item = e.target.closest(".card-item"); if(!item) return;
  const c = S.cards[+item.dataset.i]; if(!c) return;
  e.dataTransfer.setData("text/gacha-card", c.id);
  e.dataTransfer.setData("text/gacha-lib", item.dataset.i);
  e.dataTransfer.effectAllowed = "copyMove";
  item.classList.add("dragging");
});
$("#cardList").addEventListener("dragend", e => {
  const item = e.target.closest(".card-item");
  if(item) item.classList.remove("dragging");
});

function removeCard(i){
  const c = S.cards[i]; if(!c) return;
  const used = S.sequence.filter(e => e.cardId === c.id).length;
  S.cards.splice(i, 1);
  S.sequence = S.sequence.filter(e => e.cardId !== c.id);
  renderCards(); renderSeq(); rebuild();
  if(used) status("已一併從序列移除 " + used + " 項");
}

/* ═══════════ 卡片範圍(滿版裁切)編輯器 ═══════════ */
const cropCv = $("#cropCv"), cropCx = cropCv.getContext("2d");
let cropIdx = -1, cropDrag = null;

function openCrop(i){
  const c = S.cards[i];
  if(!c){ return; }
  if(!c.img){ status("這張卡還沒有圖片,重新上傳同檔名即可接回"); return; }
  cropIdx = i;
  if(!c.crop) c.crop = defaultCrop();
  $("#cropName").textContent = c.name || "";
  $("#cropZoom").value = Math.round(c.crop.zoom * 100);
  $("#cropZoomV").textContent = c.crop.zoom.toFixed(2) + "×";
  $("#cropModal").classList.remove("hidden");
  drawCropPreview();
}
function clampCrop(){
  const c = S.cards[cropIdx];
  if(!c || !c.img) return;
  const W = cropCv.width, H = cropCv.height;
  const k = Math.max(W / c.img.width, H / c.img.height) * c.crop.zoom;
  const mx = Math.max(0, (c.img.width * k - W) / 2) / W;
  const my = Math.max(0, (c.img.height * k - H) / 2) / H;
  c.crop.x = clamp(c.crop.x, -mx, mx);
  c.crop.y = clamp(c.crop.y, -my, my);
}
function drawCropPreview(){
  const c = S.cards[cropIdx];
  if(!c) return;
  const W = cropCv.width, H = cropCv.height;
  cropCx.setTransform(1, 0, 0, 1, 0, 0);
  cropCx.clearRect(0, 0, W, H);
  cropCx.save();
  roundRectOn(cropCx, 0, 0, W, H, W * .05);
  cropCx.clip();
  cropCx.fillStyle = "#14121c";
  cropCx.fillRect(0, 0, W, H);
  drawCropped(cropCx, c.img, 0, 0, W, H, c.crop);
  // 三分格輔助線
  cropCx.strokeStyle = "rgba(255,255,255,.22)";
  cropCx.lineWidth = 1;
  [1, 2].forEach(k => {
    cropCx.beginPath(); cropCx.moveTo(W * k / 3, 0); cropCx.lineTo(W * k / 3, H); cropCx.stroke();
    cropCx.beginPath(); cropCx.moveTo(0, H * k / 3); cropCx.lineTo(W, H * k / 3); cropCx.stroke();
  });
  cropCx.restore();
  roundRectOn(cropCx, 1, 1, W - 2, H - 2, W * .05);
  cropCx.strokeStyle = "rgba(255,255,255,.55)";
  cropCx.lineWidth = 2;
  cropCx.stroke();
}
let thumbRaf = 0;
function cropChanged(){
  clampCrop();
  drawCropPreview();
  dirty = true;
  const c = S.cards[cropIdx];
  if(c && !thumbRaf) thumbRaf = requestAnimationFrame(() => { thumbRaf = 0; refreshThumbs(c); });
}
// 關掉裁切視窗時,預覽跳到這張卡的揭曉畫面,馬上看得到調整結果
function closeCrop(){
  $("#cropModal").classList.add("hidden");
  const c = S.cards[cropIdx]; if(!c) return;
  refreshThumbs(c);
  const sg = TL.segs.find(x => x.kind === "reveal" && TL.items[x.i] && TL.items[x.i].card === c);
  if(sg){ playing = false; syncPlayBtn(); seekTo(sg.t0 + (sg.t1 - sg.t0) * .7); }
}
cropCv.addEventListener("pointerdown", e => {
  const c = S.cards[cropIdx]; if(!c) return;
  cropCv.setPointerCapture(e.pointerId);
  const r = cropCv.getBoundingClientRect();
  cropDrag = { px: e.clientX, py: e.clientY, x0: c.crop.x, y0: c.crop.y, kx: cropCv.width / r.width / cropCv.width, ky: cropCv.height / r.height / cropCv.height };
});
cropCv.addEventListener("pointermove", e => {
  if(!cropDrag) return;
  const c = S.cards[cropIdx]; if(!c) return;
  c.crop.x = cropDrag.x0 + (e.clientX - cropDrag.px) * cropDrag.kx;
  c.crop.y = cropDrag.y0 + (e.clientY - cropDrag.py) * cropDrag.ky;
  cropChanged();
});
cropCv.addEventListener("pointerup", () => cropDrag = null);
cropCv.addEventListener("pointercancel", () => cropDrag = null);
cropCv.addEventListener("wheel", e => {
  const c = S.cards[cropIdx]; if(!c) return;
  e.preventDefault();
  c.crop.zoom = clamp(c.crop.zoom * (1 - e.deltaY * .0012), 1, 4);
  $("#cropZoom").value = Math.round(c.crop.zoom * 100);
  $("#cropZoomV").textContent = c.crop.zoom.toFixed(2) + "×";
  cropChanged();
}, { passive: false });
$("#cropZoom").addEventListener("input", e => {
  const c = S.cards[cropIdx]; if(!c) return;
  c.crop.zoom = clamp(+e.target.value / 100, 1, 4);
  $("#cropZoomV").textContent = c.crop.zoom.toFixed(2) + "×";
  cropChanged();
});
$("#cropReset").onclick = () => {
  const c = S.cards[cropIdx]; if(!c) return;
  c.crop = defaultCrop();
  $("#cropZoom").value = 100;
  $("#cropZoomV").textContent = "1.00×";
  cropChanged();
};
$("#cropDone").onclick = closeCrop;
$("#cropModal").onclick = e => { if(e.target === $("#cropModal")) closeCrop(); };

/* ═══════════ 抽卡序列 UI ═══════════ */
function addToSeq(cardId){
  S.sequence.push({ cardId, omenLevel: "auto" });
  renderSeq(); rebuild();
}
function renderSeq(){
  const box = $("#seqList");
  if(!S.sequence.length){
    box.innerHTML = '<div class="empty">序列是空的<br>把卡片拖到這裡<br>或按卡片上的「加入序列」</div>';
    return;
  }
  box.innerHTML = S.sequence.map((e, i) => {
    const c = cardOf(e.cardId);
    return `
      <div class="seq-item" data-i="${i}" data-id="${escA(e.cardId)}" draggable="true" title="拖曳調整順序">
        <span class="sq-grip" aria-hidden="true">⋮⋮</span>
        <span class="sq-no">${i + 1}</span>
        <span class="sq-thumb" style="background-image:url('${thumbOf(c)}')"></span>
        <div class="sq-body">
          <span class="sq-name">${esc(c ? (c.name || "未命名") : "(卡片已刪除)")}</span>
          ${c ? rarTag(rarityOf(c.rarityId)) : ""}

        </div>
        <div class="sq-tools">
          <button class="rm" title="移除">✕</button>
        </div>
      </div>`;
  }).join("");
}
$("#seqList").addEventListener("change", e => {
  const item = e.target.closest(".seq-item"); if(!item) return;
  const en = S.sequence[+item.dataset.i]; if(!en) return;
  if(e.target.classList.contains("sq-omen")) en.omenLevel = e.target.value === "auto" ? "auto" : +e.target.value;
  rebuild();
});
$("#seqList").addEventListener("click", e => {
  const item = e.target.closest(".seq-item"); if(!item) return;
  const i = +item.dataset.i;
  if(e.target.classList.contains("rm")){ S.sequence.splice(i, 1); renderSeq(); rebuild(); return; }
  if(e.target.classList.contains("up") && i > 0){ S.sequence.splice(i - 1, 0, S.sequence.splice(i, 1)[0]); renderSeq(); rebuild(); return; }
  if(e.target.classList.contains("dn") && i < S.sequence.length - 1){ S.sequence.splice(i + 1, 0, S.sequence.splice(i, 1)[0]); renderSeq(); rebuild(); return; }
});
$("#seqClear").onclick = () => { S.sequence = []; renderSeq(); rebuild(); };

/* ═══════════ 拖曳排序(序列 / 卡片庫共用)═══════════ */
function hasType(e, t){ return Array.from(e.dataTransfer.types).includes(t); }
// 依滑鼠高度算出要插在第幾個位置
function dropIndex(list, sel, y){
  const items = Array.from(list.querySelectorAll(sel));
  for(let k = 0; k < items.length; k++){
    const r = items[k].getBoundingClientRect();
    if(y < r.top + r.height / 2) return k;
  }
  return items.length;
}
function showDropLine(list, sel, idx){
  const items = Array.from(list.querySelectorAll(sel));
  items.forEach((el, k) => {
    el.classList.toggle("drop-before", k === idx);
    el.classList.toggle("drop-after", idx === items.length && k === items.length - 1);
  });
}
function clearDropLine(list, sel){
  list.querySelectorAll(sel).forEach(el => el.classList.remove("drop-before", "drop-after"));
}
function moveItem(arr, from, to){
  if(from < 0 || from >= arr.length) return false;
  const [x] = arr.splice(from, 1);
  arr.splice(from < to ? to - 1 : to, 0, x);
  return true;
}

// 序列:拖曳排序,也可以把卡片庫的卡拖到指定位置
const seqList = $("#seqList");
seqList.addEventListener("dragstart", e => {
  const item = e.target.closest(".seq-item"); if(!item) return;
  e.dataTransfer.setData("text/gacha-seq", item.dataset.i);
  e.dataTransfer.effectAllowed = "move";
  item.classList.add("dragging");
});
seqList.addEventListener("dragend", e => {
  const item = e.target.closest(".seq-item");
  if(item) item.classList.remove("dragging");
  clearDropLine(seqList, ".seq-item");
});
const seqPane = $("#sideSeq");
seqPane.addEventListener("dragover", e => {
  const move = hasType(e, "text/gacha-seq");
  if(!move && !hasType(e, "text/gacha-card")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = move ? "move" : "copy";
  seqPane.classList.toggle("dragover", !move);
  showDropLine(seqList, ".seq-item", dropIndex(seqList, ".seq-item", e.clientY));
});
seqPane.addEventListener("dragleave", e => {
  if(seqPane.contains(e.relatedTarget)) return;
  seqPane.classList.remove("dragover");
  clearDropLine(seqList, ".seq-item");
});
seqPane.addEventListener("drop", e => {
  const from = e.dataTransfer.getData("text/gacha-seq");
  const id = e.dataTransfer.getData("text/gacha-card");
  seqPane.classList.remove("dragover");
  clearDropLine(seqList, ".seq-item");
  if(from === "" && !id) return;
  e.preventDefault();
  const to = dropIndex(seqList, ".seq-item", e.clientY);
  if(from !== "") moveItem(S.sequence, +from, to);
  else S.sequence.splice(to, 0, { cardId: id, omenLevel: "auto" });
  renderSeq(); rebuild();
});

// 卡片庫:拖曳排序
const cardList = $("#cardList");
// 在輸入框裡選字時不要變成拖曳
cardList.addEventListener("mousedown", e => {
  const item = e.target.closest(".card-item");
  if(item) item.draggable = !e.target.closest("input,textarea,select");
});
cardList.addEventListener("dragover", e => {
  if(!hasType(e, "text/gacha-lib")) return;
  e.preventDefault(); e.dataTransfer.dropEffect = "move";
  showDropLine(cardList, ".card-item", dropIndex(cardList, ".card-item", e.clientY));
});
cardList.addEventListener("dragleave", e => {
  if(!cardList.contains(e.relatedTarget)) clearDropLine(cardList, ".card-item");
});
cardList.addEventListener("drop", e => {
  const from = e.dataTransfer.getData("text/gacha-lib");
  clearDropLine(cardList, ".card-item");
  if(from === "") return;
  e.preventDefault();
  moveItem(S.cards, +from, dropIndex(cardList, ".card-item", e.clientY));
  renderCards(); rebuild();
});

/* ═══════════ 稀有度樣式 UI ═══════════ */
const BURSTS = [["beam", "光柱 beam"], ["shatter", "碎裂 shatter"]];
/* ═══════════ 上傳 ═══════════ */
async function addFiles(files){
  const list = Array.from(files || []);
  let skipped = 0, added = 0, matched = 0;
  for(const f of list){
    if(!f.type.startsWith("image/")){ skipped++; continue; }
    const src = await readFile(f);
    const img = await decodeImage(src);
    if(!img){ skipped++; continue; }
    // 匯入「不含圖片」的設定後,同檔名的空卡自動接回
    const hole = S.cards.find(c => !c.img && c.fileName === f.name);
    if(hole){ hole.img = img; hole.imgSrc = src; matched++; continue; }
    S.cards.push({
      id: uid(),
      name: f.name.replace(/\.[^.]+$/, ""),
      fileName: f.name,
      rarityId: (S.rarities[0] || FALLBACK_RARITY).id,
      isNew: true, crop: defaultCrop(),
      line: "",
      img, imgSrc: src
    });
    added++;
  }
  renderCards(); renderSeq(); rebuild();
  const msg = [];
  if(added) msg.push("新增 " + added + " 張");
  if(matched) msg.push("接回 " + matched + " 張");
  if(skipped) msg.push("已略過 " + skipped + " 個非圖片檔案");
  if(msg.length) status(msg.join(" · "));
  loadFontSoon();
}
$("#addCards").onclick = () => $("#filePick").click();
$("#filePick").onchange = e => { addFiles(e.target.files); e.target.value = ""; };

const libPane = $("#sideLib");
libPane.addEventListener("dragover", e => {
  if(!Array.from(e.dataTransfer.types).includes("Files")) return;
  e.preventDefault(); libPane.classList.add("dragover");
});
libPane.addEventListener("dragleave", () => libPane.classList.remove("dragover"));
libPane.addEventListener("drop", e => {
  if(!e.dataTransfer.files.length) return;
  e.preventDefault(); libPane.classList.remove("dragover");
  addFiles(e.dataTransfer.files);
});

/* ═══════════ 右欄設定 ═══════════ */
function segPick(seg, val, cb){
  seg.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === val));
  if(cb) cb(val);
}
function applyPreset(v){
  const p = PRESETS[v] || PRESETS["9:16"];
  S.canvas.preset = v; S.canvas.w = p[0]; S.canvas.h = p[1];
  cv.width = p[0]; cv.height = p[1];
  if($("#qualityHint")) refreshQualityHint();
  dirty = true;
}
$("#presetSeg").onclick = e => {
  const b = e.target.closest("button"); if(!b || recording) return;
  segPick($("#presetSeg"), b.dataset.v, applyPreset);
};
$("#fps").addEventListener("change", e => S.export.fps = +e.target.value);
$("#qualitySeg").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  segPick($("#qualitySeg"), b.dataset.v, v => { S.export.quality = v; refreshQualityHint(); });
};
function refreshQualityHint(){
  const q = QUALITY[S.export.quality] || QUALITY.std;
  const w = Math.round(S.canvas.w * q.scale / 2) * 2, h = Math.round(S.canvas.h * q.scale / 2) * 2;
  $("#qualityHint").textContent = "輸出 " + w + "×" + h + (q.scale > 1 ? ",檔案較大、輸出較久" : "") + (canEncode() ? "" : "(此瀏覽器只能輸出標準畫質)");
}
$("#bgTypeSeg").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  segPick($("#bgTypeSeg"), b.dataset.v, v => {
    S.bg.type = v;
    $("#bgColorField").hidden = true;
    $("#bgImgField").hidden = v !== "image";
    dirty = true;
  });
};
$("#bgColor").addEventListener("input", e => { S.bg.color = e.target.value; dirty = true; });
$("#vignette").addEventListener("input", e => {
  S.bg.vignette = +e.target.value / 100;
  $("#vignetteV").textContent = S.bg.vignette.toFixed(2);
  dirty = true;
});
$("#bgDrop").addEventListener("click", async e => {
  if(e.target.classList.contains("dx")){
    S.bg.img = null; S.bg.imgSrc = null; S.bg.imgName = ""; syncBgDrop(); dirty = true; return;
  }
  $("#bgPick").click();
});
$("#bgPick").onchange = async e => {
  const f = e.target.files[0]; e.target.value = "";
  if(!f) return;
  const src = await readFile(f);
  S.bg.img = await decodeImage(src);
  S.bg.imgSrc = src; S.bg.imgName = f.name;
  syncBgDrop(); dirty = true;
};
function syncBgDrop(){
  const d = $("#bgDrop");
  d.querySelector(".thumb").style.backgroundImage = S.bg.imgSrc ? "url('" + S.bg.imgSrc + "')" : "";
  d.querySelector(".dtx").textContent = S.bg.imgSrc ? (S.bg.imgName || "已設定") : "點擊上傳";
}
$("#modeSeg").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  segPick($("#modeSeg"), b.dataset.v, v => {
    S.flow.mode = v;
    $("#modeHint").textContent = MODE_HINT[v];
    rebuild();
  });
};
$("#paceSeg").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  segPick($("#paceSeg"), b.dataset.v, v => { applyPace(v); rebuild(); });
};
$("#shapeSeg").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  segPick($("#shapeSeg"), b.dataset.v, v => { S.flow.stages.charge.shape = v; dirty = true; });
};
$("#themeGrid").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  S.theme = b.dataset.v;
  $$("#themeGrid button").forEach(x => x.classList.toggle("on", x === b));
  dirty = true;
};
$("#fontGrid").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  S.text.font = b.dataset.v;
  $$("#fontGrid button").forEach(x => x.classList.toggle("on", x === b));
  loadFont(S.text.font);
};
$("#addAll").onclick = () => {
  S.cards.forEach(c => S.sequence.push({ cardId: c.id, omenLevel: "auto" }));
  renderSeq(); rebuild();
  status("已加入 " + S.cards.length + " 張");
};
/* 可收合面板 / 側欄 */
$$(".panel-sec > .ph").forEach(h => h.onclick = () => {
  const p = h.parentElement;
  p.dataset.c = p.dataset.c === "1" ? "0" : "1";
});
$$(".collapse").forEach(b => b.onclick = () => {
  const sec = $("#" + b.dataset.side);
  sec.classList.toggle("collapsed");
  const cl = sec.classList.contains("collapsed"), right = sec.classList.contains("right");
  b.textContent = right ? (cl ? "◀" : "▶") : (cl ? "▶" : "◀");
});

/* ═══════════ 播放控制 ═══════════ */
let draggingScrub = false;
$("#btnPlay").onclick = togglePlay;
$("#btnHome").onclick = () => seekTo(0);
$("#scrub").addEventListener("pointerdown", () => draggingScrub = true);
$("#scrub").addEventListener("pointerup", () => draggingScrub = false);
$("#scrub").addEventListener("input", e => seekTo(+e.target.value / 1000 * TL.total));
document.addEventListener("keydown", e => {
  if(recording) return;
  const tag = (e.target.tagName || "").toLowerCase();
  if(tag === "input" || tag === "textarea" || tag === "select") return;
  if(e.code === "Space"){ e.preventDefault(); togglePlay(); }
  else if(e.key === "ArrowLeft"){ e.preventDefault(); playing = false; syncPlayBtn(); seekTo(playT - .1); }
  else if(e.key === "ArrowRight"){ e.preventDefault(); playing = false; syncPlayBtn(); seekTo(playT + .1); }
  else if(e.key === "Home"){ e.preventDefault(); playing = false; syncPlayBtn(); seekTo(0); }
});

/* ═══════════ 說明 / 狀態 ═══════════ */
let statusTimer = 0;
function status(msg){
  $("#statusMsg").textContent = msg || "";
  clearTimeout(statusTimer);
  if(msg) statusTimer = setTimeout(() => $("#statusMsg").textContent = "", 4200);
}
$("#helpBtn").onclick = () => $("#helpModal").classList.remove("hidden");
$("#helpClose").onclick = () => $("#helpModal").classList.add("hidden");
$("#helpModal").onclick = e => { if(e.target === $("#helpModal")) $("#helpModal").classList.add("hidden"); };

/* ═══════════ 輸出 ═══════════ */
function pickMime(){
  const list = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  if(!window.MediaRecorder) return "";
  for(const m of list) if(MediaRecorder.isTypeSupported(m)) return m;
  return "";
}
function fmtOf(mime){ return /mp4/i.test(mime) ? "MP4" : /webm/i.test(mime) ? "WebM" : "未知"; }
function refreshRecHint(){
  if(canEncode()){ $("#recHint").textContent = "輸出格式:MP4。會一格一格完整輸出,電腦比較慢也不會卡格,只是要等久一點。"; return; }
  const m = pickMime();
  if(!m){ $("#recHint").textContent = "這個瀏覽器不支援 MediaRecorder,無法輸出影片(可改用 PNG)。"; return; }
  const f = fmtOf(m);
  $("#recHint").textContent = f === "MP4"
    ? "輸出格式:MP4(此瀏覽器支援 MP4 錄製)。"
    : "輸出格式:WebM(此瀏覽器不支援 MP4 錄製)。";
}
$("#btnShot").onclick = () => {
  cv.toBlob(b => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = "gacha-" + Date.now() + ".png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, "image/png");
};
/* 輸出影片:優先用 WebCodecs 逐格編碼成 MP4(不管電腦快慢,每一格都會完整輸出、不會卡格);
   瀏覽器不支援時才退回 MediaRecorder 即時錄製 */
function canEncode(){ return !!(window.VideoEncoder && window.VideoFrame && window.Mp4Muxer); }
async function pickAvc(w, h, fps, bitrate){
  const codecs = ["avc1.640034", "avc1.640033", "avc1.64002A", "avc1.640028", "avc1.4D0033", "avc1.42E034"];
  for(const codec of codecs){
    const cfg = { codec, width: w, height: h, bitrate: bitrate || 12e6, framerate: fps };
    try{ const r = await VideoEncoder.isConfigSupported(cfg); if(r.supported) return cfg; }catch(err){}
  }
  return null;
}
function setRecUI(on){
  recording = on;
  document.body.classList.toggle("recording", on);
  $("#btnRecord").disabled = on;
  $("#btnRecord").textContent = on ? "● 輸出中…" : "● 輸出影片";
  $("#recProgress").classList.toggle("hidden", !on);
  if(!on) $("#recProgress").querySelector("i").style.width = "0%";
}
async function encodeMp4(){
  const baseW = S.canvas.w, baseH = S.canvas.h, fps = S.export.fps;
  // 選的畫質這台電腦編不了(例如 4K),就自動往下降一級
  let qKey = S.export.quality, cfg = null, W = baseW, H = baseH;
  for(const k of QUALITY_ORDER.slice(QUALITY_ORDER.indexOf(qKey))){
    const q = QUALITY[k];
    W = Math.round(baseW * q.scale / 2) * 2; H = Math.round(baseH * q.scale / 2) * 2;
    cfg = await pickAvc(W, H, fps, q.bitrate);
    if(cfg){ qKey = k; break; }
  }
  if(!cfg) return false;
  if(qKey !== S.export.quality) status("這台電腦不支援 " + QUALITY[S.export.quality].tag + ",改用 " + QUALITY[qKey].tag + " 輸出");
  // 輸出期間把畫布放大到目標解析度,結束後還原
  S.canvas.w = W; S.canvas.h = H; cv.width = W; cv.height = H;
  setRecUI(true);
  playing = false; syncPlayBtn();
  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.ArrayBufferTarget(),
    video: { codec: "avc", width: W, height: H, frameRate: fps },
    fastStart: "in-memory"
  });
  let failed = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: e => { failed = e; }
  });
  enc.configure(cfg);
  const n = Math.ceil(TL.total * fps) + 1, dt = 1e6 / fps;
  for(let k = 0; k < n && !failed; k++){
    const t = Math.min(k / fps, Math.max(0, TL.total - .0001));
    render(ctx, t);
    const fr = new VideoFrame(cv, { timestamp: Math.round(k * dt), duration: Math.round(dt) });
    enc.encode(fr, { keyFrame: k % (fps * 2) === 0 });
    fr.close();
    if(k % 4 === 0){
      playT = t; syncBar();
      $("#recProgress").querySelector("i").style.width = (k / n * 100).toFixed(1) + "%";
      await new Promise(r => setTimeout(r, 0));          // 讓畫面有機會更新進度條
    }
    while(enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
  }
  if(!failed) await enc.flush();
  enc.close();
  S.canvas.w = baseW; S.canvas.h = baseH; cv.width = baseW; cv.height = baseH;
  setRecUI(false);
  dirty = true;
  if(failed){ status("MP4 編碼失敗,改用即時錄製"); return false; }
  muxer.finalize();
  download("gacha-" + QUALITY[qKey].tag + "-" + Date.now() + ".mp4", new Blob([muxer.target.buffer], { type: "video/mp4" }));
  status("已輸出 MP4(" + W + "×" + H + ")");
  return true;
}
$("#btnRecord").onclick = async () => {
  if(recording || !TL.total) return;
  await loadFont(S.text.font);
  if(canEncode() && await encodeMp4()) return;
  recordRealtime();
};
async function recordRealtime(){
  recMime = pickMime();
  if(!recMime){ status("這個瀏覽器不支援影片錄製"); return; }

  playing = false; syncPlayBtn();
  recording = true;
  document.body.classList.add("recording");
  $("#btnRecord").disabled = true;
  $("#btnRecord").textContent = "● 錄製中,請勿切換分頁";
  $("#recProgress").classList.remove("hidden");

  const stream = cv.captureStream(S.export.fps);
  recChunks = [];
  recorder = new MediaRecorder(stream, { mimeType: recMime });
  recorder.ondataavailable = e => { if(e.data && e.data.size) recChunks.push(e.data); };
  recorder.onstop = () => {
    const actual = recorder.mimeType || recMime;
    const isMp4 = /mp4/i.test(actual);
    const blob = new Blob(recChunks, { type: isMp4 ? "video/mp4" : "video/webm" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "gacha-" + Date.now() + (isMp4 ? ".mp4" : ".webm");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    recording = false; recorder = null;
    document.body.classList.remove("recording");
    $("#btnRecord").disabled = false;
    $("#btnRecord").textContent = "● 輸出影片";
    $("#recProgress").classList.add("hidden");
    $("#recProgress").querySelector("i").style.width = "0%";
    status("已輸出 " + fmtOf(actual));
    dirty = true;
  };
  recorder.start();

  const start = performance.now();
  let tail = 0;
  (function recLoop(){
    if(!recording) return;
    const t = (performance.now() - start) / 1000;
    render(ctx, Math.min(t, Math.max(0, TL.total - .0001)));
    playT = Math.min(t, TL.total);
    syncBar();
    $("#recProgress").querySelector("i").style.width = (clamp(t / TL.total, 0, 1) * 100).toFixed(1) + "%";
    if(t >= TL.total){
      tail++;                       // 尾巴多跑兩格再停,避免最後一格被截掉
      if(tail > 2){ recorder.stop(); return; }
    }
    requestAnimationFrame(recLoop);
  })();
};

/* ═══════════ 存檔 / 讀檔(JSON,不用 localStorage)═══════════ */
function serialize(withImages){
  return {
    app: "gacha-studio", v: 2,
    canvas: { preset: S.canvas.preset, w: S.canvas.w, h: S.canvas.h },
    seed: S.seed,
    bg: { type: S.bg.type, color: S.bg.color, vignette: S.bg.vignette, imgName: S.bg.imgName, imgSrc: withImages ? S.bg.imgSrc : null },
    rarities: S.rarities.map(r => Object.assign({}, r)),
    cards: S.cards.map(c => ({
      id: c.id, name: c.name, fileName: c.fileName, rarityId: c.rarityId, isNew: c.isNew, crop: Object.assign(defaultCrop(), c.crop || {}),
      line: c.line || "",
      imgSrc: withImages ? c.imgSrc : null
    })),
    sequence: S.sequence.map(e => ({ cardId: e.cardId, omenLevel: e.omenLevel })),
    flow: JSON.parse(JSON.stringify(S.flow)),
    theme: S.theme,
    text: { font: S.text.font },
    export: { fps: S.export.fps, quality: S.export.quality }
  };
}
async function deserialize(o){
  if(!o || o.app !== "gacha-studio") throw new Error("bad file");
  if(o.canvas && PRESETS[o.canvas.preset]) applyPreset(o.canvas.preset);
  if(typeof o.seed === "number") S.seed = o.seed;
  if(o.bg){
    S.bg.type = o.bg.type || "color";
    S.bg.color = o.bg.color || "#0A0812";
    S.bg.vignette = typeof o.bg.vignette === "number" ? o.bg.vignette : .6;
    S.bg.imgName = o.bg.imgName || "";
    S.bg.imgSrc = o.bg.imgSrc || null;
    S.bg.img = S.bg.imgSrc ? await decodeImage(S.bg.imgSrc) : null;
  }
  S.cards = [];
  let missing = 0;
  for(const c of (o.cards || [])){
    const img = c.imgSrc ? await decodeImage(c.imgSrc) : null;
    if(!img) missing++;
    S.cards.push({
      id: c.id || uid(), name: c.name || "", fileName: c.fileName || "",
      rarityId: RARITIES.some(r => r.id === c.rarityId) ? c.rarityId : "R",   // 舊檔自訂稀有度一律歸 R
      isNew: !!c.isNew, crop: Object.assign(defaultCrop(), c.crop || {}),
      // 舊格式(多句 lines)匯入時併成一段可換行的台詞
      line: c.line !== undefined ? String(c.line || "")
        : Array.isArray(c.lines) ? c.lines.map(l => String(l.text || "")).filter(Boolean).join("\n") : "",
      img, imgSrc: c.imgSrc || null
    });
  }
  S.sequence = (o.sequence || []).filter(e => S.cards.some(c => c.id === e.cardId))
    .map(e => ({ cardId: e.cardId, omenLevel: e.omenLevel === undefined ? "auto" : e.omenLevel }));
  if(o.flow){
    S.flow.mode = o.flow.mode === "perCard" ? "perCard" : "batch";
    Object.keys(S.flow.stages).forEach(k => { if(o.flow.stages && o.flow.stages[k]) Object.assign(S.flow.stages[k], o.flow.stages[k]); });
    // 秒數不再開放自訂:舊檔一律套回節奏預設,各段全部開啟
    Object.keys(S.flow.stages).forEach(k => S.flow.stages[k].on = true);
    applyPace(PACE[o.flow.pace] ? o.flow.pace : "std");
  }
  if(o.export && o.export.fps) S.export.fps = o.export.fps;
  S.export.quality = o.export && QUALITY[o.export.quality] ? o.export.quality : "std";
  S.text.font = o.text && FONTS[o.text.font] ? o.text.font : "serif";
  S.theme = THEMES[o.theme] ? o.theme : "star";   // 舊檔原本是明體
  syncInputs(); renderCards(); renderSeq(); rebuild();
  status(missing ? "已匯入,有 " + missing + " 張缺圖片,重新上傳同檔名即可接回" : "已匯入設定");
}
function download(name, blob){
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$("#saveBtn").onclick = () => $("#saveModal").classList.remove("hidden");
$("#saveModal").onclick = e => { if(e.target === $("#saveModal")) $("#saveModal").classList.add("hidden"); };
$("#saveWithImg").onclick = () => {
  $("#saveModal").classList.add("hidden");
  download("gacha-full-" + Date.now() + ".json", new Blob([JSON.stringify(serialize(true))], { type: "application/json" }));
};
$("#saveNoImg").onclick = () => {
  $("#saveModal").classList.add("hidden");
  download("gacha-config-" + Date.now() + ".json", new Blob([JSON.stringify(serialize(false))], { type: "application/json" }));
};
$("#loadBtn").onclick = () => $("#jsonPick").click();
$("#jsonPick").onchange = e => {
  const f = e.target.files[0]; e.target.value = "";
  if(!f) return;
  const fr = new FileReader();
  fr.onload = async () => {
    try{ await deserialize(JSON.parse(fr.result)); }
    catch(err){ status("讀檔失敗:不是 Gacha Studio 的設定檔"); }
  };
  fr.readAsText(f);
};

/* ═══════════ 介面縮放 ═══════════ */
$("#uiSeg").onclick = e => {
  const b = e.target.closest("button"); if(!b) return;
  segPick($("#uiSeg"), b.dataset.v, v => {
    document.body.dataset.ui = v;
    try{ localStorage.setItem(UI_KEY, v); }catch(err){}
  });
};

/* ═══════════ 同步 UI ═══════════ */
function syncInputs(){
  segPick($("#presetSeg"), S.canvas.preset);
  $("#fps").value = String(S.export.fps);
  segPick($("#qualitySeg"), S.export.quality);
  refreshQualityHint();
  segPick($("#bgTypeSeg"), S.bg.type);
  $("#bgColorField").hidden = true;
  $("#bgImgField").hidden = S.bg.type !== "image";
  $("#bgColor").value = S.bg.color;
  $("#vignette").value = Math.round(S.bg.vignette * 100);
  $("#vignetteV").textContent = S.bg.vignette.toFixed(2);
  syncBgDrop();
  segPick($("#modeSeg"), S.flow.mode);
  const rv = S.flow.stages.reveal;
  segPick($("#shapeSeg"), S.flow.stages.charge.shape);
  segPick($("#paceSeg"), S.flow.pace);
  $("#modeHint").textContent = MODE_HINT[S.flow.mode];
  $$("#fontGrid button").forEach(x => x.classList.toggle("on", x.dataset.v === S.text.font));
  $$("#themeGrid button").forEach(x => x.classList.toggle("on", x.dataset.v === S.theme));
  loadFont(S.text.font);
}

/* ═══════════ 啟動 ═══════════ */
(function init(){
  let ui = "std";
  try{ ui = localStorage.getItem(UI_KEY) || "std"; }catch(err){}
  segPick($("#uiSeg"), ui, v => document.body.dataset.ui = v);
  applyPreset(S.canvas.preset);
  syncInputs();
  renderCards();
  renderSeq();
  refreshRecHint();
  rebuild();
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(() => { dirty = true; });
  tick();
})();
