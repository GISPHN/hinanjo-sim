'use strict';
/* report.js — 報告書（印刷／PDF保存／HTML保存） */

const Report = {
  open(opt) {
    const st = App.state, V = st.venue, E = Evaluator.evaluate(st), S = opt.includeSim ? App.simResult : null;
    const now = new Date();
    const date = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const img = R.snapshot(1400, false);
    const simImg = S && App.sim ? R.snapshot(1400, true) : null;
    let chartImg = null;
    if (S) { const c = document.createElement('canvas'); c.width = 900; c.height = 260; Sim.chart(c, S.series); chartImg = c.toDataURL('image/png'); }
    const o = st.planOpt, so = st.simOpt;
    const mark = (s) => (s === 'ok' ? '<span class="ok">適合</span>' : s === 'warn' ? '<span class="warn">注意</span>' : '<span class="ng">不適合</span>');
    const scoreTable = (sc) => `<table><tr><th>項目</th><th>得点</th><th>配点</th></tr>${Object.values(sc).map((x) => `<tr><td>${x.label}</td><td>${U.f(x.v, 1)}</td><td>${x.max}</td></tr>`).join('')}</table>`;
    const usedSrc = new Set(['guideline', 'sphereToilet', 'bath', 'sakai']);
    st.items.forEach((i) => { const s = CATALOG[i.type]?.src; if (s) usedSrc.add(s); });
    if (U.sum(st.items.filter((i) => i.type === 'unit'), (u) => u.props?.beds || 0) > 0) usedSrc.add('sakai');
    if (o.partition) usedSrc.add('pps');
    const scenName = { managerFirst: '管理者が先に到着（設営しながら受け入れ）', evacueesFirst: '避難者が先に到着（場所の陣取りあり）' }[so.scenario];
    const patName = { burst: '一斉に到着', waves: `波状に到着（${so.waves}回・${so.waveInterval}分間隔）`, steady: `${so.duration}分かけて徐々に到着` }[so.pattern];

    const html = `
      <h1>避難所レイアウト・運営シミュレーション報告書</h1>
      <p class="meta">${U.esc(opt.title || '避難所開設計画の検討')}　｜　${U.esc(opt.author || '')}　｜　作成：${date}</p>
      <h2>1. 施設の概要</h2>
      <table><tr><th>施設名</th><td>${U.esc(V.name)}</td><th>寸法</th><td>${V.w} m × ${V.h} m（${U.f(V.w * V.h, 0)} ㎡）</td></tr>
      <tr><th>出入口・コンセント</th><td>${st.entrances.length} か所・コンセント ${(st.outlets || []).length} か所</td><th>居住区画の合計面積</th><td>${U.f(E.livingArea, 0)} ㎡（床面積の ${U.f(100 * E.livingArea / (V.w * V.h), 0)}%）</td></tr></table>
      <h2>2. 区画計画（平面図）</h2>
      <img src="${img}" alt="平面図">
      <h2>3. 区画計画の評価　<span class="badge">${E.total}点 / ランク ${E.grade}</span></h2>
      <div class="cols"><div>${scoreTable(E.sc)}</div>
      <div><table><tr><th>想定避難者</th><td>${E.demandHH}世帯・${E.demand}人</td></tr><tr><th>収容</th><td>${E.persons}人</td></tr><tr><th>1人あたり面積（平均）</th><td>${U.f(E.avgPP, 2)} ㎡</td></tr><tr><th>最小通路幅</th><td>${U.f(E.minAisle, 2)} m</td></tr><tr><th>トイレ</th><td>${E.toilets} 基</td></tr><tr><th>入浴・シャワー</th><td>${E.showers} か所</td></tr></table></div></div>
      <h3>基準との照合</h3>
      <table><tr><th>項目</th><th>判定</th><th>内容</th></tr>${E.chk.map((c) => `<tr><td>${U.esc(c.label)}</td><td>${mark(c.status)}</td><td>${U.esc(c.detail)}</td></tr>`).join('')}</table>
      <h3>世帯タイプ別の配置</h3>
      <table><tr><th>世帯タイプ</th><th>世帯数</th><th>人数</th><th>1人あたり面積</th><th>正面入口からの平均距離</th></tr>
      ${Object.entries(E.byType).map(([t, b]) => `<tr><td>${HH_TYPES[t]?.name || t}</td><td>${b.hh}</td><td>${b.persons}</td><td>${U.f(b.area / Math.max(1, b.persons), 2)} ㎡</td><td>${U.f(b.dist / b.hh, 1)} m</td></tr>`).join('') || '<tr><td colspan="5">居住区画がありません</td></tr>'}</table>
      <h3>必要な資機材（概算）</h3>
      <table><tr><th>品目</th><th>数量</th></tr>${E.equip.filter((e) => e[1] > 0).map((e) => `<tr><td>${U.esc(e[0])}</td><td>${e[1]} ${e[2]}</td></tr>`).join('') || '<tr><td colspan="2">なし</td></tr>'}</table>
      ${E.tips.length ? `<h3>改善の提案</h3><ul>${E.tips.map((t) => `<li>${U.esc(t)}</li>`).join('')}</ul>` : ''}
      ${S && S.kind === 'chaos' ? `
      <h2 class="pb">4. 運営シミュレーション（避難者が先に到着）　<span class="badge">${S.total}点 / ランク ${S.grade}</span></h2>
      <p>体育館の寸法・出入口・固定物だけが決まった状態で、避難者がばらばらに場所を陣取っているところから、管理者が一人ずつ声をかけて整理しました。最後の配置を、属性に応じた理想の区画割りと比べて採点しています。</p>
      <table><tr><th>到着パターン</th><td>${patName}</td></tr>
      <tr><th>避難者</th><td>${S.households}世帯・${S.totalPersons}人（最初から中にいた世帯 ${S.preInside}）</td></tr>
      <tr><th>条件</th><td>話を聞いてくれやすい人 ${so.coop}%、声かけスタッフ ${so.staff}人、あとから来た人：${so.holdAtEntrance ? '入口で待ってもらい案内' : '自分で場所を確保'}</td></tr></table>
      <div class="cols"><div>${scoreTable(S.sc)}</div>
      <div><table><tr><th>整理度（理想との一致）</th><td>${S.matchPct}%</td></tr><tr><th>理想の通路の空き</th><td>${S.aisleFreePct}%</td></tr><tr><th>声かけ回数</th><td>${S.requests}回（承諾 ${S.accepts}・拒否 ${S.refusals}）</td></tr><tr><th>場所の重なり</th><td>${S.overlaps}か所</td></tr><tr><th>場所が未確定の世帯</th><td>${S.unsettled}世帯</td></tr><tr><th>コンセント</th><td>${S.outlets ?? '-'}か所${S.outletsRandom ? '（ランダム配置）' : ''}</td></tr><tr><th>電源が必要な世帯がコンセント近く</th><td>${S.powN ? `${S.powOK} / ${S.powN}世帯` : '対象なし'}</td></tr><tr><th>理想の1人あたり面積</th><td>${U.f(S.idealPerPerson, 2)} ㎡</td></tr><tr><th>経過時間</th><td>${S.minutes}分</td></tr></table></div></div>
      <h3>整理度の推移（緑：避難所内、赤：理想の通路上、橙：入口待ち）</h3>
      <img src="${chartImg}" alt="時系列グラフ" class="chart">
      ${simImg ? `<h3>終了時の配置（点線＝理想の区画、枠色 緑＝理想どおり／黄＝一部ずれ／赤＝大きくずれ）</h3><img src="${simImg}" alt="終了時の配置">` : ''}
      ${S.tips.length ? `<h3>運営上の改善点</h3><ul>${S.tips.map((t) => `<li>${U.esc(t)}</li>`).join('')}</ul>` : ''}
      <h3>声かけの記録（抜粋）</h3><ul class="log">${S.log.slice().reverse().filter((l) => l.kind !== 'info').slice(0, 40).map((l) => `<li>${String(Math.floor(l.t / 60)).padStart(2, '0')}:${String(l.t % 60).padStart(2, '0')}　${U.esc(l.msg)}</li>`).join('')}</ul>` : ''}
      ${S && S.kind !== 'chaos' ? `
      <h2 class="pb">4. 運営シミュレーション　<span class="badge">${S.total}点 / ランク ${S.grade}</span></h2>
      <table><tr><th>シナリオ</th><td>${scenName}${so.scenario === 'evacueesFirst' ? `（先着 ${so.preOccupy}%）` : `（設営 ${so.setupPer10}区画/10分）`}</td></tr>
      <tr><th>到着パターン</th><td>${patName}</td></tr>
      <tr><th>避難者</th><td>${S.households}世帯・${S.totalPersons}人（要介護・車いす ${S.careN}世帯）</td></tr>
      <tr><th>運営体制</th><td>受付 ${App.sim ? App.sim.desks.length : so.desks}台・1世帯 ${so.serviceMin}分、声かけスタッフ ${so.staff}人、割当：${so.autoAssign ? 'おまかせ' : '手動'}、入りきらない時：${so.overflow === 'aisle' ? '通路で受入' : '他避難所へ案内'}</td></tr></table>
      <div class="cols"><div>${scoreTable(S.sc)}</div>
      <div><table><tr><th>区画で受け入れた人</th><td>${S.placedP}人</td></tr><tr><th>通路で過ごした人</th><td>${S.aisleP}人</td></tr><tr><th>他避難所へ案内</th><td>${S.redirP}人</td></tr><tr><th>平均待ち時間</th><td>${U.f(S.avgWait, 0)}分（最大 ${S.maxWait}分）</td></tr><tr><th>受付の最大待ち列</th><td>${S.maxQueue}世帯</td></tr><tr><th>要配慮者の適切な配置</th><td>${S.careOK} / ${S.careN}世帯</td></tr><tr><th>電源が必要な世帯がコンセント近く</th><td>${S.powN ? `${S.powOK} / ${S.powN}世帯` : '対象なし'}</td></tr><tr><th>経過時間</th><td>${S.minutes}分</td></tr></table></div></div>
      <h3>時系列（緑：区画で受入、赤：通路、橙：受付待ち、青：割当待ち）</h3>
      <img src="${chartImg}" alt="時系列グラフ" class="chart">
      ${simImg ? `<h3>終了時の様子</h3><img src="${simImg}" alt="シミュレーション終了時">` : ''}
      ${S.tips.length ? `<h3>運営上の改善点</h3><ul>${S.tips.map((t) => `<li>${U.esc(t)}</li>`).join('')}</ul>` : ''}
      <h3>主なできごと</h3><ul class="log">${S.log.slice().reverse().filter((l) => l.kind !== 'info' || /余震|物資|体調|開始|終了|陣取|先に/.test(l.msg)).slice(0, 30).map((l) => `<li>${String(Math.floor(l.t / 60)).padStart(2, '0')}:${String(l.t % 60).padStart(2, '0')}　${U.esc(l.msg)}</li>`).join('')}</ul>` : ''}
      <h2 class="pb">${S ? 5 : 4}. 根拠とした基準・資料</h2>
      <ul class="src"><li>1人あたり居住面積 3.5㎡、トイレ 短期50人/基・長期20人/基（女性:男性=3:1）、入浴 50人/か所：スフィア基準（内閣府ガイドラインで参照）</li>
      <li>通路幅：車いすが通れるよう最低1.0m、可能なら1.2m程度（自治体の避難所運営資料）</li>
      ${[...usedSrc].filter((k) => SOURCES[k]).map((k) => `<li>${U.esc(SOURCES[k].title)}<br><small>${U.esc(SOURCES[k].url)}</small></li>`).join('')}</ul>
      <p class="note">本報告書は簡易モデルによる検討結果です。実際の避難所の開設・運営は、各自治体の避難所運営マニュアルと現地の状況に従ってください。備品の寸法のうち「目安」と表示したものは製品により異なります。</p>`;
    document.getElementById('reportBody').innerHTML = html;
    document.getElementById('reportOverlay').classList.remove('hidden');
    document.getElementById('btnPrint').onclick = () => { try { window.print(); } catch (e) { UI.toast('印刷できない環境です。HTML保存をお使いください'); } };
    document.getElementById('btnSaveHtml').onclick = () => {
      const css = Array.from(document.styleSheets).map((s) => { try { return Array.from(s.cssRules).map((r) => r.cssText).join('\n'); } catch (e) { return ''; } }).join('\n');
      UI.download(`避難所報告書_${V.name}.html`, `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><title>避難所報告書</title><style>${css}</style></head><body class="standalone"><div class="report">${html}</div></body></html>`, 'text/html');
    };
    document.getElementById('btnCloseReport').onclick = () => document.getElementById('reportOverlay').classList.add('hidden');
  },
};
