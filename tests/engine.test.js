'use strict';
// 規格書「驗收與測試」清單，依寫成順序排列。執行：node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../engine/engine.js');
const B = require('../engine/backtest.js');
const { makeSeason } = require('../tools/synthetic.js');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/playoff-2026.json'), 'utf8'));
const FAST = { nSims: 300, k: 100, seed: 7 };
const season = () => B.normalize(makeSeason({ seed: 11 }));

/* 1. 對帳測試 */
test('對帳：逐場累加與團隊成績頁逐欄一致時通過，差一支安打就抓得到', () => {
  const raw = makeSeason({ seed: 3, games: 60 });
  const fields = B.BAT_FIELDS;
  const totals = new Map();
  for (const r of raw.batting) {
    if (!totals.has(r.pid)) totals.set(r.pid, Object.assign({ pid: r.pid, name: r.name }, Object.fromEntries(fields.map((f) => [f, 0]))));
    for (const f of fields) totals.get(r.pid)[f] += r[f];
  }
  const official = Array.from(totals.values());
  assert.deepEqual(B.reconcile(raw.batting, official, fields), []);

  official[0].H += 1;
  const diffs = B.reconcile(raw.batting, official, fields);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].field, 'H');
  assert.equal(diffs[0].official - diffs[0].boxSum, 1);

  official[0].H -= 1;
  const missing = B.reconcile(raw.batting.filter((r) => r.pid !== official[1].pid), official, fields);
  assert.ok(missing.some((d) => d.pid === official[1].pid && d.field === '*'));
});

/* 2. 防偷看未來 */
test('防偷看未來：狀態只含比賽日早於預測日的場次', () => {
  const data = season();
  const target = data.games[200];
  const state = B.buildState(data, target.date);
  const before = data.games.filter((g) => g.date < target.date).length;
  assert.equal(state.nGames, before);
  assert.ok(state.lastDate < target.date);
});

test('防偷看未來：刻意放在未來的假資料不影響第 n 場的預測', () => {
  const raw = makeSeason({ seed: 11 });
  const clean = B.normalize(raw);
  const target = clean.games[150];
  const lineup = B.announcedLineup(clean, target, target.home);

  // 假場次：場次號很小（像延賽補賽）、日期在第 n 場之後，主隊打者每人 20 打數 20 支全壘打
  const fake = { sno: 9999, date: '2026-12-31', home: target.home, away: target.away, homeScore: 99, awayScore: 0, park: 'X' };
  const poisoned = {
    games: raw.games.concat([Object.assign({}, fake, { sno: 0 })]),
    batting: raw.batting.concat(lineup.lineup.map((pid, i) => ({ sno: 0, team: target.home, pid, name: 'x', order: i + 1, AB: 20, H: 20, '2B': 0, '3B': 0, HR: 20, BB: 0, IBB: 0, HBP: 0, SO: 0, SH: 0, SF: 0 }))),
    pitching: raw.pitching.concat([{ sno: 0, team: target.away, pid: 'FAKE', name: 'x', seq: 1, BF: 180, H: 180, HR: 180, BB: 0, IBB: 0, HBP: 0, SO: 0, OUTS: 0 }]),
  };
  const dirty = B.normalize(poisoned);

  const predict = (data) => {
    for (const ev of B.walk(data, FAST, CFG)) if (ev.type === 'pred' && ev.pred.sno === target.sno) return ev.pred;
    throw new Error('找不到目標場次');
  };
  const a = predict(clean), b = predict(dirty);
  assert.equal(b.p, a.p);
  assert.equal(b.pA, a.pA);
  assert.equal(b.pB, a.pB);

  // 反向確認：同一筆假資料若放在第 n 場之前，預測就會變（代表上面的相等不是巧合）
  poisoned.games[poisoned.games.length - 1].date = '2026-03-01';
  const c = predict(B.normalize(poisoned));
  assert.ok(c.p > a.p + 0.05, `假資料放在過去時主隊勝率應明顯上升（${a.p} → ${c.p}）`);
});

test('防偷看未來：逐日前進的狀態與「截至該日」重建的狀態一致', () => {
  const data = season();
  let seen = 0;
  for (const ev of B.walk(data, FAST, CFG)) {
    if (ev.type !== 'date' || ++seen % 40 !== 0) continue;
    const rebuilt = B.buildState(data, ev.date);
    assert.equal(ev.state.nGames, rebuilt.nGames);
    assert.deepEqual(ev.state.lgBat, rebuilt.lgBat);
    assert.deepEqual(ev.state.home, rebuilt.home);
  }
  assert.ok(seen > 100);
});

