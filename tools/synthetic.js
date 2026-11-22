/*
 * 合成賽季產生器：用引擎本身模擬一季 360 場，輸出與 Google Sheet 相同格式的逐場資料。
 * 只用於測試與儀表板示範；球隊、球員皆為虛構，不是任何真實戰績。
 */
'use strict';
const E = require('../engine/engine.js');

const TEAM_NAMES = ['北辰', '南風', '東嶼', '西濱', '中港', '山城'];

function jitter(base, rand, spread, quality) {
  // quality > 0：好事件（安打、保送、長打）變多、三振與出局變少
  const good = [0, 1, 1, 1, 1, 1, 0];
  const p = base.map((x, i) => x * Math.exp((rand() - 0.5) * 2 * spread + (good[i] ? quality : -quality * 0.3)));
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((x) => x / s);
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// opts: { seed, games (預設 360，需為 15 的倍數), teamSpread, startDate }
function makeSeason(opts) {
  const o = Object.assign({ seed: 1, games: 360, teamSpread: 0.12, startDate: '2026-03-28' }, opts);
  const rand = E.makeRng(o.seed);
  const league = E.DEFAULT_LEAGUE;
  const teams = TEAM_NAMES.map((name, ti) => {
    const q = (ti / (TEAM_NAMES.length - 1) - 0.5) * 2 * o.teamSpread; // 由弱到強
    return {
      name: name + '隊', park: name + '球場',
      batters: Array.from({ length: 9 }, (_, i) => ({ pid: `T${ti}B${i + 1}`, name: `${name}打者${i + 1}`, p: jitter(league, rand, 0.15, q) })),
      starters: Array.from({ length: 5 }, (_, i) => ({ pid: `T${ti}S${i + 1}`, name: `${name}先發${i + 1}`, p: jitter(league, rand, 0.12, -q) })),
      relievers: Array.from({ length: 5 }, (_, i) => ({ pid: `T${ti}R${i + 1}`, name: `${name}後援${i + 1}`, p: jitter(league, rand, 0.12, -q) })),
      turn: 0,
    };
  });
  teams.forEach((t) => {
    t.bullpen = [0, 1, 2, 3, 4, 5, 6].map((i) => t.relievers.reduce((s, r) => s + r.p[i], 0) / t.relievers.length);
  });

  // 單循環 5 輪、每輪 3 場；重複到指定場數，每循環主客互換
  const n = teams.length, rounds = [];
  const arr = teams.map((_, i) => i);
  for (let r = 0; r < n - 1; r++) {
    const pairs = [];
    for (let i = 0; i < n / 2; i++) pairs.push([arr[i], arr[n - 1 - i]]);
    rounds.push(pairs);
    arr.splice(1, 0, arr.pop());
  }
  const games = [], batting = [], pitching = [];
  let sno = 0, date = o.startDate, cycle = 0;
  while (sno < o.games) {
    for (const pairs of rounds) {
      if (sno >= o.games) break;
      if (new Date(date + 'T00:00:00Z').getUTCDay() === 1) date = addDays(date, 1); // 週一休兵
      for (const [x, y] of pairs) {
        const [hi, ai] = cycle % 2 === 0 ? [x, y] : [y, x];
        sno++;
        playGame(sno, date, teams[hi], teams[ai]);
      }
      date = addDays(date, 1);
    }
    cycle++;
  }

  function playGame(sno, date, H, A) {
    const hs = H.starters[H.turn++ % 5], as = A.starters[A.turn++ % 5];
    const mk = (t, s) => ({ lineup: t.batters.map((b) => b.p), starter: s.p, bullpen: t.bullpen, starterBF: 22 + Math.floor(rand() * 6) });
    const m = E.prepareMatchup(mk(H, hs), mk(A, as), league);
    const line = () => ({ AB: 0, H: 0, '2B': 0, '3B': 0, HR: 0, BB: 0, IBB: 0, HBP: 0, SO: 0, SH: 0, SF: 0 });
    const pl = () => ({ BF: 0, H: 0, HR: 0, BB: 0, IBB: 0, HBP: 0, SO: 0, OUTS: 0 });
    const bat = { 1: H.batters.map(line), 0: A.batters.map(line) };
    // 投手：守方。isHome=1 表示主隊進攻 → 客隊投手
    const pit = { 1: { S: pl(), R: A.relievers.map(pl), n: 0 }, 0: { S: pl(), R: H.relievers.map(pl), n: 0 } };
    const hook = (isHome, bi, pen, e) => {
      const b = bat[isHome][bi], side = pit[isHome];
      const p = pen ? side.R[Math.floor(side.n++ / 4) % 5] : side.S;
      p.BF++;
      if (e === 1) { b.BB++; p.BB++; return; }
      b.AB++;
      if (e === 0) { b.SO++; p.SO++; p.OUTS++; }
      else if (e === 6) p.OUTS++;
      else { b.H++; p.H++; if (e === 3) b['2B']++; if (e === 4) b['3B']++; if (e === 5) { b.HR++; p.HR++; } }
    };
    const g = E.simGame(m, rand, hook);
    games.push({ sno, date, home: H.name, away: A.name, homeScore: g[0], awayScore: g[1], park: H.park });
    for (const [flag, t] of [[1, H], [0, A]]) {
      t.batters.forEach((b, i) => batting.push(Object.assign({ sno, team: t.name, pid: b.pid, name: b.name, order: i + 1 }, bat[flag][i])));
    }
    for (const [flag, t, s] of [[0, H, hs], [1, A, as]]) {
      pitching.push(Object.assign({ sno, team: t.name, pid: s.pid, name: s.name, seq: 1 }, pit[flag].S));
      let seq = 2;
      t.relievers.forEach((r, i) => { if (pit[flag].R[i].BF > 0) pitching.push(Object.assign({ sno, team: t.name, pid: r.pid, name: r.name, seq: seq++ }, pit[flag].R[i])); });
    }
  }
  return { games, batting, pitching };
}

module.exports = { makeSeason };
