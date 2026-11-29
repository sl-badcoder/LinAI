import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { calculatePoissonRelocation } from '../src/pricing/poisson.js';
import { buildLinaiDemo } from '../src/simulation/linai-demo.js';

test('public auction pays the lowest valid bid, without publishing private valuations', () => {
  const scenario = buildLinaiDemo();
  assert.deepEqual(scenario, buildLinaiDemo());
  assert.deepEqual(scenario.frames.slice(0, 6).map(f => f.title), [
    'One car needed at Munich Airport', 'No car available at Munich Airport',
    'Estimating relocation value', 'Looking for alternatives', 'Finding eligible customers for airport-return cashback',
    'Starting auction with customer agents',
  ]);
  const rounds = scenario.frames.filter(f => f.kind === 'auction');
  assert.deepEqual(rounds.map((f: any) => f.compensation), [50, 40, 35]);
  assert.deepEqual(rounds.map((f: any) => f.bidder), ['leo', 'amy', 'leo']);
  assert.equal(scenario.winner, 'leo');
  const valuation = calculatePoissonRelocation({
    source: { availableVehicles: 5, expectedDemand: 1, contributionMarginMinor: 8000 },
    target: { availableVehicles: 0, expectedDemand: 6, contributionMarginMinor: 9000 },
    conventionalCostMinor: 9000, customerTransferCostMinor: 0, acceptance: { midpointMinor: 2500, scaleMinor: 700 },
  });
  assert.equal(scenario.valuation.grossBenefitMinor, valuation.grossBenefitMinor);
  assert.equal(scenario.netBenefitMinor, valuation.grossBenefitMinor - 3500);
  assert.ok(rounds.every((frame: any) => frame.compensation * 100 <= valuation.cashbackLimitMinor));
  assert.ok(!JSON.stringify(scenario).includes('employee'));
  for (const agent of scenario.agents) assert.deepEqual(Object.keys(agent).sort(), ['id', 'name', 'portrait', 'station']);
  assert.ok(!JSON.stringify(scenario).includes('€20'));
  assert.ok(!JSON.stringify(scenario).includes('business meeting'));
});

