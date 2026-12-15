'use strict';
/*
 * simitems.js — 運営シミュレーション中に、管理者が備品やエリアを置く
 * 置いた物はスタッフが数分かけて設置し、完成すると効果が出る
 *  - 机：受付エリアの中に置くと受付の窓口が増える
 *  - 投光器：停電時に周りを照らす
 *  - 救護所・物資配布所：体調不良者・物資到着のイベントに対応できる
 *  - 受付・受付待機：受付の場所／待つ場所になる
 *  - 通路：区画に入れない人を通路で受け入れるときの場所
 *  避難者先着モードでは、置いた場所には誰も入らない（陣取りを防ぐ）
 */

const SimItems = {
  type: null, rot: false, removing: false, open: true,
  LIST: ['table_1845', 'table_1860', 'power_strip', 'toilet_booth', 'toilet_auto', 'led_light', 'pps_unit', 'tent_2m', 'bed_cardboard', 'shower_tent',
    'aisle', 'zone_reception', 'zone_waiting', 'zone_medical', 'zone_supply', 'zone_nursing', 'zone_toilet', 'zone_kids', 'zone_pet', 'zone_info'],
  EFFECT: {
    table_1845: '受付エリアの中に置くと窓口が増える', table_1860: '受付エリアの中に置くと窓口が増える',
    led_light: '停電のとき周りを照らす', power_strip: '床に電源ができる（壁のコンセントから5m以内）', zone_medical: '体調不良者に対応できる', zone_supply: '物資の配布ができる',
    zone_reception: '受付の場所になる（管理者先着：机で窓口が増える／避難者先着：スタッフ1人が専任になり、来た人が入口に並ぶ）', zone_waiting: '受付後に待つ場所になる', aisle: '通路を確保（陣取りを防ぐ）',
  },

  active() { return !!(this.type || this.removing); },
  clear() { this.type = null; this.removing = false; this.rot = false; if (typeof R !== 'undefined') R.preview = null; },
  pick(type) {
    this.removing = false; this.type = this.type === type ? null : type; this.rot = false;
    Sim.selectedHH = null; Chaos.selected = null; Chaos.tool = 'select';
  },
  setupMin(type) {
    const c = CATALOG[type];
    if (c.kind === 'aisle') return 1;
    if (c.kind === 'zone') return 5;
    if (c.outlineOnly || type === 'toilet_booth' || type === 'shower_tent') return 5;
    if (type === 'led_light') return 3;
    return 2;
  },
  rectAt(m) {
    const c = CATALOG[this.type], V = App.state.venue;
    let w = c.w, h = c.h; if (this.rot) [w, h] = [h, w];
    return { x: U.snap(U.clamp(m.x - w / 2, 0, V.w - w)), y: U.snap(U.clamp(m.y - h / 2, 0, V.h - h)), w, h };
  },

  /* 置けない理由（置けるなら null） */
  blocker(sim, r) {
    if (this.type === 'power_strip' && !(sim.outlets || []).some((q) => q.wall && rectDist(r, q) <= 5)) return '延長コードが届きません（壁のコンセントから5m以内）';
    const fixed = App.state.items.filter((i) => itemKind(i) === 'obstacle');
    if (fixed.some((o) => U.overlap(r, o))) return '固定物と重なっています';
    if (sim.items.some((it) => U.overlap(r, it))) return 'ほかの備品と重なっています';
    if (sim.kind === 'chaos') {
      if (sim.hhs.some((h) => (h.spot && ['inside', 'walking'].includes(h.state) && U.overlap(r, h.spot)) || (h.pending && U.overlap(r, h.pending)))) return 'そこには避難者がいます。先に移動をお願いしましょう';
    } else {
      if (this.type !== 'power_strip' && sim.units.some((u) => (u.occ || u.pending) && U.overlapArea(r, u.r) > 0.05)) return '使用中の区画と重なっています';
      const layout = App.state.items.filter((i) => ['object', 'zone'].includes(itemKind(i)));
      if (CATALOG[this.type].kind !== 'zone' && layout.some((i) => U.overlapArea(r, i) > 0.05 && !(i.type === 'zone_reception' && this.type.startsWith('table_')))) return 'ほかの備品と重なっています';
    }
    return null;
  },

  onHover(m) {
    const sim = App.sim;
    if (!sim || sim.finished || !this.type) { R.preview = this.removing ? null : R.preview; return; }
    const r = this.rectAt(m), why = this.blocker(sim, r);
    R.preview = { ...r, bad: !!why, text: why || `${CATALOG[this.type].name.replace(/（.*）/, '')}  ${U.f(r.w)}×${U.f(r.h)}m` };
  },

  onClick(m) {
    const sim = App.sim; if (!sim || sim.finished) return;
    if (this.removing) { this.remove(sim, m); return; }
    const r = this.rectAt(m), why = this.blocker(sim, r);
    if (why) { UI.toast(why); return; }
    if (sim.t < sim.haltUntil) { UI.toast('余震のため作業を中断しています'); return; }
    const mins = this.setupMin(this.type) + (Sim.isDark(sim) && !sim.hasLight ? 2 : 0);
    let st = null;
    if (sim.staff.length) {
      st = sim.staff.find((s) => !s.task);
      if (!st) { UI.toast('手の空いているスタッフがいません。少し待つか、スタッフを増やしましょう'); return; }
    }
    const it = { id: U.uid('s'), type: this.type, ...r, ready: false, readyAt: sim.t + mins };
    sim.items.push(it);
    if (st) { st.task = { kind: 'item', item: it }; st.until = it.readyAt; }
    if (sim.kind !== 'chaos') this.blockUnits(sim);
    const name = CATALOG[it.type].name.replace(/（.*）/, '');
    (sim.kind === 'chaos' ? Chaos : Sim).log(sim, `${st ? 'スタッフが' : '管理者が'}「${name}」を設置しています（約${mins}分）。`);
    UI.updateSim(); R.draw();
  },

  remove(sim, m) {
    const it = [...sim.items].reverse().find((q) => U.inside(m, q));
    if (!it) { UI.toast('撤去する備品をクリックしてください'); return; }
    sim.items = sim.items.filter((q) => q !== it);
    for (const s of sim.staff) if (s.task && s.task.item === it) s.task = null;
    if (sim.kind !== 'chaos') this.blockUnits(sim);
    this.apply(sim);
    (sim.kind === 'chaos' ? Chaos : Sim).log(sim, `「${CATALOG[it.type].name.replace(/（.*）/, '')}」を撤去しました。`);
    UI.updateSim(); R.draw();
  },

  /* 備品と重なった空き区画は使えなくする（管理者先着） */
  blockUnits(sim) {
    for (const u of sim.units) u.blocked = !u.occ && sim.items.some((it) => itemKind(it) !== 'aisle' && U.overlapArea(it, u.r) > 0.3);
  },

  tick(sim) {
    let changed = false;
    for (const it of sim.items) if (!it.ready && it.readyAt <= sim.t) {
      it.ready = true; changed = true;
      const name = CATALOG[it.type].name.replace(/（.*）/, '');
      (sim.kind === 'chaos' ? Chaos : Sim).log(sim, `「${name}」の設置が完了しました。${this.EFFECT[it.type] ? '（' + this.EFFECT[it.type] + '）' : ''}`, 'good');
    }
    for (const s of sim.staff) if (s.task && s.task.kind === 'item' && (s.task.item.ready || !sim.items.includes(s.task.item))) s.task = null;
    if (changed || (sim.kind === 'chaos' && sim.receptionWant)) this.apply(sim);
  },

  /* 設置済みの備品の効果を反映 */
  apply(sim) {
    const ready = sim.items.filter((i) => i.ready);
    const leds = ready.filter((i) => i.type === 'led_light').map((i) => U.center(i));
    sim.lights = [...(sim.baseLights || []), ...leds];
    sim.hasLight = sim.lights.length > 0;
    sim.outlets = [...(sim.baseOutlets || []), ...ready.filter((i) => i.type === 'power_strip').map((i) => ({ ...U.center(i), strip: true }))];
    if (sim.units) sim.units.forEach((u) => { u.near = sim.outlets.some((q) => rectDist(u.r, q) <= OUTLET_NEAR); });
    if (sim.kind === 'chaos') { this.reception(sim, ready.some((i) => i.type === 'zone_reception')); return; }
    const st = App.state.items;
    sim.hasMedical = st.some((i) => i.type === 'zone_medical') || ready.some((i) => i.type === 'zone_medical');
    sim.hasSupply = st.some((i) => i.type === 'zone_supply') || ready.some((i) => i.type === 'zone_supply');
    sim.reception = st.find((i) => i.type === 'zone_reception') || ready.find((i) => i.type === 'zone_reception') || null;
    sim.waitingZone = st.find((i) => i.type === 'zone_waiting') || ready.find((i) => i.type === 'zone_waiting') || null;
    sim.aisles = [...st.filter((i) => i.type === 'aisle' && i.label !== '入口動線'), ...ready.filter((i) => i.type === 'aisle')];
    if (sim.reception) {
      const n = [...st, ...ready].filter((i) => i.type.startsWith('table_') && U.overlapArea(i, sim.reception) > 0.1).length;
      while (sim.desks.length < n) { sim.desks.push({ busy: null, until: 0 }); Sim.log(sim, `受付の窓口が ${sim.desks.length} か所になりました。`, 'good'); }
    }
  },

  /* 避難者先着：受付を設置すると、スタッフ1人が受付専任になり、以後に来た人は全員入口の外に並ぶ */
  reception(sim, has) {
    const cur = sim.staff.find((s) => s.task && s.task.kind === 'reception');
    if (has && !cur) {
      const st = sim.staff.find((s) => !s.task);
      if (!st) { sim.receptionWant = true; return; } // 手が空いたら配置する
      st.task = { kind: 'reception' }; st.until = Infinity; sim.receptionOpen = true; sim.receptionWant = false;
      Chaos.log(sim, '受付を開設し、スタッフ1人を受付専任にしました。これからは来た人に入口の外で並んでもらいます（待ちきれずに自分で場所を取る人も減ります）。', 'good');
      if (!sim.staff.some((s) => !s.task)) Chaos.log(sim, '声かけに回れるスタッフがいません。スタッフを増やすと整理が進みます。', 'warn');
    } else if (!has && cur) {
      cur.task = null; sim.receptionOpen = false; sim.receptionWant = false;
      Chaos.log(sim, '受付を閉じました。来た人がまた自分で場所を取り始めます。', 'warn');
    } else if (!has) sim.receptionWant = false;
  },

  draw(ctx, X, Y, S, s, sim) {
    for (const it of sim.items) {
      R.drawItem(ctx, it, X, Y, S, s, { sim: true });
      if (!it.ready) {
        const x = X(it.x), y = Y(it.y), w = S(it.w), h = S(it.h);
        ctx.fillStyle = 'rgba(26,28,44,0.45)'; ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#ffec27'; for (let i = 0; i < w + h; i += 6) { const a = Math.min(i, w), b = Math.max(0, i - w); ctx.fillRect(x + a - 1, y + b, 2, 2); }
        R.label(ctx, `設置中 ${Math.max(0, it.readyAt - sim.t)}分`, x + w / 2, y + h / 2, 10, '#ffec27', true);
      }
    }
  },
};
