import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildChatDemo } from '../src/simulation/chat-demo.js';

async function fixture() {
  const scenario = buildChatDemo();
  const dom = new JSDOM(readFileSync('web/demo.html', 'utf8'), { runScripts: 'outside-only', url: 'http://localhost/demo' });
  const timers = new Map<number, () => void>(); let timerId = 0;
  dom.window.setTimeout = ((callback: () => void) => { timers.set(++timerId, callback); return timerId; }) as any;
  dom.window.clearTimeout = ((id: number) => timers.delete(id)) as any;
  dom.window.fetch = (async () => ({ ok: true, json: async () => scenario })) as any;
  dom.window.eval(readFileSync('web/demo.js', 'utf8'));
  await new Promise(resolve => setImmediate(resolve));
  const app = (dom.window as any).demoApp;
  const click = (selector: string) => dom.window.document.querySelector<HTMLButtonElement>(selector)!.click();
  const tick = () => { const entry = timers.entries().next().value; assert.ok(entry); timers.delete(entry[0]); entry[1](); };
  return { dom, scenario, app, click, timers, tick };
}

test('real scenario renders all chats, decisions, approvals and final forecast totals', async () => {
  const { dom, scenario, app, click } = await fixture();
  try {
    assert.equal(dom.window.document.querySelectorAll('.chat').length, 3);
    assert.equal(dom.window.document.querySelectorAll('.portrait').length, 3);
    assert.match(dom.window.document.querySelector<HTMLImageElement>('.portrait')!.src, /alex-bot.png$/);
    assert.match(dom.window.document.querySelector('[data-customer=alex]')!.textContent!, /München Hauptbahnhof/);
    app.next();
    assert.match(dom.window.document.querySelector('#dispatch-text')!.textContent!, /2 compact cars/);
    assert.equal(dom.window.document.querySelectorAll('.bubble').length, 0);
    while (app.state.index < scenario.events.length) {
      if (app.state.pending) click('.approval');
      assert.equal(app.next(), true);
    }
    const completed = scenario.events.filter(e => e.kind === 'complete');
    assert.equal(app.state.completed.size, 2);
    assert.equal(app.state.cashback, completed.reduce((sum, e) => sum + e.result!.cashbackMinor, 0));
    assert.equal(app.state.net, completed.reduce((sum, e) => sum + e.result!.netBenefitMinor, 0));
    assert.match(dom.window.document.querySelector('#cashback-total')!.textContent!, /71\.15/);
    assert.match(dom.window.document.querySelector('#summary-note')!.textContent!, /not realized rental profit/);
    assert.equal(dom.window.document.querySelector('.progress'), null);
    assert.equal(dom.window.document.querySelector('#step-count'), null);
    assert.equal((dom.window.document.querySelector('.controls') as HTMLElement).hidden, false);
    assert.equal(dom.window.document.querySelector<HTMLButtonElement>('#play')!.disabled, false);
    assert.equal(dom.window.document.querySelector<HTMLButtonElement>('#next')!.disabled, true);
    assert.match(dom.window.document.querySelector('[data-status="chris"]')!.textContent!, /Declined/);
    for (const event of scenario.events.filter(e => e.kind === 'decision')) {
      assert.ok(dom.window.document.querySelector('#decision-log')!.textContent!.includes(event.text));
    }
  } finally { dom.window.close(); }
});

test('approval blocks progression and arrival credits the exact approved offer once', async () => {
  const { dom, scenario, app, click } = await fixture();
  try {
    while (!app.state.pending) app.next();
    const index = app.state.index;
    assert.equal(app.next(), false);
    assert.equal(app.state.index, index);
    assert.equal(app.state.net, 0);
    const completion = scenario.events.find(e => e.kind === 'complete')!;
    assert.equal(app.process(completion), false);
    click('.approval');
    assert.equal(app.state.net, 0);
    const approved = app.state.approved.get(completion.customerId);
    app.state.approved.set(completion.customerId, approved + 1);
    assert.equal(app.process(completion), false);
    app.state.approved.set(completion.customerId, approved);
    while (!app.state.completed.size) app.next();
    const net = app.state.net;
    assert.ok(net > 0);
    assert.equal(app.process(completion), false);
    assert.equal(app.state.net, net);
  } finally { dom.window.close(); }
});

test('autoplay waits for human approval, resumes, and reset cancels playback', async () => {
  const { dom, app, click, timers, tick } = await fixture();
  try {
    click('#play');
    while (!app.state.pending) tick();
    assert.equal(timers.size, 0);
    assert.equal(app.state.playing, false);
    assert.equal(dom.window.document.querySelector<HTMLButtonElement>('#next')!.disabled, true);
    click('.approval');
    assert.equal(app.state.playing, true);
    assert.equal(timers.size, 1);
    tick();
    click('#reset');
    assert.equal(timers.size, 0);
    assert.equal(app.state.index, 0);
    assert.equal(app.state.net, 0);
    assert.equal(app.state.pending, null);
    assert.equal(app.state.resumeAfterApproval, false);
    assert.equal(dom.window.document.querySelectorAll('.bubble').length, 0);
    click('#play'); tick(); click('[data-contact=alex]');
    assert.equal(timers.size, 0);
    assert.equal(app.state.playing, false);
  } finally { dom.window.close(); }
});

