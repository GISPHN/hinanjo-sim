'use strict';
/* planner.js — 自動区画割り（最適化モード）と評価（スコア化） */

const PLAN_DEFAULTS = {
  counts: { care: 6, wheel: 3, power: 2, infant: 6, family: 12, couple: 15, single: 20, pet: 4 },
  perPerson: 3.5, minPerPerson: 2.0, shrinkToFit: true,
  depth: 2.0, maxUnitW: 4.0, wideFactor: 1.5,
  mainAisle: 2.0, subAisle: 1.2, wallAisle: 1.0, maxRun: 20,
  bedPolicy: 'priority', partition: true,
  bandDepth: 3.0, receptionDesks: 2,
  fac: { reception: true, medical: true, supply: true, nursing: true, changing: true, kids: false, isolation: true, petZone: true, toiletBooths: 2, showerIndoor: false },
  toiletsAvailable: 6, showersAvailable: 1, phase: 'long',
};

const Planner = {
  frame(side, W, H) {
    switch (side) {
      case 'top': { const f = (r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }); return { LW: W, LH: H, toWorld: f, toLocal: f }; }
      case 'bottom': { const f = (r) => ({ x: W - r.x - r.w, y: H - r.y - r.h, w: r.w, h: r.h }); return { LW: W, LH: H, toWorld: f, toLocal: f }; }
      case 'left': { const f = (r) => ({ x: r.y, y: r.x, w: r.h, h: r.w }); return { LW: H, LH: W, toWorld: f, toLocal: f }; }
      default: return { LW: H, LH: W, toWorld: (r) => ({ x: W - r.y - r.h, y: r.x, w: r.h, h: r.w }), toLocal: (r) => ({ x: r.y, y: W - r.x - r.w, w: r.h, h: r.w }) };
    }
  },

  /* 帯状の通路から固定物を除いた区間を返す */
  clip(r, fixed) {
    const horiz = r.w >= r.h;
    let segs = [[horiz ? r.x : r.y, horiz ? r.x + r.w : r.y + r.h]];
    for (const f of fixed) {
      if (!U.overlap(r, f)) continue;
      const a = horiz ? f.x : f.y, b = horiz ? f.x + f.w : f.y + f.h;
      segs = segs.flatMap(([s, e]) => (b <= s || a >= e ? [[s, e]] : [[s, a], [b, e]].filter(([p, q]) => q - p > 0.3)));
    }
    return segs.map(([s, e]) => (horiz ? { x: s, y: r.y, w: e - s, h: r.h } : { x: r.x, y: s, w: r.w, h: e - s }));
  },

  bedsFor(t, persons, policy) {
    if (policy === 'all') return persons;
    if (policy === 'priority') return isCareT(t) ? persons : 0;
    return 0;
  },

  run(state) {
    const V = state.venue;
    const small = V.w * V.h < 150; // 教室など小さい部屋は施設帯を作らず、通路も細めにする
    const o = small ? { ...state.planOpt, fac: {}, mainAisle: Math.max(1.0, state.planOpt.subAisle), wallAisle: 0 } : state.planOpt;
    const main = mainEntrance(state);
    if (!main) return { error: '出入口がありません。①平面図で出入口を1つ以上置いてください。' };
    const F = this.frame(main.side, V.w, V.h);
    const LW = F.LW, LH = F.LH;
    const ew = main.width;
    const ex = main.side === 'bottom' ? V.w - main.pos - ew : main.pos;
    const exc = ex + ew / 2;
    const keep = state.items.filter((it) => !it.gen);
    const fixed = keep.filter((it) => itemKind(it) !== 'aisle' && it.type !== 'power_strip').map((it) => F.toLocal(it));
    const outletsL = outletPoints(state).map((p) => F.toLocal({ x: p.x, y: p.y, w: 0, h: 0 })); // 電源が必要な世帯はコンセントの近くへ
    const out = [], warnings = [];
    if (small) warnings.push('小さい部屋のため、受付・救護所などの機能スペースはこの部屋に置かず、通路も細めにしました（体育館など別の場所に設けてください）。');
    const add = (type, r, extra = {}) => {
      const w = F.toWorld(r);
      const it = { id: U.uid('g'), type, x: +w.x.toFixed(3), y: +w.y.toFixed(3), w: +w.w.toFixed(3), h: +w.h.toFixed(3), gen: true, ...extra };
      out.push(it); return it;
    };
    const addAisle = (r, label) => { for (const seg of this.clip(r, fixed)) add('aisle', seg, { label }); };
    const hits = (r) => fixed.some((f) => U.overlap(r, f));

    // ---------- 1) 入口側の施設帯 ----------
    const f = o.fac;
    const facList = [];
    if (f.reception) facList.push({ type: 'zone_reception', w: Math.max(2.4, o.receptionDesks * 1.9 + 0.3), near: true, desks: o.receptionDesks });
    if (f.medical) facList.push({ type: 'zone_medical', w: 3, near: true });
    if (f.nursing) facList.push({ type: 'zone_nursing', w: 2, near: true });
    if (f.changing) { facList.push({ type: 'zone_change_f', w: 2, near: true }); facList.push({ type: 'zone_change_m', w: 2, near: true }); }
    if (f.toiletBooths > 0) facList.push({ type: 'zone_toilet', w: f.toiletBooths * 1.05 + 0.2, near: true, booths: f.toiletBooths });
    if (f.supply) facList.push({ type: 'zone_supply', w: 4, near: true, tables: 2 });
    if (f.kids) facList.push({ type: 'zone_kids', w: 3, near: false });
    if (f.showerIndoor) facList.push({ type: 'wota', w: 4, h: 2, near: false, obj: true });
    if (f.petZone && o.counts.pet > 0) facList.push({ type: 'zone_pet', w: 3, near: false });
    if (f.isolation) facList.push({ type: 'zone_isolation', w: 3, near: false });

    const Fb = facList.length ? o.bandDepth : 0;
    const cw = Math.max(ew, o.mainAisle);
    const cx0 = U.clamp(exc - cw / 2, 0, LW - cw), cx1 = cx0 + cw;
    if (Fb > 0) addAisle({ x: cx0, y: 0, w: cw, h: Fb }, '入口動線');
    const cur = { iL: cx0, iR: cx1, oL: 0, oR: LW };
    const tryAt = (x, fw, fh) => { const r = { x, y: 0, w: fw, h: fh }; return x >= cur.oL - 1e-9 && x + fw <= cur.oR + 1e-9 && x >= -1e-9 && x + fw <= LW + 1e-9 && !hits(r) ? r : null; };
    for (const fc of facList) {
      const fw = fc.w, fh = Math.min(fc.h || Fb, Fb);
      let r = null;
      const freeR = () => cur.oR - cur.iR, freeL = () => cur.iL - cur.oL;
      if (fc.near) {
        const order = fc.type === 'zone_reception' ? ['R', 'L'] : freeR() >= freeL() ? ['R', 'L'] : ['L', 'R'];
        for (const side of order) {
          if (side === 'R') { for (let k = 0, x = cur.iR; k < 6 && !r; k++, x += 0.5) { r = x + fw <= cur.oR ? tryAt(x, fw, fh) : null; if (r) cur.iR = x + fw; } }
          else { for (let k = 0, x = cur.iL - fw; k < 6 && !r; k++, x -= 0.5) { r = x >= cur.oL ? tryAt(x, fw, fh) : null; if (r) cur.iL = x; } }
          if (r) break;
        }
      } else {
        const order = (cur.oR - cur.iR) >= (cur.iL - cur.oL) ? ['R', 'L'] : ['L', 'R'];
        for (const side of order) {
          if (side === 'R') { for (let k = 0, x = cur.oR - fw; k < 6 && !r; k++, x -= 0.5) { r = x >= cur.iR ? tryAt(x, fw, fh) : null; if (r) cur.oR = x; } }
          else { for (let k = 0, x = cur.oL; k < 6 && !r; k++, x += 0.5) { r = x + fw <= cur.iL ? tryAt(x, fw, fh) : null; if (r) cur.oL = x + fw; } }
          if (r) break;
        }
      }
      if (!r) { warnings.push(`${CATALOG[fc.type].name} を入口側に置く場所が足りませんでした（手動で配置してください）`); continue; }
      add(fc.type, r);
      // 中の什器
      if (fc.desks) for (let i = 0; i < fc.desks; i++) add('table_1845', { x: r.x + 0.2 + i * 1.9, y: r.y + Math.max(0.3, fh * 0.35), w: 1.8, h: 0.45 });
      if (fc.tables) for (let i = 0; i < fc.tables; i++) add('table_1845', { x: r.x + 0.15 + i * 1.9, y: r.y + fh - 1.0, w: 1.8, h: 0.45 });
      if (fc.booths) for (let i = 0; i < fc.booths; i++) add('toilet_booth', { x: r.x + 0.1 + i * 1.05, y: r.y + 0.1, w: 1.0, h: 1.0 });
    }

    // ---------- 2) 通路網 ----------
    const D = o.depth;
    const y0 = Fb + o.mainAisle, y1 = LH - o.wallAisle, x0 = o.wallAisle, x1 = LW - o.wallAisle;
    if (y1 - y0 < D) return { error: '居住スペースを確保できる奥行がありません。通路幅や施設帯を小さくするか、施設を減らしてください。' };
    addAisle({ x: 0, y: Fb, w: LW, h: o.mainAisle }, 'メイン通路');
    if (o.wallAisle > 0) {
      addAisle({ x: 0, y: y0, w: o.wallAisle, h: LH - y0 }, '壁際通路');
      addAisle({ x: LW - o.wallAisle, y: y0, w: o.wallAisle, h: LH - y0 }, '壁際通路');
      addAisle({ x: x0, y: y1, w: x1 - x0, h: LH - y1 }, '壁際通路');
    }
    const ca0 = U.clamp(exc - o.mainAisle / 2, x0, x1 - o.mainAisle), ca1 = ca0 + o.mainAisle;
    addAisle({ x: ca0, y: y0, w: o.mainAisle, h: y1 - y0 }, '中央通路');
    const areas = [];
    if (ca0 - x0 >= 1.5) areas.push({ a: x0, b: ca0, dir: -1 });
    if (x1 - ca1 >= 1.5) areas.push({ a: ca1, b: x1, dir: 1 });

    const rows = [], subY = [];
    for (let y = y0; y + D <= y1 + 1e-9;) {
      const two = y + 2 * D <= y1 + 1e-9;
      rows.push({ y, lanes: two ? 2 : 1 });
      y += two ? 2 * D : D;
      if (y + o.subAisle + D <= y1 + 1e-9) { subY.push(y); y += o.subAisle; } else break;
    }
    const blocks = [];
    for (const ar of areas) {
      const len = ar.b - ar.a;
      const n = Math.max(1, Math.ceil((len + o.subAisle) / (o.maxRun + o.subAisle)));
      const run = (len - (n - 1) * o.subAisle) / n;
      for (let i = 0; i < n; i++) {
        const ra = ar.a + i * (run + o.subAisle), rb = ra + run;
        if (i > 0) addAisle({ x: ra - o.subAisle, y: y0, w: o.subAisle, h: y1 - y0 }, '区画間通路');
        for (const row of rows) blocks.push({ a: ra, b: rb, dir: ar.dir, y: row.y, lanes: row.lanes, cur: [ar.dir > 0 ? ra : rb, ar.dir > 0 ? ra : rb], end: [ar.dir > 0 ? rb : ra, ar.dir > 0 ? rb : ra] });
      }
      for (const sy of subY) addAisle({ x: ar.a, y: sy, w: len, h: o.subAisle }, '区画間通路');
    }

    // ---------- 3) 世帯の配置（優先度順・入口からの距離で貪欲法） ----------
    const hhs = [];
    for (const [t, n] of Object.entries(o.counts)) for (let i = 0; i < (n | 0); i++) hhs.push({ t, persons: HH_TYPES[t].persons });
    hhs.sort((a, b) => HH_TYPES[a.t].priority - HH_TYPES[b.t].priority);

    // fromEnd=false: 入口側から順に詰める / true: 反対端から余白を埋める
    const fitPos = (b, mode, w, fromEnd) => {
      const lanes = mode === 'top' ? [0] : mode === 'bot' ? [1] : [0, 1];
      const curMax = Math.max(...lanes.map((i) => b.cur[i])), curMin = Math.min(...lanes.map((i) => b.cur[i]));
      const endMax = Math.max(...lanes.map((i) => b.end[i])), endMin = Math.min(...lanes.map((i) => b.end[i]));
      const fwd = (b.dir > 0) !== !!fromEnd; // true なら x が増える向きに詰める
      let c = fromEnd ? (b.dir > 0 ? endMin : endMax) : (b.dir > 0 ? curMax : curMin);
      const lo = fromEnd ? (b.dir > 0 ? curMax : b.a) : (b.dir > 0 ? b.a : endMax);
      const hi = fromEnd ? (b.dir > 0 ? b.b : curMin) : (b.dir > 0 ? endMin : b.b);
      const y = b.y + (mode === 'bot' ? D : 0), h = mode === 'double' ? 2 * D : D;
      for (let k = 0; k < 20; k++) {
        const x = fwd ? c : c - w;
        if (x < lo - 1e-9 || x + w > hi + 1e-9) return null;
        const r = { x, y, w, h };
        const ob = fixed.find((q) => U.overlap(r, q));
        if (!ob) return { r, lanes, fromEnd, nc: fwd ? x + w : x };
        c = fwd ? ob.x + ob.w : ob.x;
      }
      return null;
    };
    const placeAll = (A) => {
      const bl = blocks.map((b) => ({ ...b, cur: [...b.cur], end: [...b.end] }));
      const placed = [], unplaced = [];
      for (const hh of hhs) {
        const T = HH_TYPES[hh.t];
        const area = hh.persons * A * (T.wide ? o.wideFactor : 1);
        const wSingle = U.ceil1(area / D), wDouble = U.ceil1(area / (2 * D));
        let best = null;
        for (const b of bl) {
          const modes = b.lanes === 2 ? (wSingle > o.maxUnitW ? ['double'] : ['top', 'bot']) : ['top'];
          for (const m of modes) for (const fe of [false, true]) {
            const p = fitPos(b, m, m === 'double' ? wDouble : wSingle, fe);
            if (!p) continue;
            const cc = U.center(p.r);
            const d = Math.abs(cc.x - exc) + cc.y;
            const sc = T.far ? -d : T.power && outletsL.length ? Math.min(...outletsL.map((q) => rectDist(p.r, q))) * 10 + d * 0.01 : d;
            if (!best || sc < best.sc) best = { sc, b, p };
          }
        }
        if (best) { for (const i of best.p.lanes) best.b[best.p.fromEnd ? 'end' : 'cur'][i] = best.p.nc; placed.push({ hh, r: best.p.r }); }
        else unplaced.push(hh);
      }
      return { placed, unplaced };
    };
    let A = o.perPerson, res = placeAll(A);
    if (o.shrinkToFit) while (res.unplaced.length && A - 0.25 >= o.minPerPerson - 1e-9) { A = +(A - 0.25).toFixed(2); res = placeAll(A); }
    for (const { hh, r } of res.placed) {
      add('unit', r, { props: { hh: hh.t, persons: hh.persons, beds: this.bedsFor(hh.t, hh.persons, o.bedPolicy), partition: !!o.partition } });
    }
    if (A < o.perPerson) warnings.push(`全員を収容するため、1人あたり面積を ${o.perPerson}㎡ → ${A}㎡ に縮小しました（スフィア基準 3.5㎡を下回る場合は要注意）`);
    if (res.unplaced.length) {
      const by = {}; res.unplaced.forEach((h) => { by[h.t] = (by[h.t] || 0) + 1; });
      warnings.push('収容できなかった世帯：' + Object.entries(by).map(([t, n]) => `${HH_TYPES[t].name}${n}`).join('、') + '。他の部屋・避難所の活用を検討してください。');
    }
    return { items: keep.concat(out), perPerson: A, unplaced: res.unplaced, warnings };
  },
};

