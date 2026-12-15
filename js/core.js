'use strict';
/* core.js — 共通ユーティリティ・状態管理・保存・描画（ドット絵スタイル） */

const U = {
  uid: (p = 'o') => p + Math.random().toString(36).slice(2, 9),
  clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
  snap: (v, s = 0.1) => Math.round(v / s) * s,
  ceil1: (v) => Math.ceil(v * 10 - 1e-9) / 10,
  overlap: (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6,
  overlapArea(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  },
  center: (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 }),
  inside: (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h,
  manhattan: (p, q) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y),
  f: (v, d = 1) => (Number.isFinite(v) ? Number(v).toFixed(d) : '-'),
  sum: (arr, fn) => arr.reduce((s, x) => s + fn(x), 0),
  esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  getPath(o, p) { return p.split('.').reduce((a, k) => (a == null ? a : a[k]), o); },
  setPath(o, p, v) { const ks = p.split('.'); let a = o; for (let i = 0; i < ks.length - 1; i++) a = a[ks[i]]; a[ks[ks.length - 1]] = v; },
  clone: (o) => JSON.parse(JSON.stringify(o)),
  rng(seed) { // mulberry32
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  },
};

function entrancePoint(e, V) {
  const c = e.pos + e.width / 2;
  switch (e.side) {
    case 'top': return { x: c, y: 0 };
    case 'bottom': return { x: c, y: V.h };
    case 'left': return { x: 0, y: c };
    default: return { x: V.w, y: c };
  }
}
function entranceInward(e) {
  return { top: { x: 0, y: 1 }, bottom: { x: 0, y: -1 }, left: { x: 1, y: 0 }, right: { x: -1, y: 0 } }[e.side];
}
function mainEntrance(state) { return state.entrances.find((e) => e.main) || state.entrances[0] || null; }
/* ---- コンセント ---- */
const OUTLET_NEAR = 2.0; // この距離（m）以内ならコンセントが使える
function rectDist(r, p) { return Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), Math.max(r.y - p.y, 0, p.y - (r.y + r.h))); }
/* 壁のコンセント＋床に置いた電源タップ。extra は運営中に置いた備品 */
function outletPoints(state, extra = []) {
  const pts = (state.outlets || []).map((o) => ({ x: o.x, y: o.y, wall: true }));
  for (const it of [...state.items, ...extra]) if (it.type === 'power_strip' && it.ready !== false) pts.push({ ...U.center(it), strip: true });
  return pts;
}
/* 壁沿いにランダムにコンセントを置く（入口・固定物の前は避ける） */
function randomOutlets(state, rnd = Math.random) {
  const V = state.venue, out = [];
  const sides = [['top', V.w], ['bottom', V.w], ['left', V.h], ['right', V.h]];
  for (const [side, len] of sides) {
    const n = Math.max(1, Math.round(len / 9 + (rnd() - 0.5)));
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 20; k++) {
        const a = U.snap(1 + rnd() * (len - 2));
        const p = side === 'top' ? { x: a, y: 0 } : side === 'bottom' ? { x: a, y: V.h } : side === 'left' ? { x: 0, y: a } : { x: V.w, y: a };
        const nearEnt = state.entrances.some((e) => e.side === side && a > e.pos - 0.8 && a < e.pos + e.width + 0.8);
        const blocked = state.items.some((it) => itemKind(it) === 'obstacle' && rectDist(it, p) < 0.3);
        if (!nearEnt && !blocked && !out.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 3)) { out.push({ id: U.uid('o'), side, ...p }); break; }
      }
    }
  }
  return out;
}
/* 屋外スペース（体育館のまわり、m）。トイレ・ゴミ置き場・テントなどを置ける */
function outdoorM(state = App.state) { const v = state.venue.outdoor; return U.clamp(Number.isFinite(v) ? v : 3, 0, 15); }
/* 物を置ける範囲（体育館＋屋外）におさめる */
function clampToSite(r, state = App.state) {
  const V = state.venue, o = outdoorM(state);
  return { ...r, x: U.snap(U.clamp(r.x, -o, V.w + o - r.w)), y: U.snap(U.clamp(r.y, -o, V.h + o - r.h)) };
}
function isOutdoor(r, state = App.state) { const V = state.venue; return r.x + r.w <= 0.01 || r.y + r.h <= 0.01 || r.x >= V.w - 0.01 || r.y >= V.h - 0.01; }

