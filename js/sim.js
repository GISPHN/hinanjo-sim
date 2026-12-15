'use strict';
/* sim.js — 運営シミュレーション（時系列で避難者が到着し、受付→区画への割当を行う） */

const SIM_DEFAULTS = {
  total: 150, duration: 180, pattern: 'waves', waves: 3, waveInterval: 50,
  scenario: 'managerFirst', randomOutlets: false, preOccupy: 60, holdAtEntrance: false, coop: 65, ghost: false, setupPer10: 10, staff: 2, desks: 2, serviceMin: 2,
  ratio: { care: 8, wheel: 4, power: 3, infant: 10, family: 22, couple: 20, single: 28, pet: 8 },
  autoAssign: true, overflow: 'aisle', events: true, maxWait: 60, seed: 7, speed: 1,
};

const Sim = {
  running: false, raf: 0, last: 0, acc: 0, selectedHH: null, uiTick: 0,

  create(state) {
    const o = state.simOpt, V = state.venue;
    const rnd = U.rng(o.seed | 0 || 1);
    const me = mainEntrance(state);
    if (!me) return { error: '出入口がありません。' };
    const ep = entrancePoint(me, V), inw = entranceInward(me);
    const unitsSrc = state.items.filter((i) => i.type === 'unit');
    if (!unitsSrc.length) return { error: '居住区画がありません。②区画最適化で「自動で区画割り」を実行するか、①で居住区画を描いてください。' };
    const units = unitsSrc.map((u) => ({
      id: u.id, r: u, cap: u.props?.persons || Math.max(1, Math.floor((u.w * u.h) / 3.5)), tag: u.props?.hh || 'single',
      occ: null, squat: false, ready: o.scenario !== 'managerFirst', dist: U.manhattan(U.center(u), ep),
    }));
    const outlets = outletPoints(state);
    units.forEach((u) => { u.near = outlets.some((q) => rectDist(u.r, q) <= OUTLET_NEAR); });
    const sortedD = units.map((u) => u.dist).sort((a, b) => a - b);
    const careThreshold = sortedD[Math.floor(sortedD.length * 0.4)] || 0;
    const readyOrder = [...units].sort((a, b) => (HH_TYPES[a.tag].priority - HH_TYPES[b.tag].priority) || a.dist - b.dist);
    const aisles = state.items.filter((i) => i.type === 'aisle' && i.label !== '入口動線');
    const reception = state.items.find((i) => i.type === 'zone_reception');
    const waitingZone = state.items.find((i) => i.type === 'zone_waiting');
    const deskCount = Math.max(1, reception ? state.items.filter((i) => i.type.startsWith('table_') && U.overlapArea(i, reception) > 0.1).length || o.desks : o.desks);

    // 世帯の生成
    const types = Object.keys(o.ratio).filter((t) => o.ratio[t] > 0);
    const wsum = U.sum(types, (t) => o.ratio[t]) || 1;
    const pick = () => { let r = rnd() * wsum; for (const t of types) { r -= o.ratio[t]; if (r <= 0) return t; } return types[types.length - 1] || 'single'; };
    const hhs = []; let persons = 0;
    while (persons < o.total) {
      const t = types.length ? pick() : 'single';
      const p = HH_TYPES[t].persons;
      let arrive;
      if (o.pattern === 'burst') arrive = rnd() * 20;
      else if (o.pattern === 'waves') arrive = Math.floor(rnd() * Math.max(1, o.waves)) * o.waveInterval + rnd() * 15;
      else arrive = rnd() * o.duration;
      hhs.push({ id: 'h' + hhs.length, t, persons: p, arrive: Math.floor(arrive), state: 'future', pos: { ...ep }, target: null, registered: false, unit: null, waitSince: 0, careOK: null,
        charger: !isCareT(t) && t !== 'pet' && rnd() < 0.18 }); // スマホを充電したい人
      persons += p;
    }
    hhs.sort((a, b) => a.arrive - b.arrive);

    const sim = {
      t: 0, o, rnd, ep, inw, me, V, units, items: [], outlets, baseOutlets: outlets, readyOrder, careThreshold, aisles, reception, waitingZone,
      desks: Array.from({ length: deskCount }, () => ({ busy: null, until: 0 })),
      staff: Array.from({ length: Math.max(0, o.staff) }, () => ({ task: null, until: 0 })),
      hhs, queue: [], waitAssign: [], log: [], series: [], penalties: 0, haltUntil: -1,
      maxQueue: 0, finished: false, totalPersons: persons, events: [],
      hasMedical: state.items.some((i) => i.type === 'zone_medical'),
      hasSupply: state.items.some((i) => i.type === 'zone_supply'),
      hasLight: state.items.some((i) => i.type === 'led_light'),
      lights: state.items.filter((i) => i.type === 'led_light').map((i) => U.center(i)),
      baseLights: state.items.filter((i) => i.type === 'led_light').map((i) => U.center(i)),
      darkUntil: -1, shakeUntil: 0,
    };

    this.log(sim, '管理者が先に到着。区画の設営を進めながら受け入れを始めます。');
    if (o.events) {
      const span = Math.max(60, o.duration);
      sim.events = [
        { t: 20 + Math.floor(rnd() * (span - 40)), type: 'aftershock', done: false },
        { t: 15 + Math.floor(rnd() * (span - 30)), type: 'sick', done: false },
        { t: 30 + Math.floor(rnd() * (span - 30)), type: 'supply', done: false },
        { t: 40 + Math.floor(rnd() * (span - 40)), type: 'blackout', done: false },
      ];
    }
    return sim;
  },

  unitSpot(u, rnd) { const r = u.r; return { x: r.x + r.w * (0.3 + 0.4 * rnd()), y: r.y + r.h * (0.3 + 0.4 * rnd()) }; },
  log(sim, msg, kind = 'info') { sim.log.unshift({ t: sim.t, msg, kind }); if (sim.log.length > 200) sim.log.pop(); },
  hhLabel(hh) { return `${HH_TYPES[hh.t].name.replace(/（.*）/, '')}（${hh.persons}人）`; },

  queueSpot(sim, i) { return outsideQueueSpot(sim.V, sim.me, i, 0); }, // 入口の外、壁に沿って横に並ぶ
  deskSpot(sim, k) {
    const r = sim.reception;
    if (r) return { x: r.x + r.w * ((k + 0.5) / sim.desks.length), y: r.y + r.h * 0.5 };
    return { x: sim.ep.x + sim.inw.x * 1.5 + k * 0.8 * sim.inw.y, y: sim.ep.y + sim.inw.y * 1.5 + k * 0.8 * sim.inw.x };
  },
  waitSpot(sim, i) { // 受付を済ませた人も、入口の外に別の列で並んで待つ
    const z = sim.waitingZone;
    if (z) { const cols = Math.max(1, Math.floor(z.w / 0.6)); return { x: z.x + 0.3 + (i % cols) * 0.6, y: z.y + 0.3 + Math.floor(i / cols) * 0.6 }; }
    return outsideQueueSpot(sim.V, sim.me, i, 1);
  },

  wantTags(t) { return isCareT(t) ? CARE_TAGS : t === 'infant' ? ['infant'] : t === 'pet' ? ['pet'] : GENERAL_TAGS; },

  bestUnit(sim, hh, waited) {
    const want = this.wantTags(hh.t);
    let best = null;
    for (const u of sim.units) {
      if (!u.ready || u.occ || u.blocked) continue;
      let crowd = 0;
      if (u.cap < hh.persons) { if (u.cap === hh.persons - 1 && waited >= sim.o.maxWait * 0.5) crowd = 1; else continue; }
      const match = want.includes(u.tag);
      let s = 0;
      if (!match) {
        if (isCareT(u.tag) && !isCareT(hh.t)) { if (waited < 45) continue; s += 120; }
        else { if (waited < 20) continue; s += 50; }
      }
      s += (u.cap - hh.persons) * 3 + crowd * 80;
      s += isCareT(hh.t) ? u.dist * 0.8 : u.dist * 0.05;
      if (HH_TYPES[hh.t].power && sim.outlets.length) { if (u.near) s -= 60; else if (waited < 40) continue; else s += 150; } // 電源が必要
      if (hh.charger && u.near) s -= 2;
      if (!best || s < best.s) best = { u, s, crowd };
    }
    return best;
  },

  canEverFit(sim, hh) { return sim.units.some((u) => !u.occ && !u.blocked && u.cap >= hh.persons - 1); },

  assign(sim, hh, u, manual) {
    u.occ = hh.id; hh.unit = u; hh.state = 'walk'; hh.target = this.unitSpot(u, sim.rnd); hh.placedAt = sim.t;
    sim.waitAssign = sim.waitAssign.filter((x) => x !== hh);
    const careT = isCareT(hh.t);
    if (careT) hh.careOK = (isCareT(u.tag) || u.dist <= sim.careThreshold) && (!HH_TYPES[hh.t].power || !sim.outlets.length || u.near);
    if (HH_TYPES[hh.t].power && sim.outlets.length && !u.near) this.log(sim, `${this.hhLabel(hh)} の区画の近くにコンセントがありません。医療機器が使えず危険です。`, 'bad');
    if (u.cap < hh.persons) { hh.crowded = true; this.log(sim, `${this.hhLabel(hh)} を定員より狭い区画に入れました（詰め込み）。`, 'warn'); }
    if (careT && !hh.careOK) this.log(sim, `${this.hhLabel(hh)} が入口から遠い区画になりました。`, 'warn');
    if (hh.t === 'pet' && u.tag !== 'pet') { sim.penalties += 1; this.log(sim, 'ペット同伴世帯が一般の居住エリアに入り、苦情が出ています。', 'warn'); }
    if (!careT && isCareT(u.tag)) this.log(sim, `要配慮者用の区画を ${HH_TYPES[hh.t].name} に使いました。`, 'warn');
    if (manual) { this.log(sim, `${this.hhLabel(hh)} を区画に案内しました。`); R.say(hh, 'ありがとうございます', 3000); }
  },

  overflow(sim, hh, how) {
    sim.waitAssign = sim.waitAssign.filter((x) => x !== hh);
    if (how === 'aisle' && sim.aisles.length) {
      const a = sim.aisles[Math.floor(sim.rnd() * sim.aisles.length)];
      hh.state = 'aisle'; hh.target = { x: a.x + sim.rnd() * a.w, y: a.y + sim.rnd() * a.h }; hh.placedAt = sim.t;
      this.log(sim, `空き区画がなく、${this.hhLabel(hh)} が通路で過ごすことになりました。`, 'bad');
      R.say(hh, '通路なんて落ち着かない…', 4500); hh.say.kind = 'ng';
    } else {
      hh.state = 'redirect'; hh.target = { ...sim.ep }; hh.placedAt = sim.t;
      this.log(sim, `${this.hhLabel(hh)} を他の避難所へ案内しました。`, 'bad');
      R.say(hh, 'ほかの避難所まで行くのか…', 4000); hh.say.kind = 'ng';
    }
  },

  stepMinute(sim) {
    if (sim.finished) return;
    const o = sim.o;
    sim.t += 1;
    const t = sim.t;
    // 区画の設営（管理者先着）
    if (o.scenario === 'managerFirst') {
      const n = Math.min(sim.readyOrder.length, Math.floor((t * o.setupPer10) / 10));
      for (let i = 0; i < n; i++) sim.readyOrder[i].ready = true;
    }
    // 到着
    for (const hh of sim.hhs) if (hh.state === 'future' && hh.arrive <= t) { hh.state = 'queue'; hh.arrivedAt = t; sim.queue.push(hh); }
    // イベント
    for (const ev of sim.events) if (!ev.done && ev.t <= t) {
      ev.done = true;
      if (ev.type === 'aftershock') { sim.haltUntil = t + 10; Sim.quake(sim); this.log(sim, '余震発生！ 安全確認のため受付を10分間停止します。', 'bad'); }
      if (ev.type === 'blackout') { Sim.blackout(sim, state => this.log(sim, ...state)); if (!sim.hasLight) sim.penalties += 2; }
      if (ev.type === 'sick') { if (sim.hasMedical) this.log(sim, '体調不良者が発生。救護所で対応しました。', 'good'); else { sim.penalties += 4; this.log(sim, '体調不良者が発生。救護スペースがなく対応が遅れました。', 'bad'); } }
      if (ev.type === 'supply') { if (sim.hasSupply) this.log(sim, '支援物資が到着。物資配布所で配布を始めました。', 'good'); else { sim.penalties += 3; this.log(sim, '支援物資が到着しましたが、配布場所がなく混乱しています。', 'bad'); } }
    }
    // 受付
    sim.desks.forEach((d, k) => {
      if (d.busy && d.until <= t) {
        const hh = d.busy; d.busy = null; hh.registered = true; hh.state = 'wait'; hh.waitSince = t; sim.waitAssign.push(hh);
      }
      if (!d.busy && t >= sim.haltUntil && sim.queue.length) {
        const hh = sim.queue.shift();
        d.busy = hh; d.until = t + o.serviceMin + (isCareT(hh.t) ? 2 : 0) + (hh.t === 'pet' ? 1 : 0) + (Sim.isDark(sim) && !sim.hasLight ? 2 : 0);
        hh.state = 'desk'; hh.target = this.deskSpot(sim, k);
      }
    });
    // 割当
    sim.waitAssign.sort((a, b) => HH_TYPES[a.t].priority - HH_TYPES[b.t].priority || a.waitSince - b.waitSince);
    for (const hh of [...sim.waitAssign]) {
      const waited = t - hh.waitSince;
      if (o.autoAssign) {
        const b = this.bestUnit(sim, hh, waited);
        if (b) { this.assign(sim, hh, b.u, false); continue; }
      }
      const allReady = sim.units.every((u) => u.ready);
      const limit = o.autoAssign ? o.maxWait : o.maxWait * 2;
      if (waited >= limit && (allReady || waited >= limit * 1.5) && !sim.units.some((u) => u.ready && !u.occ && !u.blocked && u.cap >= hh.persons - 1)) this.overflow(sim, hh, o.overflow);
      else if (waited >= limit * 2.5 && !this.canEverFit(sim, hh)) this.overflow(sim, hh, o.overflow);
    }
    // 運営中に置いた備品の設置完了
    SimItems.tick(sim);
    // スタッフ：区画移動のお願い（管理者が「誰を・どこへ」を指示）
    for (const st of sim.staff) if (st.task && st.task.kind !== 'item' && st.until <= t) { const task = st.task; st.task = null; this.resolveMove(sim, task); }
    // 移動完了の処理
    for (const hh of sim.hhs) if (hh.state === 'walk' && hh.target && U.manhattan(hh.pos, hh.target) < 0.2) hh.state = 'placed';
    sim.maxQueue = Math.max(sim.maxQueue, sim.queue.length);
    if (t % 5 === 0) sim.series.push({ t, queue: sim.queue.length, wait: sim.waitAssign.length, placed: U.sum(sim.hhs.filter((h) => ['placed', 'walk', 'squat'].includes(h.state)), (h) => h.persons), aisle: U.sum(sim.hhs.filter((h) => ['aisle', 'squatAisle'].includes(h.state)), (h) => h.persons) });
    // 終了判定
    const lastArr = Math.max(...sim.hhs.map((h) => h.arrive));
    const busy = sim.desks.some((d) => d.busy) || sim.queue.length || sim.waitAssign.length;
    if ((t > lastArr && !busy && !sim.staff.some((s) => s.task) && !sim.hhs.some((h) => h.state === 'squatAisle' && !(h.cooldown > t + 100))) || t >= Math.max(o.duration, lastArr) + 240) {
      sim.finished = true; this.log(sim, 'シミュレーション終了。結果を確認しましょう。', 'good');
    }
  },

  /* 区画の移動をお願いする */
  requestMove(sim, hh, u) {
    if (hh.busyTask) { UI.toast('いま声をかけています'); return; }
    if (hh.cooldown > sim.t) { UI.toast(`少し時間をおいてから声をかけましょう（あと${hh.cooldown - sim.t}分）`); return; }
    if (!u.ready) { UI.toast('この区画はまだ設営中です'); return; }
    if (u.blocked) { UI.toast('この区画には備品が置かれています'); return; }
    if (u.occ) { UI.toast('この区画は使用中です'); return; }
    if (u.cap < hh.persons - 1) { UI.toast('この区画は狭すぎます'); return; }
    const st = sim.staff.find((s) => !s.task);
    if (!st) { UI.toast('手の空いているスタッフがいません（運営体制でスタッフを増やせます）'); return; }
    st.task = { hh, u }; st.until = sim.t + 5; hh.busyTask = true; u.pending = hh.id;
    this.log(sim, `スタッフが ${this.hhLabel(hh)} に区画の移動をお願いしています…`);
  },
  resolveMove(sim, task) {
    const { hh, u } = task; hh.busyTask = false; u.pending = null;
    if (u.occ || !['placed', 'walk', 'aisle'].includes(hh.state)) { this.log(sim, `${this.hhLabel(hh)} の移動先が埋まってしまいました。`, 'warn'); return; }
    const careT = isCareT(hh.t);
    hh.prevDist = hh.unit ? hh.unit.dist : Infinity;
    let p = hh.state === 'aisle' ? 0.95 : 0.75 - 0.12 * (hh.asked || 0);
    if (careT && hh.unit && u.dist < hh.unit.dist) p += 0.15;
    if (hh.unit && u.cap < hh.unit.cap) p -= 0.15;
    const pow = HH_TYPES[hh.t].power;
    if (hh.unit && hh.unit.near && !u.near) p -= pow ? 0.6 : hh.charger ? 0.3 : 0;
    if (pow && u.near && !(hh.unit && hh.unit.near)) p += 0.3;
    if (pow && hh.unit && hh.unit.near && !u.near) p = Math.min(p, 0.15); // 医療機器の電源は手放せない
    if (sim.rnd() < U.clamp(p, 0.05, 0.97)) {
      if (hh.unit) hh.unit.occ = null;
      hh.crowded = false; this.assign(sim, hh, u, false);
      this.log(sim, `${this.hhLabel(hh)} が指定した区画へ移動してくれました。`, 'good');
      R.say(hh, HH_TYPES[hh.t].power && u.near ? '電源の近くなら安心です' : careT && u.dist < (hh.prevDist ?? Infinity) ? '入口に近いと助かります' : Chaos.ACCEPT_SAY[Math.floor(sim.rnd() * Chaos.ACCEPT_SAY.length)]);
    } else {
      hh.asked = (hh.asked || 0) + 1; hh.cooldown = sim.t + 8;
      const msg = Chaos.refuseLine(hh, hh.unit && hh.unit.near && !u.near, sim.rnd);
      this.log(sim, `${this.hhLabel(hh)} に断られました：${msg}`, 'warn');
      R.say(hh, msg, 5200); hh.say.kind = 'ng';
    }
  },

  /* 手動操作：待っている世帯を案内／区画にいる世帯を別の区画へ */
  onClick(m) {
    const sim = App.sim; if (!sim) return;
    if (sim.kind === 'chaos') { Chaos.onClick(m); return; }
    const u = sim.units.find((q) => U.inside(m, q.r));
    const sel = sim.hhs.find((h) => h.id === this.selectedHH);
    if (u && u.occ && (!sel || u.occ !== sel.id) && !(sel && sel.state === 'wait')) {
      const hh = sim.hhs.find((h) => h.id === u.occ);
      this.selectedHH = hh.id; UI.updateSim(true); R.draw(); return;
    }
    const ahh = sim.hhs.find((h) => h.state === 'aisle' && Math.hypot(h.pos.x - m.x, h.pos.y - m.y) < 0.8);
    if (ahh && !sel) { this.selectedHH = ahh.id; UI.updateSim(true); R.draw(); return; }
    // 入口の外で待っている（受付済みの）人を直接クリックして選ぶ
    const whh = !u && sim.hhs.filter((h) => h.state === 'wait').sort((a, b) => Math.hypot(a.pos.x - m.x, a.pos.y - m.y) - Math.hypot(b.pos.x - m.x, b.pos.y - m.y))[0];
    if (whh && Math.hypot(whh.pos.x - m.x, whh.pos.y - m.y) < 0.6) { this.selectedHH = whh.id === this.selectedHH ? null : whh.id; UI.updateSim(true); R.draw(); return; }
    if (!u && sim.hhs.some((h) => h.state === 'queue' && Math.hypot(h.pos.x - m.x, h.pos.y - m.y) < 0.6)) { UI.toast('この人はまだ受付の順番待ちです。受付が済むと案内できます'); return; }
    if (!sel) { UI.toast('案内する世帯（右の一覧、区画、通路にいる人）を選びましょう'); return; }
    if (!u) { UI.toast('移動先の区画をクリックしてください'); return; }
    if (u.occ === sel.id) { this.selectedHH = null; UI.updateSim(true); R.draw(); return; }
    if (sel.state === 'wait') {
      if (!u.ready) { UI.toast('この区画はまだ設営中です'); return; }
      if (u.blocked) { UI.toast('この区画には備品が置かれています'); return; }
      if (u.occ) { UI.toast('この区画は使用中です'); return; }
      if (u.cap < sel.persons - 1) { UI.toast('この区画は狭すぎます'); return; }
      this.assign(sim, sel, u, true);
    } else this.requestMove(sim, sel, u);
    this.selectedHH = null; UI.updateSim(true); R.draw();
  },

  /* カーソルの下にいる世帯（ツールチップ用） */
  hoverHH(m) {
    const sim = App.sim; if (!sim) return null;
    const vis = sim.hhs.filter((h) => !['future', 'gone'].includes(h.state));
    let best = null, bd = 0.6;
    for (const h of vis) { const d = Math.hypot(h.pos.x - m.x, h.pos.y - m.y); if (d < bd) { bd = d; best = h; } }
    if (best) return best;
    if (sim.kind === 'chaos') return [...sim.hhs].reverse().find((h) => h.spot && ['inside', 'walking'].includes(h.state) && U.inside(m, h.spot)) || null;
    const u = sim.units.find((q) => q.occ && U.inside(m, q.r));
    return u ? sim.hhs.find((h) => h.id === u.occ) : null;
  },
  tipHTML(hh) {
    const sim = App.sim, T = HH_TYPES[hh.t];
    const st = { queue: '受付の順番待ち', desk: '受付中', wait: '受付済み・案内待ち', walk: '区画へ移動中', placed: '区画にいます', aisle: '通路で過ごしています', redirect: '他の避難所へ', waiting: '入口で待機中', walking: '移動中', inside: '場所を確保済み' }[hh.state] || '';
    const lines = [`<b style="color:${T.color}">■</b> <b>${U.esc(T.name.replace(/（.*）/, ''))}</b>（${hh.persons}人）`, st];
    const since = hh.state === 'waiting' ? hh.waitSince : ['queue', 'desk', 'wait'].includes(hh.state) ? hh.arrivedAt : null;
    if (since != null) lines.push(`待ち時間 ${sim.t - since}分`);
    if (sim.kind === 'chaos' && hh.spot && hh.state !== 'waiting') lines.push(`1人あたり ${U.f((hh.spot.w * hh.spot.h) / hh.persons, 1)}㎡`);
    if (sim.kind !== 'chaos' && hh.unit && ['placed', 'walk'].includes(hh.state)) lines.push(`区画の定員 ${hh.unit.cap}人${hh.crowded ? '（詰め込み）' : ''}`);
    if (HH_TYPES[hh.t].power) { const near = sim.kind === 'chaos' ? hh.spot && hh.state !== 'waiting' && Chaos.nearOutlet(sim, hh.spot) : hh.unit && hh.unit.near; lines.push(near ? '<span class="okc">🔌 コンセントの近くにいます</span>' : '<span class="ngc">🔌 電源が必要（医療機器）</span>'); }
    if (hh.charger) lines.push('📱 スマホを充電したい');
    if (sim.kind === 'chaos') { const e = hh.coop - 0.12 * hh.asked; lines.push(`話しやすさ ${e > 0.7 ? '★★★' : e > 0.45 ? '★★☆' : '★☆☆'}`); }
    if (hh.cooldown > sim.t) lines.push(`<span class="ngc">断られた直後（あと${hh.cooldown - sim.t}分）</span>`);
    if (T.desc) lines.push(`<small>${U.esc(T.desc)}</small>`);
    return lines.filter(Boolean).join('<br>');
  },

  /* ループ */
  start() {
    if (!App.sim) { const s = this.model().create(App.state); if (s.error) { UI.toast(s.error, 4000); return; } App.sim = s; App.simResult = null; R.fit(); }
    if (App.sim.finished) return;
    this.running = true; this.last = performance.now(); this.acc = 0;
    cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame((n) => this.loop(n));
    UI.updateSim(true);
  },
  /* 避難者先着モードは Chaos が担当 */
  model(sim) { return (sim ? sim.kind === 'chaos' : App.state.simOpt.scenario === 'evacueesFirst') ? Chaos : this; },
  pause() { this.running = false; UI.updateSim(true); },
  reset() { this.running = false; cancelAnimationFrame(this.raf); App.sim = null; App.simResult = null; this.selectedHH = null; Chaos.selected = null; SimItems.clear(); R.preview = null; if (App.mode === 'sim') R.fit(); R.draw(); UI.updateSim(true); },
  stepOnce() { if (!App.sim) { const s = this.model().create(App.state); if (s.error) { UI.toast(s.error, 4000); return; } App.sim = s; } const M = this.model(App.sim); for (let i = 0; i < 5; i++) M.stepMinute(App.sim); M.moveAgents(App.sim, 999); this.afterStep(); },
  loop(now) {
    const sim = App.sim; if (!sim || !this.running) return;
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const gm = dt * (parseFloat(App.state.simOpt.speed) || 1);
    this.acc += gm;
    const M = this.model(sim);
    while (this.acc >= 1 && !sim.finished) { M.stepMinute(sim); this.acc -= 1; }
    M.moveAgents(sim, gm);
    this.afterStep();
    if (this.running && !sim.finished) this.raf = requestAnimationFrame((n) => this.loop(n));
  },
  afterStep() {
    const sim = App.sim;
    if (sim.finished) { this.running = false; if (!App.simResult) App.simResult = this.model(sim).results(sim); }
    if (App.mode === 'sim') { R.draw(); this.uiTick++; if (this.uiTick % 6 === 0 || sim.finished) UI.updateSim(sim.finished); }
  },
  moveAgents(sim, gm) {
    for (const hh of sim.hhs) {
      if (!hh.target) continue;
      const sp = (isCareT(hh.t) ? 18 : 40) * gm; // m / ゲーム分
      const dx = hh.target.x - hh.pos.x, dy = hh.target.y - hh.pos.y, d = Math.hypot(dx, dy);
      if (d <= sp || d < 0.01) { hh.pos = { ...hh.target }; if (hh.state === 'redirect') hh.state = 'gone'; }
      else { hh.pos.x += (dx / d) * sp; hh.pos.y += (dy / d) * sp; }
    }
    sim.queue.forEach((hh, i) => { hh.target = this.queueSpot(sim, i); });
    sim.waitAssign.forEach((hh, i) => { if (hh.state === 'wait') hh.target = this.waitSpot(sim, i); });
  },

  drawOverlay(ctx, X, Y, S, s) {
    const sim = App.sim; if (!sim) return;
    if (sim.kind === 'chaos') { Chaos.drawOverlay(ctx, X, Y, S, s); return; }
    const px = U.clamp(Math.floor(s / 10), 1, 4);
    for (const u of sim.units) {
      const x = X(u.r.x), y = Y(u.r.y), w = S(u.r.w), h = S(u.r.h);
      if (!u.ready) {
        ctx.fillStyle = 'rgba(40,40,40,0.45)'; ctx.fillRect(x, y, w, h);
        ctx.fillStyle = 'rgba(255,236,39,0.6)';
        for (let i = -h; i < w; i += 8) ctx.fillRect(x + Math.max(0, i), y + Math.max(0, -i), 2, 2);
      } else if (u.occ) {
        const hh = sim.hhs.find((q) => q.id === u.occ);
        ctx.fillStyle = R.alpha(HH_TYPES[hh?.t || 'single'].color, 0.35); ctx.fillRect(x, y, w, h);
        if (u.squat) { ctx.strokeStyle = '#ff7f11'; ctx.lineWidth = 3; ctx.setLineDash([5, 3]); ctx.strokeRect(x + 2, y + 2, w - 4, h - 4); ctx.setLineDash([]); }
      } else if (u.blocked) {
        // 備品が置かれて使えなくなった区画（上に備品を描く）
      } else if (this.selectedHH && !u.pending) {
        const hh = sim.hhs.find((q) => q.id === this.selectedHH);
        if (hh && u.cap >= hh.persons - 1) { const ok = this.wantTags(hh.t).includes(u.tag); ctx.strokeStyle = ok ? '#00e436' : '#ffec27'; ctx.lineWidth = 2; ctx.strokeRect(x + 2, y + 2, w - 4, h - 4); }
      }
      if (u.occ && u.occ === this.selectedHH) { ctx.strokeStyle = '#ffec27'; ctx.lineWidth = 3; ctx.setLineDash([4, 3]); ctx.strokeRect(x - 2, y - 2, w + 4, h + 4); ctx.setLineDash([]); }
      if (u.pending) {
        ctx.strokeStyle = '#ffec27'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
        const ph = sim.hhs.find((q) => q.id === u.pending); // 移動をお願いしている人から移動先へ薄い線
        if (ph) { ctx.strokeStyle = 'rgba(255,236,39,0.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X(ph.pos.x), Y(ph.pos.y)); ctx.lineTo(x + w / 2, y + h / 2); ctx.stroke(); }
        ctx.setLineDash([]);
        if (h > 14 && w > 30) R.label(ctx, '移動先', x + w / 2, y + h / 2, 10, '#1a1c2c', false, w - 2);
      }
    }
    SimItems.draw(ctx, X, Y, S, s, sim);
    for (const hh of sim.hhs) {
      if (['future', 'gone'].includes(hh.state)) continue;
      const T = HH_TYPES[hh.t];
      const cx = X(hh.pos.x), cy = Y(hh.pos.y);
      if (hh.state === 'squat' || hh.state === 'squatAisle') {
        ctx.fillStyle = '#ff7f11'; ctx.fillRect(cx - 7 * px / 2 - 2, cy - 9 * px / 2 - 2, 7 * px + 4, 9 * px + 4);
      }
      if (hh.id === this.selectedHH) { ctx.fillStyle = '#ffec27'; ctx.fillRect(cx - 7 * px / 2 - 3, cy - 9 * px / 2 - 3, 7 * px + 6, 9 * px + 6); }
      if (['queue', 'desk', 'wait'].includes(hh.state)) Sim.waitMark(ctx, cx, cy, px, sim.t - (hh.arrivedAt ?? sim.t));
      R.sprite(ctx, T.sprite, cx, cy, px, T.color);
      R.badge(ctx, hh.t, cx, cy, px);
      if (hh.charger) R.phone(ctx, cx, cy, px);
      if (hh.state === 'aisle') { ctx.fillStyle = '#ff004d'; ctx.fillRect(cx - 6 * px, cy - 6 * px, 2 * px, 4 * px); ctx.fillRect(cx - 6 * px, cy - px, 2 * px, px); }
      if (hh.busyTask) R.label(ctx, '…', cx, cy - 7 * px, 12, '#ffec27', true);
    }
    R.bubbles(ctx, sim.hhs, X, Y, px);
    // 時計
    const hhmm = `${String(Math.floor(sim.t / 60)).padStart(2, '0')}:${String(sim.t % 60).padStart(2, '0')}`;
    ctx.fillStyle = 'rgba(26,28,44,0.85)'; ctx.fillRect(8, 8, 170, 26);
    R.label(ctx, `発災後 ${hhmm}  ${sim.t < sim.haltUntil ? '受付停止中' : ''}`, 93, 21, 13, '#ffec27', false);
  },

  /* 演出：余震で画面が揺れる／停電で暗くなる */
  quake(sim) { sim.shakeUntil = performance.now() + 2600; },
  blackout(sim, log) {
    sim.darkUntil = sim.t + 30;
    if (sim.hasLight) log(['停電発生！ 投光器で照明を確保したので、受付は続けられます（30分）。', 'warn']);
    else log(['停電発生！ 照明が消え、受付や案内に時間がかかります（30分）。投光器があれば防げます。', 'bad']);
  },
  isDark(sim) { return sim && sim.t < sim.darkUntil; },

  /* 待ち時間の目印（30分以上：橙、60分以上：赤） */
  waitMark(ctx, cx, cy, px, waited) {
    if (waited < 30) return;
    ctx.fillStyle = waited >= 60 ? '#ff004d' : '#ffa300';
    ctx.fillRect(cx - 5 * px, cy + 4 * px, 10 * px, Math.max(2, px));
  },

  results(sim) {
    const hhs = sim.hhs, total = sim.totalPersons;
    const placed = hhs.filter((h) => ['placed', 'walk', 'squat'].includes(h.state));
    const placedP = U.sum(placed, (h) => h.persons);
    const aisleP = U.sum(hhs.filter((h) => ['aisle', 'squatAisle'].includes(h.state)), (h) => h.persons);
    const redirP = U.sum(hhs.filter((h) => ['redirect', 'gone'].includes(h.state)), (h) => h.persons);
    const waits = hhs.filter((h) => h.arrivedAt != null && h.placedAt != null).map((h) => h.placedAt - h.arrivedAt);
    const avgWait = waits.length ? U.sum(waits, (x) => x) / waits.length : 0;
    const maxWait = waits.length ? Math.max(...waits) : 0;
    const care = hhs.filter((h) => isCareT(h.t));
    const careOK = care.filter((h) => h.careOK === true || (h.state === 'squat' && h.unit && h.unit.dist <= sim.careThreshold)).length;
    const squatLeft = hhs.filter((h) => h.state === 'squat' || h.state === 'squatAisle').length;
    const squatAisleLeft = hhs.filter((h) => h.state === 'squatAisle').length;
    const registered = hhs.filter((h) => h.registered).length;
    const crowded = hhs.filter((h) => h.crowded).length;
    const powH = hhs.filter((h) => HH_TYPES[h.t].power), powOK = powH.filter((h) => h.unit && h.unit.near && ['placed', 'walk'].includes(h.state)).length;
    const sc = {
      wait: { label: '待ち時間', max: 20, v: 20 * U.clamp((90 - avgWait) / 75, 0, 1) },
      shelter: { label: '屋内での受け入れ', max: 25, v: U.clamp(25 * (placedP / total) - 15 * (aisleP / total), 0, 25) },
      care: { label: '要配慮者への対応', max: 20, v: care.length ? 20 * careOK / care.length : 20 },
      order: { label: '通路・秩序の確保', max: 15, v: U.clamp(15 - squatAisleLeft * 3 - aisleP * 0.3 - crowded, 0, 15) },
      registry: { label: '名簿登録', max: 10, v: 10 * registered / hhs.length },
      events: { label: 'トラブル対応', max: 10, v: U.clamp(10 - sim.penalties, 0, 10) },
    };
    const totalScore = U.clamp(Math.round(U.sum(Object.values(sc), (x) => x.v)), 0, 100);
    const grade = totalScore >= 90 ? 'S' : totalScore >= 80 ? 'A' : totalScore >= 65 ? 'B' : totalScore >= 50 ? 'C' : 'D';
    const tips = [];
    if (avgWait > 30) tips.push('待ち時間が長くなっています。受付机を増やす、事前に区画を設営しておく、受付票を事前配布するなどを検討しましょう。');
    if (aisleP > 0) tips.push('通路で過ごす人が出ました。予備スペースや別室（教室等）の開放計画を立てておきましょう。');
    if (care.length && careOK < care.length) tips.push('要配慮者が適切な区画に入れなかったケースがあります。要配慮者用区画を先に設営・確保しておきましょう。');
    if (squatLeft > 0) tips.push('自己判断で場所を確保した世帯が残っています。開設前に入口で待機してもらい、レイアウト図に沿って誘導する運用が有効です。');
    if (powH.length && sim.outlets.length && powOK < powH.length) tips.push('電源が必要な世帯（在宅酸素・CPAP等）がコンセントから離れました。コンセント近くの区画を医療機器使用者用に確保するか、電源タップで延長しましょう。');
    if (powH.length && !sim.outlets.length) tips.push('コンセントの位置が設定されていません。①平面図で🔌を置くと、電源が必要な人への配慮も確認できます。');
    if (sim.penalties > 0) tips.push('救護所・物資配布所など、トラブル時に必要な機能スペースを事前に配置しましょう。');
    return { sc, total: totalScore, grade, totalPersons: total, households: hhs.length, placedP, aisleP, redirP, avgWait, maxWait, maxQueue: sim.maxQueue, careN: care.length, careOK, squatLeft, registered, crowded, penalties: sim.penalties, minutes: sim.t, powN: powH.length, powOK, tips, series: sim.series, log: sim.log };
  },

  chart(canvas, series) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d'); const W = canvas.width, H = canvas.height;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#1a1c2c'; ctx.fillRect(0, 0, W, H);
    if (!series.length) { R.label(ctx, 'データなし', W / 2, H / 2, 12, '#c2c3c7'); return; }
    const maxT = series[series.length - 1].t, maxP = Math.max(1, ...series.map((p) => p.placed + p.aisle)), maxQ = Math.max(1, ...series.map((p) => Math.max(p.queue, p.wait)));
    const pl = 26, pb = 16;
    ctx.fillStyle = '#333c57'; for (let i = 0; i <= 4; i++) ctx.fillRect(pl, Math.round(4 + (H - pb - 4) * i / 4), W - pl - 4, 1);
    const line = (key, max, color) => {
      ctx.fillStyle = color;
      for (const p of series) { const x = pl + Math.round((W - pl - 6) * p.t / Math.max(1, maxT)); const y = Math.round(H - pb - (H - pb - 6) * p[key] / max); ctx.fillRect(x - 1, y - 1, 3, 3); }
    };
    line('placed', maxP, '#00e436'); line('aisle', maxP, '#ff004d'); line('queue', maxQ, '#ffa300'); line('wait', maxQ, '#29adff');
    ctx.font = `10px ${FONT}`; ctx.fillStyle = '#c2c3c7'; ctx.textAlign = 'left'; ctx.fillText(`${maxT}分`, W - 34, H - 4); ctx.fillText('0', pl - 10, H - 4);
  },
};
