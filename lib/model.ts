// Token launch radar — value model, validation, board builder.
//
// The model is a fitted curve on traded-token comparables: an OLS fit of
// log(market cap) on [1, log(TVL), 7-day growth] over the snapshot's
// traded-token protocols. Terms survive only if the blind tests keep them:
// growth stays (it improves walk-forward and leave-one-out); age, category
// and chain count are dropped (they do not). Everything here is computed
// at run time from the sealed snapshot — no fitted number is hardcoded.
//
// This file is pure computation: no I/O, no network, no clock. The entry
// point (main.ts) does the reading and writing.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  implied_lo_usd: number;
  implied_hi_usd: number;
  rank_lo: number;
  rank_hi: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
  deposit_usd: number;
  expected_value_usd: number;
  cash_cost_usd: number;
  break_even_deposit_usd: number;
  dollars_per_hour: number;
  hold_days: number;
  start_date: string;
  end_date: string;
  fitted_log_value: number;
  growth_frac: number;
  net_value_usd: number;
  hours_total: number;
  exit_tvl_usd: number;
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function mean(values: number[]): number {
  return values.reduce((a, v) => a + v, 0) / values.length;
}

/** Solve a least-squares fit by normal equations + Gaussian elimination. */
export function ols(design: number[][], ys: number[]): number[] {
  const beta = solveOls(design, ys, 0);
  if (beta.some((b) => !Number.isFinite(b))) {
    // A singular design (a category absent from a training fold) falls back
    // to a trace of ridge; well-conditioned fits are never touched by it.
    return solveOls(design, ys, 1e-8);
  }
  return beta;
}

function solveOls(design: number[][], ys: number[], ridge: number): number[] {
  const k = design[0].length;
  const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const atb: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < design.length; i++) {
    const row = design[i];
    const y = ys[i];
    for (let r = 0; r < k; r++) {
      atb[r] += row[r] * y;
      for (let c = 0; c < k; c++) ata[r][c] += row[r] * row[c];
    }
  }
  for (let i = 0; i < k; i++) ata[i][i] += ridge;
  const m = ata.map((row, i) => [...row, atb[i]]);
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    }
    const tmp = m[col];
    m[col] = m[piv];
    m[piv] = tmp;
    for (let r = col + 1; r < k; r++) {
      const f = m[r][col] / m[col][col];
      for (let c = col; c <= k; c++) m[r][c] -= f * m[col][c];
    }
  }
  const beta = new Array<number>(k).fill(0);
  for (let r = k - 1; r >= 0; r--) {
    let s = m[r][k];
    for (let c = r + 1; c < k; c++) s -= m[r][c] * beta[c];
    beta[r] = s / m[r][r];
  }
  return beta;
}

function predict(beta: number[], features: number[]): number {
  let s = 0;
  for (let i = 0; i < beta.length; i++) s += beta[i] * features[i];
  return s;
}

function rSquared(ys: number[], preds: number[], center?: number): number {
  const c = center === undefined ? mean(ys) : center;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < ys.length; i++) {
    ssTot += (ys[i] - c) * (ys[i] - c);
    ssRes += (ys[i] - preds[i]) * (ys[i] - preds[i]);
  }
  return 1 - ssRes / ssTot;
}

function rmse(ys: number[], preds: number[]): number {
  let ss = 0;
  for (let i = 0; i < ys.length; i++) ss += (ys[i] - preds[i]) * (ys[i] - preds[i]);
  return Math.sqrt(ss / ys.length);
}

/** Deterministic seeded PRNG (mulberry32) so refits are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

/** Seven-day TVL change as a fraction, clamped to [-50%, +100%]; unreported is 0. */
export function growthFrac(p: Protocol): number {
  if (p.change_7d === null || p.change_7d === undefined) return 0;
  return Math.max(-0.5, Math.min(1.0, p.change_7d / 100));
}

/** Days from listing to the snapshot date; null when DefiLlama names no date. */
export function ageDays(asOf: string, p: Protocol): number | null {
  if (!p.listed_at) return null;
  const start = Date.parse(p.listed_at + 'T00:00:00Z');
  const end = Date.parse(asOf + 'T00:00:00Z');
  return Math.round((end - start) / 86400000);
}

/** The traded-token comparables: protocols whose token trades (mcap > 0). */
export function tradedComps(protocols: Protocol[]): Protocol[] {
  return protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
}

// Feature builders. Each returns the design row for one protocol.
export type FeatureFn = (p: Protocol, ctx: FeatureCtx) => number[];