/* 電源タップがつながっているコンセント（指定がなければ届く範囲でいちばん近いもの） */
function stripOutlet(state, it, outlets) {
  const list = outlets || state.outlets || [];
  const c = U.center(it);
  const byId = it.props && it.props.from && list.find((o) => o.id === it.props.from);
  if (byId) return byId;
  let best = null, bd = CORD_LEN + 0.01;
  for (const o of list) { if (o.wall === false) continue; const d = Math.hypot(o.x - c.x, o.y - c.y); if (d < bd) { bd = d; best = o; } }
  return best;
}
/* コンセントから CORD_LEN m 以内に中心をおさめる */
function clampToCord(o, p) {
  const dx = p.x - o.x, dy = p.y - o.y, d = Math.hypot(dx, dy);
  return d <= CORD_LEN ? p : { x: o.x + (dx / d) * CORD_LEN, y: o.y + (dy / d) * CORD_LEN };
}
/* 居住区画プリセットの寸法（区画最適化と同じ奥行・面積の考え方） */
function unitPresetDims(pr, planOpt) {
  const o = planOpt || PLAN_DEFAULTS, T = HH_TYPES[pr.hh];
  const area = pr.persons * (o.perPerson || 3.5) * (T.wide ? (o.wideFactor || 1.5) : 1);
  let d = o.depth || 2.0, w = area / d;
  if (w > (o.maxUnitW || 4.0)) { d *= 2; w = area / d; }
  w = Math.ceil(w * 10) / 10;
  return { w, h: d, area: w * d };
}

/* 壁のいちばん近い点に吸着（1.5m以内でなければ null） */
function snapToWall(V, m) {
  const d = { top: Math.abs(m.y), bottom: Math.abs(m.y - V.h), left: Math.abs(m.x), right: Math.abs(m.x - V.w) };
  const side = Object.keys(d).sort((a, b) => d[a] - d[b])[0];
  if (d[side] > 1.5) return null;
  const x = U.snap(U.clamp(m.x, 0.2, V.w - 0.2)), y = U.snap(U.clamp(m.y, 0.2, V.h - 0.2));
  return side === 'top' ? { side, x, y: 0 } : side === 'bottom' ? { side, x, y: V.h } : side === 'left' ? { side, x: 0, y } : { side, x: V.w, y };
}

/* 入口の外の列が伸びる向き：壁に沿って右（左右の壁の入口なら下）へ。余地が少なければ反対側へ */
function queueDir(V, e) {
  const along = e.side === 'top' || e.side === 'bottom' ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const len = along.x ? V.w : V.h, c = e.pos + e.width / 2;
  const roomPlus = len + 1 - c, roomMinus = c + 1;
  return roomPlus >= 6 || roomPlus >= roomMinus ? { along, dir: 1, room: roomPlus } : { along, dir: -1, room: roomMinus };
}
/* 入口の外に並ぶ i 番目の位置。lane 0＝受付待ち、1＝受付後の待ち。列が長くなると外側へ折り返す */
const QUEUE_STEP = 0.75, QUEUE_ROW = 0.7, QUEUE_MARGIN = 3.8;
function outsideQueueSpot(V, e, i, lane = 0) {
  const ep = entrancePoint(e, V), inw = entranceInward(e), q = queueDir(V, e);
  const perRow = Math.max(4, Math.floor(q.room / QUEUE_STEP));
  const row = Math.floor(i / perRow), k = i % perRow;
  const out = 0.7 + (row * 2 + lane) * QUEUE_ROW;
  const a = q.dir * (0.2 + k * QUEUE_STEP);
  return { x: ep.x - inw.x * out + q.along.x * a, y: ep.y - inw.y * out + q.along.y * a };
}
function itemKind(it) { return (CATALOG[it.type] || {}).kind; }
function itemName(it) { return it.label || (it.type === 'unit' && it.props ? HH_TYPES[it.props.hh]?.name + 'の区画' : (CATALOG[it.type] || {}).name || it.type); }

/* ---------------- 状態 ---------------- */
const App = {
  state: null, mode: 'setup', tool: 'select', placeType: null, drawType: null, selectedId: null,
  evalResult: null, planInfo: null, sim: null, simResult: null,
};

function stateFromPreset(p, keepOpts) {
  return {
    version: 1,
    venue: { name: p.name, w: p.w, h: p.h },
    entrances: p.entrances.map((e) => ({ id: U.uid('e'), main: false, ...e })),
    outlets: [],
    items: p.obstacles.map((o) => ({ id: U.uid('i'), type: 'obstacle', ...o })),
    planOpt: keepOpts ? keepOpts.planOpt : U.clone(PLAN_DEFAULTS),
    simOpt: keepOpts ? keepOpts.simOpt : U.clone(SIM_DEFAULTS),
  };
}

