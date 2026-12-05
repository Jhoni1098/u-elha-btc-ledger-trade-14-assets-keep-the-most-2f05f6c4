// BTC Ledger bot: two-horizon momentum rotation with trailing stops and a
// drawdown brake. Trades ETH, SOL and RAY against BTC on 15-minute candles.
//
// Idea: alts vs BTC trend in multi-hour waves, but most 15-minute wiggles are
// noise: a round trip costs 0.6% in fees, so the bot enters rarely, only on a
// confirmed breakout, and then lets the position run. It buys when both a
// medium horizon (24 candles = 6h, over +1.5%) and a long horizon (96 candles
// = 24h, over +1%) agree the asset is rising and the price sits above its
// 32-candle mean. It exits only on a crash-level signal: an 8% trailing stop
// below the best close since entry, a 5% six-hour momentum collapse, or its
// own estimated equity falling 5% below its peak (circuit breaker that sells
// everything and pauses entries). There is deliberately no exit on small
// mean-reversion: on the practice window that trigger only whipsawed the bot
// out of winners. At most two positions at once, sized up to 50% of holdings
// each, capped by the BTC actually free so a second buy after the first
// position appreciated is shrunk to fit instead of being rejected. No new
// entries in the final 12 steps: a fill there has no time to earn back its
// 0.3% fee.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in on stdin, exactly
// one JSON decision line out per line, then stdin closes and the bot exits.
// Prices are decimal integer strings in pBTC per whole unit; compared as
// BigInt so no float ever touches a price. All signal math uses log returns
// computed from those exact integers. Fully deterministic: no randomness, no
// clock, no network, no I/O besides stdin/stdout.
//
// Internal bookkeeping mirrors the replay's ledger in BigInt (balance in pBTC,
// quantities in 10^-12 units) so the bot knows its own holdings, what is still
// waiting to fill, and its estimated equity. An order decided on an asset's
// line fills at that asset's next candle open, i.e. when the asset's next line
// closes exactly one step (15 minutes) later; a later line means the order
// was rejected and nothing changed.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_NUM = 9970n; // 0.3% fee: keep 9970/10000 of the traded value.
const BPS_DEN = 10_000n;

// --- Strategy constants (fractions, not percents) ---
const WARMUP = 32; // candles needed before any entry (SMA-32 window).
const ENTRY_R24 = 0.015; // 6h log return must exceed +1.5%.
const ENTRY_LONG = 0.01; // long-horizon log return must exceed +1%.
const BUY_PCT = 50; // target percent of total holdings per entry.
const MAX_POSITIONS = 2; // at most two assets held (or being bought) at once.
const TRAIL_PCT = 0.08; // trailing stop: 8% below best close since entry.
const EXIT_R24 = -0.05; // 6h log return below -5% exits (crash-level only).
const COOLDOWN = 12; // candles to wait before re-entering an asset after exit.
const BRAKE_DROP = 0.05; // sell everything if estimated equity falls 5% off peak.
const BRAKE_PAUSE = 12; // candles with no new entries after the brake fires.
const LAST_ENTRY_STEP = 275; // no new entries in the final 12 steps.

const HOLD = { action: "hold" } as const;

interface AssetState {
  closes: number[]; // log closes, oldest first, capped.
  heldQty: bigint; // quantity held (10^-12 units), 0 when flat.
  lastClose: bigint; // latest close in pBTC, 0 before the first line.
  pending: { side: "buy" | "sell"; t: number; spend: bigint; qty: bigint } | null;
  peakSinceEntry: number; // best log close since the current entry filled.
  cooldownUntil: number; // step index before which no re-entry.
  stepsSeen: number;
}

const assets = new Map<string, AssetState>();
let balance: bigint = START_PBTC; // BTC balance in pBTC.
let stepIndex = -1; // increments when a new step (new t) starts.
let lastT = -1;
let peakEquity = START_PBTC; // best estimated equity in pBTC.
let brakeUntil = -1; // step index before which no new entries.

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      closes: [],
      heldQty: 0n,
      lastClose: 0n,
      pending: null,
      peakSinceEntry: -Infinity,
      cooldownUntil: -1,
      stepsSeen: 0,
    };
    assets.set(asset, s);
  }
  return s;
}

/** Estimated total holdings E: BTC balance + every position at latest close. */
function estimatedEquity(): bigint {
  let e = balance;
  for (const s of assets.values()) {
    if (s.heldQty > 0n && s.lastClose > 0n) e += (s.heldQty * s.lastClose) / PBTC;
  }
  return e;
}

/** Log return of closes[i] over closes[j] (j < i), from exact integer prices. */
function logRet(closes: number[], i: number, j: number): number {
  return closes[i] - closes[j];
}

/** Simple mean of the last n log closes. */
function sma(closes: number[], n: number): number {
  let sum = 0;
  for (let k = closes.length - n; k < closes.length; k++) sum += closes[k];
  return sum / n;
}

/**
 * Decide for one candle line. Invalid lines are answered hold so the bot stays
 * in lockstep with the replay.
 */
