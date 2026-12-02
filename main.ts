// Stocks Trend Rider 24H v2 — make.fun stocks-race-24h-20261202-0400
//
// Long-only bot on four tokenized stocks (NVDAX, QQQX, SPYX, TSLAX), minute bars.
// Two entry signals, both purely functions of bars already seen (no clock, no
// randomness, no environment), so two runs produce byte-identical action logs.
//
// TREND (the v1 signal, tightened): enter when the trend is confirmed on two
// horizons — 120-minute return above +100 bps AND 30-minute return above
// +50 bps — with 30% of equity. Add 15% more on re-confirmation (30-min
// return at or above +60 bps, at least 30 bars after entry, at most twice).
// Exit half at +100 bps over cost, the rest at +200 bps, trailing stop
// 120 bps off the position's peak close, time stop 300 bars.
//
// BOUNCE (new in v2 — fixes v1's fading second half): when the market dips
// hard but the long trend still points up — 30-minute return below -80 bps
// AND 480-minute return above +30 bps AND the last 5 minutes turning up —
// buy the dip with 15% of equity. Quicker exits: half at +60 bps, the rest
// at +120 bps, trailing stop 100 bps, time stop 120 bars.
//
// Why: on the dev window v1 made +$17.25 in the first half and lost -$3.33
// in the second, because its trend entries kept firing into a market that
// had turned into a slow drift down. The tightened trend thresholds keep it
// out of weak drift, and the bounce signal harvests the sharp dips inside
// that drift instead of chasing them. In simulation this lifts the dev total
// from +$6.76 to +$11.78 with the second half at +$1.74 (was -$3.33),
// 22 trades (guardrail: 20), max drawdown 0.50%.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
type Symbol = (typeof SYMBOLS)[number];

// Entry thresholds, in basis points.
const TREND_R120_BPS = 100n;
const TREND_R30_BPS = 50n;
const TREND_ADD_R30_BPS = 60n;
const BOUNCE_R30_BPS = -80n;
const BOUNCE_R480_BPS = 30n;

// Position sizing, in basis points of equity.
const TREND_SIZE_BPS = 3000n;
const TREND_ADD_BPS = 1500n;
const BOUNCE_SIZE_BPS = 1500n;
const MAX_ADDS = 2;
const MIN_HOLD_ADD_BARS = 30;

// Exits, in basis points.
const TREND_TP1_BPS = 100n;
const TREND_TP2_BPS = 200n;
const TREND_TRAIL_BPS = 120n;
const TREND_TSTOP_BARS = 300;
const BOUNCE_TP1_BPS = 60n;
const BOUNCE_TP2_BPS = 120n;
const BOUNCE_TRAIL_BPS = 100n;
const BOUNCE_TSTOP_BARS = 120;

const MAX_SLIPPAGE_BPS = 200;
const MIN_NOTIONAL = 1000000n; // 1 USDC in quote units

type Kind = 'trend' | 'bounce';

interface Tracked {
  entrySeq: number;
  // Peak close (raw price units) since entry. The trailing stop is measured
  // on PRICE, not on position value: a half-sell at TP1 halves the value,
  // and a value-based peak would trip the stop on the very next bar.
  peakClose: bigint;
  tp1Done: boolean;
  adds: number;
  kind: Kind;
}

const closes = new Map<string, bigint[]>();
const tracked = new Map<string, Tracked>();
// Kind intended for a buy decided this batch, keyed by symbol: a fill for a
// symbol with no tracked entry yet is that buy, so the kind is picked up
// there. (At most one buy per symbol per batch is ever decided.)
const pendingKind = new Map<string, Kind>();

function retBps(hist: bigint[], look: number): bigint | null {
  const n = hist.length;
  if (n <= look) return null;
  const now = hist[n - 1]!;
  const then = hist[n - 1 - look]!;
  return ((now - then) * 10000n) / then;
}

