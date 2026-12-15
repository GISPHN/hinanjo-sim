'use strict';
/*
 * catalog.js — 備品の実寸・基準値・施設プリセット・ドット絵スプライトの定義
 * 寸法はすべてメートル（w = 幅, h = 奥行）。出典は SOURCES のキーで参照。
 * unverified:true の項目は公開資料で寸法を確認できなかった「目安値」。実物で上書きしてください。
 */

const SOURCES = {
  sakai:      { title: '堺市 避難所運営資料「段ボールベッド設営レイアウト例」', url: 'https://www.city.sakai.lg.jp/kurashi/bosai/kangaeru/pamphlet/hinanjo.files/r8siryou3-5.pdf' },
  mecaball:   { title: 'ダンボールベッド「メカボール」製品仕様', url: 'https://item.rakuten.co.jp/kouhin/5914000000/' },
  pps:        { title: '坂茂建築設計／VAN 避難所用・紙の間仕切りシステム（PPS）', url: 'https://shigerubanarchitects.com/old/works/PPS-4/201102_PPS_brochure.pdf' },
  sgtent:     { title: 'SGマーク 避難所用間仕切りテント 認定基準', url: 'https://www.sg-mark.org/wp-content/uploads/2022/12/S0148-00避難所用間仕切りテント（公開用）.pdf' },
  table:      { title: '折り畳み会議テーブル 幅1800×奥行450×高さ700mm（製品仕様）', url: 'https://www.askul.co.jp/p/RU40831/' },
  table60:    { title: '折り畳み会議テーブル 幅1800×奥行600×高さ700mm（製品仕様）', url: 'https://www.askul.co.jp/p/RX03554/' },
  wota:       { title: 'WOTA BOX シャワー支援 運用ガイド（設置要件：幅2m×奥行4m）', url: 'https://contents.wota.co.jp/hubfs/2026-kumamoto/DMAT_WOTABOX.pdf' },
  showertent: { title: '甲府市 水循環型シャワー調達仕様書（テント 幅2,000×奥行2,000mm）', url: 'https://www.city.kofu.yamanashi.jp/keyaku/business/nyusatsu/buppin/documents/3_81shiyousho.pdf' },
  jrcTokyo:   { title: '日本赤十字社東京都支部 資機材仕様（自動ラップ式トイレ・LED投光器）', url: 'https://jrc.or.jp/chapter/tokyo/advertise/pdf/20240620-74f25f1d2009918b24c0fbc32a9d154f55f7e44b.pdf' },
  jrcAnmin:   { title: '日本赤十字社 救援物資（安眠セット等）の紹介', url: 'https://www.pref.osaka.lg.jp/documents/47/text2.pdf' },
  bluesheet:  { title: 'ブルーシート #3000 規格サイズと仕上寸法', url: 'https://jp.misumi-ec.com/vona2/detail/223000725988/' },
  guideline:  { title: '内閣府 避難所に関する取組指針・ガイドライン改定（令和6年12月）', url: 'https://www.bousai.go.jp/taisaku/hinanjo/pdf/hinanjo_guideline_kaitei241213.pdf' },
  sphereToilet: { title: 'スフィア基準 避難所の最低トイレ数（短期50人/基・長期20人/基、女性:男性=3:1）', url: 'https://www.pref.chiba.lg.jp/kenzu/hokenshi/saigai/documents/siryou16hisaizyoukyoukadenokoukyounobasy.pdf' },
  bath:       { title: '内閣府 説明会資料（スフィア基準：入浴施設1か所につき50人）', url: 'https://www.bousai.go.jp/taisaku/hinanjo/r8_setsumeikai/pdf/siryo2.pdf' },
  toshima:    { title: '豊島区 救援センター開設手順（1人4㎡／2㎡の例）', url: 'https://www.city.toshima.lg.jp/documents/38886/01_tezyunnannzenntennkenn.pdf' },
};

/* 評価に使う基準値 */
const STANDARDS = {
  perPersonSphere: 3.5,   // ㎡/人（スフィア基準：覆いのある居住空間）
  toiletShort: 50,        // 人/基（発災直後・短期）
  toiletLong: 20,         // 人/基（長期）
  bathPer: 50,            // 人/か所（入浴・シャワー）
  aisleMin: 1.0,          // m（車いすが通れる最低幅）
  aisleRec: 1.2,          // m（推奨）
  bedSpace: 1.9,          // m（段ボールベッド使用時の1人分 1.9×1.9）
};