/* 前一季起始能力值 */
test('前一季：權重 0 時球員仍從聯盟平均開始；有權重時開幕戰的預測就不再是五五波', () => {
  const prevData = B.normalize(makeSeason({ seed: 21 }));
  const data = B.normalize(makeSeason({ seed: 21, startDate: '2027-03-27' })); // 同一批球員的下一季
  const prev = B.seasonSummary(prevData);
  assert.equal(prev.games, 360);
  const first = (o) => { for (const ev of B.walk(data, Object.assign({}, FAST, o), CFG)) if (ev.type === 'pred') return ev.pred; };
  const plain = first({}), zero = first({ prev, prevWeight: 0 }), half = first({ prev, prevWeight: 0.5 });
  assert.ok(Math.abs(zero.p - plain.p) < 0.05, '權重 0 時球員不帶前一季數據，只差在聯盟平均改用前一季的');
  assert.ok(Math.abs(half.p - zero.p) > Math.abs(zero.p - plain.p), '有權重時預測才真正拉開');
  assert.ok(Math.abs(plain.p - 0.5) < 0.06, '沒有任何資料時，開幕戰接近五五波');
  assert.notEqual(half.p, plain.p);
  const r0 = B.runBacktest(data, FAST, CFG), r1 = B.runBacktest(data, Object.assign({}, FAST, { prev }), CFG);
  assert.ok(r1.bs.engine < r0.bs.engine, `合成賽季的球員能力不變，帶入前一季應該更準（${r0.bs.engine} → ${r1.bs.engine}）`);
});

test('前一季：摘要只含那一季，且不會把本季的未來資料帶進來', () => {
  const prevData = B.normalize(makeSeason({ seed: 21 }));
  const data = B.normalize(makeSeason({ seed: 22, startDate: '2027-03-27' }));
  const prev = B.seasonSummary(prevData);
  assert.ok(prev.lastDate < data.games[0].date, '前一季最後一場早於本季第一場');
  const target = data.games[100];
  const state = B.buildState(data, target.date, { prev });
  assert.equal(state.prev, prev);
  assert.equal(state.nGames, data.games.filter((g) => g.date < target.date).length);
});

/* 3. 守恆檢查 */
function evenTeam(p) { return { lineup: new Array(9).fill(p), starter: p, bullpen: p, starterBF: 24 }; }

test('守恆：每個半局恰好三個出局（再見結束的半局除外）', () => {
  const lg = E.DEFAULT_LEAGUE;
  const m = E.prepareMatchup(evenTeam(lg), evenTeam(lg), lg, CFG);
  const rand = E.makeRng(1);
  let halves = 0, walkoffs = 0, ties = 0;
  for (let i = 0; i < 20000; i++) {
    const trace = [];
    const [hr, ar, inn] = E.simGame(m, rand, null, trace);
    trace.forEach((h, j) => {
      halves++;
      if (h.walkoff) {
        walkoffs++;
        assert.ok(!h.top && h.inn >= 9 && j === trace.length - 1 && hr > ar, '再見只會發生在九局以後的下半局、且是最後一個半局');
        assert.ok(h.outs < 3);
      } else assert.equal(h.outs, 3);
    });
    assert.ok(inn >= 9 && inn <= 12);
    if (hr === ar) { ties++; assert.equal(inn, 12); }
    const tops = trace.filter((h) => h.top).length, bottoms = trace.length - tops;
    assert.equal(tops, inn);
    assert.ok(bottoms === inn || (bottoms === inn - 1 && hr > ar), '只有主隊領先時才不打最後的下半局');
  }
  assert.ok(walkoffs > 0 && ties > 0 && halves > 0);
});

test('守恆：模擬出的全聯盟得分總和等於失分總和', () => {
  const data = season();
  let ev;
  for (const e of B.walk(data, FAST, CFG)) if (e.type === 'date' && e.done >= 120) { ev = e; break; }
  const played = data.games.filter((g) => g.date < ev.date);
  const remaining = data.games.filter((g) => g.date >= ev.date).map((g) => ({ sno: g.sno, home: g.home, away: g.away, pH: 0.48, pT: 0.02, pool: { H: [6, 2, 4, 3], A: [1, 5], T: [3, 3] } }));
  const sim = E.simulateSeason({ teams: data.teams, played, remaining, cfg: CFG, nSims: 500, rand: E.makeRng(5) });
  assert.equal(sim.runsFor, sim.runsAgainst);
  const w = sim.teams.reduce((s, t) => s + t.wins, 0), l = sim.teams.reduce((s, t) => s + t.losses, 0);
  assert.ok(Math.abs(w - l) < 1e-6, '全聯盟勝場總和等於敗場總和');
  const po = sim.teams.reduce((s, t) => s + t.playoff, 0);
  assert.ok(Math.abs(po - 3) < 1e-9, '每次模擬恰好三隊晉級');
  assert.ok(Math.abs(sim.teams.reduce((s, t) => s + t.direct, 0) - 1) < 1e-9);
});

