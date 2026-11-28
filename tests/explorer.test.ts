import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfirmationGate, costFor, Ledger, MODELS } from '../explorer.js';

test('cost is unknown without both usage and rates, including failed requests', () => {
  assert.equal(costFor(1000, 500, { input: 2, output: 10 }), 0.007);
  assert.equal(costFor(0, 0, { input: 0, output: 0 }), 0);
  assert.equal(costFor(null, 500, { input: 2, output: 10 }), null);
  assert.equal(costFor(1000, 500, { input: null, output: 10 }), null);
});

test('budget survives restart, keeps unknown costs visible and preserves historical prices', () => {
  const folder = mkdtempSync(join(tmpdir(), 'mcp-ledger-'));
  try {
    const path = join(folder, 'usage.json'), ledger = new Ledger(path), model = MODELS[0];
    ledger.record(model, 1000, 500, 'success');
    assert.equal(ledger.summary().unpriced, 1);
    const rates = Object.fromEntries(MODELS.map(m => [m, { input: 2, output: 10 }]));
    ledger.settings({ budget: 25, startingSpend: 3, rates });
    ledger.record(model, 1000, 500, 'success');
    ledger.record(model, null, null, 'uncertain');
    ledger.settings({ budget: 25, startingSpend: 3, rates: Object.fromEntries(MODELS.map(m => [m, { input: 100, output: 100 }])) });
    const restored = new Ledger(path).summary();
    assert.equal(restored.spent, 3.007);
    assert.equal(restored.unpriced, 2);
    assert.equal(restored.entries[1].cost, 0.007);
    assert.throws(() => ledger.settings({ budget: -1, startingSpend: 0, rates }));
    assert.throws(() => ledger.settings({ budget: 25, startingSpend: 0, rates: { ...rates, [model]: { input: Infinity, output: 1 } } }));
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('confirmation needs a matching summary, explicit fields and a single-use approval', () => {
  const gate = new ConfirmationGate();
  const args = { booking_id: 'actual-draft', confirmed: true, agreed_total_price: '120.50 EUR', consent_ids: ['accepted-term'] };
  assert.throws(() => gate.prepare('ConfirmBooking', args), /GetBookingSummary/);
  gate.remember('GetBookingSummary', { booking_id: args.booking_id }, { content: [{ type: 'text', text: JSON.stringify({ total_price: '120.50 EUR', terms: [{ consent_id: 'accepted-term', confirmation: 'required' }] }) }] });
  assert.throws(() => gate.prepare('ConfirmBooking', { ...args, agreed_total_price: '' }), /exact agreed total/);
  assert.throws(() => gate.prepare('ConfirmBooking', { ...args, consent_ids: [] }), /required consent/);
  const prepared = gate.prepare('ConfirmBooking', args);
  assert.throws(() => gate.consume(prepared.token, 'ConfirmBooking', { ...args, agreed_total_price: '100 EUR' }), /exact request/);
  const second = gate.prepare('ConfirmBooking', args);
  gate.consume(second.token, 'ConfirmBooking', args);
  assert.throws(() => gate.consume(second.token, 'ConfirmBooking', args), /approve/);
});

test('a failed mutation attempt invalidates an old summary and approval', () => {
  const gate = new ConfirmationGate();
  const args = { booking_id: 'b', confirmed: true, agreed_total_price: '42 EUR' };
  gate.remember('GetBookingSummary', { booking_id: 'b' }, { total_price: '42 EUR' });
  const { token } = gate.prepare('ConfirmBooking', args);
  gate.beforeAttempt('ConfigureAddOns', { booking_id: 'b' });
  assert.throws(() => gate.consume(token, 'ConfirmBooking', args));
  assert.throws(() => gate.prepare('ConfirmBooking', args), /GetBookingSummary/);
});

test('cancellation requires lookup, then preview for the same reservation and identity', () => {
  const gate = new ConfirmationGate();
  const identity = { reservation_id: 'r', last_name: 'Example', email: 'driver@example.test' };
  const args = { ...identity, confirmed: true, agreed_amount: 0, agreed_currency: 'EUR' };
  assert.throws(() => gate.checkPrerequisites('CancelBooking', args), /GetBooking/);
  gate.remember('GetBooking', identity, { booking: 'r' });
  assert.throws(() => gate.prepare('CancelBooking', args), /confirmed=false/);
  gate.remember('CancelBooking', { ...identity, confirmed: false }, { cancellation_cost: { amount: 0, currency: 'EUR' } });
  assert.throws(() => gate.prepare('CancelBooking', { ...args, email: 'someone-else@example.test' }), /GetBooking/);
  const { token } = gate.prepare('CancelBooking', args);
  gate.consume(token, 'CancelBooking', args);
});

test('approval binds price, cancellation cost and consent choices to returned evidence', () => {
  const gate = new ConfirmationGate();
  const args = { booking_id: 'b', confirmed: true, agreed_total_price: '42 EUR', consent_ids: ['required', 'sms-no'] };
  gate.remember('GetBookingSummary', args, { structuredContent: { total_price: '42 EUR', terms: [
    { consent_id: 'required', required: true, confirmation: 'required' },
    { consent_id: 'sms-no', type: 'no_text_message', confirmation: 'required' },
    { consent_id: 'sms-yes', type: 'text_message_v2', confirmation: 'required' },
  ] } });
  assert.throws(() => gate.prepare('ConfirmBooking', { ...args, agreed_total_price: '41 EUR' }), /exactly match/);
  assert.throws(() => gate.prepare('ConfirmBooking', { ...args, consent_ids: ['made-up'] }), /consent IDs/);
  assert.throws(() => gate.prepare('ConfirmBooking', { ...args, consent_ids: [] }), /required consent/);
  assert.throws(() => gate.prepare('ConfirmBooking', { ...args, consent_ids: ['required', 'sms-yes', 'sms-no'] }), /only one/);
  assert.ok(gate.prepare('ConfirmBooking', args).token);
  const identity = { reservation_id: 'r', last_name: 'Example', email: 'driver@example.test' };
  gate.remember('GetBooking', identity, {});
  gate.remember('CancelBooking', { ...identity, confirmed: false }, { cancellation_cost: { amount: 5, currency: 'EUR' } });
  assert.throws(() => gate.prepare('CancelBooking', { ...identity, confirmed: true, agreed_amount: 0, agreed_currency: 'EUR' }), /must match/);
});

test('final attempts invalidate review evidence even if the request later fails', () => {
  const gate = new ConfirmationGate();
  const args = { booking_id: 'b', confirmed: true, agreed_total_price: '42 EUR' };
  gate.remember('GetBookingSummary', args, { total_price: '42 EUR' });
  const { token } = gate.prepare('ConfirmBooking', args);
  gate.consume(token, 'ConfirmBooking', args);
  gate.beforeAttempt('ConfirmBooking', args);
  assert.throws(() => gate.prepare('ConfirmBooking', args), /GetBookingSummary/);
});
