import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChatDemo } from '../src/simulation/chat-demo.js';
import { calculatePoissonRelocation } from '../src/pricing/poisson.js';

test('demo uses real Poisson valuations and updates stock after a completed move', () => {
  const demo = buildChatDemo();
  assert.deepEqual(demo, buildChatDemo());
  assert.equal(demo.customers.length, 3);
  assert.equal(demo.events[0].kind, 'dispatch');
  assert.equal(demo.requestedVehicles, 2);
  assert.equal(new Set(demo.customers.map(c => c.originalReturn)).size, 3);
  const first = demo.events.find(e => e.customerId === 'alex' && e.valuation)!.valuation!;
  const revised = demo.events.find(e => e.customerId === 'bea' && e.valuation?.targetVehicles === 2)!.valuation!;
  const calculation = calculatePoissonRelocation({
    source: { availableVehicles: 5, expectedDemand: 1, contributionMarginMinor: 8000 },
    target: { availableVehicles: 2, expectedDemand: 6, contributionMarginMinor: 9000 },
    conventionalCostMinor: 6000, customerTransferCostMinor: 500, acceptance: { midpointMinor: 2500, scaleMinor: 700 },
  });
  assert.ok(Math.abs(first.grossBenefitMinor - 8814.559838251269) < 1e-8);
  assert.equal(revised.grossBenefitMinor, calculation.grossBenefitMinor);
  assert(revised.grossBenefitMinor < first.grossBenefitMinor);
  assert.equal(revised.offeredCashbackMinor, 4000);
  assert(revised.offeredCashbackMinor <= revised.cashbackLimitMinor);
  assert(revised.acceptanceProbability > first.acceptanceProbability);
});

test('every credited demo move follows approval and has explicit arrival evidence', () => {
  const demo = buildChatDemo();
  const approved = new Set<string>();
  let completed = 0;
  for (const event of demo.events) {
    if (event.kind === 'approval') approved.add(event.customerId!);
    if (event.kind === 'complete') {
      assert(approved.has(event.customerId!));
      assert(event.text.includes('arrival confirmed'));
      const v = event.valuation!, r = event.result!;
      assert.equal(r.netBenefitMinor, v.grossBenefitMinor - r.cashbackMinor - v.customerTransferCostMinor);
      assert(r.cashbackMinor <= v.cashbackLimitMinor);
      assert(r.savingsMinor >= 0);
      completed++;
    }
  }
  assert.equal(completed, 2);
  assert(!demo.events.some(e => e.kind === 'complete' && e.customerId === 'chris'));
});

test('SIXT initiates each customer chat before any customer reply', () => {
  const demo = buildChatDemo();
  for (const customer of demo.customers) {
    const firstMessage = demo.events.find(event => event.kind === 'message' && event.customerId === customer.id);
    assert.equal(firstMessage?.speaker, 'sixt', customer.name);
    assert.ok(firstMessage?.text.includes('cashback'));
  }
});