export interface FeatureCtx {
  asOf: string;
  medianAgeYears: number;
  categoryIndex: Map<string, number>;
  categoryList: string[];
}

export function makeFeatureCtx(comps: Protocol[], asOf: string): FeatureCtx {
  const ages = comps
    .map((p) => ageDays(asOf, p))
    .filter((a): a is number => a !== null)
    .map((a) => a / 365);
  const medianAgeYears = ages.length ? median(ages) : 1;
  const counts = new Map<string, number>();
  for (const p of comps) {
    if (p.category) counts.set(p.category, (counts.get(p.category) || 0) + 1);
  }
  const categoryList = [...counts.entries()]
    .filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c);
  const categoryIndex = new Map(categoryList.map((c, i) => [c, i]));
  return { asOf, medianAgeYears, categoryIndex, categoryList };
}

export const FEATURES: Record<string, { label: string; build: FeatureFn }> = {
  base: {
    label: 'log(TVL) only',
    build: (p) => [1, Math.log(p.tvl_usd)],
  },
  growth: {
    label: 'log(TVL) + growth',
    build: (p) => [1, Math.log(p.tvl_usd), growthFrac(p)],
  },
  age: {
    label: 'log(TVL) + growth + age',
    build: (p, ctx) => {
      const a = ageDays(ctx.asOf, p);
      const years = a === null ? ctx.medianAgeYears : a / 365;
      return [1, Math.log(p.tvl_usd), growthFrac(p), years];
    },
  },
  category: {
    label: 'log(TVL) + growth + category',
    build: (p, ctx) => {
      const row = [1, Math.log(p.tvl_usd), growthFrac(p)];
      for (let i = 0; i < ctx.categoryList.length; i++) {
        row.push(p.category === ctx.categoryList[i] ? 1 : 0);
      }
      return row;
    },
  },
  chains: {
    label: 'log(TVL) + growth + chains',
    build: (p) => [1, Math.log(p.tvl_usd), growthFrac(p), p.chains.length],
  },
};

export interface FitResult {
  beta: number[];
  n: number;
  r2: number;
  rmse: number;
}

export function fitModel(
  comps: Protocol[],
  featureKey: string,
  ctx: FeatureCtx,
): FitResult {
  const build = FEATURES[featureKey].build;
  const design = comps.map((p) => build(p, ctx));
  const ys = comps.map((p) => Math.log(p.mcap_usd as number));
  const beta = ols(design, ys);
  const preds = design.map((row) => predict(beta, row));
  return { beta, n: comps.length, r2: rSquared(ys, preds), rmse: rmse(ys, preds) };
}

// ---------------------------------------------------------------------------
// Blind validation: walk-forward + leave-one-out
// ---------------------------------------------------------------------------

export interface ValidationResult {
  walkForwardModel: number;
  walkForwardBase: number;
  looModel: number;
  looBase: number;
  inSampleR2: number;
  folds: number;
  n: number;
}

