import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { MODELS } from '../explorer.js';

const tools = JSON.parse(readFileSync('mcp-tools.snapshot.json', 'utf8')).result.tools;
const ledger = { budget: 25, startingSpend: 0, spent: 0, unpriced: 0, entries: [], rates: Object.fromEntries(MODELS.map(m=>[m,{input:null,output:null}])) };
async function fixture(payload: unknown = { locations: [{ location_id: 'BRANCH:11', name: '<script>unsafe</script>' }] }) {
  const calls: { path: string; data: any }[] = [];
  const dom = new JSDOM(readFileSync('web/index.html', 'utf8'), { runScripts: 'outside-only', url: 'http://127.0.0.1:3210' });
  const window = dom.window;
  window.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  window.HTMLDialogElement.prototype.close = function() { this.open = false; this.dispatchEvent(new window.Event('close')); };
  window.confirm = () => true;
  window.fetch = (async (path: string, options: any) => {
    const data = options?.body ? JSON.parse(options.body) : undefined;
    calls.push({ path, data });
    let result: unknown = { csrf: 'test-token', tools, models: MODELS, ledger, live: false, aiConfigured: true };
    if (path === '/api/call') result = { name: data.name, elapsed: 10, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } };
    if (path === '/api/chat') result = { text: 'Three ideas.', usage: { prompt_tokens: 12, completion_tokens: 25 }, elapsed: 10, ledger };
    return { ok: true, json: async () => result };
  }) as any;
  window.eval(readFileSync('web/app.js', 'utf8'));
  const flush = () => new Promise(resolve => setTimeout(resolve, 15));
  await flush();
  return { dom, window, document: window.document, calls, flush };
}

test('initial load discovers nothing remotely; catalog and four models are usable', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.calls.map(c => c.path), ['/api/state']);
    assert.equal(f.document.querySelectorAll('.tool-card').length, 14);
    assert.ok(f.document.querySelector<HTMLElement>('#tool-workspace')!.hidden);
    assert.equal(f.document.querySelectorAll('.tool-form').length, 0);
    assert.deepEqual([...f.document.querySelectorAll('#model option')].map(o=>o.textContent), MODELS);
    assert.match(f.document.querySelector('#cost-preview')!.textContent!, /Pricing not set/);
    const search = f.document.querySelector<HTMLInputElement>('#search')!;
    search.value = 'mileage'; search.dispatchEvent(new f.window.Event('input'));
    assert.ok(f.document.querySelector('[data-tool=GetMileagePlans]'));
    assert.ok(f.document.querySelector('[data-tool=ConfigureMileagePlan]'));
    assert.ok(f.document.querySelectorAll('.tool-card').length < 14);
    f.document.querySelector<HTMLButtonElement>('[data-tool=GetMileagePlans]')!.click();
    assert.ok(!f.document.querySelector<HTMLElement>('#tool-workspace')!.hidden);
    f.document.querySelector<HTMLButtonElement>('.back-to-tools')!.click();
    assert.ok(!f.document.querySelector<HTMLElement>('#tools-overview')!.hidden);
    assert.ok(f.document.querySelector<HTMLElement>('#tool-workspace')!.hidden);
    assert.deepEqual(f.calls.map(c=>c.path), ['/api/state']);
  } finally { f.dom.window.close(); }
});

test('explicit example execution sends edited arguments and safely renders returned text', async () => {
  const f = await fixture();
  try {
    f.document.querySelector<HTMLButtonElement>('[data-tool=SuggestLocations]')!.click();
    assert.ok(f.document.querySelector<HTMLElement>('#tools-overview')!.hidden);
    const query = f.document.querySelector<HTMLInputElement>('#tool-workspace [data-field=query]')!;
    query.value = 'Berlin'; query.dispatchEvent(new f.window.Event('input', { bubbles: true }));
    f.document.querySelector('.tool-form')!.dispatchEvent(new f.window.Event('submit', { bubbles: true, cancelable: true }));
    await f.flush();
    const request = f.calls.find(c=>c.path==='/api/call')!;
    assert.equal(request.data.name, 'SuggestLocations');
    assert.equal(request.data.arguments.query, 'Berlin');
    assert.match(f.document.querySelector('.result-body')!.textContent!, /BRANCH:11/);
    assert.equal(f.document.querySelectorAll('.result-body script').length, 0);
    assert.equal(f.document.querySelectorAll('.human-result pre').length, 0);
    assert.ok(!f.document.querySelector<HTMLDetailsElement>('.technical-details:has(pre)')!.open);
    f.document.querySelector<HTMLDetailsElement>('.returned-values')!.open = true;
    f.document.querySelector<HTMLButtonElement>('[data-id-index]')!.click();
    f.document.querySelector<HTMLButtonElement>('[data-tool=SelectLocation]')!.click();
    f.document.querySelector<HTMLButtonElement>('#tool-workspace .reuse')!.click();
    assert.equal(f.document.querySelector<HTMLInputElement>('#tool-workspace [data-field=location_id]')!.value, 'BRANCH:11');
  } finally { f.dom.window.close(); }
});

