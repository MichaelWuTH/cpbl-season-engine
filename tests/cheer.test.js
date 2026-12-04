'use strict';
// 內容頁規格書 DoD 1（篩選）、DoD 2（排序）。先寫測試再寫程式；數字全部手算，寫在每列旁邊。
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../content/cheer.js');

const NOW = Date.parse('2026-12-01T00:00:00Z');
const DAY = 864e5;
const ago = (days) => new Date(NOW - days * DAY).toISOString();

// 虛構設定：一隊用播放清單、一隊用關鍵字、聯盟頻道用清單＋隊名對應
const CFG = {
  window: { minDays: 3, maxDays: 90 },
  channels: [
    { channelId: 'UC_BRO', team: '中信兄弟', playlists: ['PL_PS'], keywords: [] },
    { channelId: 'UC_MON', team: '樂天桃猿', playlists: [], keywords: ['Rakuten Girls', '樂天女孩'] },
    { channelId: 'UC_CPBL', team: null, playlists: ['PL_CPBL_CHEER'], keywords: [] },
  ],
  // 聯盟頻道的影片用標題裡的啦啦隊名分到各隊；對不到的歸聯盟類
  teamAliases: { '中信兄弟': ['Passion Sisters'], '樂天桃猿': ['Rakuten Girls', '樂天女孩'] },
  exclude: { videoIds: ['v_ex'], titleKeywords: ['精華', 'Highlights'] },
};
const v = (id, channelId, title, extra) => Object.assign({ id, channelId, title, playlists: [], publishedAt: ago(10), views: 1000 }, extra);

/* DoD 1：篩選。黑盒表：影片 → 預期分到哪一隊（null＝不是啦啦隊影片） */
const SELECT_TABLE = [
  ['有清單的頻道：在啦啦隊清單內', v('a1', 'UC_BRO', '開場舞', { playlists: ['PL_PS'] }), '中信兄弟'],
  ['有清單的頻道：不在清單內，即使標題有隊名也不收', v('a2', 'UC_BRO', 'Passion Sisters 應援'), null],
  ['無清單的頻道：標題含關鍵字', v('a3', 'UC_MON', 'Rakuten Girls 應援曲'), '樂天桃猿'],
  ['無清單的頻道：關鍵字不分大小寫', v('a4', 'UC_MON', 'rakuten girls 跳舞'), '樂天桃猿'],
  ['無清單的頻道：標題沒有關鍵字', v('a5', 'UC_MON', '十二月球迷見面會'), null],
  ['排除清單：標題含排除字', v('a6', 'UC_MON', 'Rakuten Girls 精華'), null],
  ['排除清單：排除字不分大小寫', v('a7', 'UC_MON', 'Rakuten Girls highlights'), null],
  ['排除清單：影片 ID 在排除清單，即使在啦啦隊清單內', v('v_ex', 'UC_BRO', '開場舞', { playlists: ['PL_PS'] }), null],
  ['聯盟頻道：標題含某隊啦啦隊名 → 分到該隊', v('a9', 'UC_CPBL', '明星賽 Passion Sisters', { playlists: ['PL_CPBL_CHEER'] }), '中信兄弟'],
  ['聯盟頻道：對不到隊名 → 聯盟類', v('a10', 'UC_CPBL', '明星賽 啦啦隊聯合演出', { playlists: ['PL_CPBL_CHEER'] }), C.LEAGUE],
  ['聯盟頻道：不在清單內', v('a11', 'UC_CPBL', '明星賽 Passion Sisters'), null],
  ['不在 7 個官方頻道內', v('a12', 'UC_OTHER', 'Passion Sisters', { playlists: ['PL_PS'] }), null],
];
for (const [name, video, want] of SELECT_TABLE) {
  test('篩選｜' + name, () => assert.equal(C.classify(video, CFG), want));
}