/* 4. 手算解析解 */
test('解析解：兩隊能力完全相同且無主場優勢，勝率收斂到 50%', () => {
  const lg = E.DEFAULT_LEAGUE;
  const p = E.makeAbility([30, 12, 25, 8, 1, 4, 70], lg, 50).p; // 不是聯盟平均的任意球員
  const m = E.prepareMatchup(evenTeam(p), evenTeam(p), lg, CFG);
  const N = 400000;
  const wp = E.winProb(m, N, E.makeRng(2026));
  const p0 = E.homeExpectation(E.applyHomeAdvantage(wp, 0));
  const se = Math.sqrt(0.25 / N);
  assert.ok(Math.abs(p0 - 0.5) < 4 * se, `主隊勝率 ${p0} 應在 0.5 ± ${(4 * se).toFixed(4)} 內`);
  assert.ok(Math.abs(wp.pH - wp.pA) < 8 * se);
  assert.ok(wp.meanA > wp.meanH, '主隊領先時不打九下，平均得分略少於客隊');
});

test('合成機率：打者或投手是聯盟平均時，結果等於對方的機率', () => {
  const lg = E.DEFAULT_LEAGUE;
  const x = [0.25, 0.07, 0.15, 0.05, 0.005, 0.03, 0.445];
  E.combine(x, lg, lg).forEach((v, i) => assert.ok(Math.abs(v - x[i]) < 1e-12));
  E.combine(lg, x, lg).forEach((v, i) => assert.ok(Math.abs(v - x[i]) < 1e-12));
});

test('小樣本拉回：k 越大越靠近聯盟平均；沒有打席時等於聯盟平均', () => {
  const lg = E.DEFAULT_LEAGUE;
  const c = [0, 0, 0, 0, 0, 10, 0]; // 10 打席全是全壘打
  assert.deepEqual(E.makeAbility(null, lg, 100).p, lg);
  assert.deepEqual(E.makeAbility(null, lg, 0).p, lg);
  const hr = (k) => E.makeAbility(c, lg, k).p[5];
  assert.equal(hr(0), 1);
  assert.ok(hr(50) > hr(200) && hr(200) > lg[5]);
  assert.ok(Math.abs(hr(90) - (10 + 90 * lg[5]) / 100) < 1e-12);
});

test('能力表：打者與投手計數對得上打席數', () => {
  const b = E.batterCounts({ AB: 4, H: 2, '2B': 1, '3B': 0, HR: 1, BB: 1, IBB: 0, HBP: 1, SO: 1, SH: 1, SF: 1 });
  assert.deepEqual(b, [1, 2, 0, 1, 0, 1, 2]); // 打席 = 打數 4 + 保送死球 2 + 犧飛 1；犧打不計
  const p = E.pitcherCounts({ BF: 30, H: 8, HR: 2, BB: 3, IBB: 0, HBP: 1, SO: 6 }, { d: 0.2, t: 0.05 });
  assert.ok(Math.abs(E.sum7(p) - 30) < 1e-9);
  assert.ok(Math.abs(p[3] - 1.2) < 1e-9 && Math.abs(p[4] - 0.3) < 1e-9 && p[5] === 2);
});

/* 5–6. 基準線與 Brier */
test('基準線 A：已發生場次的主場勝率（和局算 0.5），沒有場次時 0.5', () => {
  const s = B.createState();
  assert.equal(B.baselineA(s), 0.5);
  s.home = { g: 10, hw: 5.5 };
  assert.equal(B.baselineA(s), 0.55);
});

test('基準線 B：兩隊當下勝率以 log5 合成', () => {
  const s = B.createState();
  assert.equal(B.baselineB(s, 'X', 'Y'), 0.5);
  s.team.set('X', { w: 6, l: 4, t: 1 });
  s.team.set('Y', { w: 4, l: 6, t: 0 });
  assert.ok(Math.abs(B.baselineB(s, 'X', 'Y') - 0.36 / 0.52) < 1e-12);
  assert.ok(Math.abs(B.baselineB(s, 'X', 'Y') + B.baselineB(s, 'Y', 'X') - 1) < 1e-12);
  assert.equal(B.baselineB(s, 'X', 'Z'), 0.6); // 對手還沒比賽 → 以 0.5 計
});