/* 備品・エリアのカタログ */
const CATALOG = {
  // ---- 寝具
  bed_cardboard: { name: '段ボールベッド（標準）', cat: '寝具', kind: 'object', w: 1.0, h: 1.9, color: '#c9a46a', sprite: 'bed', note: '幅約1.0m×奥行約1.9m。1人あたり1.9m×1.9m程度の居住スペースが目安。', src: 'sakai' },
  bed_mecaball:  { name: '段ボールベッド（メカボール）', cat: '寝具', kind: 'object', w: 0.98, h: 1.96, color: '#c9a46a', sprite: 'bed', note: '幅98×全長196×高さ40cm、耐荷重200kg。', src: 'mecaball' },
  mat_jrc:       { name: '日赤 安眠セットのマット（仮寸法）', cat: '寝具', kind: 'object', w: 0.6, h: 1.8, color: '#d8c3a5', sprite: 'mat', unverified: true, note: '公開資料で寸法を確認できなかったため仮値。実物を測って上書きしてください。', src: 'jrcAnmin' },
  // ---- 間仕切り・テント
  pps_unit:  { name: '紙の間仕切り PPS（1ユニット）', cat: '間仕切り・テント', kind: 'object', w: 2.0, h: 2.0, color: '#6fae96', outlineOnly: true, note: '紙管フレーム＋布。基本ユニット2m×2m、グリッド状に連結できる。', src: 'pps' },
  tent_max:  { name: '間仕切りテント（SG基準の上限寸法）', cat: '間仕切り・テント', kind: 'object', w: 2.7, h: 2.5, color: '#4f8fc0', outlineOnly: true, note: 'SG基準の対象は床面 長辺2,700mm以下・短辺2,500mm以下。製品で異なる。', src: 'sgtent' },
  tent_2m:   { name: '避難所用テント（2m角・目安）', cat: '間仕切り・テント', kind: 'object', w: 2.0, h: 2.0, color: '#4f8fc0', outlineOnly: true, unverified: true, note: '2m角ワンタッチ型の目安寸法。採用製品の寸法で上書きを推奨。', src: 'sgtent' },
  // ---- シート
  sheet_1818: { name: 'ブルーシート 1.8×1.8（仕上1.71×1.71）', cat: 'ブルーシート', kind: 'object', w: 1.71, h: 1.71, color: '#2f6fd0', sheet: true, note: '#3000 規格1.8m×1.8m／仕上1.71m×1.71m（約2畳）。', src: 'bluesheet' },
  sheet_1827: { name: 'ブルーシート 1.8×2.7（仕上1.71×2.57）', cat: 'ブルーシート', kind: 'object', w: 1.71, h: 2.57, color: '#2f6fd0', sheet: true, note: '規格1.8m×2.7m／仕上1.71m×2.57m（約3畳）。', src: 'bluesheet' },
  sheet_1836: { name: 'ブルーシート 1.8×3.6（仕上1.71×3.47）', cat: 'ブルーシート', kind: 'object', w: 1.71, h: 3.47, color: '#2f6fd0', sheet: true, note: '規格1.8m×3.6m／仕上1.71m×3.47m（約4畳）。', src: 'bluesheet' },
  sheet_2736: { name: 'ブルーシート 2.7×3.6（仕上2.57×3.44）', cat: 'ブルーシート', kind: 'object', w: 2.57, h: 3.44, color: '#2f6fd0', sheet: true, note: '規格2.7m×3.6m／仕上2.57m×3.44m（約6畳）。', src: 'bluesheet' },
  sheet_3654: { name: 'ブルーシート 3.6×5.4（公称）', cat: 'ブルーシート', kind: 'object', w: 3.6, h: 5.4, color: '#2f6fd0', sheet: true, note: '規格3.6m×5.4m。仕上寸法は公称より小さい。', src: 'bluesheet' },
  // ---- 机・什器
  table_1845: { name: '折りたたみ長机 1800×450', cat: '机・照明', kind: 'object', w: 1.8, h: 0.45, color: '#9c6b3f', note: '幅1800×奥行450×高さ700mm。受付・物資配布に。', src: 'table' },
  table_1860: { name: '折りたたみ長机 1800×600', cat: '机・照明', kind: 'object', w: 1.8, h: 0.6, color: '#9c6b3f', note: '幅1800×奥行600×高さ700mm。', src: 'table60' },
  power_strip: { name: '電源タップ（延長コード）', cat: '机・照明', kind: 'object', w: 0.5, h: 0.3, color: '#e8e8e8', sprite: 'plug', note: '壁のコンセントから延長して床に電源を確保する。コードの長さ（5m程度）と容量（合計1500W程度まで）に注意。' },
  led_light:  { name: 'LED投光器（展開時）', cat: '机・照明', kind: 'object', w: 1.135, h: 1.325, color: '#f2d24b', sprite: 'light', note: '展開寸法W113.5×D132.5cm。', src: 'jrcTokyo' },
  // ---- 衛生
  wota:         { name: '循環型シャワー（WOTA BOX）設置区画', cat: '衛生', kind: 'object', w: 2.0, h: 4.0, color: '#3fa7a4', sprite: 'shower', note: '1台あたり幅2m×奥行4mの平坦地、電源100V×2口、給湯器の屋外設置場所が必要。', src: 'wota' },
  shower_tent:  { name: 'シャワーテント（調達仕様の例）', cat: '衛生', kind: 'object', w: 2.0, h: 2.0, color: '#3fa7a4', sprite: 'shower', note: '幅2,000×奥行2,000×高さ2,400mm以上（自治体の調達仕様例）。', src: 'showertent' },
  toilet_auto:  { name: '自動ラップ式トイレ', cat: '衛生', kind: 'object', w: 0.39, h: 0.46, color: '#dfe6ee', sprite: 'toilet', note: '外形W39×D46×H40cm、水が不要。', src: 'jrcTokyo' },
  toilet_booth: { name: '簡易トイレ個室ブース（目安）', cat: '衛生', kind: 'object', w: 1.0, h: 1.0, color: '#7aa0c4', sprite: 'toilet', unverified: true, note: '目安値。採用製品の寸法で上書きしてください。', src: 'guideline' },
  // ---- エリア（サイズ変更可）
  zone_reception: { name: '受付', cat: 'エリア', kind: 'zone', w: 3, h: 2.5, color: '#e76f51', sprite: 'desk' },
  zone_waiting:   { name: '受付待機', cat: 'エリア', kind: 'zone', w: 3, h: 2, color: '#f4a28c', sprite: 'queue' },
  zone_medical:   { name: '救護所', cat: 'エリア', kind: 'zone', w: 3, h: 3, color: '#d62828', sprite: 'cross' },
  zone_supply:    { name: '物資配布所', cat: 'エリア', kind: 'zone', w: 4, h: 3, color: '#f4a261', sprite: 'box' },
  zone_storage:   { name: '物資保管', cat: 'エリア', kind: 'zone', w: 3, h: 2, color: '#e9c46a', sprite: 'box' },
  zone_nursing:   { name: '授乳室', cat: 'エリア', kind: 'zone', w: 2, h: 2, color: '#f28482', sprite: 'bottle' },
  zone_change_f:  { name: '更衣室（女性）', cat: 'エリア', kind: 'zone', w: 2, h: 2, color: '#ef8fbf', sprite: 'hanger' },
  zone_change_m:  { name: '更衣室（男性）', cat: 'エリア', kind: 'zone', w: 2, h: 2, color: '#7fb0d8', sprite: 'hanger' },
  zone_kids:      { name: 'キッズスペース', cat: 'エリア', kind: 'zone', w: 3, h: 3, color: '#f6c445', sprite: 'ball' },
  zone_toilet:    { name: 'トイレ（屋内簡易）', cat: 'エリア', kind: 'zone', w: 2.2, h: 1.2, color: '#577590', sprite: 'toilet' },
  zone_isolation: { name: '感染症対応スペース', cat: 'エリア', kind: 'zone', w: 3, h: 3, color: '#9d4edd', sprite: 'mask', note: '居住スペースから離して設置。' },
  zone_pet:       { name: 'ペット飼育スペース', cat: 'エリア', kind: 'zone', w: 3, h: 2, color: '#8d6e63', sprite: 'paw', note: '屋外や別室が基本。屋内に置く場合は動線を分ける。' },
  zone_trash:     { name: 'ゴミ置き場', cat: 'エリア', kind: 'zone', w: 2, h: 2, color: '#6c757d', sprite: 'trash', note: '屋外推奨。' },
  zone_info:      { name: '掲示板・情報', cat: 'エリア', kind: 'zone', w: 2, h: 0.8, color: '#2a9d8f', sprite: 'info' },
  // ---- 特殊
  aisle:    { name: '通路', cat: '特殊', kind: 'aisle', w: 1.2, h: 4, color: '#5fa8d3' },
  unit:     { name: '居住区画', cat: '特殊', kind: 'unit', w: 2, h: 2, color: '#90be6d' },
  obstacle: { name: '固定物（ステージ・柱など）', cat: '特殊', kind: 'obstacle', w: 2, h: 2, color: '#8a8a8a' },
};
(function fillDefaults() {
  const layer = { obstacle: -1, aisle: 0, zone: 1, unit: 2, object: 4 }; // 固定物（ステージなど）はいちばん下：上に物を置ける
  for (const [id, c] of Object.entries(CATALOG)) {
    c.id = id;
    c.layer = c.sheet ? 2 : c.outlineOnly ? 3 : layer[c.kind];
    c.resizable = ['zone', 'aisle', 'unit', 'obstacle'].includes(c.kind) || !!c.sheet;
  }
})();