async function fixture() {
  const dom = new JSDOM(readFileSync('web/linai.html', 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/linai' });
  const timers = new Map<number, () => void>(); const due = new Map<number, number>(); let id = 0, elapsed = 0;
  dom.window.setTimeout = ((callback: () => void, delay = 0) => { const timer = ++id; due.set(timer, elapsed + delay); timers.set(timer, callback); return timer; }) as any;
  dom.window.clearTimeout = ((timer: number) => { timers.delete(timer); due.delete(timer); }) as any;
  dom.window.fetch = (async () => ({ ok: true, json: async () => buildLinaiDemo() })) as any;
  dom.window.eval(readFileSync('web/linai.js', 'utf8'));
  await new Promise(resolve => setImmediate(resolve));
  const app = (dom.window as any).linaiDemo;
  const click = (selector: string) => dom.window.document.querySelector<HTMLButtonElement>(selector)!.click();
  const tick = () => { const timer = [...timers.keys()].sort((a, b) => due.get(a)! - due.get(b)!)[0]; assert.ok(timer); elapsed = due.get(timer)!; const callback = timers.get(timer)!; timers.delete(timer); due.delete(timer); callback(); };
  const runToApproval = () => { click('#start'); let count = 0; while (!app.state.pending) { assert.ok(count++ < 100); tick(); } };
  return { dom, app, click, tick, timers, runToApproval, elapsed: () => elapsed };
}

test('short demo gates savings on approval and distinguishes a scheduled return from arrival', async () => {
  const { dom, app, click, timers, runToApproval } = await fixture();
  try {
    assert.equal(dom.window.document.querySelectorAll('.agent-card').length, 3);
    runToApproval();
    assert.equal(timers.size, 1);
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€0');
    assert.equal(dom.window.document.querySelector('#price')!.textContent, '€35');
    assert.equal(dom.window.document.querySelector<HTMLElement>('#approval-dialog')!.hidden, false);
    assert.equal(dom.window.document.querySelector('#demo-cursor')!.getAttribute('data-target'), 'approval');
    click('#accept');
    assert.equal(app.state.finished, true);
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€54.48');
    assert.match(dom.window.document.querySelector('#result-note')!.textContent!, /Arrival pending/);
    click('#decline'); // Repeated or stale decisions cannot change the result.
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€54.48');
    click('#reset');
    assert.equal(app.state.index, 0);
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€0');
    assert.equal(dom.window.document.querySelectorAll('.bubble').length, 0);
    assert.equal(dom.window.document.querySelector<HTMLElement>('#demo-cursor')!.hidden, true);
  } finally { dom.window.close(); }
});

test('declining leaves the booking unchanged, records no savings, and resets without stale timers', async () => {
  const { dom, app, click, timers, runToApproval } = await fixture();
  try {
    runToApproval(); click('#decline');
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€0');
    assert.equal(dom.window.document.querySelector('#cashback')!.textContent, '—');
    assert.match(dom.window.document.querySelector('#result-note')!.textContent!, /No booking change/);
    assert.match(dom.window.document.querySelector('#activity')!.textContent!, /Reassess/);
    assert.equal(timers.size, 0);
    click('#reset'); click('#start');
    assert.ok(timers.size > 0);
    app.reset();
    assert.equal(timers.size, 0);
    assert.equal(app.state.running, false);
  } finally { dom.window.close(); }
});


test('one central scene follows assessment, contact and auction in about one minute', async () => {
  const { dom, app, click, tick, elapsed } = await fixture();
  try {
    const visibleScenes = () => [...dom.window.document.querySelectorAll<HTMLElement>('.scene')].filter(node => !node.hidden);
    assert.equal(visibleScenes().length, 1);
    assert.equal(visibleScenes()[0].id, 'assessment-scene');
    assert.equal(dom.window.document.querySelector('.summary')!.closest<HTMLElement>('.scene')!.hidden, true);
    click('#start');
    const prices: string[] = [];
    while (!app.state.pending) {
      assert.equal(visibleScenes().length, 1);
      if (app.state.index <= 6) {
        assert.equal(visibleScenes()[0].id, 'assessment-scene');
        assert.match(dom.window.document.querySelector('.stage-actor')!.textContent!, /SIXT/);
      } else assert.equal(visibleScenes()[0].id, 'auction-scene');
      const price = dom.window.document.querySelector('#price')!.textContent!;
      if (price !== '—' && prices.at(-1) !== price) prices.push(price);
      tick();
    }
    assert.deepEqual(prices, ['€50', '€40', '€35']);
    assert.ok(elapsed() >= 50000 && elapsed() <= 62000, String(elapsed()));
    click('#accept');
    assert.equal(visibleScenes().length, 1);
    assert.equal(visibleScenes()[0].id, 'result-scene');
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€54.48');
  } finally { dom.window.close(); }
});


test('alternating public bids update only the bidder, then Amy withdraws', async () => {
  const { dom, app, click, tick } = await fixture();
  try {
    assert.equal(dom.window.document.querySelector('#assessment-scene svg'), null);
    click('#start');
    const bid = (id: string) => dom.window.document.querySelector(`[data-agent=${id}] .bar-value`)!.textContent;
    const status = (id: string) => dom.window.document.querySelector(`[data-agent=${id}]`)!.getAttribute('data-status');
    while (dom.window.document.querySelector('#price')!.textContent !== '€50') tick();
    assert.equal(bid('leo'), '€50'); assert.equal(bid('amy'), '—');
    while (dom.window.document.querySelector('#price')!.textContent !== '€40') tick();
    assert.equal(bid('leo'), '€50'); assert.equal(bid('amy'), '€40');
    while (dom.window.document.querySelector('#price')!.textContent !== '€35') tick();
    assert.equal(bid('leo'), '€35'); assert.equal(bid('amy'), '€40');
    assert.equal(status('amy'), 'in');
    while (status('amy') !== 'out') tick();
    assert.equal(bid('amy'), '€40');
    assert.equal(dom.window.document.querySelector('[data-agent=amy] .agent-state')!.textContent, '×');
    while (!app.state.pending) tick();
    click('#accept');
    assert.equal(dom.window.document.querySelector('#gross-value')!.textContent, '€89.48');
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€54.48');
    assert.equal(dom.window.document.querySelectorAll('.comparison-bar').length, 2);
    assert.equal(dom.window.document.querySelector('#transfer-cost'), null);
    assert.equal(app.state.scenario.valuation.transferCostMinor, 0);
  } finally { dom.window.close(); }
});

test('popup stays visible before the cursor presses Accept, and interruptions cancel automatic acceptance', async () => {
  const { dom, app, click, tick, timers, runToApproval } = await fixture();
  try {
    runToApproval();
    assert.equal(app.state.finished, false);
    assert.equal(dom.window.document.querySelector<HTMLElement>('#approval-dialog')!.hidden, false);
    tick();
    assert.equal(dom.window.document.querySelector('#demo-cursor')!.classList.contains('clicking'), true);
    assert.equal(app.state.finished, false);
    tick();
    assert.equal(app.state.finished, true);
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€54.48');
    assert.equal(timers.size, 0);
    click('#reset'); runToApproval();
    tick(); click('#decline');
    assert.equal(timers.size, 0);
    assert.equal(dom.window.document.querySelector('#savings')!.textContent, '€0');
    click('#reset'); runToApproval(); app.reset();
    assert.equal(timers.size, 0);
    assert.equal(app.state.finished, false);
  } finally { dom.window.close(); }
});

test('valuation reveals a checklist, completes each step, then shows the value', async () => {
  const { dom, app, click, tick, elapsed } = await fixture();
  try {
    click('#start'); while (app.state.index < 3) tick();
    const started = elapsed();
    const rows = () => dom.window.document.querySelectorAll('.valuation-step');
    assert.equal(rows().length, 1);
    assert.match(rows()[0].textContent!, /Estimating fair value at airport/);
    tick(); assert.equal(rows()[0].querySelector('.step-check')!.textContent, '✓');
    tick(); assert.equal(rows().length, 2);
    tick(); assert.equal(rows()[1].querySelector('.step-check')!.textContent, '✓');
    tick(); assert.equal(rows().length, 3);
    tick(); assert.equal(rows()[2].querySelector('.step-check')!.textContent, '✓');
    assert.ok(elapsed() - started >= 5000);
    assert.equal(dom.window.document.querySelector('#decision-text')!.textContent, '€89.48');
    assert.equal(app.state.calculationTimer, null);
    app.reset();
    assert.equal(rows().length, 0);
    assert.equal(dom.window.document.querySelector<HTMLElement>('#valuation-checklist')!.hidden, true);
  } finally { dom.window.close(); }
});

test('cursor is hidden until approval and disappears after the Accept animation', async () => {
  const { dom, app, click, tick } = await fixture();
  try {
    const cursor = dom.window.document.querySelector<HTMLElement>('#demo-cursor')!;
    click('#start');
    while (!app.state.pending) {
      assert.equal(cursor.hidden, true);
      tick();
    }
    assert.equal(cursor.hidden, false);
    assert.equal(cursor.dataset.target, 'approval');
    tick(); assert.equal(cursor.classList.contains('clicking'), true);
    tick(); assert.equal(cursor.hidden, true);
    assert.equal(app.state.finished, true);
  } finally { dom.window.close(); }
});