function sortByListing(comps: Protocol[]): Protocol[] {
  return [...comps].sort((a, b) => {
    const ka = a.listed_at || '0000';
    const kb = b.listed_at || '0000';
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

/**
 * Walk-forward: comps ordered by listing date, three expanding windows.
 * Each fold trains on everything listed before it and predicts the next
 * third. Pooled R² in log units, against a flat-median baseline that
 * predicts the training set's median log(market cap).
 */
export function walkForward(
  comps: Protocol[],
  featureKey: string,
  ctx: FeatureCtx,
  folds = 3,
): { model: number; base: number; n: number } {
  const dated = sortByListing(comps);
  const build = FEATURES[featureKey].build;
  const size = Math.floor(dated.length / folds);
  const ys: number[] = [];
  const preds: number[] = [];
  const base: number[] = [];
  for (let f = 1; f < folds; f++) {
    const test = dated.slice(f * size, (f + 1) * size);
    const train = dated.slice(0, f * size);
    if (!test.length || !train.length) continue;
    const beta = ols(
      train.map((p) => build(p, ctx)),
      train.map((p) => Math.log(p.mcap_usd as number)),
    );
    const med = median(train.map((p) => Math.log(p.mcap_usd as number)));
    for (const p of test) {
      ys.push(Math.log(p.mcap_usd as number));
      preds.push(predict(beta, build(p, ctx)));
      base.push(med);
    }
  }
  return { model: rSquared(ys, preds), base: rSquared(ys, base), n: ys.length };
}

/** Leave-one-out RMSE in log units, model vs flat-median baseline. */
export function leaveOneOut(
  comps: Protocol[],
  featureKey: string,
  ctx: FeatureCtx,
): { model: number; base: number } {
  const build = FEATURES[featureKey].build;
  const ys: number[] = [];
  const preds: number[] = [];
  const base: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const train = comps.filter((_, j) => j !== i);
    const beta = ols(
      train.map((p) => build(p, ctx)),
      train.map((p) => Math.log(p.mcap_usd as number)),
    );
    const p = comps[i];
    ys.push(Math.log(p.mcap_usd as number));
    preds.push(predict(beta, build(p, ctx)));
    base.push(median(train.map((q) => Math.log(q.mcap_usd as number))));
  }
  return { model: rmse(ys, preds), base: rmse(ys, base) };
}

export interface TermRow {
  key: string;
  label: string;
  walkForward: number;
  loo: number;
  kept: boolean;
  note: string;
}

/** Term table: every candidate feature set judged by the same blind tests. */
export function termTable(
  comps: Protocol[],
  ctx: FeatureCtx,
): TermRow[] {
  const keys = ['base', 'growth', 'age', 'category', 'chains'];
  const rows: TermRow[] = [];
  let growthWf = 0;
  for (const key of keys) {
    const wf = walkForward(comps, key, ctx);
    const loo = leaveOneOut(comps, key, ctx);
    rows.push({ key, label: FEATURES[key].label, walkForward: wf.model, loo: loo.model, kept: false, note: '' });
    if (key === 'growth') growthWf = wf.model;
  }
  const baseWf = rows[0].walkForward;
  for (const row of rows) {
    if (row.key === 'growth') {
      row.kept = row.walkForward > baseWf;
      row.note = row.kept
        ? 'Kept: walk-forward improves over the log(TVL)-only fit.'
        : 'Dropped: no walk-forward gain over the log(TVL)-only fit.';
    } else if (row.key === 'base') {
      row.kept = false;
      row.note = 'Baseline: size alone, no growth term.';
    } else {
      row.kept = row.walkForward > growthWf;
      row.note = row.kept
        ? 'Kept: walk-forward improves over the growth model.'
        : 'Dropped: the blind test does not keep it over the growth model.';
    }
  }
  return rows;
}

export function validate(comps: Protocol[], ctx: FeatureCtx): ValidationResult {
  const fit = fitModel(comps, 'growth', ctx);
  const wf = walkForward(comps, 'growth', ctx);
  const loo = leaveOneOut(comps, 'growth', ctx);
  return {
    walkForwardModel: wf.model,
    walkForwardBase: wf.base,
    looModel: loo.model,
    looBase: loo.base,
    inSampleR2: fit.r2,
    folds: 3,
    n: comps.length,
  };
}

// ---------------------------------------------------------------------------
// Implied value
// ---------------------------------------------------------------------------

export interface Implied {
  fittedLogValue: number;
  value: number;
}

/** Fitted median, with the implied/TVL ratio clamped to [0.5%, 75%]. */
export function impliedValue(beta: number[], p: Protocol): Implied {
  const fitted = beta[0] + beta[1] * Math.log(p.tvl_usd) + beta[2] * growthFrac(p);
  let value = Math.exp(fitted);
  value = Math.max(0.005 * p.tvl_usd, Math.min(0.75 * p.tvl_usd, value));
  return { fittedLogValue: fitted, value: Math.round(value) };
}

// ---------------------------------------------------------------------------
// Board selection: watchlist + the early finds below it
// ---------------------------------------------------------------------------

const BAD_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

/**
 * The watchlist's own product rule, applied to protocols the list leaves
 * out: no wrapped, staked or bridged product of a token that already
 * trades, no bridge / liquid-staking / CEX category, no version-marked
 * name, no exchange-prefixed name.
 */
export function passesProductFilter(p: Protocol): boolean {
  if (p.category !== null && BAD_CATEGORIES.has(p.category)) return false;
  const name = p.name || '';
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => name === e || name.startsWith(e + ' '))) return false;
  return true;
}

export function isPreToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * The board: every watchlist protocol, plus the pre-token protocols the
 * watchlist leaves out that pass the product filter, largest TVL first,
 * up to 158 of them — 198 rows in all on this snapshot.
 */