/* 世帯タイプ */
const HH_TYPES = {
  care:   { name: '要介護高齢者', short: '介護', persons: 2, color: '#e63946', priority: 1, wide: true, sprite: 'elder',  desc: '介助者を含む2人。区画を広めにし、入口の近くへ。' },
  wheel:  { name: '車いす使用者', short: '車いす', persons: 2, color: '#b5179e', priority: 2, wide: true, sprite: 'wheel', desc: '広めの区画と1.2m以上の通路が必要。' },
  infant: { name: '乳幼児連れ',   short: '乳幼児', persons: 3, color: '#f28482', priority: 3, sprite: 'baby',  desc: '授乳室の近くが望ましい。' },
  family: { name: '家族（4人）',  short: '家族', persons: 4, color: '#52b788', priority: 5, sprite: 'person', desc: '' },
  couple: { name: '2人世帯',      short: '2人', persons: 2, color: '#40916c', priority: 6, sprite: 'person', desc: '' },
  single: { name: '単身',         short: '単身', persons: 1, color: '#2d6a4f', priority: 7, sprite: 'person', desc: '' },
  power:  { name: '医療機器使用者（電源が必要）', short: '電源', persons: 2, color: '#f77f00', priority: 1.5, wide: true, power: true, sprite: 'device', desc: '在宅酸素・人工呼吸器・CPAP など。コンセントの近く（約2m以内）が必要。' },
  pet:    { name: 'ペット同伴',   short: 'ペット', persons: 2, color: '#a1887f', priority: 9, far: true, sprite: 'dog', desc: '他の世帯から離し、ペット飼育スペースへ動線を確保。' },
};
const GENERAL_TAGS = ['family', 'couple', 'single'];
/* 電源タップのコードが届く長さ（m） */
const CORD_LEN = 5;
/* 居住区画のプリセット（世帯の人数・属性ごと）。面積はスフィア基準 3.5㎡/人、要配慮者は ×wideFactor */
const UNIT_PRESETS = [
  { hh: 'single', persons: 1, label: '単身' },
  { hh: 'couple', persons: 2, label: '2人世帯' },
  { hh: 'family', persons: 3, label: '3人世帯' },
  { hh: 'family', persons: 4, label: '4人世帯' },
  { hh: 'family', persons: 5, label: '5人世帯' },
  { hh: 'infant', persons: 3, label: '乳幼児連れ' },
  { hh: 'care', persons: 2, label: '要介護高齢者' },
  { hh: 'wheel', persons: 2, label: '車いす使用者' },
  { hh: 'power', persons: 2, label: '医療機器（電源）' },
  { hh: 'pet', persons: 2, label: 'ペット同伴' },
];
const isCareT = (t) => !!(HH_TYPES[t] && HH_TYPES[t].wide); // 要介護・車いす・医療機器（入口近く・広め）
const CARE_TAGS = Object.keys(HH_TYPES).filter((t) => HH_TYPES[t].wide);

