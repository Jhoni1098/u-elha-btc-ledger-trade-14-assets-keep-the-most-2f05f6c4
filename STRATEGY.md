# Strategy

A deterministic, two-horizon breakout bot for the BTC Ledger competition. It
trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC
of paper money, and is scored on final BTC times one minus the worst
drawdown — so it protects the downside as hard as it chases the upside.

## The core idea

Most 15-minute wiggles in alt/BTC pairs are noise, and every round trip
costs 0.6% in fees (0.3% each way). So the bot enters rarely, only on a
confirmed breakout, and then lets the position run. Exits fire only on
crash-level signals, never on small pullbacks.

## Entry

On each asset's candle the bot keeps the history of log closes and enters
when all three conditions hold:

1. **Medium-horizon momentum:** the 24-candle (6h) log return is above
   +1.5%.
2. **Long-horizon momentum:** the 96-candle (24h) log return is above +1%
   (48 candles / 12h before 96 exist, 24 candles before 48 exist, so entries
   can start after the 32-candle warm-up instead of waiting a full day).
3. **Above trend:** the close is above its 32-candle simple mean.

Entries need a 32-candle warm-up, stop in the final 12 steps (a fill there
has no time to earn back its fee), pause for 12 candles after the drawdown
brake fires, and pause for 12 candles after an exit in the same asset.
At most two positions are held at once.

## Sizing

Each entry targets 50% of total holdings, but the buy is capped by the BTC
actually free: a second 50% buy after the first position appreciated would
ask for more than the balance holds and be rejected by the replay, so the
bot shrinks the percent to what the balance affords, never below the 20%
minimum trade size.

## Exit

A held position is sold in full (100%) on either of:

- **Trailing stop:** the close falls more than 8% below the best close
  since the entry filled.
- **Momentum collapse:** the 24-candle log return falls below −5%.

There is deliberately no exit on small dips below the mean: on the practice
window that trigger only whipsawed the bot out of positions that then kept
rising.

## Drawdown brake

The bot mirrors the replay's ledger in exact integer arithmetic (BTC balance
in pBTC, quantities in 10^-12 units) so it always knows its own estimated
equity. If that equity falls 5% below its peak, the bot sells every held
position and takes no new entries for 12 candles.

## Determinism and protocol

- One JSON candle line in on stdin, exactly one JSON decision line out per
  line; reads until stdin closes, then exits.
- Prices are compared as `BigInt`; signal math uses log returns of those
  exact integers. No randomness, no clock, no network.
- An order decided on an asset's line is assumed filled at that asset's
  next candle open (when the next line closes exactly one step later); a
  later line means the order was rejected and nothing changed.

## Practice-window result

Replayed on the kit's practice window (2026-12-01 → 2026-12-04) with the
kit's own ledger code: score **1.055009 BTC** (final 1.080858 BTC, worst
drawdown 2.39%), 2 filled trades, 0 rejections, identical decisions across
repeated runs.