test('guided pickup/return forms have unique labels and do not invent IDs', async () => {
  const f = await fixture();
  try {
    f.document.querySelector<HTMLButtonElement>('[data-view=flow]')!.click();
    assert.equal(f.document.querySelectorAll('.step').length, 14);
    f.document.querySelector<HTMLButtonElement>('[data-step="2"]')!.click();
    assert.equal(f.document.querySelector<HTMLSelectElement>('#flow-workspace [data-field=location_purpose]')!.value, '2');
    assert.equal(f.document.querySelector<HTMLInputElement>('#flow-workspace [data-field=location_id]')!.value, '');
    const ids = [...f.document.querySelectorAll('[id]')].map(el=>el.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(f.calls.map(c=>c.path), ['/api/state']);
  } finally { f.dom.window.close(); }
});

test('AI runs only on click and uses the selected model', async () => {
  const f = await fixture();
  try {
    const model = f.document.querySelector<HTMLSelectElement>('#model')!;
    model.value = MODELS[2];
    f.document.querySelector<HTMLButtonElement>('#run-ai')!.click();
    await f.flush();
    const request = f.calls.find(c=>c.path==='/api/chat')!;
    assert.equal(request.data.model, MODELS[2]);
    assert.equal(request.data.maxTokens, 512);
    assert.equal(f.document.querySelector('#ai-response')!.textContent, 'Three ideas.');
    assert.match(f.document.querySelector('#ai-meta')!.textContent!, /12 IN \/ 25 OUT/);
  } finally { f.dom.window.close(); }
});

test('offers become readable cards with prices and next steps, with extra results collapsed', async () => {
  const f=await fixture({ offers: Array.from({length:8},(_,i)=>({offer_id:`offer-${i}`,name:`Vehicle ${i+1}`,price:{amount:100+i,currency:'EUR'},seats:5,transmission:'automatic',details:JSON.stringify({fuel_type:'Electric'})})), next_step:'CreateBooking' });
  try {
    f.document.querySelector<HTMLButtonElement>('[data-tool=SuggestLocations]')!.click();
    f.document.querySelector('.tool-form')!.dispatchEvent(new f.window.Event('submit',{cancelable:true}));
    await f.flush();
    const result=f.document.querySelector('.human-result')!;
    assert.equal(result.querySelectorAll('.result-card').length,8);
    assert.equal(result.querySelectorAll('.result-name').length,8);
    assert.match(result.textContent!,/100 EUR/);
    assert.match(result.textContent!,/Create a draft/);
    assert.match(result.textContent!,/Show 2 more/);
    assert.match(result.textContent!,/Fuel type/);
    assert.ok(!result.textContent!.includes('{"fuel_type"'));
    assert.ok(!result.querySelector<HTMLDetailsElement>('.more-results')!.open);
    assert.equal(result.querySelectorAll('pre').length,0);
    assert.ok(!result.textContent!.includes('offer-0'));
    assert.ok(!f.document.querySelector<HTMLDetailsElement>('.returned-values')!.open);
    assert.match(f.document.querySelector('.returned-values')!.textContent!,/offer-0/);
  }finally{f.dom.window.close();}
});

test('approval keeps full prices, terms and exact selected consent visible without JSON', async () => {
  const f=await fixture();
  try {
    const term='Important rental conditions. '.repeat(40);
    const result={content:[{type:'text',text:JSON.stringify({total_price:'120 EUR',terms:[{consent_id:'rental-terms',description:term,confirmation:'required'}],cancellation_cost:{amount:10,currency:'EUR',conditions:'The fee applies after the cutoff.'}})}]};
    const args={booking_id:'draft-123',confirmed:true,agreed_total_price:'120 EUR',consent_ids:['rental-terms']};
    const pending=f.window.eval(`review('ConfirmBooking',${JSON.stringify(result)},${JSON.stringify(args)})`);
    const content=f.document.querySelector('#review-content')!;
    assert.ok(content.querySelector('.human-result')!.textContent!.includes(term));
    assert.match(content.textContent!,/120 EUR/);
    assert.match(content.textContent!,/The fee applies after the cutoff/);
    assert.match(content.querySelector('.approved-request')!.textContent!,/rental-terms/);
    assert.equal(content.querySelectorAll('.human-result pre').length,0);
    assert.ok(!f.document.querySelector<HTMLDetailsElement>('#review-content details')!.open);
    assert.ok(f.document.querySelector<HTMLButtonElement>('#approve-dialog')!.disabled);
    f.document.querySelector<HTMLButtonElement>('#cancel-dialog')!.click();
    assert.equal(await pending,false);
  }finally{f.dom.window.close();}
});