const Store = {
  key: 'hinanjo-sim-v1',
  save() { try { localStorage.setItem(this.key, JSON.stringify(App.state)); } catch (e) { /* 保存できない環境では無視 */ } },
  load() {
    try {
      const s = localStorage.getItem(this.key);
      if (!s) return null;
      const st = JSON.parse(s);
      return Store.migrate(st);
    } catch (e) { return null; }
  },
  migrate(st) {
    if (!st || !st.venue || !Array.isArray(st.items)) return null;
    st.planOpt = Object.assign(U.clone(PLAN_DEFAULTS), st.planOpt || {});
    st.planOpt.counts = Object.assign(U.clone(PLAN_DEFAULTS.counts), st.planOpt.counts || {});
    st.planOpt.fac = Object.assign(U.clone(PLAN_DEFAULTS.fac), st.planOpt.fac || {});
    st.simOpt = Object.assign(U.clone(SIM_DEFAULTS), st.simOpt || {});
    st.simOpt.ratio = Object.assign(U.clone(SIM_DEFAULTS.ratio), st.simOpt.ratio || {});
    st.entrances = st.entrances || [];
    st.outlets = st.outlets || [];
    if (!Number.isFinite(st.venue.outdoor)) st.venue.outdoor = 3;
    return st;
  },
};

/* ---------------- 描画 ---------------- */
const FONT = '"DotGothic16", "MS Gothic", "Osaka-Mono", monospace';