/* 成員名字：球隊頻道標題只寫成員名字也算；聯盟頻道靠成員名字分隊。名單在 members，每年依陣容更新 */
const CFG_M = Object.assign({}, CFG, {
  channels: CFG.channels.concat([{ channelId: 'UC_FUB', team: '富邦悍將', playlists: [], keywords: ['Fubon Angels', 'FubonAngels', '中場舞', '開場舞', '熱舞'] }]),
  members: { '富邦悍將': ['李雅英', '李珠珢', '南珉貞'], '樂天桃猿': ['廉世彬'] },
});
const MEMBER_TABLE = [
  // 以下四列為 2026-12-02 使用者提供的富邦官方頻道真實影片標題
  ['真實標題：只寫成員名字', v('m1', 'UC_FUB', '09/27 #李雅英 化身漂亮小惡魔× #李珠珢 甜美小天使 同台甜炸新莊城堡！'), '富邦悍將'],
  ['真實標題：成員名字＋中場舞', v('m2', 'UC_FUB', '09/28 富邦五公主 #南珉貞 #李雅英 #李珠珢 #李晧禎 #朴星垠 合體中場舞 你可以不看嗎?'), '富邦悍將'],
  ['真實標題：#FubonAngels', v('m3', 'UC_FUB', '10/04 整季有你們真好！主場最終戰 #FubonAngels 陪我們跳到最後一刻！'), '富邦悍將'],
  ['真實標題：#FubonAngels 熱舞開場', v('m4', 'UC_FUB', '09/04 悍將中學開課啦！#FubonAngels 熱舞開場！'), '富邦悍將'],
  ['表演用語：只有中場舞', v('m5', 'UC_FUB', '新莊城堡中場舞'), '富邦悍將'],
  ['別隊成員出現在本隊頻道，仍算本隊頻道的球隊', v('m6', 'UC_FUB', '客場 廉世彬 來新莊'), '富邦悍將'],
  ['球隊頻道：沒有關鍵字也沒有成員名字', v('m7', 'UC_FUB', '范國宸全壘打合集'), null],
  ['聯盟頻道：靠成員名字分到該隊', v('m8', 'UC_CPBL', '明星賽 廉世彬 舞台', { playlists: ['PL_CPBL_CHEER'] }), '樂天桃猿'],
];
for (const [name, video, want] of MEMBER_TABLE) {
  test('成員名字｜' + name, () => assert.equal(C.classify(video, CFG_M), want));
}

/* DoD 1：候選範圍。上架滿 3 天、90 天內（含兩端） */
const WINDOW_TABLE = [
  ['上架 2.9 天：未滿 3 天', 2.9, false],
  ['上架剛好 3 天', 3, true],
  ['上架 45 天', 45, true],
  ['上架剛好 90 天', 90, true],
  ['上架 90.1 天：超過 90 天', 90.1, false],
  ['上架時間在未來（時鐘誤差）', -1, false],
];
for (const [name, days, want] of WINDOW_TABLE) {
  test('候選範圍｜' + name, () => assert.equal(C.inWindow(ago(days), NOW, CFG.window), want));
}
test('候選範圍｜上架時間無法辨識 → 不排', () => assert.equal(C.inWindow('not-a-date', NOW, CFG.window), false));

/* DoD 2：日均觀看＝觀看數 ÷ 上架天數（天數取實際經過時間，不取整） */
test('日均觀看｜手算', () => {
  assert.equal(C.dailyViews(3000, ago(3), NOW), 1000);   // 3000 / 3
  assert.equal(C.dailyViews(9000, ago(10), NOW), 900);   // 9000 / 10
  assert.equal(C.dailyViews(6000, ago(4.8), NOW), 1250); // 6000 / 4.8
  assert.equal(C.dailyViews('45000', ago(90), NOW), 500); // API 回傳字串也要能算
  assert.equal(C.dailyViews(undefined, ago(5), NOW), 0);  // 隱藏觀看數 → 0
});

/* DoD 2：排序。總榜混排、篩選、上限 20、同分規則 */
const RANK_VIDEOS = [
  v('r_a', 'UC_BRO', '開場舞', { playlists: ['PL_PS'], views: 3000, publishedAt: ago(3) }),       // 1000/天
  v('r_b', 'UC_MON', 'Rakuten Girls', { views: 9000, publishedAt: ago(10) }),                     // 900/天
  v('r_c', 'UC_CPBL', '聯合演出', { playlists: ['PL_CPBL_CHEER'], views: 45000, publishedAt: ago(90) }), // 500/天，聯盟類
  v('r_d', 'UC_MON', 'Rakuten Girls', { views: 99999, publishedAt: ago(1) }),                     // 未滿 3 天，不排
  v('r_e', 'UC_BRO', '應援', { playlists: ['PL_PS'], views: 4000, publishedAt: ago(4) }),          // 1000/天，與 r_a 同分但總觀看較多
  v('r_f', 'UC_MON', '見面會', { views: 1e6, publishedAt: ago(5) }),                               // 不是啦啦隊影片
  v('r_g', 'UC_BRO', '舊影片', { playlists: ['PL_PS'], views: 1e6, publishedAt: ago(120) }),       // 超過 90 天
];

