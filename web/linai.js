(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const state = { scenario: null, index: 0, timer: null, running: false, pending: false, finished: false, calculationTimer: null };
  const euro = n => `€${n}`;
  const money = minor => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(minor / 100);
  function el(tag, text, className) {
    const node = document.createElement(tag); if (text !== undefined) node.textContent = text;
    if (className) node.className = className; return node;
  }
  function point(target, label) {
    const cursor = $('demo-cursor');
    if (label !== 'approval') { cursor.hidden = true; return; }
    const box = target.getBoundingClientRect();
    cursor.hidden = false; cursor.dataset.target = label;
    cursor.style.transform = `translate(${Math.max(8, box.left + 10)}px,${Math.max(8, box.bottom - 8)}px)`;
  }
  function log(title, text) {
    const item = el('div'); item.append(el('strong', title), el('span', text)); $('activity').append(item);
  }
  function scene(name) {
    $('stage').dataset.scene = name;
    for (const id of ['assessment', 'auction', 'result']) $(`${id}-scene`).hidden = id !== name;
  }
  function agentStatus(id, status, compensation = 0) {
    const card = document.querySelector(`[data-agent="${id}"]`);
    card.dataset.status = status;
    card.querySelector('.agent-state').textContent = status === 'in' || status === 'winner' ? '✓' : status === 'out' ? '×' : '…';
    card.querySelector('.agent-state').setAttribute('aria-label', status === 'out' ? 'Out' : status === 'winner' ? 'Winner' : status === 'in' ? 'Participating' : 'Contacting');
    card.querySelector('.offer-bar').style.height = `${compensation / 50 * 100}%`;
    card.querySelector('.bar-value').textContent = compensation ? euro(compensation) : '—';
    card.setAttribute('aria-label', `${state.scenario.agents.find(a => a.id === id).name}: ${status}${compensation ? ` at ${euro(compensation)}` : ''}`);
  }
  function animateValuation() {
    clearTimeout(state.calculationTimer);
    const display = $('decision-text'), list = $('valuation-checklist');
    display.classList.add('calculating'); display.textContent = '';
    list.replaceChildren(); list.hidden = false;
    const steps = ['Estimating fair value at airport', 'Estimating lost value at origin', 'Calculating possible margin'];
    let index = 0;
    function reveal() {
      const row = el('li', undefined, 'valuation-step');
      row.append(el('span', '…', 'step-check'), el('span', steps[index])); list.append(row);
      state.calculationTimer = setTimeout(() => {
        row.classList.add('complete'); row.querySelector('.step-check').textContent = '✓';
        index++;
        if (index < steps.length) state.calculationTimer = setTimeout(reveal, 300);
        else {
          display.textContent = money(state.scenario.valuation.grossBenefitMinor);
          display.classList.remove('calculating'); state.calculationTimer = null;
        }
      }, 1500);
    }
    reveal();
  }
  function showFrame(frame) {
    log(frame.title, frame.text);
    const assessing = ['request', 'fleet', 'valuation', 'alternatives', 'eligible', 'contact'].includes(frame.kind);
    scene(assessing ? 'assessment' : 'auction');
    $('thinking-indicator').hidden = !assessing;
    $('thinking-label').hidden = !assessing;
    $('decision-title').textContent = frame.title; $('decision-text').textContent = frame.text;
    $('decision-text').classList.toggle('gross-value-display', frame.kind === 'valuation');
    $('valuation-checklist').hidden = frame.kind !== 'valuation';
    if (frame.kind === 'valuation') animateValuation();
    $('auction-title').textContent = frame.title;
    $('auction-state').textContent = frame.kind === 'auction' ? '' : frame.text;
    $('phase-label').textContent = ['contact', 'assessment'].includes(frame.kind) ? 'CONTACTING AGENTS' : 'REVERSE AUCTION';
    document.querySelector('.auction-stage').hidden = ['contact', 'assessment'].includes(frame.kind);
    if (frame.kind === 'contact') { agentStatus('jack', 'out'); agentStatus('amy', 'in'); agentStatus('leo', 'in'); }
    if (frame.kind === 'auction') {
      $('price').textContent = euro(frame.compensation);
      agentStatus('jack', 'out');
      agentStatus(frame.bidder, 'in', frame.compensation);
      document.querySelectorAll('.agent-card').forEach(card => card.classList.toggle('bidding', card.dataset.agent === frame.bidder));
    }
    if (frame.kind === 'withdraw') { agentStatus('amy', 'out', 40); document.querySelectorAll('.bidding').forEach(card => card.classList.remove('bidding')); }
    if (frame.kind === 'winner') agentStatus('leo', 'winner', state.scenario.compensation);
    point(assessing ? $('decision-title') : frame.kind === 'auction' ? document.querySelector(`[data-agent="${frame.bidder}"] .bar-track`) : $('auction-title'), frame.kind);
    if (frame.kind === 'approval') {
      state.running = false; state.pending = true;
      $('approval-dialog').hidden = false; $('accept').focus(); point($('accept'), 'approval');
      state.timer = setTimeout(() => {
        $('demo-cursor').classList.add('clicking'); $('accept').classList.add('demo-pressed');
        state.timer = setTimeout(() => {
          $('demo-cursor').classList.remove('clicking'); $('accept').classList.remove('demo-pressed');
          $('accept').click();
        }, 280);
      }, 3000);
    }
  }
  function schedule() {
    if (!state.running || state.index >= state.scenario.frames.length) return;
    const frame = state.scenario.frames[state.index];
    state.timer = setTimeout(advance, frame.kind === 'auction' ? 980 : 800);
  }
  function advance() {
    state.timer = null;
    if (!state.running || state.index >= state.scenario.frames.length) return;
    showFrame(state.scenario.frames[state.index++]);
    if (state.running) state.timer = setTimeout(schedule, state.scenario.frames[state.index - 1].kind === 'valuation' ? 6200 : 4000);
  }
  function finish(accepted) {
    if (!state.pending || state.finished) return;
    clearTimeout(state.timer); state.timer = null; state.pending = false; state.finished = true;
    $('accept').classList.remove('demo-pressed'); $('demo-cursor').classList.remove('clicking');
    $('approval-dialog').hidden = true; $('actions').hidden = false; $('start').hidden = true; $('reset').hidden = false;
    scene('result'); $('outcome').hidden = false;
    $('outcome').replaceChildren(el('h2', accepted ? 'A better return.' : 'Original return kept.'));
    if (accepted) {
      const comparison = el('div', undefined, 'comparison');
      for (const [label, value] of [['Gross value', state.scenario.valuation.grossBenefitMinor], ['Cashback', state.scenario.compensation * 100]]) {
        const row = el('div', undefined, 'comparison-row'); row.append(el('span', label), el('strong', money(value)));
        const bar = el('div', undefined, 'comparison-bar'); bar.style.width = `${value / state.scenario.valuation.grossBenefitMinor * 100}%`; row.append(bar); comparison.append(row);
      }
      $('outcome').append(comparison);
    }
    const valuation = state.scenario.valuation;
    $('gross-value').textContent = money(valuation.grossBenefitMinor);
    if (accepted) {
      $('cashback').textContent = euro(state.scenario.compensation);
      $('savings').textContent = money(state.scenario.netBenefitMinor);
      $('result-note').textContent = 'Scheduled · Arrival pending';
      log('User accepted', `Gross value − cashback = ${money(state.scenario.netBenefitMinor)} estimated net benefit. Arrival pending.`);
    } else {
      $('cashback').textContent = '—';
      $('result-note').textContent = 'No booking change.';
      log('User declined', 'No booking change. Reassess alternatives.');
    }
    document.querySelector('.summary').classList.toggle('finished', accepted);
    point($('savings'), 'result'); $('reset').focus();
  }
  function reset() {
    clearTimeout(state.calculationTimer); state.calculationTimer = null;
    $('decision-text').classList.remove('calculating');
    $('valuation-checklist').replaceChildren(); $('valuation-checklist').hidden = true;
    clearTimeout(state.timer); state.timer = null; state.index = 0; state.running = false; state.pending = false; state.finished = false;
    $('accept').classList.remove('demo-pressed');
    $('activity').replaceChildren(); $('outcome').replaceChildren(); $('outcome').hidden = true;
    $('approval-dialog').hidden = true; $('demo-cursor').hidden = true; $('demo-cursor').classList.remove('clicking');
    $('price').textContent = '—'; $('auction-title').textContent = 'Cashback auction'; $('auction-state').textContent = '';
    $('cashback').textContent = '—'; $('gross-value').textContent = '—'; $('savings').textContent = '€0'; $('result-note').textContent = '';
    document.querySelector('.summary').classList.remove('finished');
    scene('assessment'); $('decision-title').textContent = 'A smarter return.'; $('decision-text').textContent = 'Munich Airport · Friday, 15:00';
    $('decision-text').classList.remove('gross-value-display');
    $('thinking-label').hidden = true;
    $('thinking-indicator').hidden = true; $('actions').hidden = false; $('start').hidden = false; $('reset').hidden = true;
    $('agents').replaceChildren();
    for (const agent of state.scenario.agents) {
      const card = el('div', undefined, 'agent-card'); card.dataset.agent = agent.id;
      const plot = el('div', undefined, 'bar-track'); const bar = el('div', undefined, 'offer-bar');
      bar.append(el('span', '—', 'bar-value')); plot.append(bar);
      const image = el('img'); image.src = agent.portrait; image.alt = `${agent.name} personal AI`;
      const name = el('strong', agent.name); const status = el('span', '…', 'agent-state'); status.setAttribute('role', 'img');
      card.append(plot, image, name, status); $('agents').append(card); agentStatus(agent.id, 'contacting');
    }
  }
  $('start').addEventListener('click', () => {
    if (!state.scenario || state.running || state.pending || state.finished) return;
    state.running = true; $('actions').hidden = true; advance();
  });
  $('reset').addEventListener('click', () => { reset(); $('start').focus(); });
  $('accept').addEventListener('click', () => finish(true)); $('decline').addEventListener('click', () => finish(false));
  $('approval-dialog').addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    event.preventDefault(); (document.activeElement === $('accept') ? $('decline') : $('accept')).focus();
  });
  window.linaiDemo = { state, reset };
  fetch('/api/linai').then(response => { if (!response.ok) throw new Error('Unavailable'); return response.json(); }).then(scenario => {
    state.scenario = scenario; reset(); $('start').disabled = false;
  }).catch(() => { $('decision-text').textContent = 'Could not load. Refresh to retry.'; });
})();