const R = {
  cv: null, ctx: null, scale: 20, ox: 20, oy: 20, dpr: 1, cw: 0, ch: 0, preview: null, hover: null,

  init() {
    this.cv = document.getElementById('cv');
    this.ctx = this.cv.getContext('2d');
    window.addEventListener('resize', () => { this.fit(); this.draw(); });
  },
  fit() {
    const wrap = this.cv.parentElement;
    this.cw = wrap.clientWidth; this.ch = wrap.clientHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cv.width = Math.round(this.cw * this.dpr); this.cv.height = Math.round(this.ch * this.dpr);
    this.cv.style.width = this.cw + 'px'; this.cv.style.height = this.ch + 'px';
    const V = App.state.venue, out = outdoorM();
    // 屋外スペースがあれば、ふつうの余白のかわりに使う（体育館の表示の大きさをほぼ保つ）
    const pad = out > 0 ? 12 : 46;
    const ex = { top: out, bottom: out, left: out, right: out };
    // 運営シミュレーション中は、入口の外の列が見えるよう正面入口側に余白をとる
    const me = App.mode === 'sim' ? mainEntrance(App.state) : null;
    if (me) ex[me.side] = Math.max(out, QUEUE_MARGIN);
    // スタッフの状況表示のぶん、上に余白（px）をとる
    const hud = App.mode === 'sim' ? this.hudHeight() : 0;
    const W = V.w + ex.left + ex.right, H = V.h + ex.top + ex.bottom;
    this.scale = Math.max(2, Math.min((this.cw - pad * 2) / W, (this.ch - pad * 2 - hud) / H));
    this.ox = Math.round((this.cw - W * this.scale) / 2 + ex.left * this.scale);
    this.oy = Math.round(hud + (this.ch - hud - H * this.scale) / 2 + ex.top * this.scale);
  },
  /* ---- スタッフの状況（体育館の上の余白に表示） ---- */
  HUD_CHIP: 270, HUD_ROW: 20,
  hudCount() {
    const o = App.state.simOpt, sim = App.sim;
    const staff = sim ? Math.max(1, sim.staff.length) : Math.max(1, o.scenario === 'evacueesFirst' ? Math.max(1, o.staff | 0) : o.staff | 0);
    const desks = sim && sim.desks && sim.kind !== 'chaos' ? sim.desks.length : o.scenario === 'evacueesFirst' ? 0 : Math.max(1, o.desks | 0);
    return staff + desks;
  },
  hudHeight() {
    const per = Math.max(1, Math.floor((this.cw - 16) / this.HUD_CHIP));
    return 40 + Math.ceil(this.hudCount() / per) * this.HUD_ROW + 6;
  },
  drawHud(v, sim) {
    const ctx = v.ctx, list = SimItems.staffStatus(sim);
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    const per = Math.max(1, Math.floor((v.w - 16) / this.HUD_CHIP));
    const cw = Math.floor((v.w - 16) / per) - 6;
    const col = { idle: '#00e436', talk: '#ffec27', item: '#29adff', rec: '#ffa300' };
    list.forEach((it, i) => {
      const x = 8 + (i % per) * (cw + 6), y = 40 + Math.floor(i / per) * this.HUD_ROW;
      ctx.fillStyle = 'rgba(26,28,44,0.88)'; ctx.fillRect(x, y, cw, this.HUD_ROW - 3);
      ctx.fillStyle = col[it.kind] || '#c2c3c7'; ctx.fillRect(x + 4, y + 5, 7, 7);
      ctx.font = `12px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = it.desk ? '#c2c3c7' : '#fff1e8'; ctx.fillText(it.name, x + 15, y + 9);
      const nx = x + 15 + ctx.measureText(it.name).width + 6;
      let t = it.text; const maxW = cw - (nx - x) - 4;
      while (t.length > 2 && ctx.measureText(t).width > maxW) t = t.slice(0, -1);
      if (t !== it.text) t = t.slice(0, -1) + '…';
      ctx.fillStyle = col[it.kind] || '#c2c3c7'; ctx.fillText(t, nx, y + 9);
    });
  },
  toM(px, py) { return { x: (px - this.ox) / this.scale, y: (py - this.oy) / this.scale }; },

  draw() {
    const v = { ctx: this.ctx, scale: this.scale, ox: this.ox, oy: this.oy, w: this.cw, h: this.ch, dpr: this.dpr };
    const sim = App.mode === 'sim' ? App.sim : null;
    if (sim && sim.shakeUntil > performance.now()) { // 余震：画面を揺らす
      const a = Math.max(1, Math.round(6 * (sim.shakeUntil - performance.now()) / 2600));
      v.ox += Math.round((Math.random() * 2 - 1) * a); v.oy += Math.round((Math.random() * 2 - 1) * a);
      if (!Sim.running) requestAnimationFrame(() => this.draw());
    }
    const chaos = App.mode === 'sim' && (App.sim ? App.sim.kind === 'chaos' : App.state.simOpt.scenario === 'evacueesFirst');
    this.render(v, { ui: true, sim: App.mode === 'sim' && App.sim, hideLayout: chaos });
    if (sim && Sim.isDark(sim)) this.darkness(v, sim);
    if (sim) this.drawHud(v, sim);
  },
  /* 停電：画面を暗くし、投光器の周りだけ明るくする */
  darkness(v, sim) {
    const c = this._dark || (this._dark = document.createElement('canvas'));
    c.width = Math.round(v.w * v.dpr); c.height = Math.round(v.h * v.dpr);
    const d = c.getContext('2d'); d.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    d.fillStyle = 'rgba(5,8,25,0.62)'; d.fillRect(0, 0, v.w, v.h);
    d.globalCompositeOperation = 'destination-out';
    for (const p of sim.lights || []) {
      const x = v.ox + p.x * v.scale, y = v.oy + p.y * v.scale, r = 9 * v.scale;
      const g = d.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g; d.fillRect(x - r, y - r, r * 2, r * 2);
    }
    d.globalCompositeOperation = 'source-over';
    const ctx = v.ctx; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c, 0, 0); ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    this.label(ctx, `停電中（あと${sim.darkUntil - sim.t}分）${sim.hasLight ? '：投光器で照明を確保' : ''}`, v.w / 2, 22, 14, '#ffec27', true);
  },

  /* v: {ctx, scale, ox, oy, w, h, dpr}  opts: {ui, sim} */
  render(v, opts = {}) {
    const ctx = v.ctx, s = v.scale, st = App.state, V = st.venue;
    const X = (x) => Math.round(v.ox + x * s), Y = (y) => Math.round(v.oy + y * s), S = (l) => Math.round(l * s);
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    // 背景（屋外：ドット芝生）
    ctx.fillStyle = '#5a8f4e'; ctx.fillRect(0, 0, v.w, v.h);
    ctx.fillStyle = '#4f8044';
    for (let gy = 0; gy < v.h; gy += 12) for (let gx = (gy / 12) % 2 ? 6 : 0; gx < v.w; gx += 12) ctx.fillRect(gx, gy, 2, 2);
    // 屋外スペース（置ける範囲を点線で示す）
    const out = outdoorM(st);
    if (out > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fillRect(X(-out), Y(-out), S(V.w + out * 2), S(V.h + out * 2));
      ctx.strokeStyle = 'rgba(255,241,232,0.45)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.strokeRect(X(-out) + 0.5, Y(-out) + 0.5, S(V.w + out * 2), S(V.h + out * 2)); ctx.setLineDash([]);
      if (opts.ui) { ctx.font = `11px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = 'rgba(255,241,232,0.8)'; ctx.fillText(`屋外（${U.f(out, 0)}m）`, X(-out) + 4, Y(V.h + out) - 15); }
    }
    // 床（体育館の木目）
    ctx.fillStyle = '#e2b47a'; ctx.fillRect(X(0), Y(0), S(V.w), S(V.h));
    ctx.fillStyle = '#d6a468';
    const plank = Math.max(3, S(0.3));
    for (let y = Y(0); y < Y(V.h); y += plank * 2) ctx.fillRect(X(0), y, S(V.w), Math.max(1, Math.round(plank / 3)));
    // 1mグリッド点
    if (s >= 8) {
      ctx.fillStyle = 'rgba(90,60,30,0.35)';
      for (let gx = 0; gx <= V.w; gx++) for (let gy = 0; gy <= V.h; gy++) ctx.fillRect(X(gx) - 1, Y(gy) - 1, 2, 2);
    }
    // アイテム
    const items = [...st.items].filter((it) => !opts.hideLayout || itemKind(it) === 'obstacle').sort((a, b) => (CATALOG[a.type]?.layer ?? 4) - (CATALOG[b.type]?.layer ?? 4));
    for (const it of items) this.drawItem(ctx, it, X, Y, S, s, opts);
    // 電源タップの延長コード（コンセントから線を引く）
    for (const it of items) if (it.type === 'power_strip') { const o = stripOutlet(st, it); if (o) this.cord(ctx, X(o.x), Y(o.y), X(it.x + it.w / 2), Y(it.y + it.h / 2)); }
    if (this.cordPreview) { const c = this.cordPreview; this.cord(ctx, X(c.a.x), Y(c.a.y), X(c.b.x), Y(c.b.y), true); ctx.strokeStyle = 'rgba(255,236,39,0.5)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(X(c.a.x), Y(c.a.y), S(CORD_LEN), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    // 壁
    const wall = Math.max(4, Math.round(s * 0.25));
    ctx.fillStyle = '#3b2a1e';
    ctx.fillRect(X(0) - wall, Y(0) - wall, S(V.w) + wall * 2, wall);
    ctx.fillRect(X(0) - wall, Y(V.h), S(V.w) + wall * 2, wall);
    ctx.fillRect(X(0) - wall, Y(0), wall, S(V.h));
    ctx.fillRect(X(V.w), Y(0), wall, S(V.h));
    // 出入口
    for (const e of st.entrances) {
      const p = entrancePoint(e, V), half = e.width / 2;
      ctx.fillStyle = e.main ? '#ffec27' : '#c2c3c7';
      if (e.side === 'top' || e.side === 'bottom') ctx.fillRect(X(p.x - half), (e.side === 'top' ? Y(0) - wall : Y(V.h)), S(e.width), wall);
      else ctx.fillRect((e.side === 'left' ? X(0) - wall : X(V.w)), Y(p.y - half), wall, S(e.width));
      const inw = entranceInward(e);
      let lx = X(p.x) - inw.x * (wall + 14), ly = Y(p.y) - inw.y * (wall + 10);
      if (opts.sim && e.main) { // 列と重ならないよう、列と反対側にずらす
        const q = queueDir(V, e), d = S(half) + 34;
        lx -= q.along.x * q.dir * d; ly -= q.along.y * q.dir * (d - 14);
      }
      this.label(ctx, e.main ? '正面入口' : '出入口', lx, ly, 11, e.main ? '#ffec27' : '#fff1e8', true);
    }
    // コンセント（シミュレーション中はその回で使う位置）
    const ols = opts.sim && App.sim && App.sim.outlets ? App.sim.outlets.filter((o) => o.wall) : (st.outlets || []);
    for (const o of ols) this.outlet(ctx, X(o.x), Y(o.y), s, App.sim && App.sim.outletGlow);
    // 寸法表示
    this.label(ctx, `${U.f(V.w, 1)} m`, X(V.w / 2), Y(0) - wall - 12, 11, '#fff1e8', true);
    ctx.save(); ctx.translate(X(0) - wall - 14, Y(V.h / 2)); ctx.rotate(-Math.PI / 2);
    this.label(ctx, `${U.f(V.h, 1)} m`, 0, 0, 11, '#fff1e8', true); ctx.restore();

    if (opts.sim && typeof Sim !== 'undefined') Sim.drawOverlay(ctx, X, Y, S, s);

    if (opts.ui) {
      const sel = st.items.find((i) => i.id === App.selectedId);
      if (sel) {
        ctx.strokeStyle = '#ffec27'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
        ctx.strokeRect(X(sel.x) - 2, Y(sel.y) - 2, S(sel.w) + 4, S(sel.h) + 4); ctx.setLineDash([]);
        if (CATALOG[sel.type]?.resizable) { ctx.fillStyle = '#ffec27'; ctx.fillRect(X(sel.x + sel.w) - 5, Y(sel.y + sel.h) - 5, 10, 10); ctx.strokeStyle = '#1a1c2c'; ctx.lineWidth = 1; ctx.strokeRect(X(sel.x + sel.w) - 5, Y(sel.y + sel.h) - 5, 10, 10); }
      }
      if (this.preview) {
        const p = this.preview, col = p.bad ? '#ff004d' : '#ffec27';
        ctx.fillStyle = p.bad ? 'rgba(255,0,77,0.25)' : 'rgba(255,236,39,0.25)'; ctx.fillRect(X(p.x), Y(p.y), S(p.w), S(p.h));
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.strokeRect(X(p.x), Y(p.y), S(p.w), S(p.h));
        this.label(ctx, p.text || `${U.f(p.w)}×${U.f(p.h)} m`, X(p.x + p.w / 2), Y(p.y) - 8, 11, col, true);
      }
    }
  },

  drawItem(ctx, it, X, Y, S, s, opts) {
    const c = CATALOG[it.type] || { kind: 'object', color: '#999' };
    const x = X(it.x), y = Y(it.y), w = Math.max(1, S(it.w)), h = Math.max(1, S(it.h));
    const px = U.clamp(Math.floor(s / 9), 1, 5);
    switch (c.kind) {
      case 'aisle': {
        ctx.fillStyle = 'rgba(95,168,211,0.22)'; ctx.fillRect(x, y, w, h);
        ctx.fillStyle = 'rgba(41,173,255,0.55)';
        const step = Math.max(6, S(1));
        if (w >= h) for (let i = x + 2; i < x + w - 4; i += step) ctx.fillRect(i, y + Math.floor(h / 2) - 1, Math.max(2, Math.floor(step / 2)), 2);
        else for (let i = y + 2; i < y + h - 4; i += step) ctx.fillRect(x + Math.floor(w / 2) - 1, i, 2, Math.max(2, Math.floor(step / 2)));
        break;
      }
      case 'zone': {
        this.pixelBox(ctx, x, y, w, h, c.color, 0.55);
        if (c.sprite) this.sprite(ctx, c.sprite, x + w / 2, y + h / 2 - (h > 34 ? 6 : 0), px + (h > 60 ? 1 : 0));
        if (h > 34) this.label(ctx, it.label || c.name, x + w / 2, y + h - 9, 11, '#1a1c2c', false, w - 4);
        break;
      }
      case 'unit': {
        const p = it.props || {}; const T = HH_TYPES[p.hh] || HH_TYPES.single;
        this.pixelBox(ctx, x, y, w, h, T.color, 0.30);
        if (p.partition) { ctx.strokeStyle = '#2b5f4e'; ctx.lineWidth = Math.max(2, Math.round(s * 0.08)); ctx.strokeRect(x + 1, y + 1, w - 2, h - 2); }
        this.drawBeds(ctx, it, X, Y, S);
        if (!opts.sim) {
          if (T.sprite && w > 16 && h > 18) this.sprite(ctx, T.sprite, x + w / 2, y + h / 2 - 4, px, T.color);
          if (h > 30 && w > 30) this.label(ctx, `${T.short}${p.persons || ''}人`, x + w / 2, y + h - 8, 10, '#1a1c2c', false, w - 2);
        }
        break;
      }
      case 'obstacle': {
        ctx.fillStyle = '#7a5434'; ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#8b6240';
        for (let i = y; i < y + h; i += Math.max(4, S(0.4))) ctx.fillRect(x, i, w, Math.max(1, Math.round(S(0.1))));
        ctx.strokeStyle = '#3b2a1e'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
        this.label(ctx, it.label || '固定物', x + w / 2, y + h / 2, 12, '#fff1e8', true, w);
        break;
      }
      default: { // object
        if (c.outlineOnly) {
          ctx.fillStyle = this.alpha(c.color, 0.18); ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = c.color; ctx.lineWidth = Math.max(2, Math.round(s * 0.07)); ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
          ctx.fillStyle = c.color; const k = Math.max(3, Math.round(s * 0.12));
          ctx.fillRect(x, y, k, k); ctx.fillRect(x + w - k, y, k, k); ctx.fillRect(x, y + h - k, k, k); ctx.fillRect(x + w - k, y + h - k, k, k);
        } else if (c.sheet) {
          ctx.fillStyle = this.alpha(c.color, 0.45); ctx.fillRect(x, y, w, h);
          ctx.fillStyle = this.alpha('#ffffff', 0.25); const k = Math.max(2, Math.round(s * 0.06));
          for (let i = x + k * 2; i < x + w; i += Math.max(8, S(0.9))) ctx.fillRect(i, y + k, k, k);
          ctx.strokeStyle = '#1d4f9a'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        } else if (c.sprite === 'bed') {
          this.bed(ctx, x, y, w, h);
        } else {
          this.pixelBox(ctx, x, y, w, h, c.color, 1);
          if (c.sprite && w >= 10 && h >= 10) this.sprite(ctx, c.sprite, x + w / 2, y + h / 2, Math.max(1, Math.min(px, Math.floor(Math.min(w, h) / 9))));
        }
      }
    }
  },

  drawBeds(ctx, it, X, Y, S) {
    const n = (it.props && it.props.beds) || 0; if (!n) return;
    const vertical = it.h >= 1.95; // ベッドの長辺を区画の奥行方向へ
    const bw = vertical ? 1.0 : 1.9, bh = vertical ? 1.9 : 1.0;
    const cols = Math.max(1, Math.floor((vertical ? it.w : it.w) / (bw + 0.05)));
    const rows = Math.max(1, Math.floor(it.h / (bh + 0.05)));
    let k = 0;
    for (let r = 0; r < rows && k < n; r++) for (let cI = 0; cI < cols && k < n; cI++, k++) {
      const bx = it.x + 0.05 + cI * (bw + 0.05), by = it.y + 0.05 + r * (bh + 0.05);
      if (bx + bw > it.x + it.w + 0.01 || by + bh > it.y + it.h + 0.01) continue;
      this.bed(ctx, X(bx), Y(by), S(bw), S(bh));
    }
  },
  bed(ctx, x, y, w, h) {
    const b = Math.max(1, Math.round(Math.min(w, h) * 0.08));
    ctx.fillStyle = '#8b5a2b'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#c9a46a'; ctx.fillRect(x + b, y + b, w - 2 * b, h - 2 * b);
    ctx.fillStyle = '#fff1e8';
    if (h >= w) ctx.fillRect(x + b * 2, y + b * 2, w - b * 4, Math.max(2, Math.round(h * 0.16)));
    else ctx.fillRect(x + b * 2, y + b * 2, Math.max(2, Math.round(w * 0.16)), h - b * 4);
  },
  pixelBox(ctx, x, y, w, h, color, a) {
    ctx.fillStyle = this.alpha(color, a); ctx.fillRect(x, y, w, h);
    ctx.fillStyle = this.alpha('#1a1c2c', 0.55);
    ctx.fillRect(x, y, w, 2); ctx.fillRect(x, y + h - 2, w, 2); ctx.fillRect(x, y, 2, h); ctx.fillRect(x + w - 2, y, 2, h);
    ctx.fillStyle = this.alpha('#ffffff', 0.35); ctx.fillRect(x + 2, y + 2, Math.max(0, w - 4), 1);
  },
  sprite(ctx, name, cx, cy, px, shirt) {
    const sp = SPRITES[name]; if (!sp) return;
    const sw = Math.max(...sp.map((r) => r.length)), sh = sp.length;
    const x0 = Math.round(cx - (sw * px) / 2), y0 = Math.round(cy - (sh * px) / 2);
    for (let r = 0; r < sh; r++) {
      const row = sp[r];
      for (let c = 0; c < row.length; c++) {
        const ch = row[c]; if (ch === '.' || ch === ' ') continue;
        ctx.fillStyle = ch === 's' ? (shirt || '#29adff') : PAL[ch] || '#000';
        ctx.fillRect(x0 + c * px, y0 + r * px, px, px);
      }
    }
  },
  /* 吹き出し：声かけへの返事などを頭の上に数秒表示する */
  say(hh, text, ms = 4200) { hh.say = { text: String(text).replace(/^「|」$/g, ''), until: performance.now() + ms }; },
  bubbles(ctx, list, X, Y, px) {
    const now = performance.now(); let next = Infinity;
    for (const hh of list) {
      if (!hh.say || hh.say.until <= now || hh.state === 'future' || hh.state === 'gone') continue;
      next = Math.min(next, hh.say.until);
      const fade = Math.min(1, (hh.say.until - now) / 500);
      ctx.save(); ctx.globalAlpha = fade;
      ctx.font = `12px ${FONT}`;
      let t = hh.say.text; while (t.length > 2 && ctx.measureText(t).width > 210) t = t.slice(0, -1); if (t !== hh.say.text) t = t.slice(0, -1) + '…';
      const w = Math.ceil(ctx.measureText(t).width) + 12, h = 20;
      const cx = X(hh.pos.x), cy = Y(hh.pos.y) - 6 * px - 12;
      const cwid = ctx.canvas.width / (this.dpr || 1);
      const x = Math.round(U.clamp(cx - w / 2, 4, cwid - w - 4)), y = Math.round(Math.max(4, cy - h));
      const ok = hh.say.kind !== 'ng';
      ctx.fillStyle = '#1a1c2c'; ctx.fillRect(x - 2, y - 2, w + 4, h + 4); ctx.fillRect(cx - 4, y + h, 8, 6);
      ctx.fillStyle = ok ? '#fff1e8' : '#ffd6dc'; ctx.fillRect(x, y, w, h); ctx.fillRect(cx - 2, y + h, 4, 4);
      this.label(ctx, t, cx, y + h / 2 + 1, 12, ok ? '#1a1c2c' : '#7e2553', false);
      ctx.restore();
    }
    if (next < Infinity && (typeof Sim === 'undefined' || !Sim.running)) { clearTimeout(this._bt); this._bt = setTimeout(() => this.draw(), Math.max(60, Math.min(500, next - now))); }
  },
  /* スマホを充電したい人の目印（小さなスマホ） */
  phone(ctx, cx, cy, px) {
    const x = Math.round(cx - 6 * px), y = Math.round(cy - 1 * px), w = Math.max(3, 2 * px), h = Math.max(5, 3 * px);
    ctx.fillStyle = '#1a1c2c'; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = '#29adff'; ctx.fillRect(x, y, w, h);
  },
  /* 延長コード */
  cord(ctx, x1, y1, x2, y2, preview) {
    ctx.save(); ctx.lineCap = 'round';
    ctx.strokeStyle = '#1a1c2c'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = preview ? '#ffec27' : '#c2c3c7'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.restore();
  },
  /* 壁のコンセント（白いプレートに差込口2つ） */
  outlet(ctx, x, y, s, glow) {
    const w = Math.max(9, Math.round(s * 0.45)), h = Math.max(11, Math.round(s * 0.55));
    if (glow) { ctx.fillStyle = 'rgba(255,236,39,0.35)'; ctx.fillRect(x - w, y - h, w * 2, h * 2); }
    ctx.fillStyle = '#1a1c2c'; ctx.fillRect(x - w / 2 - 1, y - h / 2 - 1, w + 2, h + 2);
    ctx.fillStyle = '#fff1e8'; ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = '#1a1c2c'; const k = Math.max(1, Math.round(w / 8));
    ctx.fillRect(Math.round(x - w / 4) - k / 2, Math.round(y - h / 4), k, Math.max(2, Math.round(h / 4)));
    ctx.fillRect(Math.round(x + w / 4) - k / 2, Math.round(y - h / 4), k, Math.max(2, Math.round(h / 4)));
    ctx.fillRect(Math.round(x - w / 4) - k / 2, Math.round(y + h / 8), k, Math.max(2, Math.round(h / 4)));
    ctx.fillRect(Math.round(x + w / 4) - k / 2, Math.round(y + h / 8), k, Math.max(2, Math.round(h / 4)));
  },
  /* 属性バッジ：要配慮者などが一目で分かるよう、頭の右上に1文字の札を付ける */
  BADGE: { care: '介', wheel: '車', power: '電', infant: '乳', pet: '犬' },
  badge(ctx, t, cx, cy, px) {
    const ch = this.BADGE[t]; if (!ch) return;
    const sz = Math.max(10, Math.round(px * 4.5));
    const x = Math.round(cx + 1.5 * px), y = Math.round(cy - 4.5 * px - sz * 0.75);
    ctx.fillStyle = '#1a1c2c'; ctx.fillRect(x - 1, y - 1, sz + 2, sz + 2);
    ctx.fillStyle = HH_TYPES[t].color; ctx.fillRect(x, y, sz, sz);
    this.label(ctx, ch, x + sz / 2, y + sz / 2 + 1, sz - 2, '#fff1e8', false);
  },
  label(ctx, text, x, y, size, color, shadow, maxW) {
    ctx.font = `${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let t = String(text);
    if (maxW && maxW > 0) { while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -1); if (t !== String(text)) t = t.slice(0, -1) + '…'; if (maxW < size) return; }
    if (shadow) { ctx.fillStyle = '#1a1c2c'; ctx.fillText(t, x + 1, y + 1); }
    ctx.fillStyle = color; ctx.fillText(t, x, y);
  },
  alpha(hex, a) {
    if (a >= 1) return hex;
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  },
  /* 報告書用に平面図を画像化 */
  snapshot(widthPx = 1400, withSim = false) {
    const V = App.state.venue, out = outdoorM(), pad = out > 0 ? 20 : 50;
    const scale = (widthPx - pad * 2) / (V.w + out * 2);
    const hPx = Math.round((V.h + out * 2) * scale + pad * 2);
    const c = document.createElement('canvas'); c.width = widthPx; c.height = hPx;
    const v = { ctx: c.getContext('2d'), scale, ox: pad + out * scale, oy: pad + out * scale, w: widthPx, h: hPx, dpr: 1 };
    this.render(v, { ui: false, sim: withSim && App.sim, hideLayout: withSim && App.sim && App.sim.kind === 'chaos' });
    return c.toDataURL('image/png');
  },
};