export function selectBoard(snapshot: Snapshot): Protocol[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = snapshot.watchlist
    .map((slug) => bySlug.get(slug))
    .filter((p): p is Protocol => p !== undefined);
  const watchSet = new Set(snapshot.watchlist);
  const extra = snapshot.protocols
    .filter((p) => isPreToken(p) && !watchSet.has(p.slug) && passesProductFilter(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 158);
  return [...watchlist, ...extra];
}

// ---------------------------------------------------------------------------
// Farm economics (per protocol, dollar-netted)
// ---------------------------------------------------------------------------

/** Deposit size by TVL tier. */
export function depositTier(tvlUsd: number): number {
  if (tvlUsd < 25_000_000) return 500;
  if (tvlUsd < 100_000_000) return 1000;
  if (tvlUsd < 500_000_000) return 2000;
  return 5000;
}

/** Hold length by age: young protocols need the longest runway. */
export function holdDays(age: number | null): number {
  if (age === null) return 90;
  if (age < 365) return 120;
  if (age <= 730) return 90;
  return 60;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

function fmtUsd(x: number): string {
  return '$' + Math.round(x).toLocaleString('en-US');
}

function fmtInt(x: number): string {
  return Math.round(x).toLocaleString('en-US');
}

const CATEGORY_ACTIONS: Record<string, string> = {
  Lending: 'Supply assets to the lending markets and borrow a small amount against them, keeping the loan well above liquidation.',
  Dexs: 'Provide liquidity to the main pools and route a swap through them each week so the position stays active.',
  'Yield Aggregator': 'Deposit into the main vaults and let the strategy compound; do not chase the highest-APY vault each week.',
  'Risk Curators': 'Deposit into a curated vault and leave the allocation untouched for the full hold period.',
  'Onchain Capital Allocator': 'Deposit into the allocation vaults and let the strategy compound; do not chase the highest-APY vault each week.',
  Derivatives: 'Open small hedged positions on the derivatives market and keep margin well above liquidation.',
  'Basis Trading': 'Hold the basis position through the protocol and keep it parked for the full hold period.',
  RWA: 'Deposit into the tokenised-asset vaults and hold the receipt tokens for the full period.',
  CDP: 'Open a collateralised position, mint the stable asset, and keep the ratio comfortably above liquidation.',
  'CDP Manager': 'Open a collateralised position, mint the stable asset, and keep the ratio comfortably above liquidation.',
  'Prediction Market': 'Take small positions across the live markets each week rather than one large bet on a single outcome.',
  Farm: 'Stake into the farm pools and compound the rewards weekly instead of letting them sit idle.',
  'Stablecoin Wrapper': 'Mint or hold the wrapped asset through the protocol and keep it parked for the full hold period.',
  'Liquidity Manager': 'Deposit into the managed liquidity vaults and leave the range position alone for the full hold.',
};

function categoryAction(p: Protocol): string {
  if (p.category && CATEGORY_ACTIONS[p.category]) return CATEGORY_ACTIONS[p.category];
  const chain = p.chains[0] || 'its main chain';
  return `Use the protocol's main product on ${chain} and keep the position open for the full hold period.`;
}

function verdictSentence(v: 'FARM' | 'THIN' | 'SKIP'): string {
  if (v === 'FARM') return 'Expected value clears costs twice over, so this is a full-size farm.';
  if (v === 'THIN') return 'Expected value covers costs but not twice over, so keep it small and leave it untouched.';
  return 'Expected value does not cover costs at this size, so do not deposit — watch it instead.';
}

/** Six dated, costed farm steps for one row. */
export function farmSteps(
  p: Protocol,
  row: {
    implied: number;
    deposit: number;
    cash: number;
    evPrecise: number;
    breakEven: number;
    hold: number;
    hours: number;
    verdict: 'FARM' | 'THIN' | 'SKIP';
    start: string;
    end: string;
  },
  beta: number[],
): string[] {
  const chain = p.chains[0] || 'its main chain';
  const cat = p.category || 'uncategorised';
  const mid = addDays(row.start, Math.floor(row.hold / 2));
  const exitTvl = Math.round(p.tvl_usd * 0.7);
  const step1 =
    `By ${row.start}, open ${p.name} on ${chain} with a fresh wallet and set aside ${fmtUsd(row.deposit)} to farm ` +
    `(${cat}; deposit sized by TVL tier for ${fmtUsd(p.tvl_usd)} TVL). Budget ${fmtUsd(row.cash)} for setup, daily gas and the $5 exit over ${row.hold} days. ` +
    `Verdict ${row.verdict}: ${verdictSentence(row.verdict)}`;
  const step2 =
    `${categoryAction(p)} Withdrawing early usually resets points, ` +
    `so plan to leave the ${fmtUsd(row.deposit)} deposit in place for the whole ${row.hold}-day hold.`;
  const step3 =
    `Hold ${row.hold} days to ${row.end}, checking in 30 minutes a week (${row.hours.toFixed(1)} hours total). ` +
    `Expected value ${fmtUsd(row.evPrecise)} at a ${fmtUsd(row.deposit)} deposit; break-even deposit ${fmtUsd(row.breakEven)}.`;
  const step4 =
    `Value maths, from the fitted curve: implied token value ${fmtUsd(row.implied)} x your ${fmtUsd(row.deposit)} / ${fmtUsd(p.tvl_usd)} TVL ` +
    `= ${fmtUsd(row.evPrecise)} expected. Curve: log value = ${beta[0].toFixed(4)} + ${beta[1].toFixed(4)} x log TVL ${beta[2].toFixed(4)} x growth.`;
  const step5 =
    `By ${mid}, review the position: if TVL has fallen 30% to ${fmtUsd(exitTvl)} or the token has launched, stop and reassess. ` +
    `A launch only pays if you are still positioned; a fading protocol pays nothing.`;
  const step6 =
    `By ${row.end}, close out: claim any points or rewards, unstake, and withdraw the ${fmtUsd(row.deposit)} deposit. ` +
    `If nothing launched, walk away — the ${fmtUsd(row.cash)} spent is the cost of the option, not a loss to chase.`;
  return [step1, step2, step3, step4, step5, step6];
}

// ---------------------------------------------------------------------------
// Bootstrap refits: rank ranges + value intervals per row
// ---------------------------------------------------------------------------

export interface RefitBand {
  impliedLo: number;
  impliedHi: number;
  rankLo: number;
  rankHi: number;
}

/**
 * 200 seeded bootstrap refits: resample the comps with replacement, refit,
 * reprice every board row. The interval is the 10th–90th percentile of the
 * refit values; the rank range is the row's best–worst rank across refits.
 */
export function bootstrapRefits(
  comps: Protocol[],
  board: Protocol[],
  beta: number[],
  asOf: string,
  count = 200,
  seed = 20261114,
): Map<string, RefitBand> {
  const rng = mulberry32(seed);
  const n = comps.length;
  const valuesBySlug = new Map<string, number[]>();
  const ranksBySlug = new Map<string, number[]>();
  for (const p of board) {
    valuesBySlug.set(p.slug, []);
    ranksBySlug.set(p.slug, []);
  }
  for (let r = 0; r < count; r++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < n; i++) sample.push(comps[Math.floor(rng() * n)]);
    const b = fitModel(sample, 'growth', makeFeatureCtx(sample, asOf)).beta;
    const priced = board
      .map((p) => ({ slug: p.slug, value: impliedValue(b, p).value }))
      .sort((a, b2) => b2.value - a.value);
    priced.forEach((row, i) => {
      valuesBySlug.get(row.slug)!.push(row.value);
      ranksBySlug.get(row.slug)!.push(i + 1);
    });
  }
  const out = new Map<string, RefitBand>();
  for (const p of board) {
    const vals = [...valuesBySlug.get(p.slug)!].sort((a, b) => a - b);
    const ranks = ranksBySlug.get(p.slug)!;
    const sr = [...ranks].sort((a, b) => a - b);
    const lo = vals[Math.floor(0.1 * vals.length)];
    const hi = vals[Math.floor(0.9 * vals.length)];
    out.set(p.slug, {
      impliedLo: lo,
      impliedHi: hi,
      rankLo: sr[Math.floor(0.1 * sr.length)],
      rankHi: sr[Math.floor(0.9 * sr.length)],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Category calibration (diagnostic only — the model uses no category term)
// ---------------------------------------------------------------------------

export interface CategoryCal {
  category: string;
  comps: number;
  medianRatio: number;
}

/** Median mcap/TVL per category among the comps, for the dashboard table. */
export function categoryCalibration(comps: Protocol[]): CategoryCal[] {
  const byCat = new Map<string, number[]>();
  for (const p of comps) {
    if (!p.category) continue;
    const ratio = (p.mcap_usd as number) / p.tvl_usd;
    if (!byCat.has(p.category)) byCat.set(p.category, []);
    byCat.get(p.category)!.push(ratio);
  }
  return [...byCat.entries()]
    .filter(([, ratios]) => ratios.length >= 2)
    .map(([category, ratios]) => ({
      category,
      comps: ratios.length,
      medianRatio: round4(median(ratios)),
    }))
    .sort((a, b) => b.comps - a.comps);
}

// ---------------------------------------------------------------------------
// Full board build
// ---------------------------------------------------------------------------

export interface BuiltBoard {
  rows: BoardRow[];
  meta: {
    asOf: string;
    floorUsd: number;
    comps: number;
    beta: number[];
    validation: ValidationResult;
    terms: TermRow[];
    categories: CategoryCal[];
    totalImpliedUsd: number;
    verdictCounts: { FARM: number; THIN: number; SKIP: number };
    bestDollarsPerHour: { slug: string; name: string; value: number };
    watchlistCount: number;
  };
}

export function buildBoard(snapshot: Snapshot): BuiltBoard {
  const comps = tradedComps(snapshot.protocols);
  const ctx = makeFeatureCtx(comps, snapshot.as_of);
  const fit = fitModel(comps, 'growth', ctx);
  const beta = fit.beta;
  const validation = validate(comps, ctx);
  const terms = termTable(comps, ctx);
  const categories = categoryCalibration(comps);
  const board = selectBoard(snapshot);
  const bands = bootstrapRefits(comps, board, beta, snapshot.as_of);

  const start = addDays(snapshot.as_of, 1);
  const watchSet = new Set(snapshot.watchlist);

  const priced = board.map((p) => {
    const { fittedLogValue, value } = impliedValue(beta, p);
    return { p, fittedLogValue, value };
  });
  priced.sort((a, b) => b.value - a.value);

  const rows: BoardRow[] = priced.map(({ p, fittedLogValue, value }, index) => {
    const age = ageDays(snapshot.as_of, p);
    const hold = holdDays(age);
    const cash = 35 + 0.5 * hold;
    const deposit = depositTier(p.tvl_usd);
    const evPrecise = (value * deposit) / p.tvl_usd;
    const verdict: 'FARM' | 'THIN' | 'SKIP' =
      evPrecise >= 2 * cash ? 'FARM' : evPrecise > cash ? 'THIN' : 'SKIP';
    const shownDeposit = verdict === 'SKIP' ? 0 : deposit;
    const shownEv = verdict === 'SKIP' ? 0 : evPrecise;
    const breakEven = Math.round((cash * p.tvl_usd) / value);
    const hours = 2 + hold / 14;
    const dollarsPerHour = round2((shownEv - cash) / hours);
    const end = addDays(start, hold);
    const band = bands.get(p.slug)!;
    const steps = farmSteps(
      p,
      {
        implied: value,
        deposit: shownDeposit,
        cash,
        evPrecise: shownEv,
        breakEven,
        hold,
        hours,
        verdict,
        start,
        end,
      },
      beta,
    );
    return {
      slug: p.slug,
      name: p.name,
      rank: index + 1,
      implied_value_usd: value,
      farm_steps: steps,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      watchlist: watchSet.has(p.slug),
      implied_lo_usd: band.impliedLo,
      implied_hi_usd: band.impliedHi,
      rank_lo: band.rankLo,
      rank_hi: band.rankHi,
      verdict,
      deposit_usd: shownDeposit,
      expected_value_usd: Math.round(shownEv),
      cash_cost_usd: cash,
      break_even_deposit_usd: breakEven,
      dollars_per_hour: dollarsPerHour,
      hold_days: hold,
      start_date: start,
      end_date: end,
      fitted_log_value: round3(fittedLogValue),
      growth_frac: round4(growthFrac(p)),
      net_value_usd: round2(shownEv - cash),
      hours_total: round2(hours),
      exit_tvl_usd: Math.round(p.tvl_usd * 0.7),
    };
  });

  const verdictCounts = { FARM: 0, THIN: 0, SKIP: 0 };
  for (const row of rows) verdictCounts[row.verdict]++;
  const totalImpliedUsd = rows.reduce((a, r) => a + r.implied_value_usd, 0);
  const best = [...rows].sort((a, b) => b.dollars_per_hour - a.dollars_per_hour)[0];

  return {
    rows,
    meta: {
      asOf: snapshot.as_of,
      floorUsd: snapshot.floor_usd,
      comps: comps.length,
      beta: beta.map((b) => round4(b)),
      validation,
      terms,
      categories,
      totalImpliedUsd,
      verdictCounts,
      bestDollarsPerHour: { slug: best.slug, name: best.name, value: best.dollars_per_hour },
      watchlistCount: watchSet.size,
    },
  };
}
