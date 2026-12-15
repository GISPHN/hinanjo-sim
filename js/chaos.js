'use strict';
/*
 * chaos.js — 運営シミュレーション「避難者が先に到着」モード
 * 体育館の寸法・出入口・固定物だけが決まっていて、避難者は思い思いの場所を陣取っている。
 * 管理者は一人ずつ声をかけて移動や詰めてもらうことをお願いし、場所を確保しながら整理していく。
 * 「区画割りを終了」すると、属性に応じた最適な区画割り（Planner の結果）との相違を採点する。
 */

const Chaos = {
  tool: 'select', selected: null, rot: false, CELL: 0.5,
  GROUP: { care: 3, wheel: 3, power: 3, infant: 4, pet: 6 },
  GROUP_NAME: { 1: '通路', 2: '機能スペース', 3: '要配慮者エリア', 4: '乳幼児エリア', 5: '一般エリア', 6: 'ペットエリア' },
  BLANKET: ['#2f6fd0', '#8a8f9c', '#c9a46a', '#5b7f3a', '#9b5de5'],
  REFUSE: ['「せっかく確保した場所なので動きたくない」', '「家族がそろうまで待ってほしい」', '「腰が痛くて、今は動けない」', '「なぜうちだけ移動なのか」', '「荷物が多くて大変なんです」', '「ここは子どもが落ち着いているので…」'],
  ACCEPT: ['「わかりました」と移動してくれました', '事情を説明すると納得してくれました', '「そのほうが助かります」と快く移動しました'],
  ACCEPT_SAY: ['わかりました', 'そういう事情なら…', 'そのほうが助かります', 'いいですよ、移ります'],
  SHRINK_SAY: ['少し詰めますね', 'はい、寄せます', 'お互いさまですね'],

  groupOf(t) { return this.GROUP[t] || 5; },
  POWER_REFUSE: ['「この機械は電源がないと止まってしまうんです」', '「夜に呼吸器を使うので、コンセントの近くでないと困ります」', '「酸素の機械の電源を抜けません」'],
  CHARGE_REFUSE: ['「スマホの充電が切れそうで、ここを離れたくない」', '「家族と連絡を取りたいので充電させてほしい」', '「やっとコンセントの近くを取れたのに」'],
  refuseLine(hh, leavingOutlet, rnd) {
    if (leavingOutlet && HH_TYPES[hh.t].power) return this.POWER_REFUSE[Math.floor(rnd() * this.POWER_REFUSE.length)];
    if (leavingOutlet && hh.charger) return this.CHARGE_REFUSE[Math.floor(rnd() * this.CHARGE_REFUSE.length)];
    if (hh.t === 'pet') return '「この子が落ち着かないので、ここにいさせてほしい」';
    return this.REFUSE[Math.floor(rnd() * this.REFUSE.length)];
  },
  nearOutlet(sim, r) { return (sim.outlets || []).some((q) => rectDist(r, q) <= OUTLET_NEAR); },

  /* ---------------- 生成 ---------------- */
  create(state) {
    const o = state.simOpt, V = state.venue, rnd = U.rng(o.seed | 0 || 1);
    const me = mainEntrance(state);
    if (!me) return { error: '出入口がありません。①平面図で出入口を置いてください。' };
    const ep = entrancePoint(me, V), inw = entranceInward(me);
    const obstacles = state.items.filter((i) => itemKind(i) === 'obstacle').map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h }));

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
      const coopBase = (o.coop ?? 65) / 100 + (rnd() - 0.5) * 0.5 + (isCareT(t) ? 0.1 : 0) + (t === 'pet' ? -0.1 : 0);
      hhs.push({ id: 'h' + hhs.length, t, persons: p, arrive: Math.floor(arrive), state: 'future', pos: { ...ep }, target: null, spot: null,
        charger: !isCareT(t) && t !== 'pet' && rnd() < 0.18, // スマホを充電したい人：コンセントの近くを取りたがる
        coop: U.clamp(coopBase, 0.1, 0.95), asked: 0, accepted: 0, cooldown: 0, busy: false, pending: null, color: this.BLANKET[hhs.length % this.BLANKET.length], selfSettled: false });
      persons += p;
    }
    hhs.sort((a, b) => a.arrive - b.arrive);

    // コンセント：①で置いていなければ（または指定があれば）ランダムに配置
    const useRandom = o.randomOutlets || !(state.outlets || []).length;
    const wallOutlets = useRandom ? randomOutlets(state, rnd) : state.outlets;
    const baseOutlets = outletPoints({ ...state, outlets: wallOutlets });
    // 理想の区画割り（属性構成に合わせて Planner で計算）
    const counts = {}; Object.keys(HH_TYPES).forEach((t) => { counts[t] = 0; }); hhs.forEach((h) => { counts[h.t]++; });
    const idealState = { ...state, outlets: wallOutlets, items: state.items.filter((i) => itemKind(i) === 'obstacle' && !i.gen), planOpt: { ...state.planOpt, counts, shrinkToFit: true } };
    const ideal = Planner.run(idealState);

    const sim = {
      outlets: baseOutlets, baseOutlets, outletsRandom: useRandom,
      kind: 'chaos', t: 0, o, rnd, V, ep, inw, me, obstacles, hhs, reserved: [], items: [],
      staff: Array.from({ length: Math.max(1, o.staff | 0) }, () => ({ task: null, until: 0 })),
      log: [], series: [], requests: 0, accepts: 0, refusals: 0, finished: false, totalPersons: persons,
      ideal: ideal.error ? null : { items: ideal.items.filter((i) => i.gen), perPerson: ideal.perPerson },
      haltUntil: -1, events: [], notified: false, lastEval: null,
    };
    this.buildGrid(sim);

    // 最初から中にいる世帯：思い思いに場所を取る
    const n = Math.round(hhs.length * ((o.preOccupy ?? 60) / 100));
    // 電源が必要な人・充電したい人は早く来てコンセントの近くを押さえがち
    const pool = [...hhs].sort(() => rnd() - 0.5).slice(0, n).sort((a, b) => (this.wantsPower(b) ? 1 : 0) - (this.wantsPower(a) ? 1 : 0));
    for (const hh of pool) {
      hh.arrive = 0; hh.arrivedAt = 0; hh.state = 'inside'; hh.selfSettled = true;
      this.settle(sim, hh); hh.pos = U.center(hh.spot);
    }
    this.log(sim, `管理者が到着すると、すでに ${pool.length} 世帯が思い思いの場所を陣取っていました。一人ずつ声をかけて整理しましょう。`, 'warn');
    this.log(sim, useRandom ? `コンセント（壁の白い🔌）は ${wallOutlets.length} か所。今回はランダムな位置です。コンセントの近くはスマホの充電をしたい人に早々に取られがちです。` : `コンセントは ${wallOutlets.length} か所（①で設定した位置）。`);
    if (o.events) sim.events = [{ t: 20 + Math.floor(rnd() * Math.max(20, o.duration - 40)), type: 'aftershock', done: false }, { t: 40 + Math.floor(rnd() * Math.max(20, o.duration - 40)), type: 'blackout', done: false }];
    sim.lights = []; sim.baseLights = []; sim.hasLight = false; sim.darkUntil = -1; sim.shakeUntil = 0;
    this.selected = null; this.tool = 'select'; this.rot = false;
    sim.lastEval = this.evaluate(sim);
    return sim;
  },

  log(sim, msg, kind = 'info') { sim.log.unshift({ t: sim.t, msg, kind }); if (sim.log.length > 200) sim.log.pop(); },
  label(hh) { return `${HH_TYPES[hh.t].name.replace(/（.*）/, '')}（${hh.persons}人）`; },
  idealA(sim) { return (sim.ideal && sim.ideal.perPerson) || STANDARDS.perPersonSphere; },

  /* ---------------- 理想区画のグリッド ---------------- */
  buildGrid(sim) {
    const c = this.CELL, cols = Math.ceil(sim.V.w / c), rows = Math.ceil(sim.V.h / c);
    const cat = new Uint8Array(cols * rows);
    const paint = (r, v) => this.eachCell(sim, r, (i) => { cat[i] = v; }, cols, rows);
    if (sim.ideal) {
      for (const it of sim.ideal.items) if (itemKind(it) === 'aisle') paint(it, 1);
      for (const it of sim.ideal.items) { const k = itemKind(it); if (k === 'zone' || (k === 'object' && it.type === 'wota')) paint(it, 2); }
      for (const it of sim.ideal.items) if (it.type === 'unit') paint(it, this.groupOf(it.props?.hh));
    }
    sim.grid = { cols, rows, cat };
    let aisle = 0, fac = 0; for (const v of cat) { if (v === 1) aisle++; if (v === 2) fac++; }
    sim.grid.aisleCells = aisle; sim.grid.facCells = fac;
    const careU = sim.ideal ? sim.ideal.items.filter((i) => i.type === 'unit' && this.groupOf(i.props?.hh) === 3) : [];
    sim.idealCareDist = careU.length ? U.sum(careU, (u) => U.manhattan(U.center(u), sim.ep)) / careU.length : 0;
  },
  eachCell(sim, r, fn, cols = sim.grid.cols, rows = sim.grid.rows) {
    const c = this.CELL;
    const c0 = Math.max(0, Math.floor(r.x / c)), c1 = Math.min(cols - 1, Math.ceil((r.x + r.w) / c) - 1);
    const r0 = Math.max(0, Math.floor(r.y / c)), r1 = Math.min(rows - 1, Math.ceil((r.y + r.h) / c) - 1);
    for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) {
      const cx = (x + 0.5) * c, cy = (y + 0.5) * c;
      if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) fn(y * cols + x);
    }
  },

  /* ---------------- 場所の判定・自分で陣取る ---------------- */
  free(sim, r, ignoreId, forSettle) {
    if (r.x < -1e-6 || r.y < -1e-6 || r.x + r.w > sim.V.w + 1e-6 || r.y + r.h > sim.V.h + 1e-6) return false;
    if (sim.obstacles.some((o) => U.overlap(r, o))) return false;
    if ((sim.items || []).some((it) => U.overlap(r, it))) return false; // 運営中に置いた備品
    for (const h of sim.hhs) {
      if (h.id === ignoreId) continue;
      if (h.spot && ['inside', 'walking'].includes(h.state) && U.overlap(r, h.spot)) return false;
      if (h.pending && U.overlap(r, h.pending)) return false;
    }
    if (forSettle) {
      if (sim.reserved.some((z) => U.overlap(r, z))) return false;
      // 入口の真ん前（1.5m）は避ける
      const e = { x: sim.ep.x - 1.2, y: sim.ep.y - 1.2, w: 2.4, h: 2.4 };
      if (U.overlap(r, e)) return false;
    }
    return true;
  },
  wantsPower(hh) { return HH_TYPES[hh.t].power || hh.charger; },
  settle(sim, hh) {
    const rnd = sim.rnd, V = sim.V;
    // コンセントの近くを狙う（医療機器の人・スマホを充電したい人）
    if (this.wantsPower(hh) && sim.outlets.length) {
      for (let k = 0; k < 160; k++) {
        const q = sim.outlets[Math.floor(rnd() * sim.outlets.length)];
        const area = Math.max(1.6, hh.persons * (1.6 + rnd() * 2)), w = Math.max(0.9, U.snap(Math.sqrt(area * (0.6 + rnd())))), h = Math.max(0.9, U.snap(area / w));
        const r = { x: U.snap(U.clamp(q.x - w / 2 + (rnd() - 0.5) * 2, 0, V.w - w)), y: U.snap(U.clamp(q.y - h / 2 + (rnd() - 0.5) * 2, 0, V.h - h)), w, h };
        if (this.nearOutlet(sim, r) && this.free(sim, r, hh.id, true)) { hh.spot = r; return true; }
      }
    }
    for (let k = 0; k < 400; k++) {
      let a = rnd() < 0.18 ? 4 + rnd() * 2.5 : 1.6 + rnd() * 2.4; // ㎡/人（広く取りすぎる人もいる）
      if (k > 200) a = 1.3 + rnd() * 0.7;
      const area = Math.max(1.6, hh.persons * a), ratio = 0.6 + rnd() * 1.0;
      const w = Math.max(0.9, U.snap(Math.sqrt(area * ratio))), h = Math.max(0.9, U.snap(area / w));
      if (w > V.w || h > V.h) continue;
      let x, y;
      if (rnd() < 0.45) { // 壁際を好む
        const side = Math.floor(rnd() * 4);
        if (side === 0) { x = rnd() * (V.w - w); y = 0; } else if (side === 1) { x = rnd() * (V.w - w); y = V.h - h; }
        else if (side === 2) { x = 0; y = rnd() * (V.h - h); } else { x = V.w - w; y = rnd() * (V.h - h); }
      } else { x = rnd() * (V.w - w); y = rnd() * (V.h - h); }
      const r = { x: U.snap(x), y: U.snap(y), w, h };
      if (this.free(sim, r, hh.id, true)) { hh.spot = r; return true; }
    }
    // どうしても空きがなければ重なってでも座り込む
    const w = 1.2, h = Math.max(1.2, hh.persons * 0.8);
    hh.spot = { x: U.snap(rnd() * (V.w - w)), y: U.snap(rnd() * (V.h - h)), w, h };
    return false;
  },

  /* ---------------- 時間を進める ---------------- */
  stepMinute(sim) {
    if (sim.finished) return;
    const o = sim.o; sim.t += 1; const t = sim.t;
    for (const hh of sim.hhs) if (hh.state === 'future' && hh.arrive <= t) {
      hh.arrivedAt = t;
      if (o.holdAtEntrance || sim.receptionOpen) { hh.state = 'waiting'; hh.waitSince = t; }
      else { this.settle(sim, hh); hh.selfSettled = true; hh.state = 'walking'; hh.target = U.center(hh.spot); }
    }
    // 待ちきれずに自分で場所を取る。受付が開設されていれば我慢してくれる人が多い（待てる時間が長く、あきらめる確率も低い）
    for (const hh of sim.hhs) if (hh.state === 'waiting' && !hh.busy && (sim.receptionOpen ? (t - hh.waitSince >= o.maxWait * 1.5 && sim.rnd() < 0.04) : t - hh.waitSince >= o.maxWait)) {
      this.settle(sim, hh); hh.selfSettled = true; hh.state = 'walking'; hh.target = U.center(hh.spot);
      this.log(sim, `${this.label(hh)} が待ちきれず、自分で場所を確保しました。`, 'warn');
      R.say(hh, 'もう待てない！自分で探します', 4200); hh.say.kind = 'ng';
    }
    for (const ev of sim.events) if (!ev.done && ev.t <= t) {
      ev.done = true;
      if (ev.type === 'aftershock') { sim.haltUntil = t + 10; Sim.quake(sim); for (const s of sim.staff) if (s.task) s.until += 10; this.log(sim, '余震発生！ 安全確認のため声かけを10分間中断します。', 'bad'); }
      if (ev.type === 'blackout') { sim.darkUntil = t + 30; this.log(sim, sim.hasLight ? '停電発生！ 投光器で照明を確保しています（30分）。' : '停電発生！ 暗くて声かけや移動に時間がかかります（30分）。投光器を置けば周りが明るくなります。', 'bad'); }
    }
    SimItems.tick(sim);
    for (const st of sim.staff) if (st.task && st.task.kind !== 'item' && st.until <= t) { const task = st.task; st.task = null; this.resolve(sim, task); }
    for (const hh of sim.hhs) if (hh.state === 'walking' && hh.target && Math.hypot(hh.pos.x - hh.target.x, hh.pos.y - hh.target.y) < 0.2) hh.state = 'inside';
    if (t % 5 === 0) {
      const ev = this.evaluate(sim); sim.lastEval = ev;
      sim.series.push({ t, placed: ev.insidePersons, aisle: ev.aislePersons, queue: sim.hhs.filter((h) => h.state === 'waiting').length, wait: 0, order: ev.matchPct });
    }
    const lastArr = Math.max(...sim.hhs.map((h) => h.arrive));
    if (!sim.notified && t > lastArr && !sim.hhs.some((h) => h.state === 'future')) {
      sim.notified = true; this.log(sim, '全員が到着しました。区画の整理ができたら「区画割りを終了して採点」を押しましょう。', 'good');
      if (typeof UI !== 'undefined') UI.toast('全員が到着しました。整理できたら「区画割りを終了して採点」', 3500);
    }
    if (t >= Math.max(o.duration, lastArr) + 480) this.finish(sim);
  },

  moveAgents(sim, gm) {
    let waitIdx = 0;
    for (const hh of sim.hhs) {
      if (hh.state === 'waiting') hh.target = outsideQueueSpot(sim.V, sim.me, waitIdx++, 0); // 入口の外、壁に沿って横に並ぶ
      if (!hh.target) continue;
      const sp = (isCareT(hh.t) ? 18 : 40) * gm;
      const dx = hh.target.x - hh.pos.x, dy = hh.target.y - hh.pos.y, d = Math.hypot(dx, dy);
      if (d <= sp || d < 0.01) hh.pos = { ...hh.target }; else { hh.pos.x += (dx / d) * sp; hh.pos.y += (dy / d) * sp; }
    }
  },

  /* ---------------- 声かけ ---------------- */
  destRect(sim, hh, m) {
    // 理想の区画を表示中は、点線の区画の上をクリックするとその区画の大きさで案内する
    if (sim.o.ghost && sim.ideal) {
      const u = sim.ideal.items.find((i) => i.type === 'unit' && U.inside(m, i));
      if (u) return { x: u.x, y: u.y, w: u.w, h: u.h };
    }
    let w, h;
    if (hh.spot && hh.state !== 'waiting') { w = hh.spot.w; h = hh.spot.h; }
    else { const area = hh.persons * this.idealA(sim); w = U.snap(Math.max(1.0, Math.sqrt(area * 1.2))); h = U.snap(Math.max(1.0, area / w)); }
    if (this.rot) [w, h] = [h, w];
    return { x: U.snap(U.clamp(m.x - w / 2, 0, sim.V.w - w)), y: U.snap(U.clamp(m.y - h / 2, 0, sim.V.h - h)), w, h };
  },
  request(sim, hh, kind, dest) {
    const t = sim.t;
    if (sim.finished) return;
    if (t < sim.haltUntil) { UI.toast('余震のため声かけを中断しています'); return; }
    if (hh.busy) { UI.toast('いま声をかけています'); return; }
    if (hh.state === 'walking') { UI.toast('移動中です。着いてから声をかけましょう'); return; }
    if (hh.cooldown > t) { UI.toast(`少し時間をおいてから声をかけましょう（あと${hh.cooldown - t}分）`); return; }
    const st = sim.staff.find((s) => !s.task);
    if (!st) { UI.toast('手の空いているスタッフがいません。スタッフを増やすか、少し待ちましょう'); return; }
    if (!this.free(sim, dest, hh.id, false)) { UI.toast('そこには他の人や固定物があります。先に場所を空けてもらいましょう'); return; }
    const far = hh.spot ? U.manhattan(U.center(hh.spot), U.center(dest)) : 0;
    st.task = { hh, kind, dest }; st.until = t + (hh.state === 'waiting' ? 2 : kind === 'shrink' ? 3 : 5) + Math.ceil(far / 40) + (Sim.isDark(sim) && !sim.hasLight ? 2 : 0);
    hh.busy = true; hh.pending = dest; sim.requests++;
    this.log(sim, `スタッフが ${this.label(hh)} に${kind === 'shrink' ? '少し詰めてもらうよう' : hh.state === 'waiting' ? '場所を案内' : '移動をお願い'}しています…`);
  },
  resolve(sim, task) {
    const hh = task.hh, dest = task.dest; hh.busy = false; hh.pending = null;
    if (!this.free(sim, dest, hh.id, false)) { this.log(sim, `${this.label(hh)} の移動先が先に埋まってしまいました。`, 'warn'); return; }
    let p;
    if (hh.state === 'waiting') p = 0.97;
    else {
      p = hh.coop - 0.12 * hh.asked;
      const curPP = (hh.spot.w * hh.spot.h) / hh.persons, newPP = (dest.w * dest.h) / hh.persons;
      if (task.kind === 'shrink') p += 0.1;
      else if (newPP < curPP * 0.8) p -= 0.2; else if (newPP >= curPP) p += 0.1;
      if (isCareT(hh.t) && U.manhattan(U.center(dest), sim.ep) < U.manhattan(U.center(hh.spot), sim.ep)) p += 0.15;
      const nCur = this.nearOutlet(sim, hh.spot), nDest = this.nearOutlet(sim, dest);
      if (nCur && !nDest) p -= HH_TYPES[hh.t].power ? 0.6 : hh.charger ? 0.3 : 0;
      if (HH_TYPES[hh.t].power && nDest && !nCur) p += 0.3;
      if (HH_TYPES[hh.t].power && nCur && !nDest) p = Math.min(p, 0.15); // 医療機器の電源は手放せない
    }
    if (hh.state === 'waiting' && HH_TYPES[hh.t].power && sim.outlets.length && !this.nearOutlet(sim, dest)) p = 0.35; // 電源のない場所には行きたがらない
    p = U.clamp(p, 0.05, 0.97);
    if (sim.rnd() < p) {
      const wasWaiting = hh.state === 'waiting';
      const k = Math.floor(sim.rnd() * 4);
      R.say(hh, HH_TYPES[hh.t].power && this.nearOutlet(sim, dest) ? '電源の近くなら安心です' : wasWaiting ? 'ありがとうございます' : task.kind === 'shrink' ? this.SHRINK_SAY[k % 3] : this.ACCEPT_SAY[k]);
      hh.spot = dest; hh.state = 'walking'; hh.target = U.center(dest); hh.accepted++; sim.accepts++;
      this.log(sim, wasWaiting ? `${this.label(hh)} を案内した場所に通しました。` : `${this.label(hh)}：${this.ACCEPT[Math.floor(sim.rnd() * this.ACCEPT.length)]}。`, 'good');
    } else {
      hh.asked++; hh.coop = Math.max(0.05, hh.coop - 0.05); hh.cooldown = sim.t + 8; sim.refusals++;
      const leaving = hh.state === 'waiting' ? HH_TYPES[hh.t].power && !this.nearOutlet(sim, dest) : this.nearOutlet(sim, hh.spot) && !this.nearOutlet(sim, dest);
      const msg = hh.state === 'waiting' && leaving ? '「そこには電源がありません。医療機器が使えないと困ります」' : this.refuseLine(hh, leaving, sim.rnd);
      this.log(sim, `${this.label(hh)} に断られました：${msg}`, 'warn');
      R.say(hh, msg, 5200); hh.say.kind = 'ng';
    }
  },
  shrink(sim, hh) {
    if (!hh.spot || hh.state !== 'inside') return;
    const target = hh.persons * this.idealA(sim), cur = hh.spot.w * hh.spot.h;
    if (cur <= target * 1.05) { UI.toast('この世帯はすでに適切な広さです'); return; }
    const k = Math.sqrt(target / cur);
    this.request(sim, hh, 'shrink', { x: hh.spot.x, y: hh.spot.y, w: Math.max(0.9, U.snap(hh.spot.w * k)), h: Math.max(0.9, U.snap(hh.spot.h * k)) });
  },
  addReserve(r) {
    const sim = App.sim; if (!sim || !r || r.w < 0.4 || r.h < 0.4) return;
    sim.reserved.push({ ...r, id: U.uid('z') });
    this.log(sim, `${U.f(r.w)}×${U.f(r.h)}m のエリアを確保しました（新しく来た人はここに入りません）。`);
  },

  /* ---------------- 操作 ---------------- */
  hitHH(sim, m) {
    const d = (h) => Math.hypot(h.pos.x - m.x, h.pos.y - m.y);
    const w = sim.hhs.filter((h) => h.state === 'waiting' && d(h) < 0.6).sort((a, b) => d(a) - d(b))[0];
    return w
      || [...sim.hhs].reverse().find((h) => h.spot && ['inside', 'walking'].includes(h.state) && U.inside(m, h.spot));
  },
  onClick(m) {
    const sim = App.sim; if (!sim || sim.finished) return;
    if (this.tool === 'unreserve') {
      const z = sim.reserved.find((q) => U.inside(m, q));
      if (z) { sim.reserved = sim.reserved.filter((q) => q !== z); this.log(sim, 'エリアの確保を解除しました。'); R.draw(); UI.updateSim(true); }
      return;
    }
    const hit = this.hitHH(sim, m);
    if (hit) { this.selected = hit.id === this.selected ? null : hit.id; this.rot = false; R.preview = null; R.draw(); UI.updateSim(true); return; }
    const hh = sim.hhs.find((h) => h.id === this.selected);
    if (!hh) { UI.toast('まず避難者（場所）をクリックして選びましょう'); return; }
    this.request(sim, hh, 'move', this.destRect(sim, hh, m)); R.preview = null; R.draw(); UI.updateSim(true);
  },
  onHover(m) {
    const sim = App.sim; if (!sim || sim.finished || this.tool !== 'select') { R.preview = null; return; }
    const hh = sim.hhs.find((h) => h.id === this.selected);
    R.preview = hh && !this.hitHH(sim, m) && m.x >= 0 && m.y >= 0 && m.x <= sim.V.w && m.y <= sim.V.h ? this.destRect(sim, hh, m) : null;
  },
  finish(sim) {
    if (sim.finished) return;
    sim.finished = true; Sim.running = false; this.selected = null; R.preview = null;
    sim.lastEval = this.evaluate(sim);
    this.log(sim, '区画割りを終了しました。理想の区画割りとの違いを採点します。', 'good');
    App.simResult = this.results(sim);
    if (typeof UI !== 'undefined') { UI.updateSim(true); R.draw(); }
  },

  /* ---------------- 評価（理想の区画割りとの相違） ---------------- */
  evaluate(sim) {
    const g = sim.grid, cat = g.cat, A = this.idealA(sim);
    const covered = new Uint8Array(cat.length);
    const placed = sim.hhs.filter((h) => h.spot && ['inside', 'walking'].includes(h.state));
    let matchW = 0, aislePersons = 0, fairOK = 0, careD = 0, careN = 0;
    for (const hh of placed) {
      let n = 0, m = 0, ai = 0; const grp = this.groupOf(hh.t);
      this.eachCell(sim, hh.spot, (i) => { n++; covered[i] = 1; if (cat[i] === grp) m++; if (cat[i] === 1) ai++; });
      hh.match = n ? m / n : 0; hh.aisleFrac = n ? ai / n : 0;
      matchW += hh.match * hh.persons;
      if (hh.aisleFrac > 0.3) aislePersons += hh.persons;
      const pp = (hh.spot.w * hh.spot.h) / hh.persons;
      if (pp >= A * 0.7 && pp <= A * 1.4) fairOK++;
      if (grp === 3) { careD += U.manhattan(U.center(hh.spot), sim.ep); careN++; }
    }
    sim.hhs.filter((h) => !placed.includes(h)).forEach((h) => { h.match = 0; });
    let aisleCov = 0, facCov = 0; for (let i = 0; i < cat.length; i++) if (covered[i]) { if (cat[i] === 1) aisleCov++; if (cat[i] === 2) facCov++; }
    let overlaps = 0;
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) if (U.overlapArea(placed[i].spot, placed[j].spot) > 0.1) overlaps++;
    const edge = (a, b) => Math.hypot(Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w)), Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h)));
    const pets = placed.filter((h) => h.t === 'pet'), sens = placed.filter((h) => [3, 4].includes(this.groupOf(h.t)));
    const petOK = pets.filter((p) => sens.every((s) => edge(p.spot, s.spot) >= 4)).length;
    const powH = placed.filter((h) => HH_TYPES[h.t].power), powOK = powH.filter((h) => this.nearOutlet(sim, h.spot)).length;
    const outletHog = placed.filter((h) => !HH_TYPES[h.t].power && this.nearOutlet(sim, h.spot)).length;
    const total = sim.totalPersons;
    const insidePersons = U.sum(placed, (h) => h.persons);
    return {
      insidePersons, aislePersons, overlaps,
      match: total ? matchW / total : 0, matchPct: total ? Math.round(100 * matchW / total) : 0,
      aisleFree: g.aisleCells ? 1 - aisleCov / g.aisleCells : 1,
      facFree: g.facCells ? 1 - facCov / g.facCells : 1,
      fair: sim.hhs.length ? fairOK / sim.hhs.length : 0,
      careDist: careN ? careD / careN : 0, careN,
      petShare: pets.length ? petOK / pets.length : 1, petN: pets.length,
      powShare: powH.length ? powOK / powH.length : 1, powN: powH.length, powOK, outletHog,
      unsettled: sim.hhs.filter((h) => !placed.includes(h)).length,
    };
  },

  results(sim) {
    const E = sim.lastEval || this.evaluate(sim);
    const careScore = E.careN === 0 ? 1 : sim.idealCareDist && E.careDist ? U.clamp(sim.idealCareDist / E.careDist, 0, 1) : 0.5;
    const sc = {
      match: { label: '理想の区画との一致', max: 20, v: 20 * E.match },
      power: { label: '電源が必要な人への配慮', max: 5, v: 5 * (E.powShare ?? 1) },
      aisle: { label: '通路の確保', max: 25, v: 25 * E.aisleFree },
      care: { label: '要配慮者の位置', max: 15, v: 15 * careScore },
      fair: { label: '面積の公平さ', max: 15, v: U.clamp(15 * E.fair - E.overlaps, 0, 15) },
      fac: { label: '機能スペースの確保', max: 10, v: 10 * E.facFree },
      pet: { label: 'ペットの分離', max: 10, v: 10 * E.petShare },
    };
    const total = U.clamp(Math.round(U.sum(Object.values(sc), (x) => x.v)), 0, 100);
    const grade = total >= 90 ? 'S' : total >= 80 ? 'A' : total >= 65 ? 'B' : total >= 50 ? 'C' : 'D';
    const tips = [];
    if (E.aisleFree < 0.85) tips.push('理想の通路の上にいる世帯が残っています。「エリア確保」で通路を先に押さえ、通路上の世帯から順に声をかけましょう。');
    if (E.match < 0.5) tips.push('属性ごとのエリア（要配慮者は入口の近く、ペットは奥など）が混ざっています。「理想の区画を薄く表示」をオンにして、それに合わせて移動をお願いしましょう。');
    if (careScore < 0.8) tips.push('要介護・車いすの世帯を入口の近くへ。本人にとっても利点があるので、承諾してもらいやすい傾向があります。');
    if (E.fair < 0.6) tips.push('広く取りすぎている世帯や、狭すぎる世帯があります。「詰めてもらう」で1人あたりの面積をそろえましょう。');
    if (E.facFree < 0.85) tips.push('受付・救護所・授乳室などを置きたい場所がふさがれています。早めにエリアを確保しましょう。');
    if (E.powN && E.powShare < 1) tips.push(`電源が必要な世帯（在宅酸素・人工呼吸器・CPAP等）のうち ${E.powN - E.powOK} 世帯がコンセントから離れています。コンセントの近くを充電目的で使っている人に譲ってもらうか、電源タップで延長しましょう。`);
    if (E.outletHog > 2 && E.powN && E.powShare < 1) tips.push('コンセントの近くをスマホの充電などで占有している世帯があります。「充電コーナー」を設けて共用にすると、場所の取り合いを防げます。');
    if (E.petN && E.petShare < 1) tips.push('ペット同伴の世帯が要配慮者や乳幼児の近くにいます。奥やペットスペースへの移動をお願いしましょう。');
    if (sim.refusals > sim.accepts) tips.push('断られることが多かったようです。同じ人に続けて頼むほど断られやすくなるので、時間をおくか、移動先の利点を伝えられる場所を選びましょう。');
    if (!sim.o.holdAtEntrance && sim.hhs.filter((h) => h.selfSettled && h.arrive > 0).length > 3) tips.push('あとから来た人も空いた場所に自分で入りました。早めに「受付」を設置してスタッフを専任にするか、「新しく来た人を入口で待ってもらう」を使うと、案内しながら受け入れられます。');
    if (E.unsettled) tips.push(`まだ場所が決まっていない世帯が ${E.unsettled} 世帯あります。`);
    return {
      kind: 'chaos', sc, total, grade, tips, series: sim.series, log: sim.log, minutes: sim.t,
      totalPersons: sim.totalPersons, households: sim.hhs.length,
      requests: sim.requests, accepts: sim.accepts, refusals: sim.refusals,
      matchPct: E.matchPct, aisleFreePct: Math.round(100 * E.aisleFree), overlaps: E.overlaps, unsettled: E.unsettled,
      preInside: sim.hhs.filter((h) => h.arrive === 0).length, idealPerPerson: this.idealA(sim),
      careN: E.careN, careDist: E.careDist, idealCareDist: sim.idealCareDist, powN: E.powN, powOK: E.powOK, outlets: sim.outlets.filter((o) => o.wall).length, outletsRandom: sim.outletsRandom,
    };
  },

  /* ---------------- 描画 ---------------- */
  drawOverlay(ctx, X, Y, S, s) {
    const sim = App.sim; if (!sim) return;
    const px = U.clamp(Math.floor(s / 10), 1, 4);
    // 理想の区画（薄く）
    if ((sim.o.ghost || sim.finished) && sim.ideal) {
      for (const it of sim.ideal.items) {
        const k = itemKind(it), x = X(it.x), y = Y(it.y), w = S(it.w), h = S(it.h);
        if (k === 'aisle') { ctx.fillStyle = 'rgba(41,173,255,0.18)'; ctx.fillRect(x, y, w, h); }
        else if (k === 'zone') { ctx.strokeStyle = R.alpha(CATALOG[it.type].color, 0.9); ctx.lineWidth = 2; ctx.setLineDash([3, 3]); ctx.strokeRect(x + 1, y + 1, w - 2, h - 2); ctx.setLineDash([]); R.label(ctx, CATALOG[it.type].name, x + w / 2, y + h / 2, 10, '#1a1c2c', false, w - 2); }
        else if (it.type === 'unit') { ctx.strokeStyle = R.alpha(HH_TYPES[it.props?.hh || 'single'].color, 0.85); ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.strokeRect(x + 1, y + 1, w - 2, h - 2); ctx.setLineDash([]); }
      }
    }
    // 確保エリア（トラテープ）
    for (const z of sim.reserved) {
      const x = X(z.x), y = Y(z.y), w = S(z.w), h = S(z.h);
      ctx.fillStyle = 'rgba(255,236,39,0.12)'; ctx.fillRect(x, y, w, h);
      for (let i = 0; i < w; i += 8) { ctx.fillStyle = (i / 8) % 2 ? '#1a1c2c' : '#ffec27'; ctx.fillRect(x + i, y, Math.min(8, w - i), 3); ctx.fillRect(x + i, y + h - 3, Math.min(8, w - i), 3); }
      for (let i = 0; i < h; i += 8) { ctx.fillStyle = (i / 8) % 2 ? '#1a1c2c' : '#ffec27'; ctx.fillRect(x, y + i, 3, Math.min(8, h - i)); ctx.fillRect(x + w - 3, y + i, 3, Math.min(8, h - i)); }
      if (h > 20 && w > 30) R.label(ctx, '確保', x + w / 2, y + 10, 10, '#1a1c2c', false, w);
    }
    // 陣取った場所
    for (const hh of sim.hhs) {
      if (!hh.spot || !['inside', 'walking'].includes(hh.state)) continue;
      const r = hh.spot, x = X(r.x), y = Y(r.y), w = S(r.w), h = S(r.h), T = HH_TYPES[hh.t];
      ctx.fillStyle = R.alpha(hh.color, 0.5); ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = T.color; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      if (sim.finished) {
        const m = hh.match ?? 0; ctx.strokeStyle = m >= 0.7 ? '#00e436' : m >= 0.4 ? '#ffec27' : '#ff004d'; ctx.lineWidth = 3; ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
      }
      if (hh.id === this.selected) { ctx.strokeStyle = '#ffec27'; ctx.lineWidth = 3; ctx.setLineDash([4, 3]); ctx.strokeRect(x - 2, y - 2, w + 4, h + 4); ctx.setLineDash([]); }
      if (hh.pending) { const d = hh.pending; ctx.strokeStyle = '#ffec27'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(X(d.x), Y(d.y), S(d.w), S(d.h)); ctx.beginPath(); ctx.moveTo(X(r.x + r.w / 2), Y(r.y + r.h / 2)); ctx.lineTo(X(d.x + d.w / 2), Y(d.y + d.h / 2)); ctx.stroke(); ctx.setLineDash([]); }
    }
    SimItems.draw(ctx, X, Y, S, s, sim);
    // 入口で待っている人の案内先（スタッフが案内している間は点線で確保し、薄い線でつなぐ）
    for (const hh of sim.hhs) {
      if (hh.state !== 'waiting' || !hh.pending) continue;
      const d = hh.pending, x = X(d.x), y = Y(d.y), w = S(d.w), h = S(d.h), col = HH_TYPES[hh.t].color;
      ctx.fillStyle = R.alpha(col, 0.18); ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#ffec27'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(255,236,39,0.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X(hh.pos.x), Y(hh.pos.y)); ctx.lineTo(x + w / 2, y + h / 2); ctx.stroke(); ctx.setLineDash([]);
      if (h > 14 && w > 30) R.label(ctx, '案内先', x + w / 2, y + h / 2, 10, '#1a1c2c', false, w - 2);
    }
    const pxB = px;
    // 人
    for (const hh of sim.hhs) {
      if (hh.state === 'future') continue;
      const T = HH_TYPES[hh.t], cx = X(hh.pos.x), cy = Y(hh.pos.y);
      if (hh.id === this.selected && hh.state === 'waiting') { ctx.fillStyle = '#ffec27'; ctx.fillRect(cx - 7 * px / 2 - 3, cy - 9 * px / 2 - 3, 7 * px + 6, 9 * px + 6); }
      if (hh.state === 'waiting') Sim.waitMark(ctx, cx, cy, px, sim.t - hh.waitSince);
      R.sprite(ctx, T.sprite, cx, cy, px, T.color);
      R.badge(ctx, hh.t, cx, cy, px);
      if (hh.charger) R.phone(ctx, cx, cy, px);
      if (hh.busy) R.label(ctx, '…', cx, cy - 7 * px, 13, '#ffec27', true);
      else if (hh.cooldown > sim.t) { ctx.fillStyle = '#ff004d'; ctx.fillRect(cx - 6 * px, cy - 6 * px, 2 * px, 4 * px); ctx.fillRect(cx - 6 * px, cy - px, 2 * px, px); }
    }
    R.bubbles(ctx, sim.hhs, X, Y, pxB);
    const hhmm = `${String(Math.floor(sim.t / 60)).padStart(2, '0')}:${String(sim.t % 60).padStart(2, '0')}`;
    ctx.fillStyle = 'rgba(26,28,44,0.85)'; ctx.fillRect(8, 8, 250, 26);
    R.label(ctx, `発災後 ${hhmm}  整理度 ${sim.lastEval ? sim.lastEval.matchPct : 0}%${sim.t < sim.haltUntil ? '  余震で中断中' : ''}`, 133, 21, 13, '#ffec27', false);
  },
};