test('inbox follows playback and manual chat selection pauses without losing messages', async () => {
  const { dom, app, click, tick, timers } = await fixture();
  try {
    const visible = () => [...dom.window.document.querySelectorAll<HTMLElement>('.chat')].filter(panel => !panel.hidden);
    assert.equal(visible().length, 1);
    click('#play');
    while (!dom.window.document.querySelector('[data-preview=bea]')!.textContent!.startsWith('SIXT:')) tick();
    assert.equal(visible()[0].dataset.customer, 'bea');
    assert.match(dom.window.document.querySelector('[data-preview=bea]')!.textContent!, /SIXT:/);
    const messageCount = dom.window.document.querySelectorAll('.bubble').length;
    click('[data-contact=alex]');
    assert.equal(visible()[0].dataset.customer, 'alex');
    assert.equal(app.state.playing, false);
    assert.equal(timers.size, 0);
    assert.equal(dom.window.document.querySelectorAll('.bubble').length, messageCount);
    click('#play');
    while (app.state.activeCustomer !== 'chris') tick();
    assert.equal(visible()[0].dataset.customer, 'chris');
    click('#reset');
    assert.equal(visible()[0].dataset.customer, 'alex');
    assert.equal(dom.window.document.querySelectorAll('.bubble').length, 0);
  } finally { dom.window.close(); }
});


test('demo cursor follows chat switches and approval without approving automatically', async () => {
  const { dom, app, click, tick, timers } = await fixture();
  try {
    const cursor = dom.window.document.querySelector<HTMLElement>('#demo-cursor')!;
    assert.equal(cursor.hidden, true);
    click('#play');
    assert.equal(cursor.dataset.target, 'dispatch');
    while (String(cursor.dataset.target) !== 'chat:bea') tick();
    assert.equal(app.state.activeCustomer, 'alex');
    tick();
    assert.equal(cursor.classList.contains('clicking'), true);
    assert.equal(app.state.activeCustomer, 'alex');
    tick();
    assert.equal(cursor.classList.contains('clicking'), false);
    assert.equal(app.state.activeCustomer, 'bea');
    while (!app.state.pending) tick();
    assert.equal(cursor.dataset.target, 'approval');
    assert.equal(app.state.approved.size, 0);
    assert.equal(timers.size, 0);
    click('#reset');
    assert.equal(cursor.hidden, true);
    assert.equal(timers.size, 0);
  } finally { dom.window.close(); }
});


test('fleet popup holds playback, controls stay hidden through approval and return at completion', async () => {
  const { dom, app, click, tick } = await fixture();
  try {
    const notification = dom.window.document.querySelector<HTMLElement>('#fleet-notification')!;
    const controls = dom.window.document.querySelector<HTMLElement>('.controls')!;
    assert.equal(controls.hidden, false);
    click('#play');
    assert.equal(notification.hidden, false);
    assert.equal(controls.hidden, true);
    assert.equal(app.state.index, 1);
    tick();
    assert.equal(notification.classList.contains('leaving'), true);
    assert.equal(app.state.index, 1);
    tick();
    assert.equal(notification.hidden, true);
    while (app.state.index < app.state.scenario.events.length) {
      if (app.state.pending) {
        assert.equal(controls.hidden, true);
        click('.approval');
      } else tick();
    }
    assert.equal(controls.hidden, false);
    assert.equal(dom.window.document.querySelector('#play')!.textContent, 'Replay');
    click('#play');
    assert.equal(notification.hidden, false);
    assert.equal(app.state.completed.size, 0);
  } finally { dom.window.close(); }
});

test('acceptance plot marker uses deterministic offer probability and updates for the counteroffer', async () => {
  const { dom, app, scenario, click } = await fixture();
  try {
    while (!app.state.currentValuation) app.next();
    const first = app.state.currentValuation;
    const markerY = () => Number(dom.window.document.querySelector('.plot-marker')!.getAttribute('cy'));
    assert.equal(markerY(), 112 - first.acceptanceProbability * 100);
    assert.equal(dom.window.document.querySelector('.plot-curve')!.getAttribute('points')!.split(' ').length, first.acceptanceCurve.length);
    while (app.state.currentValuation.offeredCashbackMinor !== 4000) {
      if (app.state.pending) click('.approval');
      assert.ok(app.state.index < scenario.events.length);
      app.next();
    }
    assert.ok(app.state.currentValuation.acceptanceProbability > first.acceptanceProbability);
    assert.ok(markerY() < 112 - first.acceptanceProbability * 100);
    assert.match(dom.window.document.querySelector('.acceptance-plot')!.getAttribute('aria-label')!, /40.00/);
  } finally { dom.window.close(); }
});
