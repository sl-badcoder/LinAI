import { acceptanceProbability, calculatePoissonRelocation, type PoissonRelocationResult } from '../pricing/poisson.js';

export type DemoValuation = {
  grossBenefitMinor: number; cashbackLimitMinor: number; recommendedCashbackMinor: number;
  offeredCashbackMinor: number; customerTransferCostMinor: number; conventionalCostMinor: number;
  sourceVehicles: number; targetVehicles: number; expectedSourceDemand: number; expectedTargetDemand: number;
  acceptanceProbability: number; acceptanceCurve: { cashbackMinor: number; probability: number }[];
};
export type DemoEvent = {
  id: string; kind: 'dispatch' | 'message' | 'decision' | 'approval' | 'complete' | 'decline' | 'finish';
  customerId?: string; speaker?: 'sixt' | 'agent' | 'user' | 'system'; text: string;
  stage?: 'forecast' | 'valuation' | 'offer' | 'response' | 'approval' | 'result';
  valuation?: DemoValuation;
  result?: { netBenefitMinor: number; savingsMinor: number; cashbackMinor: number };
};
export type DemoScenario = {
  title: string; destination: string; currency: string; requestedVehicles: number;
  customers: { id: string; name: string; originalReturn: string; ageYears: number; licenceYears: number; description: string }[];
  events: DemoEvent[];
};

