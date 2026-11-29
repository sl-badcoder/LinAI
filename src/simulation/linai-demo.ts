import { calculatePoissonRelocation } from '../pricing/poisson.js';

/** Offline presentation scenario. Personal-agent thresholds never enter the public payload. */
export function buildLinaiDemo() {
  const agents = [
    { id: 'jack', name: 'Jack', station: 'Hauptbahnhof', portrait: '/bea-bot.png' },
    { id: 'amy', name: 'Amy', station: 'Ostbahnhof', portrait: '/alex-bot.png' },
    { id: 'leo', name: 'Leo', station: 'Pasing', portrait: '/chris-bot.png' },
  ];
  // These private rules belong to simulated personal agents, not the SIXT decision feed.
  const privateRules = { jack: { available: false, minimum: Infinity }, amy: { available: true, minimum: 40 }, leo: { available: true, minimum: 20 } };
  const pricingInput = {
    source: { availableVehicles: 5, expectedDemand: 1, contributionMarginMinor: 8000 },
    target: { availableVehicles: 0, expectedDemand: 6, contributionMarginMinor: 9000 },
    conventionalCostMinor: 9000, customerTransferCostMinor: 0,
    acceptance: { midpointMinor: 2500, scaleMinor: 700 },
  };
  const pricing = calculatePoissonRelocation(pricingInput);
  const bids = [
    { bidder: 'leo', compensation: 50 }, { bidder: 'amy', compensation: 40 },
    { bidder: 'leo', compensation: 35 },
  ];
  for (const [index, bid] of bids.entries()) {
    const rule = privateRules[bid.bidder as keyof typeof privateRules];
    if (!rule.available || bid.compensation < rule.minimum || bid.compensation * 100 > pricing.cashbackLimitMinor
      || (index > 0 && bid.compensation >= bids[index - 1].compensation)) throw new Error('Invalid auction bid.');
  }
  const last = bids.at(-1)!;
  return {
    name: 'LinAI', valuation: { grossBenefitMinor: pricing.grossBenefitMinor, cashbackLimitMinor: pricing.cashbackLimitMinor, transferCostMinor: 0 },
    calculationSteps: [
      `Airport value: €${pricingInput.target.contributionMarginMinor / 100} × P(Poisson(${pricingInput.target.expectedDemand}) > ${pricingInput.target.availableVehicles})`,
      `Value lost at origin: €${pricingInput.source.contributionMarginMinor / 100} × P(Poisson(${pricingInput.source.expectedDemand}) > ${pricingInput.source.availableVehicles - 1})`,
      `Gross relocation value: airport value − origin value ≈ €${(pricing.grossBenefitMinor / 100).toFixed(2)}`,
    ],
    netBenefitMinor: pricing.grossBenefitMinor - last.compensation * 100, deadline: 'Friday · 15:00', destination: 'Munich Airport', agents,
    winner: last.bidder, compensation: last.compensation,
    frames: [
      { kind: 'request', title: 'One car needed at Munich Airport', text: 'Friday · 15:00' },
      { kind: 'fleet', title: 'No car available at Munich Airport', text: '' },
      { kind: 'valuation', title: 'Estimating relocation value', text: `€${(pricing.grossBenefitMinor / 100).toFixed(2)}` },
      { kind: 'alternatives', title: 'Looking for alternatives', text: '' },
      { kind: 'eligible', title: 'Finding eligible customers for airport-return cashback', text: '' },
      { kind: 'contact', title: 'Starting auction with customer agents', text: '' },
      ...bids.map(bid => ({ kind: 'auction', title: `${bid.bidder === 'leo' ? 'Leo' : 'Amy'} bids €${bid.compensation}`, text: '', ...bid })),
      { kind: 'withdraw', title: 'Amy withdraws.', text: 'Leo holds the lowest bid.' },
      { kind: 'winner', title: 'Leo wins · €35 cashback', text: 'Awaiting user approval.' },
      { kind: 'approval', title: 'Confirm with Leo.', text: 'No change until approved.' },
    ],
  };
}
