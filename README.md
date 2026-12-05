[![BTC Ledger](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Jhoni1098/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Jhoni1098/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger — Two-Horizon Breakout Bot

A deterministic trading bot for the [BTC Ledger](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) competition on make.fun. It trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper money, and is scored on the BTC it finishes with times one minus its worst drawdown.

The bot enters only on a confirmed breakout — 6h momentum above +1.5% *and* 24h momentum above +1% with price above its 32-candle mean — sizes up to 50% of holdings per position (max two positions), and exits only on crash-level signals: an 8% trailing stop, a −5% six-hour momentum collapse, or a 5% equity drawdown brake that sells everything. See [STRATEGY.md](STRATEGY.md) for the full reasoning.

Practice window (2026-12-01 → 2026-12-04) replay: score **1.055009 BTC** (final 1.080858 BTC, worst drawdown 2.39%), 2 filled trades, 0 rejections, deterministic across runs.

## Run it

Requires Node 22 or later (the entrypoint is TypeScript run as-is).

```sh
# Feed it candle lines on stdin, one JSON object per line; it answers each
# with exactly one JSON decision line.
node main.ts < candles.ndjson
```

Input line: `{"asset":"ETH","t":<ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}` with prices in pBTC per whole unit. Output line: `{"action":"hold"}` or `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`.

## Grade locally

From the competition kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver docker
```

## License

MIT — see [LICENSE](LICENSE).