const money = (minor: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(minor / 100);

/** Presentation fixture: real valuation, scripted dialogue. No live tools, model gateway or persistence. */
export function buildChatDemo(): DemoScenario {
  const economics = {
    source: { availableVehicles: 5, expectedDemand: 1, contributionMarginMinor: 8000 },
    target: { availableVehicles: 1, expectedDemand: 6, contributionMarginMinor: 9000 },
    conventionalCostMinor: 6000, customerTransferCostMinor: 500,
    acceptance: { midpointMinor: 2500, scaleMinor: 700 },
  };
  const first = calculatePoissonRelocation(economics);
  const afterFirst = calculatePoissonRelocation({ ...economics,
    source: { ...economics.source, availableVehicles: 5 }, target: { ...economics.target, availableVehicles: 2 } });
  if (first.status !== 'offer' || first.recommendedCashbackMinor === null || afterFirst.status !== 'offer' || afterFirst.recommendedCashbackMinor === null) throw new Error('Demo fixture requires positive relocation headroom.');
  const firstOffer = first.recommendedCashbackMinor;
  const counteroffer = 4000;
  if (counteroffer > afterFirst.cashbackLimitMinor) throw new Error('Demo counteroffer exceeds its calculated cap.');
  const valuation = (calculation: PoissonRelocationResult, offer: number, source = 5, target = 1): DemoValuation => ({
    grossBenefitMinor: calculation.grossBenefitMinor, cashbackLimitMinor: calculation.cashbackLimitMinor,
    recommendedCashbackMinor: calculation.recommendedCashbackMinor!, offeredCashbackMinor: offer,
    customerTransferCostMinor: economics.customerTransferCostMinor, conventionalCostMinor: economics.conventionalCostMinor,
    sourceVehicles: source, targetVehicles: target, expectedSourceDemand: economics.source.expectedDemand,
    expectedTargetDemand: economics.target.expectedDemand, acceptanceProbability: acceptanceProbability(offer, economics.acceptance),
    acceptanceCurve: Array.from({ length: 31 }, (_, i) => {
      const cashbackMinor = Math.round(calculation.cashbackLimitMinor * i / 30);
      return { cashbackMinor, probability: acceptanceProbability(cashbackMinor, economics.acceptance) };
    }),
  });
  const result = (calculation: PoissonRelocationResult, offer: number) => ({
    netBenefitMinor: calculation.grossBenefitMinor - offer - economics.customerTransferCostMinor,
    savingsMinor: calculation.economicHeadroomMinor - offer,
    cashbackMinor: offer,
  });
  const events: DemoEvent[] = [];
  const add = (event: Omit<DemoEvent, 'id'>) => events.push({ id: `step-${events.length + 1}`, ...event });
  const message = (customerId: string, speaker: DemoEvent['speaker'], text: string) => add({ kind: 'message', customerId, speaker, text });
  const decision = (customerId: string, stage: DemoEvent['stage'], text: string, values?: DemoValuation) => add({ kind: 'decision', customerId, stage, text, ...(values ? { valuation: values } : {}) });

  add({ kind: 'dispatch', text: 'Fleet operations → SIXT agent: We need 2 compact cars at München Schwabing. Find customers willing to change their booked return station.' });
  decision('alex', 'forecast', 'Compare three booked returns: Alex at Hauptbahnhof, Bea at Ostbahnhof, Chris at Pasing Bahnhof. Calculate the value of each move before contacting them.');
  decision('alex', 'forecast', 'Schwabing needs more compact cars. Compare the next vehicle’s value at both stations.', valuation(first, firstOffer));
  decision('alex', 'valuation', `${money(first.grossBenefitMinor)} gross value. The conventional move costs €60; transfer overhead is €5.`);
  decision('alex', 'offer', `Cashback limit: ${money(first.cashbackLimitMinor)}. Model recommendation: ${money(firstOffer)}.`, valuation(first, firstOffer));
  message('alex', 'sixt', `${money(firstOffer)} cashback to return the car in Munich Schwabing?`);
  decision('bea', 'offer', 'Start with the same recommendation. Each customer has their own rental car.', valuation(first, firstOffer));
  message('bea', 'sixt', `${money(firstOffer)} cashback for a return in Munich Schwabing?`);
  decision('chris', 'offer', 'Offer the option; the customer keeps the final choice.', valuation(first, firstOffer));
  message('chris', 'sixt', `Would ${money(firstOffer)} cashback work for Schwabing?`);
  message('alex', 'agent', 'That works. Let me confirm with my user.');
  message('bea', 'agent', 'That’s too low. Could you offer €40?');
  message('chris', 'agent', 'No, thank you. Keep the original return.');
  add({ kind: 'decline', customerId: 'chris', stage: 'response', text: 'Chris declined. No relocation or cashback recorded.' });
  decision('alex', 'approval', 'Agent agreement is provisional. Wait for the user’s approval.', valuation(first, firstOffer));
  add({ kind: 'approval', customerId: 'alex', speaker: 'agent', stage: 'approval', text: `Please confirm ${money(firstOffer)} cashback for Munich Schwabing.` });
  message('alex', 'sixt', 'Confirmed. Cashback follows the completed move.');
  message('alex', 'agent', 'The car is now parked in Schwabing.');
  add({ kind: 'complete', customerId: 'alex', stage: 'result', text: `Simulated arrival confirmed. ${money(firstOffer)} cashback recorded.`, valuation: valuation(first, firstOffer), result: result(first, firstOffer) });
  decision('bea', 'forecast', 'Alex’s move is complete. Update projected stock: Hauptbahnhof now has 4 cars; Schwabing has 2. Bea’s source, Ostbahnhof, still has 5 cars.', valuation(afterFirst, counteroffer, 5, 2));
  decision('bea', 'valuation', `The next move adds ${money(afterFirst.grossBenefitMinor)} gross value. Recalculate before the revised offer.`, valuation(afterFirst, counteroffer, 5, 2));
  decision('bea', 'offer', `€40 is within the ${money(afterFirst.cashbackLimitMinor)} limit. It saves €15 versus a conventional move.`, valuation(afterFirst, counteroffer, 5, 2));
  message('bea', 'sixt', '€40 cashback. Can your user confirm?');
  message('bea', 'agent', 'Yes. I’ll ask my user to approve.');
  add({ kind: 'approval', customerId: 'bea', speaker: 'agent', stage: 'approval', text: 'Please confirm €40 cashback for Munich Schwabing.' });
  message('bea', 'sixt', 'Confirmed. Return the car to Schwabing.');
  message('bea', 'agent', 'Car returned. The move is complete.');
  add({ kind: 'complete', customerId: 'bea', stage: 'result', text: 'Simulated arrival confirmed. €40 cashback recorded.', valuation: valuation(afterFirst, counteroffer, 5, 2), result: result(afterFirst, counteroffer) });
  add({ kind: 'finish', stage: 'result', text: 'Two moves completed. One customer kept the original return.' });
  return {
    title: 'A better return. A better deal.', destination: 'Munich Schwabing', currency: 'EUR', requestedVehicles: 2,
    customers: [
      { id: 'alex', name: 'Alex', originalReturn: 'München Hauptbahnhof', ageYears: 28, licenceYears: 8, description: 'Accepts the first offer' },
      { id: 'bea', name: 'Bea', originalReturn: 'München Ostbahnhof', ageYears: 42, licenceYears: 22, description: 'Negotiates a better offer' },
      { id: 'chris', name: 'Chris', originalReturn: 'München Pasing Bahnhof', ageYears: 35, licenceYears: 15, description: 'Keeps the original plan' },
    ], events,
  };
}