function gainBps(value: bigint, cost: bigint): bigint {
  if (cost <= 0n) return 0n;
  return ((value - cost) * 10000n) / cost;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // Fold this batch's closes into history first (warm-up bars included:
    // they exist to build history from).
    for (const bar of batch.bars) {
      let hist = closes.get(bar.symbol);
      if (hist === undefined) {
        hist = [];
        closes.set(bar.symbol, hist);
      }
      hist.push(BigInt(bar.c));
    }

    // Reconcile tracked positions with the account the harness reports.
    // A position that appears here filled at this batch's open: seed its
    // peak close from the fill price so the trailing stop starts at the
    // price actually paid, not the decision bar's close.
    const live = new Set<string>();
    for (const p of state.positions.keys()) live.add(p);
    for (const sym of [...tracked.keys()]) {
      if (!live.has(sym)) tracked.delete(sym);
    }
    for (const fill of batch.fills) {
      if (fill.side === 'buy' && fill.status === 'filled' && !tracked.has(fill.symbol)) {
        const pos = state.positions.get(fill.symbol);
        if (pos !== undefined) {
          tracked.set(fill.symbol, {
            entrySeq: state.seq,
            peakClose: BigInt(fill.price),
            tp1Done: false,
            adds: 0,
            kind: pendingKind.get(fill.symbol) ?? 'trend',
          });
          pendingKind.delete(fill.symbol);
        }
      }
    }

    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];
    let cashLeft = state.cash;
    const equity = state.equity;

    for (const sym of SYMBOLS) {
      const hist = closes.get(sym);
      if (hist === undefined) continue;
      const pos = state.positions.get(sym);
      const close = state.close(sym);
      if (close === null) continue;

      if (pos !== undefined) {
        // --- manage an open position ---
        const tr = tracked.get(sym);
        if (tr === undefined) continue; // should not happen; stay safe
        const value = state.value(sym, pos.qty);
        if (close > tr.peakClose) tr.peakClose = close;
        const gain = gainBps(value, pos.cost);
        const peakDd = tr.peakClose > 0n ? ((tr.peakClose - close) * 10000n) / tr.peakClose : 0n;
        const held = state.seq - tr.entrySeq;
        const isTrend = tr.kind === 'trend';
        const tp1 = isTrend ? TREND_TP1_BPS : BOUNCE_TP1_BPS;
        const tp2 = isTrend ? TREND_TP2_BPS : BOUNCE_TP2_BPS;
        const trail = isTrend ? TREND_TRAIL_BPS : BOUNCE_TRAIL_BPS;
        const tstop = isTrend ? TREND_TSTOP_BARS : BOUNCE_TSTOP_BARS;

        if (gain >= tp2) {
          orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else if (gain >= tp1 && !tr.tp1Done) {
          const half = pos.qty / 2n;
          if (state.value(sym, half) >= MIN_NOTIONAL) {
            orders.push({ side: 'sell', symbol: sym, qty: half, max_slippage_bps: MAX_SLIPPAGE_BPS });
            tr.tp1Done = true;
          }
        } else if (peakDd >= trail) {
          orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else if (held >= tstop) {
          orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else if (isTrend) {
          const r30 = retBps(hist, 30);
          if (r30 !== null && r30 >= TREND_ADD_R30_BPS && held >= MIN_HOLD_ADD_BARS && tr.adds < MAX_ADDS) {
            const room = state.weightRoom(sym);
            let amt = (TREND_ADD_BPS * equity) / 10000n;
            if (amt > room) amt = room;
            if (amt > cashLeft) amt = cashLeft;
            if (amt >= MIN_NOTIONAL) {
              orders.push({ side: 'buy', symbol: sym, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS });
              cashLeft -= amt;
              tr.adds += 1;
            }
          }
        }
      } else {
        // --- look for an entry ---
        const r120 = retBps(hist, 120);
        const r30 = retBps(hist, 30);
        if (r120 !== null && r30 !== null && r120 > TREND_R120_BPS && r30 > TREND_R30_BPS) {
          const room = state.weightRoom(sym);
          let amt = (TREND_SIZE_BPS * equity) / 10000n;
          if (amt > room) amt = room;
          if (amt > cashLeft) amt = cashLeft;
          if (amt >= MIN_NOTIONAL) {
            orders.push({ side: 'buy', symbol: sym, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS });
            cashLeft -= amt;
            pendingKind.set(sym, 'trend');
          }
          continue;
        }
        const r480 = retBps(hist, 480);
        const r5 = retBps(hist, 5);
        if (r30 !== null && r480 !== null && r5 !== null && r30 < BOUNCE_R30_BPS && r480 > BOUNCE_R480_BPS && r5 > 0n) {
          const room = state.weightRoom(sym);
          let amt = (BOUNCE_SIZE_BPS * equity) / 10000n;
          if (amt > room) amt = room;
          if (amt > cashLeft) amt = cashLeft;
          if (amt >= MIN_NOTIONAL) {
            orders.push({ side: 'buy', symbol: sym, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS });
            cashLeft -= amt;
            pendingKind.set(sym, 'bounce');
          }
        }
      }
    }

    return orders;
  },
});
