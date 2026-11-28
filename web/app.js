/* Static UI. Credentials and MCP connections live exclusively in server.ts. */
const $ = (q, root = document) => root.querySelector(q);
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pretty = value => JSON.stringify(value, null, 2);
const money = (v, digits = 2) => `$${Number(v).toFixed(digits)}`;
const metadata = {
  SuggestLocations: ['Find a location', 'Search airports, cities or addresses to find a rental branch.', 'Discover', 'Read only', 'Start here. Search for a place, then choose a returned location ID.'],
  SelectLocation: ['Choose a branch', 'Select a real pickup or return location for your trip.', 'Discover', 'Session selection', 'Use a location_id from Find a location. Select pickup and return separately if needed.'],
  GetOffers: ['Explore vehicle offers', 'Find cars or trucks for your dates, then narrow the results.', 'Discover', 'Read only', 'Use selection IDs from Choose a branch. Pickup and return may use the same ID when the server permits it.'],
  CreateBooking: ['Create a draft', 'Turn your chosen vehicle offer into an editable rental draft.', 'Build', 'Changes draft', 'Run GetOffers first and choose an offer. This creates a draft, not a confirmed reservation.'],
  GetMileagePlans: ['Compare mileage plans', 'See included mileage and the cost of going further.', 'Build', 'Read only', 'Create a draft first. If a mileage plan was auto-selected, follow the returned next_step.'],
  ConfigureMileagePlan: ['Choose mileage', 'Apply the mileage plan you selected to your rental draft.', 'Build', 'Changes draft', 'Use the plan_number returned by Compare mileage plans.'],
  GetProtectionPackages: ['Compare protection', 'Explore protection options, prices and deductibles.', 'Build', 'Read only', 'Requires a draft booking ID. Review returned details before selecting a package.'],
  GetAddOns: ['Discover extras', 'See which extras, such as child seats, are available.', 'Build', 'Read only', 'Requires a draft booking ID. The server decides which extras are available.'],
  ConfigureAddOns: ['Set protection & extras', 'Apply selected protection packages or individual extras.', 'Build', 'Changes draft', 'Use package IDs from GetProtectionPackages or charge codes from GetAddOns. Omit fields to keep current choices.'],
  ConfigureDriver: ['Add driver details', 'Provide the driver and contact information the draft needs.', 'Build', 'Personal data', 'Use real details only when needed. Follow returned missing-field instructions; the unauthenticated flow requires driver information.'],
  GetBookingSummary: ['Review the rental', 'See the current total, terms and required consent choices.', 'Build', 'Read only', 'Run after configuring the draft. Review the total and terms before confirming.'],
  ConfirmBooking: ['Confirm a reservation', 'Reserve the draft at the price and terms you explicitly accept.', 'Manage', 'Final action', 'First run GetBookingSummary for this draft. Copy the exact total and only the consent IDs you accept. This can create a real reservation.'],
  GetBooking: ['Look up a reservation', 'Retrieve an existing reservation using its exact details.', 'Manage', 'Read only', 'Enter the reservation ID, driver’s last name and email. General account booking lists are not exposed by this catalog.'],
  CancelBooking: ['Preview or cancel', 'Check cancellation costs before deciding whether to cancel.', 'Manage', 'Can be final', 'Run GetBooking first. Start with confirmed=false to preview the cost. Set true only after reviewing and agreeing to that cost.'],
};
const shortDescriptions = {
  SuggestLocations: 'Airports, cities and nearby branches.',
  SelectLocation: 'Set pickup or return.',
  GetOffers: 'Cars, dates and prices.',
  CreateBooking: 'Start with your chosen offer.',
  GetMileagePlans: 'Included distance and extra costs.',
  ConfigureMileagePlan: 'Set your preferred plan.',
  GetProtectionPackages: 'Coverage, prices and deductibles.',
  GetAddOns: 'Child seats, GPS and more.',
  ConfigureAddOns: 'Choose coverage and extras.',
  ConfigureDriver: 'Driver and contact information.',
  GetBookingSummary: 'Total price and rental terms.',
  ConfirmBooking: 'Approve and reserve.',
  GetBooking: 'Find an existing reservation.',
  CancelBooking: 'Preview costs before cancelling.',
};
for (const [name, text] of Object.entries(shortDescriptions)) metadata[name][1] = text;
const toolOrder = Object.keys(metadata);
const steps = [
  ['SuggestLocations', 'Find a location', {}],
  ['SelectLocation', 'Choose pickup', { location_purpose: 1 }],
  ['SelectLocation', 'Choose return', { location_purpose: 2 }],
  ['GetOffers', 'Explore vehicle offers', {}],
  ['CreateBooking', 'Create a draft', {}],
  ['GetMileagePlans', 'Compare mileage', {}],
  ['ConfigureMileagePlan', 'Choose mileage', {}],
  ['GetProtectionPackages', 'Compare protection', {}],
  ['ConfigureAddOns', 'Set protection', {}],
  ['GetAddOns', 'Discover extras', {}],
  ['ConfigureAddOns', 'Set extras', {}],
  ['ConfigureDriver', 'Add driver details', {}],
  ['GetBookingSummary', 'Review rental & terms', {}],
  ['ConfirmBooking', 'Confirm only if ready', { confirmed: true }],
];
const state = { tools: [], models: [], ledger: null, csrf: '', live: false, selected: null,
  step: 0, category: 'All', view: 'tools', drafts: new Map(), results: new Map(), chosen: {}, busy: false, instructions: '', completed: new Set() };
