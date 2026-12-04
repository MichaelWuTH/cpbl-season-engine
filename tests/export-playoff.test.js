'use strict';
// 第一頁公開版：只發布計算結果（每週機率、當時戰績、回測 Brier），不發布任何逐場資料。
const test = require('node:test');
const assert = require('node:assert/strict');
const { toPublic, VERSION } = require('../tools/export-playoff.js');

const data = { games: [
  { sno: 1, date: '2026-03-28', home: 'A', away: 'B', hs: 3, as: 1, park: 'X', played: true },
  { sno: 2, date: '2026-03-29', home: 'B', away: 'A', hs: 2, as: 5, park: 'Y', played: true },
  { sno: 3, date: '2026-04-05', home: 'A', away: 'B', hs: 4, as: 4, park: 'X', played: true },
  { sno: 4, date: '2026-04-06', home: 'B', away: 'A', hs: null, as: null, park: 'Y', played: false },
] };
const R = {
  curve: { teams: ['A', 'B'], points: [
    { date: '2026-03-28', played: 0, remaining: 4, record: [{ w: 0, l: 0, t: 0 }, { w: 0, l: 0, t: 0 }],
      teams: [{ team: 'A', playoff: 0.123456, direct: 0.01, halfChampion: [0.1, 0.2], wins: 50.5, losses: 60.1 },
        { team: 'B', playoff: 0.876544, direct: 0.5, halfChampion: [0.3, 0.4], wins: 60.1, losses: 50.5 }] },
    { date: null, played: 3, remaining: 1, record: [{ w: 2, l: 0, t: 1 }, { w: 0, l: 2, t: 1 }],
      teams: [{ team: 'A', playoff: 1, direct: 0.99996, halfChampion: [1, 1], wins: 3, losses: 0 },
        { team: 'B', playoff: 0, direct: 0, halfChampion: [0, 0], wins: 0, losses: 3 }] },
  ] },
  backtest: { n: 3, bs: { engine: 0.2412345, A: 0.25, B: 0.26 }, pass: true,
    rows: [{ sno: 1, date: '2026-03-28', home: 'A', away: 'B', p: 0.6, pA: 0.5, pB: 0.5, o: 1, hs: 3, as: 1 }] },
};
const OPTS = { k: 25, nSims: 2000, everyDays: 7, nGameSims: 800, nSeasonSims: 10000, prev: { games: 360, other: 'x' } };
const NOW = '2026-12-05T01:00:00.000Z';
const out = () => toPublic(R, data, OPTS, 2026, NOW);

test('公開結果｜最上層只有這些欄位', () => {
  assert.deepEqual(Object.keys(out()).sort(), ['backtest', 'curve', 'firstDate', 'generatedAt', 'lastDate', 'opts', 'playedCount', 'season', 'version'].sort());
  assert.equal(out().version, VERSION);
  assert.equal(out().generatedAt, NOW);
  assert.equal(out().season, 2026);
});
test('公開結果｜賽季摘要由已完賽場次算出：第一場、最後一場日期與場數', () => {
  const o = out();
  assert.equal(o.firstDate, '2026-03-28');
  assert.equal(o.lastDate, '2026-04-05');
  assert.equal(o.playedCount, 3);
});
test('公開結果｜計算設定只留頁面要顯示的數字；前一季只留場數', () => {
  assert.deepEqual(out().opts, { k: 25, nSims: 2000, everyDays: 7, nGameSims: 800, nSeasonSims: 10000, prevGames: 360 });
  assert.equal(toPublic(R, data, Object.assign({}, OPTS, { prev: null }), 2026, NOW).opts.prevGames, null);
});
test('公開結果｜回測只留場數、Brier 與是否通過，不含逐場預測', () => {
  assert.deepEqual(out().backtest, { n: 3, bs: { engine: 0.2412, A: 0.25, B: 0.26 }, pass: true });
});
test('公開結果｜每個時間點只留日期、已賽、剩餘、戰績與兩種機率；機率四捨五入到小數 4 位', () => {
  const p = out().curve.points;
  assert.deepEqual(out().curve.teams, ['A', 'B']);
  assert.deepEqual(Object.keys(p[0]).sort(), ['date', 'played', 'record', 'remaining', 'teams']);
  assert.deepEqual(p[0].teams[0], { team: 'A', playoff: 0.1235, direct: 0.01 });
  assert.deepEqual(p[1].teams[0], { team: 'A', playoff: 1, direct: 1 });
  assert.equal(p[1].date, null);
  assert.deepEqual(p[1].record[0], { w: 2, l: 0, t: 1 });
});
test('公開結果｜整份輸出找不到任何逐場欄位（場次編號、比分、球場）', () => {
  const s = JSON.stringify(out());
  for (const key of ['"sno"', '"hs"', '"as"', '"park"', '"home"', '"away"', '"rows"', '"halfChampion"']) assert.ok(!s.includes(key), '不該出現 ' + key);
});
test('公開結果｜不修改輸入', () => {
  const before = JSON.stringify([R, data, OPTS]);
  out();
  assert.equal(JSON.stringify([R, data, OPTS]), before);
});