/* 施設プリセット（寸法は目安。実測で上書きしてください） */
const VENUE_PRESETS = [
  { id: 'gym_es', name: '小学校体育館（目安）', w: 34, h: 22,
    entrances: [{ side: 'bottom', pos: 15.8, width: 2.4, main: true }, { side: 'top', pos: 2, width: 1.8 }],
    obstacles: [{ x: 10, y: 0, w: 14, h: 3, label: 'ステージ' }] },
  { id: 'gym_jhs', name: '中学校体育館（目安）', w: 40, h: 26,
    entrances: [{ side: 'bottom', pos: 18.8, width: 2.4, main: true }, { side: 'left', pos: 20, width: 1.8 }],
    obstacles: [{ x: 13, y: 0, w: 14, h: 3.5, label: 'ステージ' }] },
  { id: 'court', name: 'バスケットコート1面相当', w: 28, h: 15,
    entrances: [{ side: 'bottom', pos: 12.8, width: 2.4, main: true }], obstacles: [] },
  { id: 'hall', name: '公民館ホール（目安）', w: 18, h: 12,
    entrances: [{ side: 'bottom', pos: 8.1, width: 1.8, main: true }], obstacles: [] },
  { id: 'classroom', name: '普通教室（8m×8m）', w: 8, h: 8,
    entrances: [{ side: 'top', pos: 6.5, width: 1.0, main: true }, { side: 'top', pos: 0.5, width: 1.0 }], obstacles: [] },
];