let toastTimer;
function toast(text) {
  $('#toast').textContent = text; $('#toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6500);
}
async function api(path, data) {
  const options = data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Explorer-Token': state.csrf }, body: JSON.stringify(data) };
  const response = await fetch(`/api/${path}`, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
async function busy(button, action, label = 'Running…') {
  if (state.busy) return toast('Wait for the current request to finish.');
  state.busy = true;
  const text = button.textContent;
  button.disabled = true; button.textContent = label;
  try { await action(); } catch (e) { toast(e.message); }
  finally { state.busy = false; button.disabled = false; button.textContent = text; }
}
function meta(name) { return metadata[name] || [name, 'Explore this tool’s inputs and live response.', 'Discover', 'Check description', 'Review the server description before running.']; }
function findTool(name) { return state.tools.find(t => t.name === name); }
function setConnection(live) {
  state.live = live;
  $('#connection').innerHTML = `<i></i>${live ? 'MCP connected' : 'Snapshot catalog'}`;
  $('#connection').classList.toggle('live', live);
  $('#catalog-note').textContent = live ? 'Live tools · Ready to explore.' : 'Saved catalog · Connect for live tools.';
  $('#server-info').hidden = !state.instructions;
  $('#connect').textContent = live ? 'Refresh tools' : 'Connect MCP';
}
function showView(view) {
  state.view = view;
  if (view === 'tools') closeTool();
  $$('.view').forEach(el => { el.hidden = el.id !== `${view}-view`; });
  $$('.nav').forEach(el => { el.classList.toggle('active', el.dataset.view === view); el.setAttribute('aria-current', el.dataset.view === view ? 'page' : 'false'); });
  if (view === 'flow') renderFlow();
  if (view === 'budget') renderBudget();
}
$$('[data-view]').forEach(el => el.addEventListener('click', () => showView(el.dataset.view)));

function renderCatalog() {
  $('#tool-count').textContent = state.tools.length;
  $('#hero-count').textContent = state.tools.length;
  const search = $('#search').value.toLowerCase();
  const tools = [...state.tools].sort((a,b) => toolOrder.indexOf(a.name) - toolOrder.indexOf(b.name));
  const shown = tools.filter(t => (state.category === 'All' || meta(t.name)[2] === state.category) && `${t.name} ${meta(t.name).join(' ')} ${t.description}`.toLowerCase().includes(search));
  $('#tool-list').innerHTML = shown.length ? shown.map(t => {
    const m = meta(t.name);
    return `<button class="tool-card" data-tool="${escape(t.name)}"><div class="row"><span class="eyebrow">${escape(m[2])}</span><span class="tool-number">${String(tools.indexOf(t)+1).padStart(2,'0')}</span></div><h3>${escape(m[0])}</h3><p>${escape(m[1])}</p><span class="card-arrow" aria-hidden="true">↗</span></button>`;
  }).join('') : '<p class="help">No tools match. Try a different search.</p>';
  $$('[data-tool]').forEach(button => button.addEventListener('click', () => openTool(button.dataset.tool))); 
}
function openTool(name) {
  state.selected = name;
  $('#tools-overview').hidden = true;
  $('#overview-heading').hidden = true;
  $('#catalog-status').hidden = true;
  $('#tool-workspace').hidden = false;
  renderWorkspace($('#tool-workspace'), name, `tool:${name}`);
  $('.back-to-tools').focus();
}
function closeTool() {
  const previous = state.selected;
  state.selected = null;
  $('#tools-overview').hidden = false;
  $('#overview-heading').hidden = false;
  $('#catalog-status').hidden = false;
  $('#tool-workspace').hidden = true;
  if (previous) $$('[data-tool]').find(button => button.dataset.tool === previous)?.focus();
}
$('#search').addEventListener('input', renderCatalog);
$$('[data-category]').forEach(button => button.addEventListener('click', () => {
  state.category = button.dataset.category;
  $$('[data-category]').forEach(b => b.classList.toggle('active', b === button)); renderCatalog();
}));
function example(tool, overrides = {}) {
  const defaults = { language: 'en', currency: 'EUR', query: 'Munich Airport', confirmed: false, driver_age: 30,
    pickup_time: '10:00', return_time: '10:00', location_purpose: 1, vehicle_type: 1,
    show_cheapest_only: true };
  const date = new Date(); date.setDate(date.getDate()+7);
  defaults.pickup_date = date.toISOString().slice(0,10); date.setDate(date.getDate()+3); defaults.return_date = date.toISOString().slice(0,10);
  const args = {};
  for (const key of tool.inputSchema.required || []) args[key] = defaults[key] ?? '';
  for (const key of ['language', 'currency']) if (tool.inputSchema.properties[key]) args[key] = defaults[key];
  if (tool.name === 'GetOffers') for (const key of ['pickup_time','return_time','driver_age','show_cheapest_only']) args[key] = defaults[key];
  if (tool.name === 'SelectLocation') args.location_purpose = 1;
  if (tool.name === 'ConfirmBooking') args.confirmed = true;
  return { ...args, ...overrides };
}
const typeOf = schema => Array.isArray(schema.type) ? schema.type.find(t => t !== 'null') : schema.type;
function renderField(key, schema, required, value, prefix) {
  const type = typeOf(schema), label = key.replaceAll('_',' '), id = `${prefix}-field-${key}`;
  const attrs = `data-field="${escape(key)}" id="${id}" ${required ? 'required' : ''}`;
  let input;
  if (type === 'boolean') input = `<select ${attrs}><option value="">Not set</option><option value="true" ${value === true ? 'selected':''}>Yes</option><option value="false" ${value === false ? 'selected':''}>No</option></select>`;
  else if (schema.enum) input = `<select ${attrs}><option value="">Choose…</option>${schema.enum.map(v => `<option value="${escape(v)}" ${value===v?'selected':''}>${escape(v)}</option>`).join('')}</select>`;
  else if (type === 'array' || type === 'object') input = `<textarea ${attrs} rows="2" placeholder="${type==='array'?'[]':'{}'}">${value == null ? '' : escape(pretty(value))}</textarea>`;
  else if (key === 'location_purpose' || key === 'vehicle_type') {
    const options = key === 'location_purpose' ? [[0,'Unspecified'],[1,'Pickup'],[2,'Return']] : [[0,'Unspecified'],[1,'Car'],[2,'Truck']];
    input = `<select ${attrs}><option value="">Not set</option>${options.map(([v,l])=>`<option value="${v}" ${value===v?'selected':''}>${l} (${v})</option>`).join('')}</select>`;
  } else input = `<input ${attrs} type="${type==='integer'||type==='number'?'number':/date/.test(key)?'date':/time$/.test(key)?'time':key==='email'?'email':'text'}" ${type==='integer'?'step="1"':type==='number'?'step="any"':''} value="${escape(value ?? '')}" placeholder="${/(_id|_number)$/.test(key)?'From an earlier result':'Enter '+escape(label)}">`;
  return `<label for="${id}">${escape(label)}${required ? ' <span class="orange">*</span>' : ''}${input}</label>`;
}
function readForm(form, tool) {
  const args = {};
  for (const field of $$('[data-field]', form)) {
    if (field.value === '') continue;
    const key = field.dataset.field, type = typeOf(tool.inputSchema.properties[key]);
    let value = field.value;
    if (type === 'integer' || type === 'number') { value = Number(value); if (!Number.isFinite(value)) throw new Error(`${key} must be a number.`); }
    else if (type === 'boolean') value = value === 'true';
    else if (type === 'array' || type === 'object') { try { value = JSON.parse(value); } catch { throw new Error(`${key} must contain valid JSON.`); } }
    args[key] = value;
  }
  return args;
}
function renderWorkspace(container, name, draftKey, overrides = {}) {
  const tool = findTool(name);
  if (!tool) { container.innerHTML = '<div class="empty">This tool is not in the connected server’s catalog.</div>'; return; }
  const m = meta(name), args = state.drafts.get(draftKey) || example(tool, overrides);
  state.drafts.set(draftKey, args);
  const properties = Object.entries(tool.inputSchema.properties || {});
  const required = tool.inputSchema.required || [];
  const essential = {
    SelectLocation: ['location_purpose'], GetOffers: ['pickup_time', 'return_time', 'driver_age'],
    ConfigureDriver: ['first_name', 'last_name', 'email', 'phone_number'],
    GetBooking: ['last_name', 'email'], CancelBooking: ['last_name', 'email', 'agreed_amount', 'agreed_currency'],
    ConfirmBooking: ['agreed_total_price', 'consent_ids'],
  };
  const primary = properties.filter(([key]) => required.includes(key) || (essential[name] || []).includes(key));
  const optional = properties.filter(([key]) => !primary.some(([k]) => k===key));
  const finalAction = ['ConfirmBooking', 'CancelBooking'].includes(name);
  container.innerHTML = `${draftKey.startsWith('tool:') ? '<button class="back-to-tools link">← All features</button>' : ''}<div class="workspace-head"><div class="row"><span class="eyebrow">${escape(m[2])}</span><span class="tag ${m[3]==='Read only'?'green':'warn'}">${escape(m[3])}</span></div><h2>${escape(m[0])}</h2><p>${escape(m[1])}</p>${finalAction ? `<div class="inline-banner">${escape(m[4])}</div>` : ''}</div><div class="tool-detail-grid"><div class="workspace-body"><form class="tool-form"><div class="section-label row">YOUR INPUTS <span>* Required</span></div><div class="two-fields">${primary.map(([k,s])=>renderField(k,s,required.includes(k),args[k],container.id)).join('')}</div>${optional.length?`<details class="optional-fields"><summary>More options</summary><div class="two-fields">${optional.map(([k,s])=>renderField(k,s,false,args[k],container.id)).join('')}</div></details>`:''}<button type="button" class="link reuse">Use selected values ↗</button><div class="call-actions"><button class="button primary run-tool" type="submit">Run example <span>↗</span></button><span class="call-cost">No AI tokens</span></div><details class="technical-details"><summary>Technical details</summary><p class="help">${escape(m[4])}</p><code>${escape(name)}</code><h3>Request JSON</h3><textarea class="json-editor" rows="8" aria-label="Request JSON">${escape(pretty(args))}</textarea><button type="button" class="link apply-json">Apply JSON to form ↗</button><details><summary>Input reference</summary><p class="help">${escape(tool.description)}</p><pre>${escape(pretty(tool.inputSchema))}</pre></details></details></form></div><div class="result-section"><div class="row"><h3>Results</h3><span class="tag result-meta">READY WHEN YOU ARE</span></div><div class="result-body"></div></div></div>${draftKey.startsWith('flow:')?`<div class="workspace-body flow-next"><button class="button secondary small prev-step" ${state.step===0?'disabled':''}>← Previous</button><button class="button secondary small next-step" ${state.step===steps.length-1?'disabled':''}>Next step →</button></div>`:''}`;
  $('.back-to-tools',container)?.addEventListener('click', closeTool);
  const form = $('.tool-form',container), editor = $('.json-editor',container);
  form.addEventListener('input', () => {
    try { const args = readForm(form,tool); state.drafts.set(draftKey,args); if (document.activeElement!==editor) editor.value=pretty(args); } catch { /* Show parse errors when submitted. */ }
  });
  $('.apply-json',container).addEventListener('click', () => {
    try {
      const value = JSON.parse(editor.value);
      if (!value || typeof value!=='object'||Array.isArray(value)) throw new Error('Use an object for tool arguments.');
      const unknown = Object.keys(value).filter(k=>!Object.hasOwn(tool.inputSchema.properties,k));
      if (unknown.length) throw new Error(`Unknown inputs: ${unknown.join(', ')}`);
      state.drafts.set(draftKey,value); renderWorkspace(container,name,draftKey,overrides); toast('Request applied to the form.');
    } catch(e) { toast(e.message); }
  });
  $('.reuse',container).addEventListener('click', () => {
    const args = readForm(form,tool); let count=0;
    for (const [key,value] of Object.entries(state.chosen)) if (Object.hasOwn(tool.inputSchema.properties,key)) { args[key]=value; count++; }
    state.drafts.set(draftKey,args); renderWorkspace(container,name,draftKey,overrides);
    toast(count ? `Applied ${count} selected value(s). Review them before running.` : 'Choose values from a tool response first. No IDs are guessed.');
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const button = $('.run-tool',container);
    void busy(button,async()=>{
      const args = readForm(form,tool); state.drafts.set(draftKey,args);
      if (editor.value !== pretty(args)) throw new Error('Your JSON edit has not been applied. Click Apply JSON to form first.');
      let approval;
      if (name==='ConfirmBooking'||(name==='CancelBooking'&&args.confirmed===true)) {
        const prepared = await api('prepare',{ name,arguments:args });
        const approved = await review(name,prepared.review,args);
        if (!approved) return;
        approval = prepared.token;
      }
      try {
        const response = await api('call',{name,arguments:args,approval});
        state.results.set(draftKey,response);
        if (draftKey.startsWith('flow:')&&!response.result.isError) state.completed.add(draftKey);
        renderResult(container,draftKey);
        if (!state.live) { const refreshed = await api('state'); state.tools = refreshed.tools; setConnection(refreshed.live); renderCatalog(); }
        if (state.view==='flow') renderSteps();
      } catch(e) { state.results.set(draftKey,{ error:e.message }); renderResult(container,draftKey); throw e; }
    });
  });
  $('.prev-step',container)?.addEventListener('click',()=>{ state.step--;renderFlow(); });
  $('.next-step',container)?.addEventListener('click',()=>{ state.step++;renderFlow(); });
  renderResult(container,draftKey);
}
function decoded(result) {
  const values = [];
  if (result.structuredContent) values.push(result.structuredContent);
  for (const item of result.content || []) if (item.type==='text') {
    try { values.push(JSON.parse(item.text)); } catch { values.push(item.text); }
  }
  const seen = new Set();
  return values.filter(value => { const key=pretty(value); if(seen.has(key))return false;seen.add(key);return true; });
}
const humanLabel = key => String(key).replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const technicalKey = key => /(^_meta$|^schema$|^inputSchema$|^mimeType$|^image|_url$|^url$|^links?$|^id$|_ids?$|^plan_number$|^charge_code$)/i.test(key);
function amountText(value) {
  if (!value || typeof value!=='object' || Array.isArray(value)) return null;
  if (!Object.keys(value).every(key => ['amount','value','currency'].includes(key))) return null;
  const amount=value.amount ?? value.value;
  return (typeof amount==='number'||typeof amount==='string') && typeof value.currency==='string'
    ? `${amount} ${value.currency}` : null;
}
function displayValue(value) {
  if (typeof value==='string' && /^\s*[\[{]/.test(value)) {
    try { const parsed=JSON.parse(value); if(parsed&&typeof parsed==='object')return parsed; } catch { /* Ordinary text remains text. */ }
  }
  return value;
}
function humanResult(value, { full=false, label='', depth=0 } = {}) {
  value=displayValue(value);
  if (value===null || value===undefined) return '';
  if (depth>12 && !full) return '<p class="help">Further detail is available in the technical response.</p>';
  const next = (v,l='') => humanResult(v,{full,label:l,depth:depth+1});
  if (typeof value!=='object') {
    let text=typeof value==='boolean'?(value?'Yes':'No'):String(value);
    if (label==='next_step' && metadata[text]) text=meta(text)[0];
    if (!text.trim()) return '';
    if (!full && text.length>450) return `<p>${escape(text.slice(0,450))}…</p><details><summary>Read more</summary><p>${escape(text.slice(450))}</p></details>`;
    return `<p>${escape(text)}</p>`;
  }
  const amount=amountText(value);
  if(amount!==null)return `<strong class="result-price">${escape(amount)}</strong>`;
  if(Array.isArray(value)) {
    if(!value.length)return `<p class="help">No ${escape(label.toLowerCase()||'items')} returned.</p>`;
    const cards=value.map(item=>`<article class="result-card">${next(item)}</article>`);
    const limit=full?cards.length:6;
    return `<div class="result-collection">${cards.slice(0,limit).join('')}</div>${cards.length>limit?`<details class="more-results"><summary>Show ${cards.length-limit} more</summary><div class="result-collection">${cards.slice(limit).join('')}</div></details>`:''}`;
  }
  const entries=Object.entries(value).filter(([,v])=>v!==null&&v!==undefined&&v!=='');
  const title=[value.name,value.display_name,value.title,value.vehicle_name,value.label].find(v=>typeof v==='string'&&v.trim());
  const facts=[], sections=[], messages=[];
  for(const [key,raw] of entries) {
    const item=displayValue(raw);
    if(!full && technicalKey(key))continue;
    if(['name','display_name','title','vehicle_name','label'].includes(key) && item===title)continue;
    if(['next_step','next_steps','missing_fields','message','instructions','error','error_message','reason'].includes(key)) {
      messages.push(`<div class="result-callout"><h4>${escape(humanLabel(key))}</h4>${next(item,key)}</div>`);continue;
    }
    if(typeof item!=='object'||amountText(item)!==null) {
      const formatted=typeof item==='object'?amountText(item):typeof item==='boolean'?(item?'Yes':'No'):String(item);
      const price=/total_price|cancellation_cost|^price$|^total$/.test(key);
      const text=!full&&formatted.length>300?`${escape(formatted.slice(0,240))}…<details><summary>Read more</summary>${escape(formatted)}</details>`:escape(formatted);
      facts.push(`<div class="result-fact ${price?'price-fact':''}"><dt>${escape(humanLabel(key))}</dt><dd>${text}</dd></div>`);
    } else {
      const content=next(item,key);
      const wrapper=['data','result','response','structuredContent'].includes(key);
      sections.push(`${wrapper?'':`<h4 class="result-group-title">${escape(humanLabel(key))}${Array.isArray(item)?` <span>${item.length}</span>`:''}</h4>`}${content}`);
    }
  }
  // Keep a returned ID visible when it is the only useful value, without expanding all metadata.
  if(!facts.length&&!sections.length&&!messages.length&&!title) {
    const id=entries.find(([key])=>/(^id$|_id$|plan_number|charge_code)/.test(key));
    if(id)return `<dl class="result-facts"><div class="result-fact"><dt>${escape(humanLabel(id[0]))}</dt><dd>${escape(id[1])}</dd></div></dl>`;
  }
  return `${title?`<h4 class="result-name">${escape(title)}</h4>`:''}${messages.join('')}${facts.length?`<dl class="result-facts">${facts.join('')}</dl>`:''}${sections.join('')}`;
}
function usefulResults(values, full=false) {
  const html=values.map(v=>humanResult(v,{full})).join('');
  return html || '<p class="help">No readable fields returned. Technical details are available below.</p>';
}

function identifiers(value, path = '', rows = []) {
  if (rows.length>=150) return rows;
  if (Array.isArray(value)) value.forEach((v,i)=>identifiers(v,`${path}[${i}]`,rows));
  else if (value && typeof value==='object') for (const [key,v] of Object.entries(value)) {
    const next = path?`${path}.${key}`:key;
    if (typeof v==='string' && /(^id$|_id$|plan_number|charge_code|^currency$|total_price)/.test(key)) rows.push({key,value:v,path:next});
    else if (typeof v==='object') identifiers(v,next,rows);
  }
  return rows;
}
function renderResult(container,draftKey) {
  const body = $('.result-body',container), badge = $('.result-meta',container), response = state.results.get(draftKey);
  if (!response) { body.innerHTML='<div class="empty"><div class="empty-icon">↗</div><h3>Ready to try it?</h3><p>Run an example to see results.</p></div>';return; }
  if (response.error) { badge.textContent='REQUEST FAILED'; body.innerHTML=`<div class="result-error">${escape(response.error)}</div>`;return; }
  const values = decoded(response.result), rows = values.flatMap(v=>identifiers(v));
  badge.textContent = `${response.result.isError?'TOOL ERROR':'RETURNED'} · ${(response.elapsed/1000).toFixed(2)}s`;
  body.innerHTML = `${response.result.isError?'<div class="result-error">The tool needs your attention.</div>':''}<div class="human-result">${usefulResults(values)}</div>${rows.length?'<details class="returned-values"><summary>Use returned values</summary><div class="id-list">'+rows.map((r,i)=>`<div class="id-row"><span><small>${escape(humanLabel(r.key))}</small>${escape(r.value)}</span><button class="button secondary small" data-id-index="${i}">Use value</button></div>`).join('')+'</div></details>':''}<details class="technical-details"><summary>Technical response</summary><pre>${escape(pretty(response.result))}</pre></details>`;
  $$('[data-id-index]',body).forEach(button=>button.addEventListener('click',()=>chooseValue(rows[Number(button.dataset.idIndex)])));
}
function chooseValue(row) {
  const fields = [...new Set(state.tools.flatMap(t=>Object.keys(t.inputSchema.properties)))].filter(k=>/(_id$|^currency$|plan_number|charge_code|total_price)/.test(k));
  let key = row.key;
  if (row.key==='location_selection_id' || row.key==='selection_id') key='pickup_location_selection_id';
  if (row.key==='total_price') key='agreed_total_price';
  if (row.key==='id' || !fields.includes(key) || /selection_id/.test(key)) {
    const dialog=$('#review-dialog');
    $('#review-title').textContent='Choose how to reuse this value';
    $('#review-description').textContent=`${row.path}: ${row.value}`;
    $('#review-content').innerHTML=`<label>Use as<select id="value-field">${fields.map(k=>`<option value="${escape(k)}" ${k===key?'selected':''}>${escape(k.replaceAll('_',' '))}</option>`).join('')}</select></label><p class="help">Choose only the meaning the server returned. An offer ID and booking ID are different.</p>`;
    $('#approval-label').hidden=true;$('.dialog-actions').hidden=true;
    const button=document.createElement('button');button.className='button primary';button.textContent='Select value';
    button.addEventListener('click',()=>{state.chosen[$('#value-field').value]=row.value;dialog.close();toast('Selected. Use “Use selected values” in the next tool’s form.');});
    $('#review-content').append(button);dialog.showModal();
  } else {state.chosen[key]=row.value;toast(`Selected ${key}. Use “Use selected values” in the next tool’s form.`);}
}
function review(name,result,args) {
  const dialog=$('#review-dialog');
  $('#review-title').textContent=name==='ConfirmBooking'?'Confirm this reservation?':'Permanently cancel this reservation?';
  $('#review-description').textContent='Review the price and terms. This changes a real reservation.';
  $('#review-content').innerHTML=`<div class="section-label">${name==='ConfirmBooking'?'BOOKING SUMMARY & TERMS':'CANCELLATION PREVIEW'}</div><div class="human-result">${usefulResults(decoded(result),true)}</div><h3>Your approval</h3><div class="human-result approved-request">${humanResult(args,{full:true})}</div><details><summary>Technical request</summary><pre>${escape(pretty(args))}</pre></details>`;
  $('#approval-label').hidden=false;$('.dialog-actions').hidden=false;
  $('#approval-check').checked=false;$('#approve-dialog').disabled=true;
  dialog.showModal();
  return new Promise(resolve=>{
    const approve=()=>{cleanup();dialog.close();resolve(true);};
    const cancel=()=>{cleanup();resolve(false);};
    function cleanup(){ $('#approve-dialog').removeEventListener('click',approve);dialog.removeEventListener('close',cancel); }
    $('#approve-dialog').addEventListener('click',approve);dialog.addEventListener('close',cancel,{once:true});
  });
}
$('#approval-check').addEventListener('change',()=>{$('#approve-dialog').disabled=!$('#approval-check').checked;});
$('#cancel-dialog').addEventListener('click',()=>$('#review-dialog').close());
$('#close-dialog').addEventListener('click',()=>$('#review-dialog').close());
function renderSteps() {
  $('#flow-steps').innerHTML=steps.map(([name,title],i)=>`<button class="step ${i===state.step?'selected':''}" data-step="${i}"><span class="step-num">${state.completed.has(`flow:${i}`)?'✓':String(i+1).padStart(2,'0')}</span><span><b>${escape(title)}</b><small>${escape(name)}</small></span></button>`).join('');
  $$('[data-step]').forEach(button=>button.addEventListener('click',()=>{state.step=Number(button.dataset.step);renderFlow();}));
}
function renderFlow(){renderSteps();const [name,,overrides]=steps[state.step];renderWorkspace($('#flow-workspace'),name,`flow:${state.step}`,overrides);}
$('#connect').addEventListener('click',()=>busy($('#connect'),async()=>{
  const result=await api('connect',{});state.tools=result.tools;state.instructions=result.instructions;setConnection(true);renderCatalog();
  if(state.selected)renderWorkspace($('#tool-workspace'),state.selected,`tool:${state.selected}`);if(state.view==='flow')renderFlow();toast('Connected. Live tool schemas loaded.');
},'Connecting…').then(()=>{$('#connect').textContent=state.live?'Refresh tools':'Connect MCP';}));
$('#server-info').addEventListener('click',()=>{
  $('#review-title').textContent='MCP server instructions';$('#review-description').textContent='Follow these instructions and each tool’s returned next_step.';
  $('#review-content').innerHTML=`<pre>${escape(state.instructions)}</pre>`;$('#approval-label').hidden=true;$('.dialog-actions').hidden=true;$('#review-dialog').showModal();
});
$('#reset-session').addEventListener('click',()=>busy($('#reset-session'),async()=>{
  if(!confirm('Reset this browser’s MCP session and clear its local forms and responses? This does not undo server bookings or cancellations.'))return;
  await api('reset',{});state.chosen={};state.drafts.clear();state.results.clear();state.completed.clear();state.instructions='';setConnection(false);
  const result=await api('state');state.tools=result.tools;renderCatalog();if(state.selected)renderWorkspace($('#tool-workspace'),state.selected,`tool:${state.selected}`);if(state.view==='flow')renderFlow();toast('Session reset.');
}));

function previewCost(){
  if(!state.ledger)return;
  const rate=state.ledger.rates[$('#model').value],chars=$('#prompt').value.length,max=Number($('#max-tokens').value),input=Math.ceil(chars/4);
  const target=$('#cost-preview');
  if(rate?.input==null||rate?.output==null){target.innerHTML='Cost preview<strong>Pricing not set</strong><small>Add token prices in Budget & usage.</small>';return;}
  const cost=(input*rate.input+max*rate.output)/1e6;
  target.innerHTML=`Estimated request cost<strong>~${money(cost,5)}</strong><small>~${input.toLocaleString()} input tokens + up to ${max.toLocaleString()} output tokens. Estimate only; actual cost may differ.</small>${state.ledger.spent+cost>state.ledger.budget?'<small class="orange">This estimate exceeds your remaining tracked budget.</small>':''}`;
}
['model','prompt','max-tokens'].forEach(id=>$(`#${id}`).addEventListener('input',previewCost));
$('#models').addEventListener('click',()=>busy($('#models'),async()=>{
  const result=await api('models',{});const available=state.models.filter(m=>result.models.includes(m));
  $('#models-result').textContent=available.length?`Gateway lists: ${available.join(', ')}. Listing does not guarantee that a request will succeed.`:'The gateway did not list these model IDs. They remain selectable; listing support may be incomplete.';
},'Checking…'));
$('#run-ai').addEventListener('click',()=>busy($('#run-ai'),async()=>{
  const model=$('#model').value,prompt=$('#prompt').value,maxTokens=Number($('#max-tokens').value);
  $('#ai-meta').textContent='RUNNING';$('#ai-response').className='response-text';$('#ai-response').textContent='Waiting for the gateway…';
  try{
    const result=await api('chat',{model,prompt,maxTokens});state.ledger=result.ledger;
    $('#ai-response').textContent=result.text;
    const usage=result.usage;
    $('#ai-meta').textContent=`${(result.elapsed/1000).toFixed(2)}s · ${usage?`${usage.prompt_tokens.toLocaleString()} IN / ${usage.completion_tokens.toLocaleString()} OUT`:'USAGE NOT REPORTED'}`;
    if(result.finishReason==='length')$('#ai-response').append(document.createTextNode('\n\n[Output reached the token limit.]'));
    renderBudget();previewCost();
  }catch(e){$('#ai-meta').textContent='REQUEST FAILED';$('#ai-response').className='result-error';$('#ai-response').textContent=e.message;const refreshed=await api('state');state.ledger=refreshed.ledger;renderBudget();throw e;}
}));

function renderBudget(){
  const l=state.ledger;if(!l)return;
  $('#mini-spend').textContent=money(l.spent);$('#mini-budget').textContent=` / ${money(l.budget)}`;
  $('#mini-fill').max=l.budget;$('#mini-fill').value=Math.min(l.budget,l.spent);
  $('#mini-note').textContent=l.unpriced?`${l.unpriced} call(s) have unknown cost. Total is incomplete.`:'Local estimates + starting spend only.';
  const tokens=l.entries.reduce((sum,e)=>sum+(e.input||0)+(e.output||0),0);
  $('#budget-stats').innerHTML=[['TRACKED SPEND',money(l.spent),l.unpriced?'Incomplete: excludes unpriced calls':'Includes starting spend'],['REMAINING ESTIMATE',money(Math.max(0,l.budget-l.spent)),'Not a guaranteed account balance'],['REPORTED TOKENS',tokens.toLocaleString(),`${l.entries.length} AI request(s) recorded`],['UNPRICED CALLS',String(l.unpriced),'Unknown pricing, usage or outcome']].map(([label,value,note])=>`<div class="stat"><div class="eyebrow">${label}</div><strong>${value}</strong><p>${note}</p></div>`).join('');
  const form=$('#budget-form');form.elements.budget.value=l.budget;form.elements.startingSpend.value=l.startingSpend;
  $('#rate-inputs').innerHTML=state.models.map((model,i)=>`<div class="rate-row"><span>${escape(model)}</span><input aria-label="${escape(model)} input USD per million tokens" data-rate="${i}:input" type="number" min="0" step="any" placeholder="Unknown" value="${l.rates[model]?.input??''}"><input aria-label="${escape(model)} output USD per million tokens" data-rate="${i}:output" type="number" min="0" step="any" placeholder="Unknown" value="${l.rates[model]?.output??''}"></div>`).join('');
  $('#model-spend').innerHTML=state.models.map(model=>{
    const calls=l.entries.filter(e=>e.model===model),cost=calls.reduce((s,e)=>s+(e.cost||0),0),unknown=calls.filter(e=>e.cost===null).length;
    return `<div class="model-bar"><div class="row"><code>${escape(model)}</code><span>${money(cost,5)}${unknown?' + ?':''}</span></div><progress class="spend-progress" max="${l.budget}" value="${Math.min(l.budget,cost)}" aria-label="${escape(model)} estimated budget used"></progress><p class="help">${calls.length} call(s)${unknown?` · ${unknown} unpriced`:''}</p></div>`;
  }).join('');
  const known=l.entries.filter(e=>e.cost!==null);let cumulative=l.startingSpend;
  const values=[cumulative,...known.map(e=>cumulative+=e.cost)];const max=Math.max(l.budget,...values,1);
  const points=values.map((v,i)=>`${28+i/Math.max(1,values.length-1)*410},${150-v/max*120}`).join(' ');
  $('#spending-chart').innerHTML=known.length?`<svg class="chart" viewBox="0 0 470 175" role="img" aria-label="Cumulative estimated spend by request, from ${escape(money(l.startingSpend))} to ${escape(money(l.spent))}. Budget ${escape(money(l.budget))}."><line x1="28" x2="438" y1="${150-l.budget/max*120}" y2="${150-l.budget/max*120}" stroke="#c4cab9" stroke-dasharray="4 4"/><text x="28" y="${145-l.budget/max*120}" class="chart-label">${escape(money(l.budget))} BUDGET</text><line x1="28" x2="438" y1="150" y2="150" stroke="#e4e8dc"/><polyline points="${points}" fill="none" stroke="#ff5f00" stroke-width="2.5"/></svg><div class="chart-foot"><span>Starting spend · ${money(l.startingSpend)}</span><span>Latest · ${money(l.spent,5)}</span></div>`:'<div class="empty"><div class="empty-icon">◷</div><h3>Your experiments start here.</h3><p>Priced AI calls will build this chart. Unpriced calls stay visible in the history below.</p></div>';
  $('#usage-rows').innerHTML=l.entries.length?[...l.entries].reverse().map(e=>`<tr><td>${escape(new Date(e.time).toLocaleString())}</td><td><code>${escape(e.model)}</code></td><td>${e.input===null?'Unknown':e.input.toLocaleString()}</td><td>${e.output===null?'Unknown':e.output.toLocaleString()}</td><td>${e.cost===null?'Unknown':money(e.cost,6)}</td><td><span class="tag ${e.status==='uncertain'?'warn':''}">${e.status==='uncertain'?'OUTCOME UNKNOWN':e.cost===null?'UNPRICED':'ESTIMATED'}</span></td></tr>`).join(''):'<tr><td colspan="6">No AI requests yet. Browsing and direct MCP calls do not consume LLM tokens.</td></tr>';
}
$('#budget-form').addEventListener('submit',event=>{
  event.preventDefault();void busy($('#budget-form button'),async()=>{
    const rates={};state.models.forEach((model,i)=>{rates[model]={};for(const kind of ['input','output']){const value=$(`[data-rate="${i}:${kind}"]`).value;rates[model][kind]=value===''?null:Number(value);}});
    state.ledger=await api('settings',{budget:Number(event.target.elements.budget.value),startingSpend:Number(event.target.elements.startingSpend.value),rates});renderBudget();previewCost();toast('Settings saved. Historical estimates kept at their original prices.');
  });
});
$('#export-usage').addEventListener('click',()=>{
  const blob=new Blob([pretty(state.ledger)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='explorer-usage.json';a.click();URL.revokeObjectURL(url);
});

async function init(){
  try{
    const initial=await api('state');Object.assign(state,{tools:initial.tools,models:initial.models,ledger:initial.ledger,csrf:initial.csrf});
    setConnection(initial.live);renderCatalog();if(state.selected)renderWorkspace($('#tool-workspace'),state.selected,`tool:${state.selected}`);
    $('#model').innerHTML=state.models.map(m=>`<option>${escape(m)}</option>`).join('');
    $('#key-notice').textContent=initial.aiConfigured?'Gateway connected · Runs only on click.':'AI key not configured. Run ./setup.sh in your terminal, then restart the explorer.';
    renderBudget();previewCost();
  }catch(e){toast(`Could not load the explorer: ${e.message}. Start it with ./script.sh.`);}
}
void init();
