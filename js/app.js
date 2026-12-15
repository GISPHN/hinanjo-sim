'use strict';
/* app.js — 画面（パネル）の組み立て、エディタ操作、モード切替 */

const UI = {
  left: null, right: null,

  init() {
    this.left = document.getElementById('left');
    this.right = document.getElementById('right');
    document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.mode)));
    document.getElementById('btnSave').onclick = () => this.download(`hinanjo-${App.state.venue.name}.json`, JSON.stringify(App.state, null, 2), 'application/json');
    document.getElementById('fileLoad').onchange = (e) => {
      const f = e.target.files[0]; if (!f) return;
      f.text().then((txt) => {
        const st = Store.migrate(JSON.parse(txt));
        if (!st) { this.toast('読み込めないファイルです'); return; }
        App.state = st; Sim.reset(); this.afterLayoutChange(); this.setMode(App.mode); this.toast('読み込みました');
      }).catch(() => this.toast('読み込めないファイルです'));
      e.target.value = '';
    };
    const rb = document.getElementById('btnReset');
    rb.onclick = () => {
      // confirm() が使えない環境（埋め込み表示など）でも動くよう、2回押しで確定
      if (!rb.dataset.armed) { rb.dataset.armed = '1'; rb.textContent = '⚠ もう一度で初期化'; setTimeout(() => { delete rb.dataset.armed; rb.textContent = '↺ 初期化'; }, 3000); return; }
      delete rb.dataset.armed; rb.textContent = '↺ 初期化';
      App.state = stateFromPreset(VENUE_PRESETS[0]); App.selectedId = null; Sim.reset(); this.afterLayoutChange(); this.setMode('setup');
    };
    document.getElementById('btnHelp').onclick = () => document.getElementById('help').classList.toggle('hidden');
    document.getElementById('btnCloseHelp').onclick = () => document.getElementById('help').classList.add('hidden');
  },

  setMode(m) {
    if (App.mode === 'sim' && m !== 'sim') Sim.pause();
    App.mode = m; App.tool = 'select'; App.placeType = null; R.preview = null; Tip.hide(); SimItems.clear();
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    document.body.dataset.mode = m;
    if (m === 'setup') this.renderSetup();
    if (m === 'plan') this.renderPlan();
    if (m === 'sim') this.renderSim();
    if (m === 'report') this.renderReport();
    R.fit(); R.draw();
  },

  toast(msg, ms = 2200) {
    const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(this._tt); this._tt = setTimeout(() => t.classList.remove('show'), ms);
  },
  status(msg) { document.getElementById('status').textContent = msg; },
  download(name, data, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  },

  bind(root, onChange) {
    root.querySelectorAll('[data-bind]').forEach((el) => {
      const path = el.dataset.bind, v = U.getPath(App.state, path);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
      const out = root.querySelector(`[data-out="${path}"]`); if (out) out.textContent = v;
      const handler = () => {
        let val = el.type === 'checkbox' ? el.checked : (el.type === 'number' || el.type === 'range') ? parseFloat(el.value) : el.value;
        if (typeof val === 'number' && !Number.isFinite(val)) return;
        if (el.min !== '' && typeof val === 'number') val = Math.max(parseFloat(el.min), val);
        U.setPath(App.state, path, val); if (out) out.textContent = val; Store.save(); if (onChange) onChange(path, val);
      };
      el.addEventListener(el.type === 'range' ? 'input' : 'change', handler);
    });
  },

  /* ---------- ① 平面図 ---------- */
  renderSetup() {
    const st = App.state, V = st.venue;
    const cats = {};
    for (const c of Object.values(CATALOG)) if (c.cat !== '特殊') (cats[c.cat] = cats[c.cat] || []).push(c);
    this.left.innerHTML = `
      <div class="step"><span class="num">1</span>施設をえらぶ</div>
      <select id="preset">${VENUE_PRESETS.map((p) => `<option value="${p.id}">${U.esc(p.name)}（${p.w}×${p.h}m）</option>`).join('')}<option value="custom">自分で寸法を入れる</option></select>
      <button id="applyPreset" class="btn wide">この施設にする</button>
      <div class="grid2">
        <label>名前<input data-bind="venue.name" type="text"></label>
        <span></span>
        <label>横幅 m<input data-bind="venue.w" type="number" min="4" max="120" step="0.5"></label>
        <label>奥行 m<input data-bind="venue.h" type="number" min="4" max="120" step="0.5"></label>
        <label title="体育館のまわりに、トイレ・ゴミ置き場・テントなどを置ける屋外スペースをとります">屋外スペース m<input data-bind="venue.outdoor" type="number" min="0" max="15" step="1"></label>
      </div>
      <div class="step"><span class="num">2</span>入口・固定物を置く</div>
      <div class="tools">
        <button data-tool="select" title="選択・移動">👆 えらぶ</button>
        <button data-tool="entrance" title="壁をクリックして出入口を追加">🚪 出入口</button>
        <button data-tool="draw:obstacle" title="ドラッグでステージや柱">🧱 固定物</button>
        <button data-tool="draw:aisle" title="ドラッグで通路">🟦 通路</button>
        <button data-tool="draw:unit" title="ドラッグで自由な大きさの居住区画（人数はあとで右の欄で指定）">🟩 区画（自由）</button>
        <button data-tool="outlet" title="壁の近くをクリックしてコンセントを追加（もう一度クリックで削除）">🔌 コンセント</button>
      </div>
      <div id="entList"></div>
      <div id="outletRow" class="row small"></div>
      <div class="step"><span class="num">3</span>居住区画を置く（スフィア基準）</div>
      <p class="hint">世帯を選んで床をクリック。広さは1人 ${U.f(App.state.planOpt.perPerson, 1)}㎡、要介護・車いす・医療機器は ×${U.f(App.state.planOpt.wideFactor, 1)}（②の設定と共通）。R で向きを変更。</p>
      <div class="palette units">${UNIT_PRESETS.map((pr, i) => { const d = unitPresetDims(pr, App.state.planOpt); return `<button class="pal" data-unit="${i}" title="${U.esc(HH_TYPES[pr.hh].desc || HH_TYPES[pr.hh].name)}"><canvas width="28" height="28" data-hhicon="${pr.hh}"></canvas><span>${pr.label}<small>${pr.persons}人・${U.f(d.w, 1)}×${U.f(d.h, 1)}m（${U.f(d.area / pr.persons, 1)}㎡/人）</small></span></button>`; }).join('')}</div>
      <div class="step"><span class="num">4</span>備品を置く（実寸）</div>
      <p class="hint">アイコンを選んで床をクリック。Rで回転、Deleteで削除。</p>
      ${Object.entries(cats).map(([cat, list]) => `
        <details ${cat === '寝具' || cat === 'エリア' ? 'open' : ''}><summary>${cat}</summary>
          <div class="palette">${list.map((c) => `<button class="pal" data-place="${c.id}" title="${U.esc(c.note || c.name)}"><canvas width="28" height="28" data-icon="${c.id}"></canvas><span>${U.esc(c.name)}<small>${U.f(c.w, 2)}×${U.f(c.h, 2)}m${c.unverified ? ' ※目安' : ''}</small></span></button>`).join('')}</div>
        </details>`).join('')}
      <p class="hint">準備ができたら <b>② 区画最適化</b> へ進みましょう。</p>`;
    const sel = this.left.querySelector('#preset');
    const cur = VENUE_PRESETS.find((p) => p.name === V.name); sel.value = cur ? cur.id : 'custom';
    this.left.querySelector('#applyPreset').onclick = () => {
      const id = sel.value;
      if (id === 'custom') { App.state.venue.name = 'カスタム施設'; App.state.items = App.state.items.filter((i) => !i.gen); }
      else { App.state = stateFromPreset(VENUE_PRESETS.find((p) => p.id === id), App.state); }
      App.selectedId = null; Sim.reset(); this.afterLayoutChange(); this.renderSetup(); R.fit(); R.draw();
    };
    this.bind(this.left, (path) => { if (path.startsWith('venue.w') || path.startsWith('venue.h') || path === 'venue.outdoor') { R.fit(); } R.draw(); });
    this.left.querySelectorAll('[data-tool]').forEach((b) => b.onclick = () => this.setTool(b.dataset.tool));
    this.left.querySelectorAll('[data-place]').forEach((b) => b.onclick = () => this.setTool('place', b.dataset.place));
    this.left.querySelectorAll('[data-unit]').forEach((b) => b.onclick = () => { App.unitPreset = UNIT_PRESETS[+b.dataset.unit]; this.setTool('place', 'unit'); });
    this.left.querySelectorAll('canvas[data-hhicon]').forEach((c) => { const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.fillStyle = '#1a1c2c'; ctx.fillRect(0, 0, 28, 28); const T = HH_TYPES[c.dataset.hhicon]; ctx.fillStyle = R.alpha(T.color, 0.35); ctx.fillRect(2, 2, 24, 24); R.sprite(ctx, T.sprite, 14, 15, 2, T.color); R.badge(ctx, c.dataset.hhicon, 14, 15, 2); });
    this.left.querySelectorAll('canvas[data-icon]').forEach((c) => this.icon(c, c.dataset.icon));
    this.renderEntrances(); this.renderOutlets(); this.syncTools(); this.renderProps();
  },

  renderOutlets() {
    const el = this.left.querySelector('#outletRow'); if (!el) return;
    const n = (App.state.outlets || []).length;
    el.innerHTML = `<span>🔌 コンセント <b>${n}</b> か所${n ? '' : '（未設定：避難者先着ではランダム配置）'}</span><button class="btn" id="olRand">ランダムに置く</button>${n ? '<button class="btn" id="olClr">全部消す</button>' : ''}`;
    el.querySelector('#olRand').onclick = () => { App.state.outlets = randomOutlets(App.state); this.commit(); this.renderOutlets(); this.renderProps(); };
    const c = el.querySelector('#olClr'); if (c) c.onclick = () => { App.state.outlets = []; this.commit(); this.renderOutlets(); this.renderProps(); };
  },

  icon(cv, id) {
    const c = CATALOG[id], ctx = cv.getContext('2d'); ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#1a1c2c'; ctx.fillRect(0, 0, 28, 28);
    const k = Math.min(22 / c.w, 22 / c.h); const w = Math.max(3, c.w * k), h = Math.max(3, c.h * k); const x = (28 - w) / 2, y = (28 - h) / 2;
    if (c.sprite === 'bed') R.bed(ctx, Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    else if (c.sprite) { ctx.fillStyle = R.alpha(c.color, 0.6); ctx.fillRect(x, y, w, h); R.sprite(ctx, c.sprite, 14, 14, 2); }
    else if (c.outlineOnly) { ctx.strokeStyle = c.color; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2); }
    else { ctx.fillStyle = c.sheet ? R.alpha(c.color, 0.8) : c.color; ctx.fillRect(x, y, w, h); }
  },

  renderEntrances() {
    const el = this.left.querySelector('#entList'); if (!el) return;
    const sides = { top: '上', bottom: '下', left: '左', right: '右' };
    el.innerHTML = App.state.entrances.length ? App.state.entrances.map((e) => `
      <div class="ent" data-id="${e.id}">
        <label class="radio"><input type="radio" name="mainEnt" ${e.main ? 'checked' : ''}> 正面</label>
        <span>${sides[e.side]}の壁</span>
        <label>位置<input type="number" step="0.1" min="0" value="${U.f(e.pos, 1)}" data-f="pos"></label>
        <label>幅<input type="number" step="0.1" min="0.6" value="${U.f(e.width, 1)}" data-f="width"></label>
        <button class="x" title="削除">✕</button>
      </div>`).join('') : '<p class="warn">出入口がありません。「🚪出入口」で壁をクリック。</p>';
    el.querySelectorAll('.ent').forEach((row) => {
      const e = App.state.entrances.find((q) => q.id === row.dataset.id);
      row.querySelector('input[type=radio]').onchange = () => { App.state.entrances.forEach((q) => { q.main = q.id === e.id; }); this.commit(); };
      row.querySelectorAll('input[data-f]').forEach((inp) => inp.onchange = () => { const v = parseFloat(inp.value); if (Number.isFinite(v)) { e[inp.dataset.f] = v; this.commit(); } });
      row.querySelector('.x').onclick = () => { App.state.entrances = App.state.entrances.filter((q) => q.id !== e.id); if (!App.state.entrances.some((q) => q.main) && App.state.entrances[0]) App.state.entrances[0].main = true; this.commit(); this.renderEntrances(); };
    });
  },

  setTool(tool, placeType) {
    App.tool = tool; App.placeType = placeType || null; R.preview = null; R.cordPreview = null; App.stripFrom = null; App.placeRot = false;
    if (placeType !== 'unit') App.unitPreset = null;
    this.syncTools();
    const msg = { select: 'えらぶ：ドラッグで移動、右下の□でサイズ変更', entrance: '壁の近くをクリックして出入口を追加', outlet: '壁の近くをクリックしてコンセントを追加（既存のコンセントをクリックすると削除）', place: `${CATALOG[placeType]?.name || ''}：床をクリックして配置（Escで終了）` };
    this.status(tool.startsWith('draw:') ? 'ドラッグして範囲を描きます（Escで終了）' : placeType === 'power_strip' ? `電源タップ：まず壁のコンセント🔌をクリックし、コードの届く範囲（${CORD_LEN}m）で置き場所をクリック` : placeType === 'unit' && App.unitPreset ? `${App.unitPreset.label}（${App.unitPreset.persons}人）の区画：床をクリックして配置（R で向き、Escで終了）` : msg[tool] || '');
  },
  syncTools() {
    this.left.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === App.tool));
    this.left.querySelectorAll('[data-place]').forEach((b) => b.classList.toggle('active', App.tool === 'place' && b.dataset.place === App.placeType));
    this.left.querySelectorAll('[data-unit]').forEach((b) => b.classList.toggle('active', App.tool === 'place' && App.placeType === 'unit' && App.unitPreset === UNIT_PRESETS[+b.dataset.unit]));
  },
  /* 配置中の物の寸法（区画プリセット・回転を反映） */
  placeDims() {
    const c = CATALOG[App.placeType];
    let w = c.w, h = c.h, props = null;
    if (App.placeType === 'unit' && App.unitPreset) {
      const pr = App.unitPreset, d = unitPresetDims(pr, App.state.planOpt);
      w = d.w; h = d.h;
      props = { hh: pr.hh, persons: pr.persons, beds: Planner.bedsFor(pr.hh, pr.persons, App.state.planOpt.bedPolicy), partition: !!App.state.planOpt.partition };
    }
    if (App.placeRot) [w, h] = [h, w];
    return { w, h, props };
  },

  renderProps() {
    const host = App.mode === 'plan' ? this.right.querySelector('#props') : this.right;
    if (!host) return;
    const it = App.state.items.find((i) => i.id === App.selectedId);
    if (App.mode === 'setup' && !it) {
      const V = App.state.venue;
      host.innerHTML = `<h3>施設の情報</h3>
        <div class="kv"><span>名前</span><b>${U.esc(V.name)}</b><span>面積</span><b>${U.f(V.w * V.h, 0)} ㎡</b><span>出入口</span><b>${App.state.entrances.length} か所</b><span>コンセント</span><b>${(App.state.outlets || []).length} か所</b><span>配置物</span><b>${App.state.items.length} 個</b></div>
        <p class="small">🔌 コンセントの位置を実際の施設に合わせて置いておくと、在宅酸素・CPAP などの医療機器を使う人や、スマホを充電したい人の場所取りも再現できます。</p>
        <h3>この面積の目安</h3>
        <p class="small">スフィア基準 3.5㎡/人で単純計算すると最大 <b>${Math.floor((V.w * V.h) / 3.5)}人</b>。通路・受付などを除くと実際はその 5〜6 割程度です。</p>
        <p class="hint">配置物をクリックすると、ここで寸法や出典を確認・修正できます。</p>`;
      return;
    }
    if (!it) { host.innerHTML = '<p class="hint">区画や備品をクリックすると、ここで詳細を編集できます。</p>'; return; }
    const c = CATALOG[it.type] || {};
    const p = it.props || {};
    host.innerHTML = `<h3>${U.esc(itemName(it))}</h3>
      <div class="grid2">
        <label>X m<input type="number" step="0.1" data-k="x" value="${U.f(it.x, 2)}"></label>
        <label>Y m<input type="number" step="0.1" data-k="y" value="${U.f(it.y, 2)}"></label>
        <label>幅 m<input type="number" step="0.05" min="0.1" data-k="w" value="${U.f(it.w, 2)}"></label>
        <label>奥行 m<input type="number" step="0.05" min="0.1" data-k="h" value="${U.f(it.h, 2)}"></label>
      </div>
      ${['zone', 'obstacle', 'aisle'].includes(c.kind) ? `<label>表示名<input type="text" data-k="label" value="${U.esc(it.label || '')}" placeholder="${U.esc(c.name)}"></label>` : ''}
      ${c.kind === 'unit' ? `
        <div class="grid2">
          <label>世帯タイプ<select data-p="hh">${Object.entries(HH_TYPES).map(([k, t]) => `<option value="${k}" ${p.hh === k ? 'selected' : ''}>${t.name}</option>`).join('')}</select></label>
          <label>人数<input type="number" min="1" max="12" data-p="persons" value="${p.persons || 1}"></label>
          <label>ベッド台数<input type="number" min="0" max="12" data-p="beds" value="${p.beds || 0}"></label>
          <label class="chk"><input type="checkbox" data-p="partition" ${p.partition ? 'checked' : ''}> 間仕切りあり</label>
        </div>
        <p class="small">面積 ${U.f(it.w * it.h, 2)}㎡ → <b class="${(it.w * it.h) / (p.persons || 1) >= 3.5 ? 'okc' : 'ngc'}">${U.f((it.w * it.h) / (p.persons || 1), 2)}㎡/人</b>（基準3.5㎡）</p>` : ''}
      <div class="row">
        <button class="btn" id="pRot">⟳ 回転</button><button class="btn" id="pDup">⧉ 複製</button><button class="btn danger" id="pDel">🗑 削除</button>
      </div>
      ${c.note ? `<p class="small">${U.esc(c.note)}</p>` : ''}
      ${c.unverified ? '<p class="warn small">※ 目安寸法です。実物を測って上書きしてください。</p>' : ''}
      ${c.src && SOURCES[c.src] ? `<p class="small">出典：<a href="${SOURCES[c.src].url}" target="_blank" rel="noopener">${U.esc(SOURCES[c.src].title)}</a></p>` : ''}`;
    host.querySelectorAll('[data-k]').forEach((inp) => inp.onchange = () => {
      const k = inp.dataset.k; if (k === 'label') it.label = inp.value; else { const v = parseFloat(inp.value); if (!Number.isFinite(v)) return; it[k] = k === 'w' || k === 'h' ? Math.max(0.1, v) : v; }
      this.commit();
    });
    host.querySelectorAll('[data-p]').forEach((inp) => inp.onchange = () => {
      it.props = it.props || {}; const k = inp.dataset.p;
      it.props[k] = inp.type === 'checkbox' ? inp.checked : inp.tagName === 'SELECT' ? inp.value : parseInt(inp.value, 10) || 0;
      if (k === 'hh') it.props.persons = HH_TYPES[inp.value].persons;
      this.commit(); this.renderProps();
    });
    host.querySelector('#pRot').onclick = () => { Editor.rotate(it); };
    host.querySelector('#pDup').onclick = () => { const n = U.clone(it); n.id = U.uid('i'); n.x += 0.5; n.y += 0.5; delete n.gen; App.state.items.push(n); App.selectedId = n.id; this.commit(); this.renderProps(); };
    host.querySelector('#pDel').onclick = () => Editor.removeSelected();
  },

  commit() {
    Store.save(); this.afterLayoutChange(); R.draw();
    if (App.mode === 'setup') this.renderEntrancesIfOpen();
  },
  renderEntrancesIfOpen() { /* 入力中のフォーカスを奪わないよう再描画しない */ },
  afterLayoutChange() {
    App.evalResult = Evaluator.evaluate(App.state);
    if (App.mode === 'plan') this.renderScore();
    if (App.sim && !Sim.running) { App.sim = null; App.simResult = null; }
  },

  /* ---------- ② 区画最適化 ---------- */
  renderPlan() {
    const o = App.state.planOpt;
    this.left.innerHTML = `
      <div class="step"><span class="num">1</span>避難してくる世帯の数</div>
      <table class="hhtable">${Object.entries(HH_TYPES).map(([k, t]) => `
        <tr><td><canvas width="22" height="24" data-hh="${k}"></canvas></td><td>${t.name}<small>${t.persons}人/世帯</small></td>
        <td><button class="mini" data-dec="${k}">−</button><input type="number" min="0" max="500" data-bind="planOpt.counts.${k}"><button class="mini" data-inc="${k}">＋</button></td></tr>`).join('')}
      </table>
      <p class="small" id="demandLine"></p>
      <div class="step"><span class="num">2</span>ルール</div>
      <label>1人あたりの居住面積 <b data-out="planOpt.perPerson"></b>㎡（スフィア基準 3.5）<input type="range" min="2" max="5" step="0.25" data-bind="planOpt.perPerson"></label>
      <label class="chk"><input type="checkbox" data-bind="planOpt.shrinkToFit"> 入りきらない時は面積を縮めて全員を受け入れる（最小 2.0㎡）</label>
      <label class="chk"><input type="checkbox" data-bind="planOpt.partition"> 区画を間仕切りで囲う</label>
      <label>段ボールベッド<select data-bind="planOpt.bedPolicy"><option value="priority">要介護・車いす世帯に優先配布</option><option value="all">全員分</option><option value="none">使わない</option></select></label>
      <details><summary>通路・区画のくわしい設定</summary>
        <div class="grid2">
          <label>メイン通路 m<input type="number" step="0.1" min="0.8" data-bind="planOpt.mainAisle"></label>
          <label>区画間通路 m<input type="number" step="0.1" min="0.6" data-bind="planOpt.subAisle"></label>
          <label>壁際通路 m<input type="number" step="0.1" min="0" data-bind="planOpt.wallAisle"></label>
          <label>区画の奥行 m<input type="number" step="0.1" min="1.5" data-bind="planOpt.depth"></label>
          <label>連続する区画の最大長 m<input type="number" step="1" min="4" data-bind="planOpt.maxRun"></label>
          <label>要配慮者の面積倍率<input type="number" step="0.1" min="1" data-bind="planOpt.wideFactor"></label>
          <label>入口側の施設帯 m<input type="number" step="0.5" min="2" data-bind="planOpt.bandDepth"></label>
          <label>受付机の数<input type="number" step="1" min="1" max="6" data-bind="planOpt.receptionDesks"></label>
        </div>
      </details>
      <div class="step"><span class="num">3</span>置く機能スペース</div>
      <div class="chips">
        ${[['reception', '受付'], ['medical', '救護所'], ['supply', '物資配布'], ['nursing', '授乳室'], ['changing', '更衣室(男女)'], ['kids', 'キッズ'], ['isolation', '感染症対応'], ['petZone', 'ペット'], ['showerIndoor', 'シャワー屋内']].map(([k, n]) => `<label class="chip"><input type="checkbox" data-bind="planOpt.fac.${k}"><span>${n}</span></label>`).join('')}
      </div>
      <div class="grid2">
        <label>屋内簡易トイレ（個室）<input type="number" min="0" max="10" data-bind="planOpt.fac.toiletBooths"></label>
        <label>既設・屋外トイレ 基<input type="number" min="0" data-bind="planOpt.toiletsAvailable"></label>
        <label>屋外シャワー等 か所<input type="number" min="0" data-bind="planOpt.showersAvailable"></label>
        <label>評価する時期<select data-bind="planOpt.phase"><option value="short">発災直後（短期）</option><option value="long">長期化</option></select></label>
      </div>
      <button id="runPlan" class="btn big">▶ 自動で区画割り</button>
      <div id="planMsg"></div>
      <p class="hint">自動配置のあと、区画をドラッグして手直しするとスコアがすぐ変わります。</p>`;
    this.left.querySelectorAll('canvas[data-hh]').forEach((c) => { const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; const T = HH_TYPES[c.dataset.hh]; R.sprite(ctx, T.sprite, 11, 12, 2, T.color); });
    const updDemand = () => { const p = U.sum(Object.entries(o.counts), ([t, n]) => (n | 0) * HH_TYPES[t].persons); const hh = U.sum(Object.values(o.counts), (n) => n | 0); this.left.querySelector('#demandLine').innerHTML = `合計 <b>${hh}世帯・${p}人</b>（必要な居住面積の目安 ${U.f(p * o.perPerson, 0)}㎡）`; };
    this.bind(this.left, () => { updDemand(); App.evalResult = Evaluator.evaluate(App.state); this.renderScore(); });
    this.left.querySelectorAll('[data-inc],[data-dec]').forEach((b) => b.onclick = () => {
      const k = b.dataset.inc || b.dataset.dec; o.counts[k] = Math.max(0, (o.counts[k] | 0) + (b.dataset.inc ? 1 : -1));
      this.left.querySelector(`[data-bind="planOpt.counts.${k}"]`).value = o.counts[k]; Store.save(); updDemand(); App.evalResult = Evaluator.evaluate(App.state); this.renderScore();
    });
    updDemand();
    this.left.querySelector('#runPlan').onclick = () => this.runPlan();
    this.right.innerHTML = '<div id="score"></div><div id="props"></div>';
    App.evalResult = Evaluator.evaluate(App.state);
    this.renderScore(); this.renderProps();
  },

  runPlan() {
    const res = Planner.run(App.state);
    const msg = this.left.querySelector('#planMsg');
    if (res.error) { msg.innerHTML = `<p class="warn">${U.esc(res.error)}</p>`; return; }
    App.state.items = res.items; App.planInfo = res; App.selectedId = null; Sim.reset();
    Store.save(); this.afterLayoutChange(); R.draw();
    msg.innerHTML = res.warnings.length ? res.warnings.map((w) => `<p class="warn small">⚠ ${U.esc(w)}</p>`).join('') : '<p class="okc small">✔ 全世帯を基準どおり配置できました</p>';
    this.toast(`区画割り完了！ スコア ${App.evalResult.total}点`);
  },

  scoreBlock(total, grade, sc) {
    return `<div class="scorebox"><div class="grade g${grade}">${grade}</div><div><div class="total">${total}<small>/100</small></div><div class="small">ランク ${grade}</div></div></div>
      <div class="bars">${Object.values(sc).map((x) => `<div class="bar"><span>${x.label}</span><i><b style="width:${(100 * x.v / x.max).toFixed(0)}%"></b></i><em>${U.f(x.v, 0)}/${x.max}</em></div>`).join('')}</div>`;
  },

  renderScore() {
    const host = this.right.querySelector('#score'); if (!host) return;
    const E = App.evalResult; if (!E) return;
    host.innerHTML = `<h3>区画計画スコア</h3>${this.scoreBlock(E.total, E.grade, E.sc)}
      <details open><summary>チェックリスト</summary><ul class="chk">${E.chk.map((c) => `<li class="${c.status}"><span>${c.status === 'ok' ? '✔' : c.status === 'warn' ? '▲' : '✖'}</span><div>${U.esc(c.label)}<small>${U.esc(c.detail)}</small></div></li>`).join('')}</ul></details>
      <details><summary>必要な資機材（概算）</summary><table class="eq">${E.equip.filter((e) => e[1] > 0).map((e) => `<tr><td>${U.esc(e[0])}</td><td>${e[1]} ${e[2]}</td></tr>`).join('') || '<tr><td>まだありません</td></tr>'}</table></details>
      ${E.tips.length ? `<details><summary>改善のヒント（${E.tips.length}）</summary><ul class="tips">${E.tips.map((t) => `<li>${U.esc(t)}</li>`).join('')}</ul></details>` : ''}`;
  },

  /* ---------- ③ シミュレーション ---------- */
  renderSim() {
    this.left.innerHTML = `
      <div class="step"><span class="num">1</span>シナリオ</div>
      <div class="scen">
        <label class="card"><input type="radio" name="scen" value="managerFirst"><b>管理者が先に到着</b><small>区画を設営しながら受け入れる</small></label>
        <label class="card"><input type="radio" name="scen" value="evacueesFirst"><b>避難者が先に到着</b><small>着いたら既に場所が陣取られている</small></label>
      </div>
      <div id="chaosOpts">
        <p class="small">②の区画割りは使いません。体育館の大きさ・出入口・固定物だけが決まった状態で、避難者がばらばらに場所を取っています。</p>
        <label>最初から中にいる人の割合 <b data-out="simOpt.preOccupy"></b>%<input type="range" min="0" max="100" step="5" data-bind="simOpt.preOccupy"></label>
        <label>話を聞いてくれやすい人の割合 <b data-out="simOpt.coop"></b>%<input type="range" min="10" max="95" step="5" data-bind="simOpt.coop"></label>
        <label class="chk"><input type="checkbox" data-bind="simOpt.randomOutlets"> コンセントの位置をランダムにする（①で置いていない場合は自動でランダム）</label>
        <label class="chk"><input type="checkbox" data-bind="simOpt.holdAtEntrance"> あとから来た人は入口で待ってもらう（自分で案内する）</label>
        <label>声かけスタッフ <b data-out="simOpt.staff"></b>人<input type="range" min="1" max="10" step="1" data-bind="simOpt.staff"></label>
      </div>
      <label id="setupRate">区画の設営スピード <b data-out="simOpt.setupPer10"></b>区画/10分<input type="range" min="2" max="40" step="1" data-bind="simOpt.setupPer10"></label>
      <div class="step"><span class="num">2</span>避難者の来かた</div>
      <label>避難者の総数 <b data-out="simOpt.total"></b>人<input type="range" min="20" max="600" step="10" data-bind="simOpt.total"></label>
      <div class="seg">${[['burst', '一気に'], ['waves', '波状に'], ['steady', 'じわじわ']].map(([v, n]) => `<label><input type="radio" name="pat" value="${v}"><span>${n}</span></label>`).join('')}</div>
      <div id="waveOpts" class="grid2">
        <label>波の回数<input type="number" min="1" max="10" data-bind="simOpt.waves"></label>
        <label>波の間隔 分<input type="number" min="5" max="240" step="5" data-bind="simOpt.waveInterval"></label>
      </div>
      <label id="durOpt">到着が続く時間 <b data-out="simOpt.duration"></b>分<input type="range" min="30" max="480" step="10" data-bind="simOpt.duration"></label>
      <details><summary>避難者の内訳（比率）</summary>
        ${Object.entries(HH_TYPES).map(([k, t]) => `<label class="ratio"><span>${t.name}</span><input type="range" min="0" max="60" step="1" data-bind="simOpt.ratio.${k}"><b data-out="simOpt.ratio.${k}"></b></label>`).join('')}
        <p class="small">世帯の出やすさの比率です（合計100でなくてもOK）。</p>
      </details>
      <details><summary>運営体制・ルール</summary>
        <div class="grid2">
          <label>受付机（受付エリアに机が無い時）<input type="number" min="1" max="8" data-bind="simOpt.desks"></label>
          <label>1世帯の受付時間 分<input type="number" min="1" max="15" data-bind="simOpt.serviceMin"></label>
          <label>声かけスタッフ 人<input type="number" min="0" max="10" data-bind="simOpt.staff"></label>
          <label>待ちの限界 分<input type="number" min="10" max="240" step="5" data-bind="simOpt.maxWait"></label>
          <label>乱数シード<input type="number" min="1" data-bind="simOpt.seed"></label>
        </div>
        <label>入りきらない時<select data-bind="simOpt.overflow"><option value="aisle">通路でも受け入れる</option><option value="redirect">他の避難所へ案内する</option></select></label>
        <label class="chk"><input type="checkbox" data-bind="simOpt.events"> 余震・体調不良などのイベントを起こす</label>
      </details>
      <label class="chk big" id="autoOpt"><input type="checkbox" data-bind="simOpt.autoAssign"> おまかせ割当（オフにすると自分で案内）</label>
      <div class="simctl">
        <button id="sStart" class="btn big">▶ スタート</button>
        <button id="sPause" class="btn">⏸</button>
        <button id="sStep" class="btn" title="5分すすめる">⏭5分</button>
        <button id="sReset" class="btn">↺</button>
      </div>
      <label>はやさ<select data-bind="simOpt.speed">
        <option value="0.0166667">実時間（ゲームの1分＝60秒）</option><option value="0.1">ゆっくり（1分＝10秒）</option><option value="0.25">1分＝4秒</option><option value="0.5">1分＝2秒</option>
        <option value="1">ふつう（1分＝1秒）</option><option value="2">2倍（1秒で2分）</option><option value="5">5倍（1秒で5分）</option><option value="10">10倍</option><option value="30">30倍</option>
      </select></label>`;
    const o = App.state.simOpt;
    const sync = () => {
      this.left.querySelectorAll('input[name=scen]').forEach((r) => { r.checked = r.value === o.scenario; r.closest('.card').classList.toggle('active', r.checked); });
      this.left.querySelectorAll('input[name=pat]').forEach((r) => { r.checked = r.value === o.pattern; });
      this.left.querySelector('#chaosOpts').style.display = o.scenario === 'evacueesFirst' ? '' : 'none';
      this.left.querySelector('#autoOpt').style.display = o.scenario === 'evacueesFirst' ? 'none' : '';
      this.left.querySelector('#setupRate').style.display = o.scenario === 'managerFirst' ? '' : 'none';
      this.left.querySelector('#waveOpts').style.display = o.pattern === 'waves' ? '' : 'none';
      this.left.querySelector('#durOpt').style.display = o.pattern === 'steady' ? '' : 'none';
    };
    this.left.querySelectorAll('input[name=scen]').forEach((r) => r.onchange = () => { o.scenario = r.value; Store.save(); sync(); Sim.reset(); R.draw(); });
    this.left.querySelectorAll('input[name=pat]').forEach((r) => r.onchange = () => { o.pattern = r.value; Store.save(); sync(); Sim.reset(); });
    this.bind(this.left, (path) => { if (!['simOpt.speed', 'simOpt.autoAssign'].includes(path)) { if (!Sim.running) Sim.reset(); } else this.updateSim(true); });
    sync();
    this.left.querySelector('#sStart').onclick = () => Sim.start();
    this.left.querySelector('#sPause').onclick = () => Sim.pause();
    this.left.querySelector('#sStep').onclick = () => Sim.stepOnce();
    this.left.querySelector('#sReset').onclick = () => Sim.reset();
    this.updateSim(true);
  },

  /* 運営中に備品を置くパレット（両シナリオ共通） */
  renderItemBox() {
    const host = this.right.querySelector('#itemBox'); if (!host) return;
    host.innerHTML = `<details class="itembox" ${SimItems.open ? 'open' : ''}><summary>🧰 備品・エリアを置く（運営中）</summary>
      <p class="hint">選んで床をクリックすると、スタッフが数分かけて設置します（通路はドラッグで一直線に引けます）。R で向きを変更、Esc でやめる。各スタッフの作業は平面図の上に表示されます。</p>
      <div class="palette palmini">${SimItems.LIST.map((id) => { const c = CATALOG[id]; return `<button class="pal" data-sp="${id}" title="${U.esc(SimItems.EFFECT[id] || c.note || c.name)}"><canvas width="28" height="28" data-icon="${id}"></canvas><span>${U.esc(c.name.replace(/（.*）/, ''))}<small>${U.f(c.w, 1)}×${U.f(c.h, 1)}m・${SimItems.setupMin(id)}分</small></span></button>`; }).join('')}</div>
      <div class="row"><button class="btn" id="spRot">⟳ 向き</button><button class="btn" id="spDel">🗑 撤去</button><button class="btn" id="spOff">✕ やめる</button></div></details>`;
    host.querySelector('details').addEventListener('toggle', (e) => { SimItems.open = e.target.open; });
    host.querySelectorAll('canvas[data-icon]').forEach((c) => this.icon(c, c.dataset.icon));
    host.querySelectorAll('[data-sp]').forEach((b) => b.onclick = () => { SimItems.pick(b.dataset.sp); this.syncItemBox(); this.updateSim(); R.draw(); });
    host.querySelector('#spRot').onclick = () => { SimItems.rot = !SimItems.rot; };
    host.querySelector('#spDel').onclick = () => { SimItems.type = null; SimItems.removing = !SimItems.removing; R.preview = null; this.syncItemBox(); R.draw(); };
    host.querySelector('#spOff').onclick = () => { SimItems.clear(); this.syncItemBox(); R.draw(); };
    this.syncItemBox();
  },
  syncItemBox() {
    const host = this.right.querySelector('#itemBox'); if (!host) return;
    host.querySelectorAll('[data-sp]').forEach((b) => b.classList.toggle('active', b.dataset.sp === SimItems.type));
    const d = host.querySelector('#spDel'); if (d) d.classList.toggle('active', SimItems.removing);
    if (App.sim && App.sim.finished) host.style.display = 'none';
    this.status(SimItems.type === 'aisle' ? '通路：床をドラッグすると一直線に引けます（Esc でやめる）' : SimItems.type ? `${CATALOG[SimItems.type].name}：床をクリックして設置（R で向き、Esc でやめる）` : SimItems.removing ? '撤去する備品をクリック' : '');
  },
  badgeKey() { return `<div class="badgekey">${Object.entries(R.BADGE).map(([t, ch]) => `<span><i style="background:${HH_TYPES[t].color}">${ch}</i>${HH_TYPES[t].short}</span>`).join('')}<span class="small">人にカーソルを重ねると詳しく表示</span></div>`; },

  setHTML(el, html) {
    if (!el || el.__h === html) return false;
    const sc = el.querySelector('.cards'), top = sc ? sc.scrollTop : 0; // 一覧のスクロール位置を保つ
    el.innerHTML = html; el.__h = html;
    const sc2 = el.querySelector('.cards'); if (sc2 && top) sc2.scrollTop = top;
    return true;
  },
  waitHead(list, label) { return `<h3>${label}：<b>${list.length}世帯・${U.sum(list, (h) => h.persons)}人</b></h3>`; },
  drawLegendIcons(root) { root.querySelectorAll('canvas[data-lg]').forEach((c) => { if (c.__d) return; c.__d = 1; const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; R.sprite(ctx, c.dataset.lg, 9, 10, 2, c.dataset.c); }); },

  updateChaos(full) {
    const sim = App.sim, o = App.state.simOpt;
    if (!sim) {
      this.right.innerHTML = `<h3>避難者が先に到着</h3>
        <p>管理者が着いたとき、避難者はもう思い思いの場所を陣取っています。一人ずつ声をかけて、整理された区画にしていきましょう。</p>
        <ol class="small howto"><li>▶スタートで、ばらばらに陣取った状態から始まります</li><li>人（場所）をクリックで選び、床の空いている所をクリックすると、そこへの移動をお願いします（R で向きを変更）</li><li>断られることもあります。同じ人に続けて頼むほど断られやすくなります</li><li>「🚧エリア確保」で通路や受付の場所をドラッグして押さえると、新しく来た人はそこに入りません</li><li>全員が来て整理できたら「区画割りを終了して採点」。理想の区画割りとの違いがスコアになります</li></ol>
        <div class="legend">${Object.values(HH_TYPES).map((t) => `<span><canvas width="18" height="20" data-lg="${t.sprite}" data-c="${t.color}"></canvas>${t.short}</span>`).join('')}</div>${this.badgeKey()}`;
      this.drawLegendIcons(this.right); return;
    }
    if (full || !this.right.querySelector('#chLive')) {
      this.right.innerHTML = `<div id="chLive"></div>
        <div class="tools3">
          <button data-ct="select">👆 声かけ</button><button data-ct="reserve">🚧 エリア確保</button><button data-ct="unreserve">🧹 確保を解除</button>
        </div>
        <label class="chk"><input type="checkbox" id="ghostChk"> 理想の区画を薄く表示（ヒント：点線の区画をクリックすると、その区画へ案内）</label>
        <div id="chSel"></div><div id="chWait"></div><div id="itemBox"></div>
        <button id="chFinish" class="btn big">🏁 区画割りを終了して採点</button>
        <canvas id="simChart" width="300" height="120"></canvas>
        <div class="legend small"><span class="dot" style="background:#00e436"></span>避難所内 <span class="dot" style="background:#ff004d"></span>理想の通路上 <span class="dot" style="background:#ffa300"></span>入口待ち</div>
        <div id="simResult"></div><h3>できごと</h3><ul id="simLog" class="log"></ul>`;
      this.right.querySelectorAll('[data-ct]').forEach((b) => b.onclick = () => { SimItems.clear(); Chaos.tool = b.dataset.ct; R.preview = null; this.updateSim(true); R.draw(); });
      this.renderItemBox();
      const g = this.right.querySelector('#ghostChk'); g.checked = !!o.ghost; g.onchange = () => { o.ghost = g.checked; Store.save(); R.draw(); };
      this.right.querySelector('#chFinish').onclick = () => {
        const left = sim.hhs.filter((h) => h.state === 'future').length;
        const b = this.right.querySelector('#chFinish');
        if (left && !b.dataset.armed) { b.dataset.armed = '1'; b.textContent = `⚠ まだ${left}世帯が未到着。もう一度押すと終了`; setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = '🏁 区画割りを終了して採点'; } }, 3000); return; }
        Chaos.finish(sim); Sim.pause();
      };
    }
    this.right.querySelectorAll('[data-ct]').forEach((b) => b.classList.toggle('active', b.dataset.ct === Chaos.tool && !SimItems.active()));
    this.syncItemBox();
    this.right.querySelector('#chFinish').style.display = sim.finished ? 'none' : '';
    const E = sim.lastEval || {};
    const arrived = U.sum(sim.hhs.filter((h) => h.state !== 'future'), (h) => h.persons);
    const waiting = sim.hhs.filter((h) => h.state === 'waiting').length;
    this.setHTML(this.right.querySelector('#chLive'), `<div class="kv big">
      <span>到着</span><b>${arrived} / ${sim.totalPersons}人</b>
      <span>入口で待機</span><b>${waiting}世帯</b>
      <span>理想の通路上</span><b class="${E.aislePersons ? 'ngc' : 'okc'}">${E.aislePersons || 0}人</b>
      <span>整理度（理想との一致）</span><b class="okc">${E.matchPct || 0}%</b>
      <span>声かけ（承諾/拒否）</span><b>${sim.requests}（${sim.accepts}/${sim.refusals}）</b>
      <span>手の空いたスタッフ</span><b>${sim.staff.filter((s) => !s.task).length} / ${sim.staff.length}人</b>
      <span>受付</span><b class="${sim.receptionOpen ? 'okc' : ''}">${sim.receptionOpen ? '開設中（専任1人・来た人は入口に並ぶ）' : sim.receptionWant ? '専任スタッフの手が空くのを待っています' : '未設置（来た人が自分で場所を取る）'}</b></div>`);
    const hh = sim.hhs.find((h) => h.id === Chaos.selected);
    let sel = '';
    if (Chaos.tool === 'reserve') sel = '<p class="hint">床をドラッグして、通路・受付・要配慮者用などのエリアを確保します。新しく来た人は確保エリアに入りません。</p>';
    else if (Chaos.tool === 'unreserve') sel = '<p class="hint">確保したエリアをクリックすると解除します。</p>';
    else if (hh) {
      const T = HH_TYPES[hh.t], pp = hh.spot ? (hh.spot.w * hh.spot.h) / hh.persons : 0;
      const ease = hh.coop - 0.12 * hh.asked;
      const stars = ease > 0.7 ? '★★★' : ease > 0.45 ? '★★☆' : '★☆☆';
      const st = { waiting: '入口で待機中', walking: '移動中', inside: '場所を確保済み' }[hh.state] || hh.state;
      sel = `<div class="selcard"><canvas width="18" height="20" data-lg="${T.sprite}" data-c="${T.color}"></canvas><div><b>${T.name}（${hh.persons}人）</b><small>${st}${hh.busy ? '・声かけ中…' : ''}${hh.cooldown > sim.t ? `・あと${hh.cooldown - sim.t}分は声をかけにくい` : ''}</small></div></div>
        <div class="kv">${hh.spot && hh.state !== 'waiting' ? `<span>1人あたり</span><b class="${pp >= 3.5 ? 'okc' : ''}">${U.f(pp, 1)}㎡</b>` : ''}<span>話しやすさ</span><b>${stars}</b><span>声かけ回数</span><b>${hh.asked + hh.accepted}回</b>${sim.finished ? `<span>理想との一致</span><b>${Math.round((hh.match || 0) * 100)}%</b>` : ''}</div>
        <p class="hint">${hh.state === 'waiting' ? '床の空いている所をクリックすると、そこへ案内します。' : '床の空いている所をクリックすると、そこへの移動をお願いします（R で向きを変更、Esc で選択解除）。'}${T.desc ? '<br>' + U.esc(T.desc) : ''}</p>
        <div class="row">${hh.state === 'inside' ? '<button class="btn" id="chShrink">↘ 詰めてもらう</button>' : ''}<button class="btn" id="chDesel">選択を解除</button></div>`;
    } else sel = '<p class="hint">人（場所）をクリックして選びましょう。赤い「！」は断られた直後の人です。</p>';
    if (this.setHTML(this.right.querySelector('#chSel'), sim.finished ? '' : sel)) {
      this.drawLegendIcons(this.right);
      const sb = this.right.querySelector('#chShrink'); if (sb) sb.onclick = () => { Chaos.shrink(sim, hh); this.updateSim(); R.draw(); };
      const db = this.right.querySelector('#chDesel'); if (db) db.onclick = () => { Chaos.selected = null; R.preview = null; this.updateSim(true); R.draw(); };
    }
    const wl = sim.hhs.filter((h) => h.state === 'waiting');
    if (this.setHTML(this.right.querySelector('#chWait'), wl.length && !sim.finished ? `${this.waitHead(wl, '入口で待っている世帯')}<p class="hint small">クリックで選択（一覧はスクロールできます）</p><div class="cards scroll">${wl.map((h) => `<button class="hhcard ${h.id === Chaos.selected ? 'active' : ''}" data-h="${h.id}"><canvas width="18" height="20" data-lg="${HH_TYPES[h.t].sprite}" data-c="${HH_TYPES[h.t].color}"></canvas><span>${HH_TYPES[h.t].short}${h.persons}人<small>${sim.t - h.waitSince}分待ち${h.busy ? '・案内中' : ''}</small></span></button>`).join('')}</div>` : '')) {
      this.drawLegendIcons(this.right);
      this.right.querySelectorAll('#chWait .hhcard').forEach((b) => b.onclick = () => { Chaos.selected = b.dataset.h; Chaos.tool = 'select'; SimItems.clear(); this.updateSim(); R.draw(); });
    }
    Sim.chart(this.right.querySelector('#simChart'), sim.series);
    this.setHTML(this.right.querySelector('#simLog'), sim.log.slice(0, 40).map((l) => `<li class="${l.kind}"><b>${String(Math.floor(l.t / 60)).padStart(2, '0')}:${String(l.t % 60).padStart(2, '0')}</b> ${U.esc(l.msg)}</li>`).join(''));
    const rs = this.right.querySelector('#simResult');
    if (App.simResult && App.simResult.kind === 'chaos') {
      const S = App.simResult;
      if (this.setHTML(rs, `<h3>採点結果（理想の区画割りとの比較）</h3>${this.scoreBlock(S.total, S.grade, S.sc)}
        <p class="small">理想の区画割りを薄く重ねて表示しています。枠の色：<span class="okc">緑＝理想どおり</span>／<span class="warn">黄＝一部ずれ</span>／<span class="ngc">赤＝大きくずれ</span></p>
        <div class="kv"><span>整理度</span><b>${S.matchPct}%</b><span>理想の通路の空き</span><b>${S.aisleFreePct}%</b><span>声かけ</span><b>${S.requests}回（承諾${S.accepts}・拒否${S.refusals}）</b><span>経過時間</span><b>${S.minutes}分</b></div>
        ${S.tips.length ? `<ul class="tips">${S.tips.map((t) => `<li>${U.esc(t)}</li>`).join('')}</ul>` : ''}
        <div class="row"><button class="btn" id="toReport">📄 報告書へ</button><button class="btn" id="again">↺ もう一度</button></div>`)) {
        rs.querySelector('#toReport').onclick = () => this.setMode('report');
        rs.querySelector('#again').onclick = () => Sim.reset();
      }
    } else this.setHTML(rs, '');
  },

  updateSim(full) {
    if (App.mode !== 'sim') return;
    if (App.sim ? App.sim.kind === 'chaos' : App.state.simOpt.scenario === 'evacueesFirst') { this.updateChaos(full); return; }
    const sim = App.sim;
    if (!sim) {
      const units = App.state.items.filter((i) => i.type === 'unit').length;
      this.right.innerHTML = `<h3>運営シミュレーション</h3>
        <p>避難所の管理者になって、押し寄せる避難者を受け入れよう。</p>
        <ol class="small howto"><li>左でシナリオと人数を決める</li><li>▶スタート</li><li>おまかせ割当をオフにすると、待っている人をクリック→空いている区画をクリックで案内できます</li><li>区画にいる人や通路にいる人を選んで空いている区画をクリックすると、スタッフが移動をお願いしに行きます（断られることもあります）</li><li>待っている人は入口の外に並びます。30分以上は橙、60分以上は赤の印</li></ol>
        <p class="${units ? 'okc' : 'warn'} small">居住区画：${units} 区画${units ? '' : '（②で区画割りをしてください）'}</p>
        <div class="legend">${Object.values(HH_TYPES).map((t) => `<span><canvas width="18" height="20" data-lg="${t.sprite}" data-c="${t.color}"></canvas>${t.short}</span>`).join('')}</div>${this.badgeKey()}`;
      this.right.querySelectorAll('canvas[data-lg]').forEach((c) => { const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; R.sprite(ctx, c.dataset.lg, 9, 10, 2, c.dataset.c); });
      return;
    }
    const placedP = U.sum(sim.hhs.filter((h) => ['placed', 'walk', 'squat'].includes(h.state)), (h) => h.persons);
    const aisleP = U.sum(sim.hhs.filter((h) => ['aisle', 'squatAisle'].includes(h.state)), (h) => h.persons);
    const arrivedP = U.sum(sim.hhs.filter((h) => h.state !== 'future'), (h) => h.persons);
    if (full || !this.right.querySelector('#simLive')) {
      this.right.innerHTML = `<div id="simLive"></div><canvas id="simChart" width="300" height="120"></canvas>
        <div class="legend small"><span class="dot" style="background:#00e436"></span>区画で受入 <span class="dot" style="background:#ff004d"></span>通路 <span class="dot" style="background:#ffa300"></span>受付待ち <span class="dot" style="background:#29adff"></span>割当待ち</div>
        <div id="waitCards"></div><div id="itemBox"></div><div id="simResult"></div><h3>できごと</h3><ul id="simLog" class="log"></ul>`;
      this.renderItemBox();
    }
    this.syncItemBox();
    this.right.querySelector('#simLive').innerHTML = `
      <div class="kv big">
        <span>到着</span><b>${arrivedP} / ${sim.totalPersons}人</b>
        <span>区画で受入</span><b class="okc">${placedP}人</b>
        <span>受付の列</span><b>${sim.queue.length}世帯</b>
        <span>割当待ち</span><b>${sim.waitAssign.length}世帯</b>
        <span>通路で過ごす</span><b class="${aisleP ? 'ngc' : ''}">${aisleP}人</b>
        <span>空き区画</span><b>${sim.units.filter((u) => u.ready && !u.occ).length} / ${sim.units.length}</b>
      </div>`;
    Sim.chart(this.right.querySelector('#simChart'), sim.series);
    const wc = this.right.querySelector('#waitCards');
    const selP = sim.hhs.find((h) => h.id === Sim.selectedHH && h.state !== 'wait');
    if (selP) {
      const T = HH_TYPES[selP.t];
      if (this.setHTML(wc, `<div class="selcard"><canvas width="18" height="20" data-lg="${T.sprite}" data-c="${T.color}"></canvas><div><b>${T.name}（${selP.persons}人）</b><small>${selP.state === 'aisle' ? '通路で過ごしています' : '区画にいます'}${selP.busyTask ? '・声かけ中…' : ''}${selP.cooldown > sim.t ? `・あと${selP.cooldown - sim.t}分は声をかけにくい` : ''}</small></div></div>
        <p class="hint">移動先の空いている区画をクリックすると、スタッフが移動をお願いしに行きます（緑枠＝属性に合う区画、黄枠＝合わないが入れる区画）。断られることもあります。</p>
        <div class="row"><button class="btn" id="desel">選択を解除</button></div>`)) {
        this.drawLegendIcons(wc);
        wc.querySelector('#desel').onclick = () => { Sim.selectedHH = null; this.updateSim(true); R.draw(); };
      }
    } else if (sim.waitAssign.length && (!App.state.simOpt.autoAssign)) {
      if (this.setHTML(wc, `${this.waitHead(sim.waitAssign, '案内を待っている世帯')}<p class="hint small">クリック→区画をクリック（一覧はスクロールできます）${sim.queue.length ? `／受付の順番待ち ${sim.queue.length}世帯・${U.sum(sim.queue, (h) => h.persons)}人` : ''}</p><div class="cards scroll">${sim.waitAssign.map((h) => `<button class="hhcard ${h.id === Sim.selectedHH ? 'active' : ''}" data-h="${h.id}"><canvas width="18" height="20" data-lg="${HH_TYPES[h.t].sprite}" data-c="${HH_TYPES[h.t].color}"></canvas><span>${HH_TYPES[h.t].short}${h.persons}人<small>${sim.t - h.waitSince}分待ち</small></span></button>`).join('')}</div>
        ${Sim.selectedHH ? '<div class="row"><button class="btn" id="ovA">通路で受入</button><button class="btn" id="ovR">他の避難所へ</button></div>' : ''}`)) {
        this.drawLegendIcons(wc);
        wc.querySelectorAll('.hhcard').forEach((b) => b.onclick = () => { Sim.selectedHH = Sim.selectedHH === b.dataset.h ? null : b.dataset.h; SimItems.clear(); this.updateSim(); R.draw(); });
        const sel = sim.hhs.find((h) => h.id === Sim.selectedHH);
        if (sel && wc.querySelector('#ovA')) { wc.querySelector('#ovA').onclick = () => { Sim.overflow(sim, sel, 'aisle'); Sim.selectedHH = null; this.updateSim(true); }; wc.querySelector('#ovR').onclick = () => { Sim.overflow(sim, sel, 'redirect'); Sim.selectedHH = null; this.updateSim(true); }; }
      }
    } else this.setHTML(wc, '<p class="hint">区画にいる人、通路にいる人、入口の外で案内を待つ人をクリックで選び、空いている区画をクリックすると「誰を・どこへ」移動してもらうかを指示できます。</p>' + this.badgeKey());
    this.right.querySelector('#simLog').innerHTML = sim.log.slice(0, 40).map((l) => `<li class="${l.kind}"><b>${String(Math.floor(l.t / 60)).padStart(2, '0')}:${String(l.t % 60).padStart(2, '0')}</b> ${U.esc(l.msg)}</li>`).join('');
    const rs = this.right.querySelector('#simResult');
    if (App.simResult) {
      const S = App.simResult;
      rs.innerHTML = `<h3>結果</h3>${this.scoreBlock(S.total, S.grade, S.sc)}
        <div class="kv"><span>平均待ち</span><b>${U.f(S.avgWait, 0)}分</b><span>最大待ち</span><b>${S.maxWait}分</b><span>最大の列</span><b>${S.maxQueue}世帯</b><span>他避難所へ</span><b>${S.redirP}人</b></div>
        ${S.tips.length ? `<ul class="tips">${S.tips.map((t) => `<li>${U.esc(t)}</li>`).join('')}</ul>` : ''}
        <div class="row"><button class="btn" id="toReport">📄 報告書へ</button><button class="btn" id="csv">CSV出力</button></div>`;
      rs.querySelector('#toReport').onclick = () => this.setMode('report');
      rs.querySelector('#csv').onclick = () => {
        const rows = ['分,受付の列(世帯),割当待ち(世帯),区画で受入(人),通路(人)'].concat(S.series.map((p) => `${p.t},${p.queue},${p.wait},${p.placed},${p.aisle}`));
        this.download('simulation.csv', '﻿' + rows.join('\n'), 'text/csv');
      };
    } else rs.innerHTML = '';
  },

  /* ---------- ④ 報告書 ---------- */
  renderReport() {
    this.left.innerHTML = `
      <div class="step"><span class="num">1</span>報告書の内容</div>
      <label>作成者・所属<input id="rAuthor" type="text" placeholder="例：〇〇地区 防災会"></label>
      <label>訓練名・メモ<input id="rTitle" type="text" placeholder="例：令和8年度 避難所開設訓練"></label>
      <label class="chk"><input id="rSim" type="checkbox" checked> シミュレーション結果を含める</label>
      <button id="mkReport" class="btn big">📄 報告書をつくる</button>
      <p class="hint">報告書画面の「印刷 / PDF保存」で、ブラウザの印刷から PDF にできます。HTMLとしても保存できます。</p>`;
    this.right.innerHTML = `<h3>いまの状態</h3>
      <div class="kv"><span>区画計画</span><b>${App.evalResult ? App.evalResult.total + '点' : '-'}</b><span>シミュレーション</span><b>${App.simResult ? App.simResult.total + '点' : '未実施'}</b></div>`;
    this.left.querySelector('#mkReport').onclick = () => Report.open({ author: this.left.querySelector('#rAuthor').value, title: this.left.querySelector('#rTitle').value, includeSim: this.left.querySelector('#rSim').checked });
  },
};