test('Brier：和局以 o = 0.5 計', () => {
  const rows = [{ p: 0.7, o: 1 }, { p: 0.7, o: 0 }, { p: 0.6, o: 0.5 }];
  assert.ok(Math.abs(B.brier(rows, 'p') - (0.09 + 0.49 + 0.01) / 3) < 1e-12);
});

/* 季後賽資格設定 */
const row = (i, w, l, rs, ra) => ({ i, w, l, t: 0, rs: rs || 100, ra: ra || 100, g: w + l });
test('季後賽：全年第一直晉；另一半季冠軍對全年最佳的非冠軍隊，半季冠軍先拿 1 勝', () => {
  const h1 = [row(0, 40, 20), row(1, 35, 25), row(2, 30, 30), row(3, 25, 35)];
  const h2 = [row(0, 30, 30), row(1, 34, 26), row(2, 38, 22), row(3, 18, 42)];
  const r = E.decidePlayoffs([h1, h2], CFG, E.makeRng(1));
  assert.deepEqual(r.halfChampions, [0, 2]);
  assert.equal(r.direct, 0);            // 全年 70 勝
  assert.deepEqual(r.challenge.sort(), [1, 2]);
  assert.equal(r.challengeAdvantage, 2); // 下半季冠軍
});
test('季後賽：同隊雙半季冠軍直晉並先拿 1 勝，全年第二、第三打挑戰賽', () => {
  const h1 = [row(0, 40, 20), row(1, 35, 25), row(2, 30, 30), row(3, 15, 45)];
  const h2 = [row(0, 41, 19), row(1, 30, 30), row(2, 33, 27), row(3, 16, 44)];
  const r = E.decidePlayoffs([h1, h2], CFG, E.makeRng(1));
  assert.equal(r.direct, 0);
  assert.equal(r.directAdvantage, true);
  assert.deepEqual(r.challenge, [1, 2]); // 全年 65 勝、63 勝
  assert.equal(r.challengeAdvantage, null);
});
test('季後賽：半季三隊同勝率時，失分率最低者為種子', () => {
  const h1 = [row(0, 30, 30, 100, 90), row(1, 30, 30, 100, 80), row(2, 30, 30, 100, 95), row(3, 10, 50)];
  const h2 = [row(0, 20, 40), row(1, 20, 40), row(2, 20, 40), row(3, 60, 0)];
  // 種子（隊 1）只需贏一場，另兩隊要連贏兩場：實力相同時種子奪冠機率 1/2
  let seed = 0;
  const rand = E.makeRng(9), N = 4000;
  for (let i = 0; i < N; i++) if (E.decidePlayoffs([h1, h2], CFG, rand).halfChampions[0] === 1) seed++;
  assert.ok(Math.abs(seed / N - 0.5) < 0.04, `種子奪冠率 ${seed / N}`);
});
test('季後賽：半季切分依場次號', () => {
  assert.equal(E.halfIndex(CFG, 180), 0);
  assert.equal(E.halfIndex(CFG, 181), 1);
  assert.equal(E.halfIndex(CFG, 361), -1);
  assert.throws(() => E.validateConfig(Object.assign({}, CFG, { directSeed: 'whatever' })));
});

/* 端到端：合成賽季（不是驗收；驗收要用真實的 2026 逐場資料） */
test('端到端：合成賽季上回測跑得完，季末季後賽機率收斂到 0 或 1', () => {
  const data = season();
  const r = B.analyze(data, CFG, Object.assign({}, FAST, { everyDays: 30, nSeasonSims: 2000, nGameSims: 400 }));
  assert.equal(r.backtest.n, 360);
  for (const k of ['engine', 'A', 'B']) assert.ok(r.backtest.bs[k] > 0.15 && r.backtest.bs[k] < 0.35, `${k} = ${r.backtest.bs[k]}`);
  const first = r.curve.points[0], last = r.curve.points[r.curve.points.length - 1];
  first.teams.forEach((t) => assert.ok(Math.abs(t.playoff - 0.5) < 0.08, '開季前各隊資料相同，機率應接近 3/6'));
  assert.equal(last.remaining, 0);
  assert.ok(Math.abs(last.teams.reduce((s, t) => s + t.playoff, 0) - 3) < 1e-9);
});
