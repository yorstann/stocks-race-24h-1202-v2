# stocks-race-24h-1202-v2

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/yorstann/stocks-race-24h-1202-v2/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/yorstann/stocks-race-24h-1202-v2/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

**Stocks Trend Rider 24H v2** — a long-only trading bot for the make.fun 24-hour tokenized-stock race (NVDAX, QQQX, SPYX, TSLAX). It runs two signals: a tightened two-horizon trend entry (120-min return > +100 bps and 30-min return > +50 bps, 30% of equity, add-ons on re-confirmation) and a new dip-bounce entry (30-min return < −80 bps with the 480-min trend still up and the last 5 minutes turning, 15% of equity, fast exits). v1 made its money in the first half of the dev window and gave some back in the second; v2 is built to stay profitable across the whole window. Dev gate: **+$11.78 after fees** (v1: +$6.76), second half **+$1.74** (v1: −$3.33), 22 trades, max drawdown 0.50%, deterministic.

## Run it

The bot speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin/stdout) and is run by the harness as:

```sh
node main.ts
```

Grade it locally with the kit:

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=2qd39n6s&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