/* ------------------------------------------------------------------
 * ドット絵スプライト（PICO-8 パレット）。'.' は透明。
 * 画像ファイルを使わず fillRect で描くので低スペック環境でも軽い。
 * 's' はシャツ色（世帯タイプ色）に置換される。
 * ------------------------------------------------------------------ */
const PAL = {
  '0': '#1a1c2c', '1': '#1d2b53', '2': '#7e2553', '3': '#008751', '4': '#ab5236', '5': '#5f574f',
  '6': '#c2c3c7', '7': '#fff1e8', '8': '#ff004d', '9': '#ffa300', 'a': '#ffec27', 'b': '#00e436',
  'c': '#29adff', 'd': '#83769c', 'e': '#ff77a8', 'f': '#ffccaa', 'g': '#8b5a2b',
};
const SPRITES = {
  person: ['..000..', '.0fff0.', '.0f0f0.', '..fff..', '.sssss.', 'fsssssf', '.sssss.', '.s...s.', '.0...0.'],
  elder:  ['..666..', '.6fff6.', '.0f0f0.', '..fff..', '.sssss4', 'fsssss4', '.sssss4', '.s...s4', '.0...04'],
  wheel:  ['..000...', '.0fff0..', '..fff...', '.ssss...', '.sssss..', '.ssssff.', '0660066.', '6..66..6', '.66..66.'],
  device: ['..000....', '.0fff0...', '.0f0f0...', '..fff.666', '.sssss6c6', 'fsssssf66', '.sssss.0.', '.s...s.0.', '.0...0.00'],
  plug:   ['.7777.', '7.0.07', '7.0.07', '777777', '..66..', '..66..', '...6..'],
  baby:   ['..000....', '.0fff0...', '.0f0f0...', '..fff....', '.sssss.e.', 'fsssssfef', '.sssss.e.', '.s...s...', '.0...0...'],
  dog:    ['......44', '4....404', '4444444.', '.444444.', '.4.4.44.', '.0.0.00.'],
  bed:    ['gggggg', 'g7777g', 'g7c77g', 'g7777g', 'g7777g', 'g7777g', 'g7777g', 'gggggg'],
  mat:    ['dddd', 'd77d', 'dddd', 'dddd', 'dddd', 'dddd'],
  desk:   ['...00...', '..0ff0..', '..ffff..', '.cccccc.', '44444444', '4......4', '4......4'],
  queue:  ['.0..0..0', '0f00f00f', '.s..s..s', 'sss sss s', '.s..s..s'],
  cross:  ['77777777', '77788777', '77788777', '78888887', '78888887', '77788777', '77788777', '77777777'],
  box:    ['44444444', '49999994', '44444444', '49999994', '49999994', '49944994', '49999994', '44444444'],
  bottle: ['...ee...', '...ee...', '..7777..', '..7cc7..', '..7cc7..', '..7cc7..', '..7777..'],
  hanger: ['...00...', '....0...', '...0....', '..0.0...', '.0...0..', '0000000.'],
  ball:   ['..aaaa..', '.a8888a.', 'a8aaaa8a', 'a8aaaa8a', 'a8aaaa8a', '.a8888a.', '..aaaa..'],
  mask:   ['0......0', '.077770.', '07777770', '07666670', '07777770', '.077770.'],
  paw:    ['.4..4..', '44..44.', '.......', '4.44.4.', '..444..', '.44444.', '.44444.', '..4.4..'],
  toilet: ['.6666..', '.6776..', '.6666..', '6777776', '6777776', '.67776.', '..666..', '..666..'],
  shower: ['66666...', '6....6..', '.....66.', '....c.c.', '...c.c.c', '..c.c.c.', '...c.c..', '....c...'],
  trash:  ['.000000.', '00000000', '.066660.', '.060606.', '.060606.', '.060606.', '.066660.'],
  info:   ['.cccccc.', 'cc7777cc', 'ccc77ccc', 'ccc77ccc', 'ccc77ccc', '.cccccc.'],
  light:  ['.aaaa.', 'aa77aa', 'a7777a', 'aa77aa', '.aaaa.', '..55..', '.5..5.', '5....5'],
  stage:  ['44444444', '4g4g4g4g', '44444444'],
};