test('排序｜總榜依日均觀看由高到低，同分時總觀看多者在前，聯盟類混排', () => {
  const ranked = C.buildRanking(RANK_VIDEOS, CFG, NOW);
  assert.deepEqual(ranked.map((r) => r.id), ['r_e', 'r_a', 'r_b', 'r_c']);
  assert.deepEqual(ranked.map((r) => r.dailyViews), [1000, 1000, 900, 500]);
  assert.deepEqual(ranked.map((r) => r.team), ['中信兄弟', '中信兄弟', '樂天桃猿', C.LEAGUE]);
});

test('排序｜同日均、同總觀看時依影片 ID，結果固定', () => {
  const twins = [
    v('z2', 'UC_BRO', 'x', { playlists: ['PL_PS'], views: 500, publishedAt: ago(5) }),
    v('z1', 'UC_BRO', 'x', { playlists: ['PL_PS'], views: 500, publishedAt: ago(5) }),
  ];
  assert.deepEqual(C.buildRanking(twins, CFG, NOW).map((r) => r.id), ['z1', 'z2']);
});

test('排序｜隊伍篩選只留該隊，聯盟類不出現在隊伍篩選', () => {
  const ranked = C.buildRanking(RANK_VIDEOS, CFG, NOW);
  assert.deepEqual(C.top(ranked, { team: '中信兄弟' }).map((r) => r.id), ['r_e', 'r_a']);
  assert.deepEqual(C.top(ranked, { team: C.LEAGUE }).map((r) => r.id), []);
  assert.deepEqual(C.top(ranked, {}).map((r) => r.id), ['r_e', 'r_a', 'r_b', 'r_c']);
});

test('排序｜某隊在候選範圍內沒有影片 → 空陣列（畫面顯示提示）', () => {
  const ranked = C.buildRanking(RANK_VIDEOS, CFG, NOW);
  assert.deepEqual(C.top(ranked, { team: '味全龍' }), []);
});

test('排序｜總榜最多 20 名，名次從 1 連號', () => {
  const many = Array.from({ length: 25 }, (_, i) => v('m' + String(i).padStart(2, '0'), 'UC_BRO', 'x', { playlists: ['PL_PS'], views: 1000 * (i + 1), publishedAt: ago(10) }));
  const list = C.top(C.buildRanking(many, CFG, NOW), {});
  assert.equal(list.length, 20);
  assert.equal(list[0].id, 'm24'); // 25000 / 10 = 2500，最高
  assert.equal(list[19].id, 'm05'); // 第 20 名：6000 / 10 = 600
  assert.deepEqual(list.map((r) => r.rank), Array.from({ length: 20 }, (_, i) => i + 1));
});

test('排序｜不改動輸入的影片物件', () => {
  const input = [v('p1', 'UC_BRO', 'x', { playlists: ['PL_PS'], views: 100, publishedAt: ago(5) })];
  const snapshot = JSON.stringify(input);
  C.buildRanking(input, CFG, NOW);
  assert.equal(JSON.stringify(input), snapshot);
});

/* 真實設定（config/content.json）：排除非跳舞內容與賽後表演，同時確認正常跳舞影片沒有被誤傷 */
const fs = require('node:fs');
const path = require('node:path');
const REAL_CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'content.json'), 'utf8'));

