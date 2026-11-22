// 由 tools/run-backtest.js 產生。sheetCsv 填入 Google Sheet 三個分頁「發布到網路」的 CSV 網址後，儀表板就改讀真實資料。
window.CPBL_CONFIG = {
  sheetCsv: {"games":"../data/2026/games.csv","batting":"../data/2026/batting.csv","pitching":"../data/2026/pitching.csv"},
  prevCsv: {"games":"../data/2025/games.csv","batting":"../data/2025/batting.csv","pitching":"../data/2025/pitching.csv"},
  k: 25,
  kDemo: 150,
  playoff: {"season":2026,"regulationInnings":9,"maxInnings":12,"halves":[{"name":"上半季","fromSno":1,"toSno":180},{"name":"下半季","fromSno":181,"toSno":360}],"directSeed":"annualFirst","challenge":{"bestOf":5,"halfChampionAdvantageWins":1},"taiwanSeries":{"bestOf":7},"sameTeamBothHalves":{"directAdvantageWins":1,"challenge":"annualSecondVsThird"},"halfTie":{"2":"playoffGame","3":"seedByRunsAllowedRateThenRunsScored"},"annualTie":"unresolved-random","notes":"半季切分依場次號、不依日期。全年排名同勝率的規章尚未核對，引擎暫以隨機決定。"}
};
