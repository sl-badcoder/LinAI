import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptanceProbability, calculatePoissonRelocation, expectedServed, poissonTail } from '../src/pricing/poisson.js';

test('Poisson tails and expected served match small exact values', () => {
  assert.equal(poissonTail(0, -1), 1);
  assert.equal(poissonTail(0, 0), 0);
  assert.ok(Math.abs(poissonTail(1, 0) - (1 - Math.exp(-1))) < 1e-12);
  assert.ok(Math.abs(poissonTail(2, 1) - (1 - 3 * Math.exp(-2))) < 1e-12);
  assert.ok(Math.abs(expectedServed(1, 1) - (1 - Math.exp(-1))) < 1e-12);
  assert.ok(Math.abs(expectedServed(1, 2) - (2 - 3 * Math.exp(-1))) < 1e-12);
});

test('large Poisson means match independent 60-digit Decimal recurrence references', () => {
  // Fixtures generated with Python Decimal: p(0)=exp(-mu), p(k)=p(k-1)*mu/k.
  const references = [
    [1000, 0.4915906328314940088, 987.3853886512785003],
    [10000, 0.4973404187809923747, 9960.106104410371744],
    [1000000, 0.4997340385137163472, 999601.0577528437560],
  ];
  for (const [mean, tail, served] of references) {
    assert.ok(Math.abs(poissonTail(mean, mean) - tail) < 1e-8);
    assert.ok(Math.abs(expectedServed(mean, mean) - served) < 0.01);
  }
  assert.ok(Math.abs(poissonTail(1e-16, 0) / 1e-16 - 1) < 1e-12);
});

test('expected served has the stated marginal vehicle value', () => {
  for (const mean of [0, 0.1, 1, 5, 1000]) for (const stock of [0, 1, 2, 10, 1000]) {
    assert.ok(Math.abs(expectedServed(mean, stock + 1) - expectedServed(mean, stock) - poissonTail(mean, stock)) < 1e-7);
  }
});

test('relocation model accounts for source opportunity cost, K and c', () => {
  const base = { source: { availableVehicles: 2, expectedDemand: 2, contributionMarginMinor: 1000 }, target: { availableVehicles: 0, expectedDemand: 3, contributionMarginMinor: 2000 }, conventionalCostMinor: 1000, customerTransferCostMinor: 100, acceptance: { midpointMinor: 200, scaleMinor: 100 } };
  const result = calculatePoissonRelocation(base);
  assert.equal(result.status, 'offer');
  assert.equal(result.cashbackLimitMinor, 900); // min(G,K)-c, with K binding
  assert(result.recommendedCashbackMinor !== null);
  assert(result.expectedIncrementalBenefitMinor >= 0);
  assert.equal(calculatePoissonRelocation({ ...base, source: { ...base.source, availableVehicles: 0 } }).status, 'no_offer');
  assert.equal(calculatePoissonRelocation({ ...base, conventionalCostMinor: 0 }).status, 'no_offer');
});

test('negative gross benefit produces no offer and logistic curve is stable', () => {
  const result = calculatePoissonRelocation({ source: { availableVehicles: 1, expectedDemand: 10, contributionMarginMinor: 1000 }, target: { availableVehicles: 4, expectedDemand: 0, contributionMarginMinor: 1000 }, conventionalCostMinor: 5000, customerTransferCostMinor: 0, acceptance: { midpointMinor: 100, scaleMinor: 50 } });
  assert.equal(result.status, 'no_offer');
  assert(result.grossBenefitMinor < 0);
  assert.equal(result.recommendedCashbackMinor, null);
  assert.equal(acceptanceProbability(0, { midpointMinor: 100, scaleMinor: 50 }) < 0.2, true);
  assert.equal(acceptanceProbability(1_000_000, { midpointMinor: 100, scaleMinor: 50 }), 1);
});

test('optimizer agrees with exhaustive integer search on a small limit', () => {
  const input = { source: { availableVehicles: 1, expectedDemand: 1, contributionMarginMinor: 1000 }, target: { availableVehicles: 0, expectedDemand: 1, contributionMarginMinor: 2000 }, conventionalCostMinor: 500, customerTransferCostMinor: 0, acceptance: { midpointMinor: 200, scaleMinor: 70 } };
  const result = calculatePoissonRelocation(input);
  let expected = -Infinity, expectedR = 0;
  for (let r = 0; r <= result.cashbackLimitMinor; r++) {
    const p = acceptanceProbability(r, input.acceptance);
    const value = (result.cashbackLimitMinor - r) * p;
    if (value > expected + 1e-12) { expected = value; expectedR = r; }
  }
  assert.equal(result.recommendedCashbackMinor, expectedR);
});

