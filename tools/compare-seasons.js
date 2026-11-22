// 多季穩定性比較：用固定設定（k = 200）跑 data/2024、2025、2026，並列「不加主場優勢」與「依球場」兩種做法。
//   node tools/compare-seasons.js
// vsA / vs50 是逐場配對的 Brier 差（正值代表引擎較準），± 後面是標準誤。
const B=require(__dirname+'/..'+'/engine/backtest.js'),fs=require('fs');
const cfg=JSON.parse(fs.readFileSync(__dirname+'/..'+'/config/playoff-2026.json','utf8'));
const out={};
for(const y of [2024,2025,2026]){
  const rd=f=>B.parseCsv(fs.readFileSync(__dirname+'/..'+'/data/'+y+'/'+f+'.csv','utf8'));
  const d=B.normalize({games:rd('games'),batting:rd('batting'),pitching:rd('pitching')});
  const s=B.buildState(d,'2099-01-01');
  const none=B.runBacktest(d,{k:200,nSims:5000,hfa:'none'},cfg), park=B.runBacktest(d,{k:200,nSims:5000,hfa:'park'},cfg);
  const ks={}; for(const k of [50,100,200,400]) ks[k]=+B.runBacktest(d,{k,nSims:2000,hfa:'none'},cfg).bs.engine.toFixed(4);
  // 配對差的標準誤：引擎 vs 基準線 A
  const diff=none.rows.map(r=>(r.pA-r.o)**2-(r.p-r.o)**2), m=diff.reduce((a,b)=>a+b,0)/diff.length, se=Math.sqrt(diff.reduce((a,b)=>a+(b-m)**2,0)/(diff.length-1)/diff.length);
  out[y]={n:none.n,teams:d.teams.length,homeWin:+(s.home.hw/s.home.g).toFixed(3),engine:+none.bs.engine.toFixed(4),A:+none.bs.A.toFixed(4),B:+none.bs.B.toFixed(4),park:+park.bs.engine.toFixed(4),vsA:+m.toFixed(4),seVsA:+se.toFixed(4),ks};
  out[y].rows=none.rows.map(r=>[r.p,r.pA,r.pB,r.o,park.rows.find(x=>x.sno===r.sno).p]);
}
const all=[].concat(...Object.values(out).map(o=>o.rows)); const bs=i=>all.reduce((a,r)=>a+(r[i]-r[3])**2,0)/all.length;
const diff=all.map(r=>(r[1]-r[3])**2-(r[0]-r[3])**2), m=diff.reduce((a,b)=>a+b,0)/diff.length, se=Math.sqrt(diff.reduce((a,b)=>a+(b-m)**2,0)/(diff.length-1)/diff.length);
const d5=all.map(r=>(0.5-r[3])**2-(r[0]-r[3])**2), m5=d5.reduce((a,b)=>a+b,0)/d5.length, se5=Math.sqrt(d5.reduce((a,b)=>a+(b-m5)**2,0)/(d5.length-1)/d5.length);
for(const y in out){delete out[y].rows; console.log(y,JSON.stringify(out[y]));}
console.log('ALL n',all.length,'engine',bs(0).toFixed(4),'A',bs(1).toFixed(4),'B',bs(2).toFixed(4),'park',bs(4).toFixed(4),'| vsA',m.toFixed(4),'±',se.toFixed(4),'| vs50',m5.toFixed(4),'±',se5.toFixed(4));
