import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const MODELS = ['claude-haiku-5.5', 'azure/gpt-6.1-terra', 'vertex_ai/gemini-4-hydrogen', 'azure/gpt-6-luna'];
export type Rate = { input: number | null; output: number | null };
export type Entry = {
  id: string; time: string; model: string; input: number | null; output: number | null;
  cost: number | null; status: 'success' | 'uncertain';
};
type LedgerData = { budget: number; startingSpend: number; rates: Record<string, Rate>; entries: Entry[] };

export function costFor(input: number | null, output: number | null, rate?: Rate): number | null {
  if (input === null || output === null || rate?.input == null || rate.output == null) return null;
  return (input * rate.input + output * rate.output) / 1_000_000;
}

export class Ledger {
  data: LedgerData;
  constructor(private path: string) {
    this.data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {
      budget: 25, startingSpend: 0, rates: Object.fromEntries(MODELS.map(m => [m, { input: null, output: null }])), entries: [],
    };
  }
  save() {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.path}.tmp`, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(`${this.path}.tmp`, this.path);
  }
  summary() {
    const known = this.data.entries.reduce((sum, e) => sum + (e.cost ?? 0), 0);
    return { ...this.data, spent: this.data.startingSpend + known,
      unpriced: this.data.entries.filter(e => e.cost === null).length };
  }
  settings(value: unknown) {
    const v = value as LedgerData;
    const nonnegative = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
    if (!v || !nonnegative(v.budget) || v.budget === 0 || !nonnegative(v.startingSpend)) throw new Error('Enter a positive budget and nonnegative starting spend.');
    const rates: Record<string, Rate> = {};
    for (const model of MODELS) {
      const r = v.rates?.[model];
      if (!r || !['input', 'output'].every(k => r[k as keyof Rate] === null || nonnegative(r[k as keyof Rate]))) throw new Error('Token prices must be blank or nonnegative numbers.');
      rates[model] = { input: r.input, output: r.output };
    }
    this.data = { ...this.data, budget: v.budget, startingSpend: v.startingSpend, rates };
    // Prices are captured when a call is made; changing them never rewrites historical spending.
    this.save();
  }
  record(model: string, input: number | null, output: number | null, status: Entry['status']) {
    this.data.entries.push({ id: randomUUID(), time: new Date().toISOString(), model, input, output,
      cost: status === 'success' ? costFor(input, output, this.data.rates[model]) : null, status });
    this.save();
  }
}

export function isFinal(name: string, args: Record<string, unknown>): boolean {
  return name === 'ConfirmBooking' || (name === 'CancelBooking' && args.confirmed === true);
}

function responseObjects(value: unknown): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  function visit(item: unknown) {
    if (Array.isArray(item)) { item.forEach(visit); return; }
    if (!item || typeof item !== 'object') return;
    const object = item as Record<string, unknown>;
    found.push(object);
    if (object.type === 'text' && typeof object.text === 'string') {
      try { visit(JSON.parse(object.text)); } catch { /* Unstructured text cannot authorize a final action. */ }
    }
    Object.values(object).filter(v => v && typeof v === 'object').forEach(visit);
  }
  visit(value);
  return found;
}

function verifyAgreement(name: string, args: Record<string, unknown>, review: unknown) {
  const objects = responseObjects(review);
  if (name === 'ConfirmBooking') {
    const totals = objects.map(o => o.total_price).filter(v => typeof v === 'string');
    if (typeof args.agreed_total_price !== 'string' || !totals.includes(args.agreed_total_price)) throw new Error('The agreed total must exactly match total_price in the latest summary. If its response format is unsupported, confirmation is blocked.');
    const terms = objects.filter(o => typeof o.consent_id === 'string');
    const chosen = args.consent_ids ?? [];
    if (!Array.isArray(chosen) || !chosen.every(id => typeof id === 'string' && terms.some(t => t.consent_id === id && t.confirmation !== 'none'))) throw new Error('Use only consent IDs offered by the latest summary that you explicitly accept.');
    const isMessage = (t: Record<string, unknown>) => ['text_message_v2', 'no_text_message'].includes(String(t.type));
    const mandatory = (t: Record<string, unknown>) => t.confirmation !== 'none' && (t.required === true || t.confirmation === 'required');
    if (terms.some(t => !isMessage(t) && t.confirmation !== 'none' && typeof t.required !== 'boolean' && t.confirmation !== 'required')) throw new Error('The summary uses an unsupported consent requirement format; confirmation is blocked rather than guessing.');
    if (terms.some(t => !isMessage(t) && mandatory(t) && !chosen.includes(t.consent_id))) throw new Error('A required consent from the latest summary is missing.');
    const messageTerms = terms.filter(t => chosen.includes(t.consent_id) && isMessage(t));
    if (new Set(messageTerms.map(t => t.type)).size > 1) throw new Error('Choose only one text-message consent answer.');
    if (terms.some(t => isMessage(t) && mandatory(t)) && !messageTerms.length) throw new Error('Choose one text-message consent answer from the summary.');
  } else {
    const costs = objects.map(o => o.cancellation_cost).filter(v => v && typeof v === 'object') as Record<string, unknown>[];
    if (!costs.some(c => c.amount === args.agreed_amount && c.currency === args.agreed_currency)) throw new Error('The agreed cancellation amount and currency must match cancellation_cost in the latest preview. If its response format is unsupported, cancellation is blocked.');
  }
}

export class ConfirmationGate {
  reviews = new Map<string, unknown>();
  private tokens = new Map<string, { hash: string; expires: number }>();
  private hash(name: string, args: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify({ name, args })).digest('hex');
  }
  beforeAttempt(name: string, args: Record<string, unknown>) {
    // A timeout can still mean the server changed a draft. Never approve a stale summary.
    if (['ConfigureDriver', 'ConfigureAddOns', 'ConfigureMileagePlan', 'GetBookingSummary', 'ConfirmBooking'].includes(name)) {
      this.reviews.delete(`booking:${args.booking_id}`);
      this.tokens.clear();
    }
    if (name === 'CancelBooking') {
      this.reviews.delete(`cancel:${args.reservation_id}:${args.last_name}:${args.email}`);
      this.tokens.clear();
    }
    if (name === 'GetBooking') {
      this.reviews.delete(`lookup:${args.reservation_id}:${args.last_name}:${args.email}`);
      this.reviews.delete(`cancel:${args.reservation_id}:${args.last_name}:${args.email}`);
      this.tokens.clear();
    }
  }
  remember(name: string, args: Record<string, unknown>, result: unknown) {
    if (name === 'GetBookingSummary') this.reviews.set(`booking:${args.booking_id}`, result);
    if (name === 'GetBooking') this.reviews.set(`lookup:${args.reservation_id}:${args.last_name}:${args.email}`, result);
    if (name === 'CancelBooking' && args.confirmed === false) this.reviews.set(`cancel:${args.reservation_id}:${args.last_name}:${args.email}`, result);
    if (['ConfigureDriver', 'ConfigureAddOns', 'ConfigureMileagePlan', 'ConfirmBooking'].includes(name)) {
      this.reviews.delete(`booking:${args.booking_id}`);
      this.tokens.clear();
    }
    if (name === 'CancelBooking' && args.confirmed === true) {
      this.reviews.delete(`cancel:${args.reservation_id}:${args.last_name}:${args.email}`);
      this.tokens.clear();
    }
  }
  checkPrerequisites(name: string, args: Record<string, unknown>) {
    if (name === 'CancelBooking' && !this.reviews.has(`lookup:${args.reservation_id}:${args.last_name}:${args.email}`)) {
      throw new Error('Run GetBooking with these reservation details first.');
    }
  }
  prepare(name: string, args: Record<string, unknown>) {
    if (!isFinal(name, args) || args.confirmed !== true) throw new Error('Final actions require confirmed=true.');
    this.checkPrerequisites(name, args);
    const review = name === 'ConfirmBooking'
      ? this.reviews.get(`booking:${args.booking_id}`)
      : this.reviews.get(`cancel:${args.reservation_id}:${args.last_name}:${args.email}`);
    if (!review) throw new Error(name === 'ConfirmBooking' ? 'Run GetBookingSummary for this draft first.' : 'Run CancelBooking with confirmed=false for this reservation first.');
    if (name === 'ConfirmBooking' && (typeof args.agreed_total_price !== 'string' || !args.agreed_total_price.trim())) throw new Error('Copy the exact agreed total and selected consent IDs from the summary.');
    if (name === 'CancelBooking' && (typeof args.agreed_amount !== 'number' || !Number.isFinite(args.agreed_amount) || args.agreed_amount < 0 || typeof args.agreed_currency !== 'string' || !args.agreed_currency.trim())) throw new Error('Enter the agreed cancellation amount and currency from the preview.');
    verifyAgreement(name, args, review);
    this.tokens.clear();
    const token = randomUUID();
    this.tokens.set(token, { hash: this.hash(name, args), expires: Date.now() + 5 * 60_000 });
    return { token, review };
  }
  consume(token: unknown, name: string, args: Record<string, unknown>) {
    const item = typeof token === 'string' ? this.tokens.get(token) : undefined;
    if (typeof token === 'string') this.tokens.delete(token);
    if (!item || item.expires < Date.now() || item.hash !== this.hash(name, args)) throw new Error('Review and approve this exact request before executing it.');
  }
}
