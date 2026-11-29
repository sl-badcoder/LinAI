/** Integer minor-unit inputs/offers; intermediate expected values can have fractional minor units. */
export type StationDemand = {
  availableVehicles: number;
  expectedDemand: number;
  contributionMarginMinor: number;
};
export type AcceptanceCurve = { midpointMinor: number; scaleMinor: number };
export type PoissonRelocationInput = {
  source: StationDemand;
  target: StationDemand;
  conventionalCostMinor: number;
  customerTransferCostMinor: number;
  acceptance: AcceptanceCurve;
};
export type PoissonRelocationResult = {
  sourceMarginalMinor: number;
  targetMarginalMinor: number;
  grossBenefitMinor: number;
  economicHeadroomMinor: number;
  cashbackLimitMinor: number;
  recommendedCashbackMinor: number | null;
  acceptanceProbability: number | null;
  expectedIncrementalBenefitMinor: number;
  status: 'offer' | 'no_offer';
  reason?: string;
};

const MAX_MEAN = 1_000_000;
function finiteNonnegative(value: number, name: string) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be finite and non-negative.`);
}
function checkDemand(d: StationDemand, name: string) {
  if (!Number.isSafeInteger(d.availableVehicles) || d.availableVehicles < 0) throw new RangeError(`${name}.availableVehicles must be a non-negative safe integer.`);
  finiteNonnegative(d.expectedDemand, `${name}.expectedDemand`);
  if (d.expectedDemand > MAX_MEAN) throw new RangeError(`${name}.expectedDemand is too large.`);
  if (!Number.isSafeInteger(d.contributionMarginMinor) || d.contributionMarginMinor < 0) throw new RangeError(`${name}.contributionMarginMinor must be a non-negative safe integer.`);
}

function logGamma(z: number): number {
  const coefficients = [0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * z)) - logGamma(1 - z);
  let x = coefficients[0];
  for (let i = 1; i < coefficients.length; i++) x += coefficients[i] / (z - 1 + i);
  const t = z - 1 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z - 0.5) * Math.log(t) - t + Math.log(x);
}
function logPmf(mean: number, k: number) { return mean === 0 ? (k === 0 ? 0 : -Infinity) : -mean + k * Math.log(mean) - logGamma(k + 1); }

/** Returns P(D > threshold) for D ~ Poisson(mean). */
export function poissonTail(mean: number, threshold: number): number {
  finiteNonnegative(mean, 'mean');
  if (mean > MAX_MEAN) throw new RangeError('mean is too large.');
  if (!Number.isSafeInteger(threshold)) throw new RangeError('threshold must be a safe integer.');
  if (threshold < 0) return 1;
  if (mean === 0) return 0;
  if (threshold === 0) return -Math.expm1(-mean);
  if (threshold < mean) {
    let p = Math.exp(logPmf(mean, threshold));
    let cdf = p;
    for (let k = threshold; k > 0 && p > 0; k--) {
      p *= k / mean;
      cdf += p;
      if (p <= cdf * Number.EPSILON) break;
    }
    return Math.min(1, Math.max(0, 1 - cdf));
  }
  let p = Math.exp(logPmf(mean, threshold + 1));
  let tail = p;
  for (let k = threshold + 1; k < threshold + 10_000_000 && p > Number.MIN_VALUE; k++) {
    p *= mean / (k + 1);
    tail += p;
    if (p < tail * 1e-15) break;
  }
  return Math.min(1, Math.max(0, tail));
}

/** E[min(D, stock)] for D ~ Poisson(mean). */
export function expectedServed(mean: number, stock: number): number {
  finiteNonnegative(mean, 'mean');
  if (mean > MAX_MEAN) throw new RangeError('mean is too large.');
  if (!Number.isSafeInteger(stock) || stock < 0) throw new RangeError('stock must be a non-negative safe integer.');
  if (stock === 0 || mean === 0) return 0;
  return Math.min(stock, Math.max(0, mean * (1 - poissonTail(mean, stock - 2)) + stock * poissonTail(mean, stock - 1)));
}

/** Logistic acceptance estimate; parameters are aggregate synthetic inputs, never customer secrets. */
export function acceptanceProbability(cashbackMinor: number, curve: AcceptanceCurve): number {
  if (!Number.isSafeInteger(cashbackMinor) || cashbackMinor < 0) throw new RangeError('cashbackMinor must be a non-negative safe integer.');
  if (!Number.isFinite(curve.midpointMinor) || Math.abs(curve.midpointMinor) > Number.MAX_SAFE_INTEGER || !Number.isFinite(curve.scaleMinor) || curve.scaleMinor < 1e-6) throw new RangeError('Invalid acceptance curve (finite midpoint and scale of at least 0.000001 minor units required).');
  const x = (cashbackMinor - curve.midpointMinor) / curve.scaleMinor;
  return x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x));
}

function bestCashback(headroom: number, limit: number, curve: AcceptanceCurve) {
  const logObjective = (r: number) => {
    if (r >= headroom) return -Infinity;
    const x = (r - curve.midpointMinor) / curve.scaleMinor;
    const logProbability = x >= 0 ? -Math.log1p(Math.exp(-x)) : x - Math.log1p(Math.exp(x));
    return Math.log(headroom - r) + logProbability;
  };
  const derivative = (r: number) => {
    const x = (r - curve.midpointMinor) / curve.scaleMinor;
    const rejectionProbability = x >= 0 ? Math.exp(-x) / (1 + Math.exp(-x)) : 1 / (1 + Math.exp(x));
    return (headroom - r) * rejectionProbability - curve.scaleMinor;
  };
  let lo = 0, hi = limit;
  for (let i = 0; i < 70; i++) { const mid = (lo + hi) / 2; if (derivative(mid) > 0) lo = mid; else hi = mid; }
  const center = (lo + hi) / 2;
  const candidates = new Set<number>([0, limit, Math.floor(center), Math.ceil(center)]);
  let best = 0, bestLog = -Infinity;
  for (const candidate of candidates) if (candidate >= 0 && candidate <= limit) {
    const value = logObjective(candidate);
    if (value > bestLog || (value === bestLog && candidate < best)) { best = candidate; bestLog = value; }
  }
  return { cashback: best, probability: acceptanceProbability(best, curve), expected: Math.exp(bestLog) };
}

export function calculatePoissonRelocation(input: PoissonRelocationInput): PoissonRelocationResult {
  checkDemand(input.source, 'source'); checkDemand(input.target, 'target');
  acceptanceProbability(0, input.acceptance); // Validate even when no economic offer exists.
  for (const [value, name] of [[input.conventionalCostMinor, 'conventionalCostMinor'], [input.customerTransferCostMinor, 'customerTransferCostMinor']] as const) if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer.`);
  if (input.source.availableVehicles < 1) return { sourceMarginalMinor: 0, targetMarginalMinor: 0, grossBenefitMinor: 0, economicHeadroomMinor: 0, cashbackLimitMinor: 0, recommendedCashbackMinor: null, acceptanceProbability: null, expectedIncrementalBenefitMinor: 0, status: 'no_offer', reason: 'source_has_no_vehicle' };
  const targetMarginalMinor = input.target.contributionMarginMinor * poissonTail(input.target.expectedDemand, input.target.availableVehicles);
  const sourceMarginalMinor = input.source.contributionMarginMinor * poissonTail(input.source.expectedDemand, input.source.availableVehicles - 1);
  const grossBenefitMinor = targetMarginalMinor - sourceMarginalMinor;
  const economicHeadroomMinor = Math.max(0, Math.min(grossBenefitMinor, input.conventionalCostMinor) - input.customerTransferCostMinor);
  const limit = Math.floor(economicHeadroomMinor);
  if (economicHeadroomMinor <= 0) return { sourceMarginalMinor, targetMarginalMinor, grossBenefitMinor, economicHeadroomMinor, cashbackLimitMinor: limit, recommendedCashbackMinor: null, acceptanceProbability: null, expectedIncrementalBenefitMinor: 0, status: 'no_offer', reason: 'no_positive_cashback_budget' };
  const best = bestCashback(economicHeadroomMinor, limit, input.acceptance);
  return { sourceMarginalMinor, targetMarginalMinor, grossBenefitMinor, economicHeadroomMinor, cashbackLimitMinor: limit, recommendedCashbackMinor: best.cashback, acceptanceProbability: best.probability, expectedIncrementalBenefitMinor: best.expected, status: 'offer' };
}
