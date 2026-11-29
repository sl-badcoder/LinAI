(function () {
  'use strict';
  const money = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const state = {
    scenario: null, index: 0, playing: false, timer: null, pending: null, resumeAfterApproval: false,
    approved: new Map(), completed: new Set(), offers: new Map(), net: 0, gross: 0, cashback: 0, costs: 0,
    currentValuation: null, activeCustomer: null, started: false,
  };
  const $ = id => document.getElementById(id);
  const customer = id => state.scenario.customers.find(c => c.id === id);
  const amount = value => money.format(value / 100);
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function pointCursor(target, label) {
    const cursor = $('demo-cursor');
    if (!target) return;
    const rect = target.getBoundingClientRect();
    cursor.hidden = false; cursor.dataset.target = label;
    cursor.style.transform = `translate(${Math.max(8, Math.min(window.innerWidth - 70, rect.left + rect.width * .65))}px, ${Math.max(8, Math.min(window.innerHeight - 65, rect.top + rect.height * .5))}px)`;
  }
  function selectChat(id, manual = false) {
    if (manual) { pause(); state.resumeAfterApproval = false; }
    state.activeCustomer = id;
    document.querySelectorAll('.chat').forEach(panel => { panel.hidden = panel.dataset.customer !== id; });
    document.querySelectorAll('.contact').forEach(button => {
      const active = button.dataset.contact === id;
      button.classList.toggle('selected', active); button.setAttribute('aria-pressed', String(active));
    });
    controls();
  }
  function messages(id) { return document.querySelector(`[data-messages="${id}"]`); }
  function status(id, text, type = '') {
    const node = document.querySelector(`[data-status="${id}"]`);
    if (node) { node.textContent = text; node.className = `chat-status ${type}`; }
    const contact = document.querySelector(`[data-contact="${id}"]`);
    if (contact) contact.setAttribute('aria-label', `${customer(id).name}: ${text}`);
  }
  function addMessage(event) {
    const box = messages(event.customerId);
    if (!box) return;
    const bubble = element('div', undefined, `bubble ${event.speaker || 'system'}`);
    const who = { sixt: 'SIXT', agent: 'Customer agent', user: 'User', system: 'Simulation' };
    const label = element('span', event.speaker === 'sixt' ? '' : who[event.speaker || 'system'], 'who');
    if (event.speaker === 'sixt') label.prepend(element('span', 'SIXT', 'sixt-mark'));
    bubble.append(label, element('span', event.text));
    box.append(bubble);
    const preview = document.querySelector(`[data-preview="${event.customerId}"]`);
    if (preview) preview.textContent = `${event.speaker === 'sixt' ? 'SIXT: ' : ''}${event.text}`;
    box.scrollTop = box.scrollHeight;
  }
  function log(title, text, id) {
    const box = $('decision-log');
    box.querySelectorAll('.active').forEach(node => node.classList.remove('active'));
    const item = element('div', undefined, 'log-item active');
    item.append(element('strong', `${id ? customer(id).name + ' · ' : ''}${title}`), element('span', text));
    box.append(item);
    box.scrollTop = box.scrollHeight;
  }
  function acceptancePlot(v, existing) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = existing || document.createElementNS(ns, 'svg');
    if (!existing) {
      svg.classList.add('acceptance-plot'); svg.setAttribute('viewBox', '0 0 300 145');
      svg.setAttribute('role', 'img');
      for (const [tag, attributes] of [
        ['path', { d: 'M32 12V112H284', class: 'plot-axis' }],
        ['polyline', { class: 'plot-curve', fill: 'none' }],
        ['line', { class: 'plot-guide', y1: 12, y2: 112 }],
        ['circle', { class: 'plot-marker', r: 5 }],
      ]) {
        const node = document.createElementNS(ns, tag);
        Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
        svg.append(node);
      }
      for (const [x, y, text, className] of [
        [0, 17, '100%', ''], [85, 12, 'Est. acceptance', ''], [12, 114, '0', ''], [32, 134, '€0', ''],
        [210, 134, '', 'plot-max'], [90, 143, 'Cashback →', ''],
      ]) {
        const node = document.createElementNS(ns, 'text');
        node.setAttribute('x', String(x)); node.setAttribute('y', String(y));
        node.setAttribute('class', className); node.textContent = text; svg.append(node);
      }
    }
    const x = cash => 32 + (v.cashbackLimitMinor ? cash / v.cashbackLimitMinor : 0) * 252;
    const y = probability => 112 - probability * 100;
    svg.setAttribute('aria-label', `Estimated acceptance: ${Math.round(v.acceptanceProbability * 100)}% at ${amount(v.offeredCashbackMinor)} cashback`);
    svg.querySelector('.plot-curve').setAttribute('points', v.acceptanceCurve.map(p => `${x(p.cashbackMinor)},${y(p.probability)}`).join(' '));
    const marker = svg.querySelector('.plot-marker');
    marker.setAttribute('cx', x(v.offeredCashbackMinor)); marker.setAttribute('cy', y(v.acceptanceProbability));
    const guide = svg.querySelector('.plot-guide');
    guide.setAttribute('x1', x(v.offeredCashbackMinor)); guide.setAttribute('x2', x(v.offeredCashbackMinor));
    svg.querySelector('.plot-max').textContent = amount(v.cashbackLimitMinor);
    return svg;
  }
  function valuation(event) {
    if (!event.valuation) return;
    const v = event.valuation;
    state.currentValuation = v;
    state.offers.set(event.customerId, v.offeredCashbackMinor);
    const box = $('valuation');
    const previousPlot = box.querySelector('.acceptance-plot');
    box.replaceChildren(element('div', `${customer(event.customerId).name.toUpperCase()} · CURRENT OFFER`, 'eyebrow'));
    const grid = element('div', undefined, 'metrics');
    [['Gross value', amount(v.grossBenefitMinor)], ['Cashback limit', amount(v.cashbackLimitMinor)],
      ['Current offer', amount(v.offeredCashbackMinor)], ['Est. acceptance', `${Math.round(v.acceptanceProbability * 100)}%`]].forEach(([label, value], i) => {
      const metric = element('div', undefined, `metric ${i === 2 ? 'offer-metric' : ''}`);
      metric.append(element('small', label), element('b', value)); grid.append(metric);
    });
    box.append(acceptancePlot(v, previousPlot), grid, element('p', `${customer(event.customerId).originalReturn}: ${v.sourceVehicles} cars · Schwabing: ${v.targetVehicles} cars. Expected demand: ${v.expectedSourceDemand} / ${v.expectedTargetDemand}.`, 'valuation-note'));
  }
  function controls() {
    const total = state.scenario ? state.scenario.events.length : 0;
    const finished = total > 0 && state.index >= total;
    const disabled = !state.scenario || Boolean(state.pending);
    $('play').disabled = disabled;
    $('next').disabled = disabled || finished;
    $('reset').disabled = !state.scenario;
    $('play').textContent = finished ? 'Replay' : 'Start';
    document.querySelector('.controls').hidden = state.started && !finished;
    $('reset').hidden = !finished;
    document.querySelectorAll('.resume-chat').forEach(button => {
      button.hidden = !state.started || state.playing || Boolean(state.pending) || finished;
    });
    $('playback-state').textContent = state.pending ? `${customer(state.pending.customerId).name} · User approval needed`
      : finished ? 'Complete' : state.playing ? 'Playing' : state.index ? 'Paused' : 'Ready';
  }
  function summary() {
    $('completed-count').textContent = `${state.completed.size} / ${state.scenario ? state.scenario.requestedVehicles : 2}`;
    $('cashback-total').textContent = amount(state.cashback);
    $('net-benefit').textContent = amount(state.net);
    $('value-equation').textContent = `${amount(state.gross)} gross value − ${amount(state.cashback)} cashback − ${amount(state.costs)} costs`;
    document.querySelector('.summary').classList.toggle('finished', Boolean(state.scenario && state.index >= state.scenario.events.length));
    $('summary-note').textContent = state.scenario && state.index >= state.scenario.events.length
      ? 'Demo complete · Forecast benefit, not realized rental profit.' : 'After approval and arrival.';
  }
  function pause() {
    clearTimeout(state.timer); state.timer = null; state.playing = false; $('demo-cursor').hidden = true; $('demo-cursor').classList.remove('clicking');
    document.querySelectorAll('.pressing').forEach(node => node.classList.remove('pressing'));
    $('fleet-notification').hidden = true; controls();
  }
  function schedule() {
    clearTimeout(state.timer);
    if (!state.playing || state.pending || state.index >= state.scenario.events.length) return;
    const event = state.scenario.events[state.index];
    const run = () => { state.timer = null; if (next()) schedule(); };
    const notification = $('fleet-notification');
    if (!notification.hidden) {
      state.timer = setTimeout(() => {
        notification.classList.add('leaving');
        state.timer = setTimeout(() => { notification.hidden = true; run(); }, 400);
      }, 2100);
    } else if (event.customerId && event.customerId !== state.activeCustomer) {
      const contact = document.querySelector(`[data-contact="${event.customerId}"]`);
      pointCursor(contact, `chat:${event.customerId}`);
      state.timer = setTimeout(() => {
        const cursor = $('demo-cursor');
        cursor.classList.add('clicking'); contact.classList.add('pressing');
        state.timer = setTimeout(() => {
          cursor.classList.remove('clicking'); contact.classList.remove('pressing'); run();
        }, 280);
      }, 700);
    } else state.timer = setTimeout(run, 2200);
  }
  function start() {
    if (!state.scenario || state.pending) return;
    if (state.index >= state.scenario.events.length) reset();
    state.started = true; state.playing = true; controls();
    if (state.index === 0) next();
    schedule();
  }
  function approve(event, button) {
    if (state.pending?.id !== event.id) return;
    state.approved.set(event.customerId, state.offers.get(event.customerId));
    state.pending = null; button.remove();
    addMessage({ customerId: event.customerId, speaker: 'user', text: 'User accepted the offer.' });
    status(event.customerId, 'User approved', 'approved');
    log('User approved', 'The exact offer is confirmed. Await simulated arrival.', event.customerId);
    const resume = state.resumeAfterApproval; state.resumeAfterApproval = false;
    state.playing = resume; controls();
    if (resume) schedule();
  }
  function process(event) {
    if (event.customerId) selectChat(event.customerId);
    if (event.kind === 'complete') {
      if (!event.result || !event.valuation || !state.approved.has(event.customerId)
        || state.approved.get(event.customerId) !== event.result.cashbackMinor || state.completed.has(event.customerId)) return false;
      state.completed.add(event.customerId);
      state.net += event.result.netBenefitMinor; state.gross += event.valuation.grossBenefitMinor;
      state.cashback += event.result.cashbackMinor; state.costs += event.valuation.customerTransferCostMinor;
      valuation(event); status(event.customerId, 'Completed', 'done');
      addMessage({ ...event, speaker: 'system' });
      log('Move completed', `${event.text} Estimated net benefit: ${amount(event.result.netBenefitMinor)}.`, event.customerId);
    } else if (event.kind === 'dispatch') {
      $('dispatch-text').textContent = 'Fleet request → 2 compact cars in Schwabing';
      const notification = $('fleet-notification'); notification.classList.remove('leaving'); notification.hidden = false;
      log('Fleet request received', event.text);
    } else if (event.kind === 'message') {
      addMessage(event); status(event.customerId, 'In conversation');
    } else if (event.kind === 'decision') {
      valuation(event); status(event.customerId, 'Offer prepared');
      const titles = { forecast: 'Forecast', valuation: 'Fair value', offer: 'Offer decision', response: 'Customer response', approval: 'Final approval', result: 'Result' };
      log(titles[event.stage] || 'Decision', event.text, event.customerId);
    } else if (event.kind === 'approval') {
      state.resumeAfterApproval = state.playing; state.playing = false;
      clearTimeout(state.timer); state.timer = null; state.pending = event;
      addMessage(event); status(event.customerId, 'Needs approval', 'waiting');
      const button = element('button', 'Simulate user approval', 'approval');
      button.type = 'button'; button.addEventListener('click', () => approve(event, button));
      document.querySelector(`[data-foot="${event.customerId}"]`).append(button);
      log('Waiting for user', 'Customer-agent agreement needs explicit user approval.', event.customerId);
    } else if (event.kind === 'decline') {
      addMessage({ ...event, speaker: 'system' }); status(event.customerId, 'Declined', 'declined');
      log('No move', event.text, event.customerId);
    } else if (event.kind === 'finish') {
      pause(); log('Scenario complete', event.text);
    }
    state.index++; controls(); summary();
    if (event.kind === 'approval') pointCursor(document.querySelector(`[data-foot="${event.customerId}"] .approval`), 'approval');
    else if (event.kind === 'finish') pointCursor($('net-benefit'), 'benefit');
    else if (event.kind === 'dispatch') pointCursor($('dispatch-text'), 'dispatch');
    else if (event.kind === 'decision') pointCursor($('valuation'), 'valuation');
    else pointCursor(messages(event.customerId)?.lastElementChild, `message:${event.customerId}`);
    return true;
  }
  function next() {
    if (!state.scenario || state.pending || state.index >= state.scenario.events.length) return false;
    return process(state.scenario.events[state.index]);
  }
  function render() {
    const board = $('board'); board.replaceChildren();
    const contacts = element('nav', undefined, 'panel contacts');
    contacts.setAttribute('aria-label', 'Customer conversations');
    const heading = element('header', undefined, 'panel-head');
    heading.append(element('h2', 'Agents'));
    contacts.append(heading); board.append(contacts);
    const conversation = element('section', undefined, 'conversation'); board.append(conversation);
    for (const c of state.scenario.customers) {
      const contact = element('button', undefined, 'contact'); contact.type = 'button'; contact.dataset.contact = c.id;
      const photo = element('img', undefined, 'contact-photo'); photo.src = `/${c.id}-bot.png`; photo.alt = '';
      const details = element('span', undefined, 'contact-details');
      const preview = element('span', 'AI agent', 'contact-preview'); preview.dataset.preview = c.id;
      details.append(element('strong', c.name), preview);
      contact.append(photo, details); contact.addEventListener('click', () => selectChat(c.id, true)); contacts.append(contact);
      const panel = element('article', undefined, 'panel chat'); panel.dataset.customer = c.id;
      const head = element('header', undefined, 'panel-head');
      const badge = element('span', 'Ready', 'chat-status'); badge.dataset.status = c.id;
      const portrait = element('img', undefined, 'portrait'); portrait.src = `/${c.id}-bot.png`; portrait.alt = `${c.name} AI agent`;
      head.append(portrait, badge, element('div', 'PERSONAL AI', 'eyebrow'), element('h2', c.name), element('div', `Age ${c.ageYears} · Licence held ${c.licenceYears} years`, 'profile'));
      head.append(element('div', `Return · ${c.originalReturn}`, 'route'), element('div', `Offer → ${state.scenario.destination}`, 'route destination'));
      const content = element('div', undefined, 'messages'); content.dataset.messages = c.id;
      content.setAttribute('role', 'log'); content.setAttribute('aria-label', `${c.name} chat`);
      const foot = element('div', undefined, 'chat-foot'); foot.dataset.foot = c.id;

      const resume = element('button', 'Resume demo', 'resume-chat'); resume.type = 'button'; resume.hidden = true;
      resume.addEventListener('click', start); foot.append(resume);
      panel.append(head, content, foot); conversation.append(panel);
    }
    const panel = element('article', undefined, 'panel decision');
    const head = element('header', undefined, 'panel-head');
    head.append(element('span', 'SIXT', 'sixt-mark agent-mark'), element('h2', 'Decisions'));
    const history = element('div', undefined, 'log'); history.id = 'decision-log';
    history.setAttribute('role', 'log'); history.setAttribute('aria-label', 'SIXT decision trail');
    const values = element('section', undefined, 'valuation'); values.id = 'valuation';
    values.append(element('div', 'PRICING SNAPSHOT', 'eyebrow'), element('p', 'Awaiting fleet request.', 'valuation-note'));
    panel.append(head, history, values); board.append(panel);
    selectChat(state.scenario.customers[0].id);
    controls(); summary();
  }
  function reset() {
    clearTimeout(state.timer); state.timer = null; state.index = 0; state.playing = false;
    state.pending = null; state.resumeAfterApproval = false; state.started = false;
    $('fleet-notification').hidden = true; $('fleet-notification').classList.remove('leaving');
    $('demo-cursor').classList.remove('clicking');
    state.approved.clear(); state.completed.clear(); state.offers.clear();
    state.net = 0; state.gross = 0; state.cashback = 0; state.costs = 0; state.currentValuation = null;
    $('dispatch-text').textContent = 'Schwabing · 2 cars needed';
    $('demo-cursor').hidden = true;
    render();
  }
  $('next').addEventListener('click', () => { pause(); state.resumeAfterApproval = false; next(); });
  $('reset').addEventListener('click', reset);
  $('play').addEventListener('click', start);
  window.demoApp = { state, next, reset, process };
  fetch('/api/demo').then(response => {
    if (!response.ok) throw new Error('Scenario unavailable.');
    return response.json();
  }).then(scenario => {
    state.scenario = scenario; $('scenario-title').textContent = `Three customer agents. One destination: ${scenario.destination}.`; render();
  }).catch(() => { $('scenario-title').textContent = 'Could not load the demo. Refresh the page to retry.'; $('playback-state').textContent = 'Scenario unavailable'; });
})();