test('optimizer agrees with exhaustive log-objective search across curves and integer budgets', () => {
  for (const limit of [1, 2, 10, 50, 100, 250]) for (const midpoint of [0, 1, 20, 200, 1000]) for (const scale of [0.01, 0.5, 1, 20, 100]) {
    const result = calculatePoissonRelocation({ source: { availableVehicles: 1, expectedDemand: 0, contributionMarginMinor: 0 }, target: { availableVehicles: 0, expectedDemand: 1, contributionMarginMinor: 1000000 }, conventionalCostMinor: limit, customerTransferCostMinor: 0, acceptance: { midpointMinor: midpoint, scaleMinor: scale } });
    const score = (r: number) => {
      if (r >= limit) return -Infinity;
      const x = (r - midpoint) / scale;
      return Math.log(limit - r) - Math.max(0, -x) - Math.log1p(Math.exp(-Math.abs(x)));
    };
    let best = -Infinity;
    for (let r = 0; r < limit; r++) best = Math.max(best, score(r));
    assert(result.recommendedCashbackMinor !== null);
    assert.ok(Math.abs(score(result.recommendedCashbackMinor) - best) < 1e-9, JSON.stringify({ limit, midpoint, scale, result }));
    assert(result.recommendedCashbackMinor <= result.cashbackLimitMinor);
  }
});

test('optimizer retains the best offer even when acceptance probability underflows', () => {
  const result = calculatePoissonRelocation({ source: { availableVehicles: 1, expectedDemand: 0, contributionMarginMinor: 0 }, target: { availableVehicles: 0, expectedDemand: 1, contributionMarginMinor: 1000 }, conventionalCostMinor: 10, customerTransferCostMinor: 0, acceptance: { midpointMinor: 1000000, scaleMinor: 1 } });
  assert.equal(result.recommendedCashbackMinor, 9);
});

test('fractional economic headroom stays unrounded in the objective while transfers use whole minor units', () => {
  const input = { source: { availableVehicles: 1, expectedDemand: 0, contributionMarginMinor: 0 }, target: { availableVehicles: 0, expectedDemand: 1, contributionMarginMinor: 100 }, conventionalCostMinor: 1000, customerTransferCostMinor: 0, acceptance: { midpointMinor: 25, scaleMinor: 7 } };
  const result = calculatePoissonRelocation(input);
  const raw = 100 * (1 - Math.exp(-1));
  assert.ok(Math.abs(result.economicHeadroomMinor - raw) < 1e-12);
  assert.equal(result.cashbackLimitMinor, Math.floor(raw));
  let best = -Infinity, bestR = 0;
  for (let r = 0; r <= Math.floor(raw); r++) {
    const score = (raw - r) / (1 + Math.exp(-(r - 25) / 7));
    if (score > best) { best = score; bestR = r; }
  }
  assert.equal(result.recommendedCashbackMinor, bestR);
  assert.ok(Math.abs(result.expectedIncrementalBenefitMinor - best) < 1e-12);
  const tiny = calculatePoissonRelocation({ ...input, target: { ...input.target, contributionMarginMinor: 1 } });
  assert.equal(tiny.cashbackLimitMinor, 0);
  assert.equal(tiny.recommendedCashbackMinor, 0);
  assert.equal(tiny.status, 'offer');
});

test('invalid demand, costs and curves are rejected even on no-offer paths', () => {
  assert.throws(() => poissonTail(-1, 0));
  assert.throws(() => poissonTail(Infinity, 0));
  assert.throws(() => poissonTail(1000001, 0));
  assert.throws(() => poissonTail(1, 0.5));
  assert.throws(() => calculatePoissonRelocation({ source: { availableVehicles: 0, expectedDemand: 0, contributionMarginMinor: 1 }, target: { availableVehicles: 1, expectedDemand: 1, contributionMarginMinor: 1 }, conventionalCostMinor: 0, customerTransferCostMinor: 0, acceptance: { midpointMinor: 0, scaleMinor: 0 } }));
  assert.throws(() => calculatePoissonRelocation({ source: { availableVehicles: 1, expectedDemand: 1, contributionMarginMinor: 1 }, target: { availableVehicles: 1, expectedDemand: 1, contributionMarginMinor: 1 }, conventionalCostMinor: -1, customerTransferCostMinor: 0, acceptance: { midpointMinor: 0, scaleMinor: 1 } }));
});