/* ---------------- 評価 ---------------- */
const Evaluator = {
  evaluate(state) {
    const o = state.planOpt, V = state.venue, items = state.items;
    const units = items.filter((i) => i.type === 'unit');
    const aisles = items.filter((i) => i.type === 'aisle');
    const has = (t) => items.some((i) => i.type === t);
    const count = (t) => items.filter((i) => i.type === t).length;
    const persons = U.sum(units, (u) => u.props?.persons || 0);
    const demand = U.sum(Object.entries(o.counts), ([t, n]) => (n | 0) * HH_TYPES[t].persons);
    const demandHH = U.sum(Object.values(o.counts), (n) => n | 0);
    const livingArea = U.sum(units, (u) => u.w * u.h);
    const capacity = demand ? Math.min(1, persons / demand) : persons > 0 ? 1 : 0;
    const spherePersons = U.sum(units, (u) => { const p = u.props?.persons || 0; return p && (u.w * u.h) / p >= STANDARDS.perPersonSphere - 1e-6 ? p : 0; });
    const sphereShare = persons ? spherePersons / persons : 0;
    const avgPP = persons ? livingArea / persons : 0;

    const widths = aisles.map((a) => Math.min(a.w, a.h));
    const minAisle = widths.length ? Math.min(...widths) : 0;
    const recShare = widths.length ? widths.filter((w) => w >= STANDARDS.aisleRec - 1e-6).length / widths.length : 0;
    const blocked = [];
    for (const a of aisles) for (const b of items) {
      const k = itemKind(b);
      if (k === 'aisle' || k === 'obstacle' || b.id === a.id) continue;
      if (U.overlapArea(a, b) > 0.1) blocked.push({ aisle: a.id, by: b.id });
    }
    const solids = items.filter((i) => ['unit', 'obstacle'].includes(itemKind(i)) || (itemKind(i) === 'zone'));
    let overlaps = 0;
    for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) {
      const A = solids[i], B = solids[j];
      if (itemKind(A) === 'obstacle' && itemKind(B) === 'obstacle') continue;
      if (U.overlapArea(A, B) > 0.05) overlaps++;
    }

    const me = mainEntrance(state); const ep = me ? entrancePoint(me, V) : { x: 0, y: 0 };
    const dist = (u) => U.manhattan(U.center(u), ep);
    const avgAll = units.length ? U.sum(units, dist) / units.length : 0;
    const careU = units.filter((u) => isCareT(u.props?.hh));
    const avgCare = careU.length ? U.sum(careU, dist) / careU.length : 0;
    const careDemand = U.sum(CARE_TAGS, (t) => o.counts[t] | 0);
    const careRatio = avgAll ? avgCare / avgAll : 1;

    const toilets = (o.toiletsAvailable | 0) + count('toilet_booth') + count('toilet_auto');
    const perToilet = toilets ? persons / toilets : Infinity;
    const toiletStd = o.phase === 'short' ? STANDARDS.toiletShort : STANDARDS.toiletLong;
    const showers = (o.showersAvailable | 0) + count('wota') + count('shower_tent');
    const perShower = showers ? persons / showers : Infinity;
    const pps = items.filter((i) => CATALOG[i.type]?.outlineOnly);
    const privPersons = U.sum(units, (u) => (u.props?.partition || pps.some((p) => U.overlapArea(p, u) > 0.5 * u.w * u.h) ? u.props?.persons || 0 : 0));
    const privacy = persons ? privPersons / persons : 0;

    const powU = units.filter((u) => HH_TYPES[u.props?.hh]?.power), ols = outletPoints(state);
    const powOK = powU.filter((u) => ols.some((q) => rectDist(u, q) <= OUTLET_NEAR)).length;
    const sc = {};
    sc.capacity = { label: '収容', max: 20, v: 20 * capacity };
    sc.space = { label: '居住面積（スフィア）', max: 20, v: 20 * sphereShare };
    sc.aisle = { label: '通路・動線', max: 15, v: aisles.length ? U.clamp(15 * (0.5 * Math.min(1, minAisle / STANDARDS.aisleMin) + 0.5 * recShare) - 3 * blocked.length, 0, 15) : 0 };
    sc.care = { label: '要配慮者の配置', max: 15, v: (careDemand === 0 ? 15 : careU.length === 0 ? 0 : 15 * U.clamp((1.3 - careRatio) / 0.8, 0, 1) * (careU.length / careDemand)) * (powU.length ? 0.6 + 0.4 * powOK / powU.length : 1) };
    sc.facility = { label: '機能スペース', max: 10, v: (has('zone_reception') ? 3 : 0) + (has('zone_medical') ? 2 : 0) + (has('zone_supply') ? 2 : 0) + (has('zone_nursing') && (has('zone_change_f')) ? 3 : has('zone_nursing') || has('zone_change_f') ? 1.5 : 0) };
    sc.sanitation = { label: 'トイレ・入浴', max: 10, v: (perToilet <= toiletStd ? 6 : perToilet <= STANDARDS.toiletShort ? 3 : Number.isFinite(perToilet) ? 6 * STANDARDS.toiletLong / perToilet : 0) + (perShower <= STANDARDS.bathPer ? 4 : Number.isFinite(perShower) ? 4 * STANDARDS.bathPer / perShower : 0) };
    sc.privacy = { label: 'プライバシー', max: 10, v: 10 * privacy };
    let total = U.sum(Object.values(sc), (x) => x.v) - overlaps * 2;
    total = U.clamp(Math.round(total), 0, 100);

    const chk = [];
    const C = (ok, warn, label, detail) => chk.push({ status: ok ? 'ok' : warn ? 'warn' : 'ng', label, detail });
    C(capacity >= 0.999, capacity >= 0.9, '想定避難者の収容', `${persons}人 / 想定${demand}人（${demandHH}世帯）`);
    C(avgPP >= 3.5, avgPP >= 2.0, '1人あたり居住面積（スフィア基準 3.5㎡）', `平均 ${U.f(avgPP, 2)}㎡/人、基準を満たす人の割合 ${U.f(sphereShare * 100, 0)}%`);
    C(minAisle >= 1.2, minAisle >= 1.0, '通路幅（車いす：最低1.0m、推奨1.2m）', aisles.length ? `最小 ${U.f(minAisle, 2)}m` : '通路が設定されていません');
    C(blocked.length === 0, false, '通路上の障害物', blocked.length ? `${blocked.length}か所で通路がふさがれています` : 'なし');
    C(overlaps === 0, false, '区画・エリアの重なり', overlaps ? `${overlaps}か所` : 'なし');
    C(careDemand === 0 || (careU.length >= careDemand && careRatio <= 0.8), careU.length > 0, '要介護・車いす世帯を入口近くに配置', careDemand ? `平均距離 ${U.f(avgCare)}m（全体平均 ${U.f(avgAll)}m）` : '対象世帯なし');
    C(powU.length === 0 || powOK === powU.length, powOK > 0, '電源が必要な世帯（在宅酸素・CPAP等）をコンセントの近くに', powU.length ? (ols.length ? `${powOK} / ${powU.length} 世帯が約${OUTLET_NEAR}m以内` : 'コンセントが設定されていません（①で🔌を置いてください）') : '対象世帯なし');
    C(perToilet <= toiletStd, perToilet <= STANDARDS.toiletShort, `トイレ（${o.phase === 'short' ? '短期 50人/基' : '長期 20人/基'}、女性:男性=3:1）`, `${toilets}基 → ${Number.isFinite(perToilet) ? U.f(perToilet, 0) : '∞'}人/基`);
    C(perShower <= STANDARDS.bathPer, showers > 0, '入浴・シャワー（50人/か所）', `${showers}か所 → ${Number.isFinite(perShower) ? U.f(perShower, 0) : '∞'}人/か所`);
    C(has('zone_reception'), false, '受付', has('zone_reception') ? 'あり' : 'なし');
    C(has('zone_medical'), false, '救護スペース', has('zone_medical') ? 'あり' : 'なし');
    C(has('zone_nursing') && has('zone_change_f'), has('zone_nursing') || has('zone_change_f'), '授乳室・女性用更衣室', `授乳室${has('zone_nursing') ? '○' : '×'} 女性更衣${has('zone_change_f') ? '○' : '×'}`);
    C(privacy >= 0.99, privacy >= 0.5, 'パーティション・テントによるプライバシー', `${U.f(privacy * 100, 0)}%の人が区画で囲われている`);
    C((o.counts.pet | 0) === 0 || has('zone_pet'), false, 'ペット飼育スペース', (o.counts.pet | 0) ? (has('zone_pet') ? 'あり' : 'なし（屋外に別途確保が必要）') : '対象なし');
    C(has('zone_isolation'), true, '感染症対応スペース', has('zone_isolation') ? 'あり' : 'なし');

    const tips = [];
    if (capacity < 1) tips.push('収容しきれない世帯があります。教室など別の部屋の開放、通路幅・施設帯の見直しを検討しましょう。');
    if (avgPP < 3.5) tips.push('1人あたり面積がスフィア基準を下回っています。長期化する場合は二次避難所や別室の活用を計画しましょう。');
    if (careDemand && careRatio > 0.8) tips.push('要介護・車いす世帯が入口やトイレから遠い位置にあります。入口近くへ移動しましょう。');
    if (powU.length && powOK < powU.length) tips.push('電源が必要な世帯がコンセントから離れています。壁のコンセント近くの区画に入れるか、電源タップで延長しましょう（容量に注意）。');
    if (blocked.length) tips.push('通路の上に物や区画があります。避難経路と車いす動線を確保してください。');
    if (perToilet > toiletStd) tips.push(`トイレが不足しています（あと約${Math.max(0, Math.ceil(persons / toiletStd) - toilets)}基）。携帯トイレ・仮設トイレ・トイレカーの手配を。`);
    if (perShower > STANDARDS.bathPer) tips.push(`入浴・シャワーが不足しています（あと約${Math.max(0, Math.ceil(persons / STANDARDS.bathPer) - showers)}か所）。`);
    if (privacy < 0.5) tips.push('パーティションやテントの設置を進め、着替え・授乳などのプライバシーを確保しましょう。');
    if (!has('zone_nursing') || !has('zone_change_f')) tips.push('女性・子どもへの配慮として、授乳室と女性用更衣室を入口から見えにくい位置に設けましょう。');

    // 資機材の数量
    const bedsInUnits = U.sum(units, (u) => u.props?.beds || 0);
    const equip = [
      ['段ボールベッド', bedsInUnits + count('bed_cardboard') + count('bed_mecaball'), '台'],
      ['紙の間仕切り PPS（2m×2m換算・区画の囲い用）', U.sum(units.filter((u) => u.props?.partition), (u) => Math.ceil((u.w * u.h) / 4)) + count('pps_unit'), 'ユニット'],
      ['間仕切りテント', count('tent_max') + count('tent_2m'), '張'],
      ['折りたたみ長机', count('table_1845') + count('table_1860'), '台'],
      ['簡易トイレ個室ブース', count('toilet_booth'), '基'],
      ['自動ラップ式トイレ', count('toilet_auto'), '台'],
      ['シャワー（屋内配置分）', count('wota') + count('shower_tent'), '台'],
      ['ブルーシート', items.filter((i) => CATALOG[i.type]?.sheet).length, '枚'],
      ['安眠セットのマット', count('mat_jrc'), '枚'],
      ['LED投光器', count('led_light'), '台'],
    ];

    const byType = {};
    for (const u of units) {
      const t = u.props?.hh || 'single';
      byType[t] = byType[t] || { hh: 0, persons: 0, area: 0, dist: 0 };
      byType[t].hh++; byType[t].persons += u.props?.persons || 0; byType[t].area += u.w * u.h; byType[t].dist += dist(u);
    }

    const grade = total >= 90 ? 'S' : total >= 80 ? 'A' : total >= 65 ? 'B' : total >= 50 ? 'C' : 'D';
    return { total, grade, sc, chk, tips, equip, byType, persons, demand, demandHH, livingArea, avgPP, minAisle, blocked, overlaps, toilets, showers, privacy, area: V.w * V.h };
  },
};