function decide(line: string): object {
  let c: {
    asset?: unknown;
    t?: unknown;
    open?: unknown;
    close?: unknown;
  };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  const o = BigInt(open as string);
  const k = BigInt(close as string);
  if (o <= 0n || k <= 0n) return HOLD;

  if (tNum !== lastT) {
    lastT = tNum;
    stepIndex += 1;
  }
  const s = stateFor(asset as string);
  s.stepsSeen += 1;

  // Settle the order decided on this asset's previous line: it filled at this
  // candle's open only when this is the very next step.
  if (s.pending !== null) {
    if (tNum === s.pending.t + STEP_MS) {
      if (s.pending.side === "buy") {
        const qty = ((s.pending.spend * FEE_NUM) / BPS_DEN) * PBTC / o;
        if (qty > 0n && s.pending.spend <= balance) {
          balance -= s.pending.spend;
          s.heldQty += qty;
          s.peakSinceEntry = Math.log(Number(k) / 1e12);
        }
      } else {
        const gross = (s.pending.qty * o) / PBTC;
        const proceeds = (gross * FEE_NUM) / BPS_DEN;
        balance += proceeds;
        s.heldQty -= s.pending.qty;
        if (s.heldQty < 0n) s.heldQty = 0n;
        if (s.heldQty === 0n) s.peakSinceEntry = -Infinity;
      }
    }
    s.pending = null;
  }

  const logClose = Math.log(Number(k) / 1e12);
  s.closes.push(logClose);
  if (s.closes.length > 120) s.closes.splice(0, s.closes.length - 120);
  s.lastClose = k;
  if (s.heldQty > 0n && logClose > s.peakSinceEntry) s.peakSinceEntry = logClose;

  const n = s.closes.length;
  const i = n - 1;

  // --- Drawdown brake: estimated equity off its peak sells everything.
  // Every held asset's line in the same step must see it, so the entry pause
  // (brakeUntil) is not consulted here — only by the entry rule below.
  const equity = estimatedEquity();
  if (equity > peakEquity) peakEquity = equity;
  const brakeHit = Number(peakEquity - equity) > Number(peakEquity) * BRAKE_DROP;
  if (brakeHit && s.heldQty > 0n && s.pending === null) {
    const qty = s.heldQty;
    s.pending = { side: "sell", t: tNum, spend: 0n, qty };
    s.cooldownUntil = stepIndex + COOLDOWN;
    brakeUntil = stepIndex + BRAKE_PAUSE;
    return { action: "sell", pct: 100 };
  }

  // --- Exit: trailing stop, or a crash-level momentum collapse. ---
  // No exit on small dips below the mean: that trigger only whipsaws the bot
  // out of positions that then keep rising.
  if (s.heldQty > 0n && s.pending === null) {
    const trailHit =
      s.peakSinceEntry > -Infinity &&
      logClose < s.peakSinceEntry - Math.log1p(TRAIL_PCT);
    const momHit = n > 24 && logRet(s.closes, i, i - 24) < EXIT_R24;
    if (trailHit || momHit) {
      const qty = s.heldQty;
      s.pending = { side: "sell", t: tNum, spend: 0n, qty };
      s.cooldownUntil = stepIndex + COOLDOWN;
      return { action: "sell", pct: 100 };
    }
    return HOLD;
  }

  // --- Entry: both horizons rising and price above its 32-candle mean. ---
  // The long horizon is the longest return available: 96 candles (24h) once
  // the bot has seen them, 48 (12h) before that, and the 24-candle return
  // alone in the first 12 hours, so entries can start after the 32-candle
  // warm-up instead of waiting a full day.
  if (s.heldQty === 0n && s.pending === null && n > WARMUP && stepIndex <= LAST_ENTRY_STEP) {
    if (stepIndex <= brakeUntil || stepIndex <= s.cooldownUntil) return HOLD;
    let heldCount = 0;
    let pendingSpend = 0n;
    for (const other of assets.values()) {
      if (other.heldQty > 0n) heldCount += 1;
      if (other.pending !== null && other.pending.side === "buy") {
        heldCount += 1;
        pendingSpend += other.pending.spend;
      }
    }
    if (heldCount >= MAX_POSITIONS) return HOLD;
    const r24 = logRet(s.closes, i, i - 24);
    const longRet = n > 96 ? logRet(s.closes, i, i - 96) : n > 48 ? logRet(s.closes, i, i - 48) : r24;
    const aboveMean = logClose > sma(s.closes, WARMUP);
    if (r24 > ENTRY_R24 && longRet > ENTRY_LONG && aboveMean) {
      // Size the buy in percent of total holdings, capped by the BTC actually
      // free: a second 50% buy after the first position appreciated would ask
      // for more than the balance holds and be rejected, so shrink the pct to
      // what the balance affords (never below the 20% minimum).
      const avail = balance - pendingSpend;
      const targetSpend = (equity * BigInt(BUY_PCT)) / 100n;
      const spend = targetSpend <= avail ? targetSpend : avail;
      const pct = Number((spend * 100n) / equity);
      if (pct < 20 || spend <= 0n) return HOLD;
      s.pending = { side: "buy", t: tNum, spend: (equity * BigInt(pct)) / 100n, qty: 0n };
      return { action: "buy", pct };
    }
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