/* ---------------- ツールチップ ---------------- */
const Tip = {
  el: null,
  show(p, html) {
    const el = this.el || (this.el = document.getElementById('tip')); if (!el) return;
    if (el.__h !== html) { el.innerHTML = html; el.__h = html; }
    el.style.display = 'block';
    const W = el.parentElement.clientWidth, H = el.parentElement.clientHeight;
    let x = p.px + 16, y = p.py + 16;
    if (x + el.offsetWidth > W - 4) x = p.px - el.offsetWidth - 12;
    if (y + el.offsetHeight > H - 4) y = p.py - el.offsetHeight - 12;
    el.style.left = Math.max(2, x) + 'px'; el.style.top = Math.max(2, y) + 'px';
  },
  hide() { if (this.el) this.el.style.display = 'none'; },
};

/* ---------------- エディタ（マウス操作） ---------------- */
const Editor = {
  drag: null,
  init() {
    const cv = R.cv;
    const pos = (e) => { const r = cv.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return { px: p.clientX - r.left, py: p.clientY - r.top }; };
    cv.addEventListener('mousedown', (e) => this.down(pos(e), e));
    window.addEventListener('mousemove', (e) => { if (e.target === cv || this.drag) this.move(pos(e), e); });
    window.addEventListener('mouseup', (e) => this.up(pos(e), e));
    cv.addEventListener('mouseleave', () => Tip.hide());
    cv.addEventListener('touchstart', (e) => { e.preventDefault(); this.down(pos(e), e); }, { passive: false });
    cv.addEventListener('touchmove', (e) => { e.preventDefault(); this.move(pos(e), e); }, { passive: false });
    cv.addEventListener('touchend', (e) => { this.up(this.lastPos || { px: 0, py: 0 }, e); });
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      if (App.mode !== 'setup' && App.mode !== 'plan') {
        if (e.key === ' ' && App.mode === 'sim') { e.preventDefault(); Sim.running ? Sim.pause() : Sim.start(); }
        if (App.mode === 'sim' && App.sim && SimItems.active()) {
          if (e.key === 'r' || e.key === 'R') { SimItems.rot = !SimItems.rot; if (this.lastPos) SimItems.onHover(R.toM(this.lastPos.px, this.lastPos.py)); R.draw(); }
          if (e.key === 'Escape') { SimItems.clear(); UI.syncItemBox(); R.draw(); }
          return;
        }
        if (App.mode === 'sim' && App.sim && App.sim.kind === 'chaos') {
          if (e.key === 'r' || e.key === 'R') { Chaos.rot = !Chaos.rot; if (this.lastPos) Chaos.onHover(R.toM(this.lastPos.px, this.lastPos.py)); R.draw(); }
          if (e.key === 'Escape') { Chaos.selected = null; R.preview = null; R.draw(); UI.updateSim(true); }
        }
        return;
      }
      const it = App.state.items.find((i) => i.id === App.selectedId);
      if ((e.key === 'Delete' || e.key === 'Backspace') && it) { e.preventDefault(); this.removeSelected(); }
      if ((e.key === 'r' || e.key === 'R') && App.tool === 'place') { App.placeRot = !App.placeRot; if (this.lastPos) this.move(this.lastPos); }
      else if ((e.key === 'r' || e.key === 'R') && it) this.rotate(it);
      if (e.key === 'Escape') { UI.setTool('select'); R.draw(); }
      if (it && e.key.startsWith('Arrow')) { e.preventDefault(); const d = e.shiftKey ? 1 : 0.1; if (e.key === 'ArrowLeft') it.x -= d; if (e.key === 'ArrowRight') it.x += d; if (e.key === 'ArrowUp') it.y -= d; if (e.key === 'ArrowDown') it.y += d; UI.commit(); UI.renderProps(); }
    });
  },
  hit(m) {
    const items = [...App.state.items].sort((a, b) => (CATALOG[b.type]?.layer ?? 4) - (CATALOG[a.type]?.layer ?? 4));
    return items.find((i) => itemKind(i) !== 'aisle' && U.inside(m, i)) || items.find((i) => U.inside(m, i));
  },
  down(p, e) {
    this.lastPos = p;
    const m = R.toM(p.px, p.py);
    if (App.mode === 'sim') {
      if (App.sim && SimItems.type === 'aisle' && !App.sim.finished) { this.drag = { mode: 'simAisle', start: m, moved: false }; return; }
      if (App.sim && SimItems.active() && !App.sim.finished) { SimItems.onClick(m); if (this.lastPos) SimItems.onHover(m); R.draw(); return; }
      if (App.sim && App.sim.kind === 'chaos' && Chaos.tool === 'reserve' && !App.sim.finished) { this.drag = { mode: 'simReserve', start: { x: U.snap(m.x), y: U.snap(m.y) } }; return; }
      Sim.onClick(m); return;
    }
    if (App.mode === 'report') return;
    const st = App.state, V = st.venue;
    if (App.tool === 'place' && App.placeType === 'power_strip') {
      // 電源タップ：①コンセントをクリック → ②コードの届く範囲で置き場所をクリック
      if (!App.stripFrom) {
        const o = (st.outlets || []).find((q) => Math.hypot(q.x - m.x, q.y - m.y) < 0.9);
        if (!o) { UI.toast((st.outlets || []).length ? 'まず壁のコンセント🔌をクリックしてください' : '先に「🔌 コンセント」で壁にコンセントを置いてください'); return; }
        App.stripFrom = o.id; UI.status(`コードの届く範囲（${CORD_LEN}m）で置き場所をクリック（Escでやめる）`); this.move(p); return;
      }
      const o = st.outlets.find((q) => q.id === App.stripFrom), c = CATALOG.power_strip;
      const pc = clampToCord(o, m);
      const it = { id: U.uid('i'), type: 'power_strip', w: App.placeRot ? c.h : c.w, h: App.placeRot ? c.w : c.h, props: { from: o.id } };
      Object.assign(it, clampToSite({ x: pc.x - it.w / 2, y: pc.y - it.h / 2, w: it.w, h: it.h }));
      st.items.push(it); App.selectedId = it.id; App.stripFrom = null; R.cordPreview = null; R.preview = null;
      UI.status(`電源タップ：まず壁のコンセント🔌をクリックし、コードの届く範囲（${CORD_LEN}m）で置き場所をクリック`);
      UI.commit(); UI.renderProps(); return;
    }
    if (App.tool === 'place') {
      const c = CATALOG[App.placeType], dm = UI.placeDims();
      const it = clampToSite({ id: U.uid('i'), type: c.id, w: dm.w, h: dm.h, x: m.x - dm.w / 2, y: m.y - dm.h / 2 });
      if (c.kind === 'unit') it.props = dm.props || { hh: 'single', persons: 1, beds: 0, partition: false };
      st.items.push(it); App.selectedId = it.id; UI.commit(); UI.renderProps(); return;
    }
    if (App.tool === 'outlet') {
      st.outlets = st.outlets || [];
      const hitO = st.outlets.find((o) => Math.hypot(o.x - m.x, o.y - m.y) < 0.6);
      if (hitO) { st.outlets = st.outlets.filter((o) => o !== hitO); UI.commit(); UI.renderOutlets(); UI.renderProps(); return; }
      const w = snapToWall(V, m);
      if (!w) { UI.toast('壁の近くをクリックしてください'); return; }
      st.outlets.push({ id: U.uid('o'), ...w }); UI.commit(); UI.renderOutlets(); UI.renderProps(); return;
    }
    if (App.tool === 'entrance') {
      const d = { top: Math.abs(m.y), bottom: Math.abs(m.y - V.h), left: Math.abs(m.x), right: Math.abs(m.x - V.w) };
      const side = Object.keys(d).sort((a, b) => d[a] - d[b])[0];
      if (d[side] > 2) { UI.toast('壁の近くをクリックしてください'); return; }
      const width = 1.8; const along = side === 'top' || side === 'bottom' ? m.x : m.y; const len = side === 'top' || side === 'bottom' ? V.w : V.h;
      st.entrances.push({ id: U.uid('e'), side, pos: U.snap(U.clamp(along - width / 2, 0, len - width)), width, main: !st.entrances.length });
      UI.commit(); UI.renderEntrances(); return;
    }
    if (App.tool.startsWith('draw:')) { this.drag = { mode: 'draw', type: App.tool.slice(5), start: { x: U.snap(m.x), y: U.snap(m.y) } }; return; }
    // select
    const sel = st.items.find((i) => i.id === App.selectedId);
    if (sel && CATALOG[sel.type]?.resizable) {
      const hx = R.ox + (sel.x + sel.w) * R.scale, hy = R.oy + (sel.y + sel.h) * R.scale;
      if (Math.abs(p.px - hx) < 9 && Math.abs(p.py - hy) < 9) { this.drag = { mode: 'resize', id: sel.id, orig: { ...sel }, start: m }; return; }
    }
    const it = this.hit(m);
    if (it) { App.selectedId = it.id; this.drag = { mode: 'move', id: it.id, orig: { x: it.x, y: it.y }, start: m, moved: false }; }
    else App.selectedId = null;
    UI.renderProps(); R.draw();
  },
  move(p) {
    this.lastPos = p;
    const m = R.toM(p.px, p.py);
    const V = App.state.venue;
    if (m.x >= 0 && m.y >= 0 && m.x <= V.w && m.y <= V.h) document.getElementById('coords').textContent = `x ${U.f(m.x, 1)} m, y ${U.f(m.y, 1)} m`;
    if (!this.drag && App.mode === 'sim') {
      if (App.sim && SimItems.active()) { Tip.hide(); SimItems.onHover(m); if (!Sim.running) R.draw(); return; }
      if (App.sim && App.sim.kind === 'chaos') { Chaos.onHover(m); if (!Sim.running) R.draw(); }
      const hh = App.sim ? Sim.hoverHH(m) : null;
      if (hh) Tip.show(p, Sim.tipHTML(hh)); else Tip.hide();
      return;
    }
    if (!this.drag && (App.mode === 'setup' || App.mode === 'plan') && App.tool === 'select') {
      const it = this.hit(m);
      if (it) {
        const c = CATALOG[it.type] || {}, pr = it.props || {};
        Tip.show(p, it.type === 'unit' ? `<b style="color:${HH_TYPES[pr.hh || 'single'].color}">■</b> <b>${U.esc(HH_TYPES[pr.hh || 'single'].name)}</b>の区画<br>${pr.persons || 1}人・${U.f(it.w, 1)}×${U.f(it.h, 1)}m（${U.f((it.w * it.h) / (pr.persons || 1), 1)}㎡/人）${HH_TYPES[pr.hh]?.desc ? '<br><small>' + U.esc(HH_TYPES[pr.hh].desc) + '</small>' : ''}` : `<b>${U.esc(itemName(it))}</b><br>${U.f(it.w, 2)}×${U.f(it.h, 2)}m${c.note ? '<br><small>' + U.esc(c.note) + '</small>' : ''}`);
      } else Tip.hide();
    } else if (this.drag) Tip.hide();
    if (!this.drag) {
      if (App.tool === 'place' && App.placeType === 'power_strip') {
        const o = App.stripFrom && App.state.outlets.find((q) => q.id === App.stripFrom), c = CATALOG.power_strip;
        const w = App.placeRot ? c.h : c.w, h = App.placeRot ? c.w : c.h;
        if (o) { const pc = clampToCord(o, m); R.cordPreview = { a: o, b: pc }; R.preview = { x: U.snap(pc.x - w / 2), y: U.snap(pc.y - h / 2), w, h, text: `コード ${U.f(Math.hypot(pc.x - o.x, pc.y - o.y), 1)}m / ${CORD_LEN}m` }; }
        else { R.cordPreview = null; const near = (App.state.outlets || []).find((q) => Math.hypot(q.x - m.x, q.y - m.y) < 0.9); R.preview = near ? { x: near.x - 0.45, y: near.y - 0.45, w: 0.9, h: 0.9, text: 'このコンセントから延長' } : null; }
        R.draw();
      } else if (App.tool === 'place') { const dm = UI.placeDims(); R.preview = { x: U.snap(m.x - dm.w / 2), y: U.snap(m.y - dm.h / 2), w: dm.w, h: dm.h, text: App.unitPreset && App.placeType === 'unit' ? `${App.unitPreset.label} ${App.unitPreset.persons}人  ${U.f(dm.w, 1)}×${U.f(dm.h, 1)}m` : undefined }; R.draw(); }
      return;
    }
    const d = this.drag, it = App.state.items.find((i) => i.id === d.id);
    if (d.mode === 'move' && it) {
      const cr = clampToSite({ x: d.orig.x + m.x - d.start.x, y: d.orig.y + m.y - d.start.y, w: it.w, h: it.h });
      it.x = cr.x; it.y = cr.y; d.moved = true;
      if (it.type === 'power_strip') { const o = stripOutlet(App.state, it); if (o) { const pc = clampToCord(o, U.center(it)); it.x = U.snap(pc.x - it.w / 2); it.y = U.snap(pc.y - it.h / 2); R.cordPreview = { a: o, b: pc }; } }
    } else if (d.mode === 'resize' && it) {
      it.w = Math.max(0.3, U.snap(d.orig.w + m.x - d.start.x)); it.h = Math.max(0.3, U.snap(d.orig.h + m.y - d.start.y));
    } else if (d.mode === 'simAisle') {
      if (Math.hypot(m.x - d.start.x, m.y - d.start.y) > 0.4) d.moved = true;
      SimItems.previewRect(d.moved ? SimItems.lineRect(d.start, m) : SimItems.rectAt(d.start));
      Tip.hide();
    } else if (d.mode === 'draw' || d.mode === 'simReserve') {
      const o = outdoorM(), a = d.start, b = { x: U.snap(U.clamp(m.x, -o, V.w + o)), y: U.snap(U.clamp(m.y, -o, V.h + o)) };
      R.preview = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
    }
    R.draw();
  },
  up() {
    const d = this.drag; this.drag = null; if (!d) return;
    if (d.mode === 'simAisle') {
      const r = d.moved && R.preview ? { x: R.preview.x, y: R.preview.y, w: R.preview.w, h: R.preview.h } : SimItems.rectAt(d.start);
      SimItems.placeRect(App.sim, r); R.preview = null; R.draw(); return;
    }
    if (d.mode === 'simReserve') { Chaos.addReserve(R.preview); R.preview = null; R.draw(); UI.updateSim(true); return; }
    if (d.mode === 'draw' && R.preview) {
      const r = R.preview; R.preview = null;
      if (r.w >= 0.3 && r.h >= 0.3) {
        const it = { id: U.uid('i'), type: d.type, ...r };
        if (d.type === 'unit') it.props = { hh: 'single', persons: Math.max(1, Math.floor((r.w * r.h) / 3.5)), beds: 0, partition: false };
        if (d.type === 'obstacle') it.label = '固定物';
        App.state.items.push(it); App.selectedId = it.id;
      }
      UI.commit(); UI.renderProps(); return;
    }
    R.cordPreview = null;
    if (d.mode === 'move' && !d.moved) return;
    UI.commit(); UI.renderProps();
  },
  rotate(it) { const cx = it.x + it.w / 2, cy = it.y + it.h / 2; [it.w, it.h] = [it.h, it.w]; it.x = U.snap(cx - it.w / 2); it.y = U.snap(cy - it.h / 2); UI.commit(); UI.renderProps(); },
  removeSelected() { App.state.items = App.state.items.filter((i) => i.id !== App.selectedId); App.selectedId = null; UI.commit(); UI.renderProps(); },
};

/* ---------------- 起動 ---------------- */
window.addEventListener('DOMContentLoaded', () => {
  App.state = Store.load() || stateFromPreset(VENUE_PRESETS[0]);
  R.init(); UI.init(); Editor.init();
  App.evalResult = Evaluator.evaluate(App.state);
  UI.setMode('setup');
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => R.draw());
});