const REAL_CFG_TABLE = [
  ['排除：去你家蹭一下（樂天）', v('rc_ex1', 'UC93Ws4xytT8SawPOePIgqlQ', '【去你家蹭一下】首次開箱韓援宿舍閨房！#金佳垠 #廉世彬 #高佳彬 #籃籃 #aby'), null],
  ['排除：台北龍總玩 EP5（味全）', v('rc_ex2', 'UCz7KmzFeewFNZDVoRdM5I_Q', '【台北龍總玩EP5】誰是南京復興站的下午茶霸主？權喜原 vs 菲菲征服上班族的胃！'), null],
  ['排除：UG生活FUN送中 S2 EP19（統一）', v('rc_ex3', 'UC1tHuRanhZ8i4fEKSNhhNJQ', '【UG生活FUN送中】S2 EP19 | 進擊的匹克球女神 | Unigirls | UG女孩'), null],
  ['排除：UG生活FUN送中 S2 E13（統一）', v('rc_ex4', 'UC1tHuRanhZ8i4fEKSNhhNJQ', '【UG生活FUN送中】S2 E13 | 趙娟週一日釣蝦生存戰 | Unigirls | UG女孩'), null],
  ['排除：UG生活FUN送中 S2 EP18（統一）', v('rc_ex5', 'UC1tHuRanhZ8i4fEKSNhhNJQ', '【UG生活FUN送中】S2 EP18 | UG Give Me Five再出擊！(下) | Unigirls | UG女孩'), null],
  ['排除：9/26 賽後表演（台鋼）', v('rc_ex6', 'UCVBlrH9PZRWtgrfcrjmXZMA', '【9/26賽後】Wing Stars表演：#安芝儇'), null],
  ['排除：9/25 賽後表演（台鋼）', v('rc_ex7', 'UCVBlrH9PZRWtgrfcrjmXZMA', '【9/25賽後】Wing Stars表演：#安芝儇 〈我只在乎你〉'), null],
  ['保留：9/27 賽前開場表演（台鋼）', v('rc_ok1', 'UCVBlrH9PZRWtgrfcrjmXZMA', '【9/27賽前】Wing Stars 開場表演〈NOBODY〉'), '台鋼雄鷹'],
  ['保留：小龍女開場舞蹈（味全）', v('rc_ok2', 'UCz7KmzFeewFNZDVoRdM5I_Q', '【2026台灣大賽嗨賴】10/18 G2 小龍女全新單曲首發！帶來精彩的開場舞蹈✨'), '味全龍'],
  ['保留：富邦五公主合體中場舞（富邦）', v('rc_ok3', 'UCRMJiV43bd2w-g9olgC7zhA', '09/28 富邦五公主 #南珉貞 #李雅英 #李珠珢 #李晧禎 #朴星垠 合體中場舞 你可以不看嗎?'), '富邦悍將'],
  ['保留：邊荷律、Saya 中場舞（兄弟）', v('rc_ok4', 'UCMNRAapvcYtQks_QmfiTGkA', '【易遊網爪嗨賴】09/19 甜度破表！邊荷律、Saya 帶來超精彩中場舞！CTBC Brothers 中信兄弟'), '中信兄弟'],
];
for (const [name, video, want] of REAL_CFG_TABLE) {
  test('真實設定｜' + name, () => assert.equal(C.classify(video, REAL_CFG), want));
}

/* 切片 5b：總觀看數排行。top(ranked, { sort: 'views' }) 依總觀看數排序；同分比日均觀看，再同分比 id。 */
const R = (id, team, views, dailyViews) => ({ id, team, views, dailyViews });
const RANKED = [ // 已依日均排序（buildRanking 的輸出順序）
  R('d1', '中信兄弟', 3000, 500),
  R('d2', '味全龍', 9000, 300),
  R('d3', '中信兄弟', 9000, 200),
  R('d4', C.LEAGUE, 12000, 150),
  R('d5', '味全龍', 500, 100),
];
test('總觀看排行｜不給 sort 時維持日均順序（相容舊行為）', () => {
  assert.deepEqual(C.top(RANKED, {}).map((r) => r.id), ['d1', 'd2', 'd3', 'd4', 'd5']);
});
test('總觀看排行｜sort=views 依總觀看數由高到低；同為 9000 時日均 300 的 d2 排在 200 的 d3 前', () => {
  assert.deepEqual(C.top(RANKED, { sort: 'views' }).map((r) => r.id), ['d4', 'd2', 'd3', 'd1', 'd5']);
});
test('總觀看排行｜名次 rank 依新順序從 1 重編', () => {
  assert.deepEqual(C.top(RANKED, { sort: 'views' }).map((r) => r.rank), [1, 2, 3, 4, 5]);
});
test('總觀看排行｜可與球隊篩選、limit 並用；聯盟類不進球隊榜', () => {
  assert.deepEqual(C.top(RANKED, { sort: 'views', team: '中信兄弟' }).map((r) => r.id), ['d3', 'd1']);
  assert.deepEqual(C.top(RANKED, { sort: 'views', limit: 2 }).map((r) => r.id), ['d4', 'd2']);
});
test('總觀看排行｜總觀看與日均都同分時比 id（字典序小的在前）', () => {
  const tie = [R('zz', '味全龍', 100, 10), R('aa', '味全龍', 100, 10)];
  assert.deepEqual(C.top(tie, { sort: 'views' }).map((r) => r.id), ['aa', 'zz']);
});
test('總觀看排行｜不修改輸入陣列的順序', () => {
  const copy = RANKED.map((r) => r.id);
  C.top(RANKED, { sort: 'views' });
  assert.deepEqual(RANKED.map((r) => r.id), copy);
});
