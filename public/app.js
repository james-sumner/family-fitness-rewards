// Family Fitness Rewards — frontend. Plain JS, no framework.
let state = null;
let filterKidId = 'all';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3500);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Something went wrong.');
  if (json.state) state = json.state;
  return json;
}

async function apiMethod(path, method, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Something went wrong.');
  if (json.state) state = json.state;
  return json;
}

function askPin() {
  const pin = window.prompt('Parent PIN:');
  return pin === null ? null : pin;
}

async function load() {
  state = await api('/api/state');
  renderAll();
}

// ------------------------------------------------------------ tabs ----

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  });
});

// ---------------------------------------------------------- family ----

function kidName(id) {
  const k = state.kids.find((x) => x.id === id);
  return k ? k.name : 'Unknown';
}

function renderFamily() {
  $('#kid-cards').innerHTML = state.kids.map((k) => `
    <div class="card kid-card" style="--c:${esc(k.color)}">
      <h3>${esc(k.name)}</h3>
      <div class="big">${k.pointsBalance} <small>points</small></div>
      ${(k.pointsMultiplier || 1) !== 1 ? `<div class="hint">${esc(String(k.pointsMultiplier))}× points on workouts</div>` : ''}
      ${weeklyProgressHtml(k)}
      ${earnedRewardsHtml(k)}
      <div class="row">
        <button class="btn" data-act="earn" data-kid="${k.id}">Earn points</button>
        <button class="btn" data-act="spend-points" data-kid="${k.id}">Spend points</button>
        <button class="btn ghost" data-act="adjust" data-kid="${k.id}">Parent adjust</button>
        <button class="btn ghost" data-act="edit-kid" data-kid="${k.id}">Edit</button>
      </div>
    </div>`).join('');
}

// Points earned so far this week (Friday 7:00 PM → Friday 7:00 PM) and
// progress toward each automatic weekly reward threshold. The weekly
// total counts base points — the same basis the thresholds use — so a
// multiplier never inflates it. Thresholds already reached are shown by
// earnedRewardsHtml below, not repeated here.
function weeklyProgressHtml(kid) {
  const earned = (state.weeklyEarned && state.weeklyEarned[kid.id]) || 0;
  const autoItems = (state.exchangeItems || [])
    .filter((i) => i.autoThreshold != null)
    .sort((a, b) => a.autoThreshold - b.autoThreshold);
  const lines = autoItems
    .filter((item) => earned < item.autoThreshold)
    .map((item) => {
      const pct = Math.max(0, Math.min(100, Math.round((earned / item.autoThreshold) * 100)));
      const more = item.autoThreshold - earned;
      return `<div class="hint">🎁 ${esc(item.name)} — ${earned}/${item.autoThreshold} pts · ${more} more for free</div>
      <div class="progress"><div class="progress-fill" style="width:${pct}%"></div></div>`;
    }).join('');
  return `<div class="week-progress">
    <div class="hint">This week: <strong>${earned} pts</strong> earned toward weekly rewards · ends Fri 7:00 PM</div>
    ${lines}
  </div>`;
}

// Automatic weekly rewards this kid has earned this week. Pending ones
// are granted at the Friday 7:00 PM close; granted ones are already theirs.
function earnedRewardsHtml(kid) {
  const list = (state.autoRewards && state.autoRewards[kid.id]) || [];
  return list.map((r) => r.status === 'granted'
    ? `<div class="hint">⭐ ${esc(r.name)} — granted!</div>`
    : `<div class="hint">⭐ Earned this week: ${esc(r.name)} — granted Friday 7:00 PM</div>`).join('');
}

$('#add-kid-btn').addEventListener('click', () => {
  $('#add-kid-form').classList.remove('hidden');
});
$('#cancel-kid-btn').addEventListener('click', () => {
  $('#add-kid-form').classList.add('hidden');
});
$('#save-kid-btn').addEventListener('click', async () => {
  const pin = askPin();
  if (pin === null) return;
  try {
    await api('/api/kids', {
      name: $('#new-kid-name').value,
      color: $('#new-kid-color').value,
      pin,
    });
    $('#new-kid-name').value = '';
    $('#add-kid-form').classList.add('hidden');
    renderAll();
    toast('Kid added.');
  } catch (e) { toast(e.message); }
});

// --------------------------------------------------------- workouts ----

function capText(rule) {
  return rule.weeklyCap == null ? 'No weekly cap' : `Weekly cap: ${rule.weeklyCap} pts`;
}

// "Push-ups — 12/20 pts this week" or "Push-ups — No cap", for one kid.
function capUsageLine(kidId, rule) {
  const used = (state.capUsage && state.capUsage[kidId] && state.capUsage[kidId][rule.id]) || 0;
  if (rule.weeklyCap == null) return `${rule.name} — No cap`;
  return `${rule.name} — ${used}/${rule.weeklyCap} pts this week`;
}

function renderWorkouts() {
  $('#rule-list').innerHTML = state.rules.map((r) => `
    <div class="card rule">
      <div><strong>${esc(r.name)}</strong><div class="meta">${r.amount} ${r.basis === 'minutes' ? 'minutes' : 'reps'} = ${r.points} pts</div><div class="meta">${esc(capText(r))}</div></div>
      <div class="row">
        <button class="btn ghost" data-edit-rule="${r.id}">Edit</button>
        <button class="btn ghost" data-del-rule="${r.id}">Delete</button>
      </div>
    </div>`).join('');
}

$('#add-rule-btn').addEventListener('click', () => {
  $('#add-rule-form').classList.remove('hidden');
});
$('#cancel-rule-btn').addEventListener('click', () => {
  $('#add-rule-form').classList.add('hidden');
});
$('#save-rule-btn').addEventListener('click', async () => {
  const pin = askPin();
  if (pin === null) return;
  try {
    const capRaw = $('#new-rule-cap').value;
    await api('/api/rules', {
      name: $('#new-rule-name').value,
      basis: $('#new-rule-basis').value,
      amount: Number($('#new-rule-amount').value),
      points: Number($('#new-rule-points').value),
      weeklyCap: capRaw === '' ? null : Number(capRaw),
      pin,
    });
    $('#add-rule-form').classList.add('hidden');
    renderAll();
    toast('Rule added.');
  } catch (e) { toast(e.message); }
});

// --------------------------------------------------------- exchange ----

// The Exchange tab is management only: a parent adds, edits, and deletes
// items here. Buying happens on the Family tab, from the Spend points
// button on a kid's card — there is no "buying as" selector here.
function renderExchange() {
  const items = state.exchangeItems || [];
  $('#exchange-list').innerHTML = items.length ? items.map((item) => {
    const auto = item.autoThreshold != null
      ? `<div class="meta">🎁 Free if you earn ${item.autoThreshold}+ pts this week</div>` : '';
    return `<div class="card rule">
      <div><strong>${esc(item.name)}</strong><div class="meta">${item.costPoints} pts</div>${auto}</div>
      <div class="row">
        <button class="btn ghost" data-edit-item="${item.id}">Edit</button>
        <button class="btn ghost" data-del-item="${item.id}">Delete</button>
      </div>
    </div>`;
  }).join('') : '<p class="hint">No items yet — a parent can add the first one below.</p>';
}

// "Spend points" sheet: every exchange item for one kid, with a working
// Buy button when they can afford it and a greyed-out one with "Need X
// more points" when they can't.
function spendPointsSheetHtml(kid) {
  // Cheapest first, so kids see what they can afford right away.
  const items = [...(state.exchangeItems || [])].sort((a, b) => a.costPoints - b.costPoints);
  const rows = items.length ? items.map((item) => {
    const afford = kid.pointsBalance >= item.costPoints;
    const need = item.costPoints - kid.pointsBalance;
    const auto = item.autoThreshold != null ? `<div class="meta">🎁 Free if you earn ${item.autoThreshold}+ pts this week</div>` : '';
    return `<div class="card rule">
      <div><strong>${esc(item.name)}</strong><div class="meta">${item.costPoints} pts</div>${auto}</div>
      <div class="row">
        ${afford
          ? `<button class="btn" data-spend-buy="${item.id}" data-kid="${kid.id}">Buy</button>`
          : `<button class="btn" disabled>Buy</button><span class="hint">Need ${need} more point${need === 1 ? '' : 's'}</span>`}
      </div>
    </div>`;
  }).join('') : '<p class="hint">No items yet — a parent can add some on the Exchange tab.</p>';
  return `<p class="hint">${esc(kid.name)} has ${kid.pointsBalance} points.</p>${rows}`;
}

function openSpendPointsSheet(kidId) {
  const kid = state.kids.find((k) => k.id === kidId);
  if (!kid) return;
  openSheet(`Spend points — ${kid.name}`, spendPointsSheetHtml(kid));
}

$('#add-item-btn').addEventListener('click', () => {
  $('#add-item-form').classList.remove('hidden');
});
$('#cancel-item-btn').addEventListener('click', () => {
  $('#add-item-form').classList.add('hidden');
});
$('#save-item-btn').addEventListener('click', async () => {
  const pin = askPin();
  if (pin === null) return;
  try {
    await api('/api/exchange/items', {
      name: $('#new-item-name').value,
      costPoints: Number($('#new-item-cost').value),
      autoThreshold: $('#new-item-threshold').value === '' ? null : Number($('#new-item-threshold').value),
      pin,
    });
    $('#new-item-name').value = '';
    $('#new-item-cost').value = 10;
    $('#new-item-threshold').value = '';
    $('#add-item-form').classList.add('hidden');
    renderAll();
    toast('Item added.');
  } catch (e) { toast(e.message); }
});

// --------------------------------------------------------- activity ----

function renderActivity() {
  const chips = [{ id: 'all', name: 'Everyone' }, ...state.kids.map((k) => ({ id: k.id, name: k.name }))];
  $('#filter-chips').innerHTML = chips.map((c) => `
    <button class="chip ${String(filterKidId) === String(c.id) ? 'active' : ''}" data-filter="${c.id}">${esc(c.name)}</button>`).join('');

  const entries = state.entries.filter((e) => filterKidId === 'all' || e.kidId === Number(filterKidId));
  $('#entry-list').innerHTML = entries.length ? entries.map((e) => {
    const cls = e.points > 0 ? 'pos' : e.points < 0 ? 'neg' : '';
    const pts = e.points ? `<span class="pts ${cls}">${e.points > 0 ? '+' : ''}${e.points} pts</span>` : '';
    const mins = e.minutes ? `<span>${e.minutes > 0 ? '+' : ''}${e.minutes} min</span>` : '';
    return `<li><strong>${esc(kidName(e.kidId))}</strong> — ${esc(e.label)} ${pts} ${mins}
      ${e.note ? `<div class="hint">${esc(e.note)}</div>` : ''}
      <div class="when">${new Date(e.at).toLocaleString()}</div>
      ${e.type === 'migration' || e.type === 'convert' || (e.type === 'purchase' && e.minutes > 0) ? '' : `<button class="btn ghost" data-del-entry="${e.id}">Delete</button>`}</li>`;
  }).join('') : '<li class="hint">No activity yet.</li>';
}

// ------------------------------------------------------ leaderboard ----

function renderLeaderboard() {
  const lb = state.leaderboard;
  const ties = state.pendingTies || [];
  $('#pending-ties').innerHTML = ties.length ? `
    <div class="card tie-card">
      <h3>🏆 Tie — parent picks the winner</h3>
      ${ties.map((t) => `
        <p><strong>${t.periodType === 'daily' ? 'Daily' : t.periodType === 'weekly' ? 'Weekly' : 'Monthly'}</strong> · ${esc(t.label)} · bonus: ${t.bonus} pts</p>
        <div class="row">
          ${t.tied.map((k) => `<button class="btn" data-pick-winner data-period="${esc(t.periodKey)}" data-kid="${k.kidId}">${esc(k.name)} (${k.points} pts)</button>`).join('')}
        </div>`).join('')}
    </div>` : '';

  const titles = {
    daily: 'Daily — 7:00 PM to 7:00 PM',
    weekly: 'Weekly — Friday 7:00 PM to Friday 7:00 PM',
    monthly: 'Monthly — last day 7:00 PM to last day 7:00 PM',
  };
  for (const type of ['daily', 'weekly', 'monthly']) {
    const section = lb[type];
    const last = section.last;
    let lastLine;
    if (last.status === 'awarded' && last.winner) {
      lastLine = `Last winner: <strong>${esc(last.winner.name)}</strong> (${last.winner.points} pts) — +${last.bonus} bonus pts`;
    } else if (last.status === 'tie') {
      lastLine = `Last period ended in a <strong>tie</strong> between ${last.tied.map((k) => esc(k.name)).join(' and ')} (${last.tied[0] ? last.tied[0].points : 0} pts each) — pick a winner above.`;
    } else {
      lastLine = 'Last period: no winner (nobody earned points).';
    }
    $('#lb-' + type).innerHTML = `
      <div class="card">
        <h3>${titles[type]}</h3>
        <p class="hint">${esc(section.current.label)}</p>
        <ol class="standings">
          ${section.current.standings.map((s, i) => `
            <li><span class="rank">${i + 1}.</span> ${esc(s.name)} <strong>${s.points} pts</strong></li>`).join('')}
        </ol>
        <p class="hint">${esc(last.label)} — ${lastLine}</p>
      </div>`;
  }
}

document.addEventListener('click', async (ev) => {
  const pick = ev.target.closest('[data-pick-winner]');
  if (pick) {
    const pin = askPin();
    if (pin === null) return;
    try {
      await api('/api/ties/resolve', {
        periodKey: pick.dataset.period,
        kidId: Number(pick.dataset.kid),
        pin,
      });
      renderAll();
      toast('Winner picked — bonus awarded.');
    } catch (e) { toast(e.message); }
    return;
  }
  const delEntry = ev.target.closest('[data-del-entry]');
  if (delEntry) {
    if (!window.confirm('Are you sure you want to delete this activity? This will undo its points.')) return;
    const pin = askPin();
    if (pin === null) return;
    try {
      await apiMethod('/api/entries/' + delEntry.dataset.delEntry, 'DELETE', { pin });
      renderAll();
      toast('Activity deleted.');
    } catch (e) { toast(e.message); }
    return;
  }
});

document.addEventListener('click', async (ev) => {
  const chip = ev.target.closest('[data-filter]');
  if (chip) {
    filterKidId = chip.dataset.filter === 'all' ? 'all' : Number(chip.dataset.filter);
    renderActivity();
    return;
  }
  const spendBuy = ev.target.closest('[data-spend-buy]');
  if (spendBuy) {
    const kidId = Number(spendBuy.dataset.kid);
    const item = (state.exchangeItems || []).find((i) => i.id === Number(spendBuy.dataset.spendBuy));
    try {
      await api('/api/exchange/buy', { kidId, itemId: Number(spendBuy.dataset.spendBuy) });
      renderAll();
      openSpendPointsSheet(kidId); // refresh the sheet: new balance, new affordability
      toast(`${kidName(kidId)} bought ${item ? item.name : 'it'}!`);
    } catch (e) { toast(e.message); }
    return;
  }
  const delItem = ev.target.closest('[data-del-item]');
  if (delItem) {
    if (!window.confirm('Are you sure you want to delete this exchange item? Past purchases of it stay in history.')) return;
    const pin = askPin();
    if (pin === null) return;
    try {
      await apiMethod('/api/exchange/items/' + delItem.dataset.delItem, 'DELETE', { pin });
      renderAll();
      toast('Item deleted.');
    } catch (e) { toast(e.message); }
    return;
  }
  const editItem = ev.target.closest('[data-edit-item]');
  if (editItem) {
    const item = (state.exchangeItems || []).find((i) => i.id === Number(editItem.dataset.editItem));
    openSheet('Edit item: ' + item.name, `
      <label>Name <input id="edit-item-name" type="text" value="${esc(item.name)}"></label>
      <label>Cost (points) <input id="edit-item-cost" type="number" min="1" value="${item.costPoints}"></label>
      <label>Automatic weekly reward — minimum points earned <input id="edit-item-threshold" type="number" min="1" placeholder="Blank = not automatic" value="${item.autoThreshold == null ? '' : item.autoThreshold}"></label>
      <button class="btn" id="sheet-save">Save</button>`);
    $('#sheet-save').addEventListener('click', async () => {
      const pin = askPin();
      if (pin === null) return;
      try {
        await apiMethod('/api/exchange/items/' + item.id, 'PUT', {
          name: $('#edit-item-name').value,
          costPoints: Number($('#edit-item-cost').value),
          autoThreshold: $('#edit-item-threshold').value === '' ? null : Number($('#edit-item-threshold').value),
          pin,
        });
        closeSheet();
        renderAll();
        toast('Item updated.');
      } catch (e) { toast(e.message); }
    });
    return;
  }
  const delRule = ev.target.closest('[data-del-rule]');
  if (delRule) {
    const pin = askPin();
    if (pin === null) return;
    try {
      await apiMethod('/api/rules/' + delRule.dataset.delRule, 'DELETE', { pin });
      renderAll();
      toast('Rule deleted.');
    } catch (e) { toast(e.message); }
    return;
  }
  const editRule = ev.target.closest('[data-edit-rule]');
  if (editRule) {
    const rule = state.rules.find((r) => r.id === Number(editRule.dataset.editRule));
    openSheet('Edit rule: ' + rule.name, `
      <label>Earn by
        <select id="edit-basis">
          <option value="count"${rule.basis === 'minutes' ? '' : ' selected'}>Count (reps)</option>
          <option value="minutes"${rule.basis === 'minutes' ? ' selected' : ''}>Minutes</option>
        </select>
      </label>
      <label>Amount <input id="edit-amount" type="number" min="1" value="${rule.amount}"></label>
      <label>Points <input id="edit-points" type="number" min="1" value="${rule.points}"></label>
      <label>Weekly points cap <input id="edit-cap" type="number" min="0" placeholder="Blank = no cap" value="${rule.weeklyCap == null ? '' : rule.weeklyCap}"></label>
      <button class="btn" id="sheet-save">Save</button>`);
    $('#sheet-save').addEventListener('click', async () => {
      const pin = askPin();
      if (pin === null) return;
      const capRaw = $('#edit-cap').value;
      try {
        await apiMethod('/api/rules/' + rule.id, 'PUT', {
          basis: $('#edit-basis').value,
          amount: Number($('#edit-amount').value),
          points: Number($('#edit-points').value),
          weeklyCap: capRaw === '' ? null : Number(capRaw),
          pin,
        });
        closeSheet();
        renderAll();
        toast('Rule updated.');
      } catch (e) { toast(e.message); }
    });
    return;
  }
  const act = ev.target.closest('[data-act]');
  if (act) {
    const kidId = Number(act.dataset.kid);
    const kid = state.kids.find((k) => k.id === kidId);
    const kind = act.dataset.act;
    if (kind === 'earn') {
      const mult = kid.pointsMultiplier || 1;
      openSheet(`Earn points — ${kid.name}`, `
        ${mult !== 1 ? `<p class="hint">${esc(kid.name)} earns ${mult}× points on every workout.</p>` : ''}
        <label>Workout
          <select id="sheet-rule">${state.rules.map((r) => `<option value="${r.id}">${esc(r.name)} — ${r.amount} ${r.basis === 'minutes' ? 'min' : 'x'} = ${mult === 1 ? r.points : Math.round(r.points * mult)} pts</option>`).join('')}</select>
        </label>
        <div class="hint">${state.rules.map((r) => esc(capUsageLine(kid.id, r))).join('<br>')}</div>
        <p class="hint">Weekly caps reset Friday at 7:00 PM.</p>
        <label><span id="sheet-qty-label">Enter number of reps</span> <input id="sheet-qty" type="number" min="1"></label>
        <button class="btn" id="sheet-save">Log it</button>`);
      const updateQtyLabel = () => {
        const rule = state.rules.find((r) => r.id === Number($('#sheet-rule').value));
        $('#sheet-qty-label').textContent = rule && rule.basis === 'minutes' ? 'Enter number of minutes' : 'Enter number of reps';
      };
      $('#sheet-rule').addEventListener('change', updateQtyLabel);
      updateQtyLabel();
      $('#sheet-save').addEventListener('click', async () => {
        try {
          const res = await api('/api/log-points', {
            kidId,
            ruleId: Number($('#sheet-rule').value),
            quantity: Number($('#sheet-qty').value),
          });
          closeSheet();
          renderAll();
          toast(res.capped
            ? `+${res.points} points for ${kid.name} — weekly cap reached for that workout.`
            : `+${res.points} points for ${kid.name}!`);
        } catch (e) { toast(e.message); }
      });
    } else if (kind === 'spend-points') {
      openSpendPointsSheet(kidId);
    } else if (kind === 'adjust') {
      openSheet(`Parent adjustment — ${kid.name}`, `
        <label>Points (+ or −) <input id="sheet-delta" type="number"></label>
        <label>Note <input id="sheet-note" type="text" placeholder="Why?"></label>
        <button class="btn" id="sheet-save">Apply</button>`);
      $('#sheet-save').addEventListener('click', async () => {
        const pin = askPin();
        if (pin === null) return;
        try {
          await api('/api/adjust-balance', {
            kidId,
            deltaPoints: Number($('#sheet-delta').value),
            note: $('#sheet-note').value,
            pin,
          });
          closeSheet();
          renderAll();
          toast('Balance adjusted.');
        } catch (e) { toast(e.message); }
      });
    } else if (kind === 'edit-kid') {
      const mult = kid.pointsMultiplier || 1;
      openSheet(`Edit kid — ${kid.name}`, `
        <label>Name <input id="sheet-name" type="text" value="${esc(kid.name)}"></label>
        <label>Card color <input id="sheet-color" type="color" value="${esc(kid.color)}"></label>
        <label>Points multiplier <input id="sheet-mult" type="number" min="0.1" step="0.1" value="${mult}"></label>
        <p class="hint">A multiplier above 1 helps a younger kid keep up: at 2×, a 5-point workout earns 10 points. It applies only to workouts — not to parent adjustments, bonuses, or exchange purchases — and it never counts on the leaderboard, which uses base points.</p>
        <label>Role <select id="sheet-role"><option value="kid"${kid.role==='adult'?'':' selected'}>Kid</option><option value="adult"${kid.role==='adult'?' selected':''}>Adult</option></select></label>
        <label><input id="sheet-eating" type="checkbox" style="width:auto" ${kid.eatingOptIn?'checked':''}> Eating goals opt-in (voluntary)</label>
        <button class="btn" id="sheet-save">Save</button>`);
      $('#sheet-save').addEventListener('click', async () => {
        const pin = askPin();
        if (pin === null) return;
        try {
          await apiMethod('/api/kids/' + kid.id, 'PUT', {
            name: $('#sheet-name').value,
            color: $('#sheet-color').value,
            pointsMultiplier: Number($('#sheet-mult').value),
            role: $('#sheet-role').value,
            eatingOptIn: $('#sheet-eating').checked,
            pin,
          });
          closeSheet();
          renderAll();
          toast('Kid updated.');
        } catch (e) { toast(e.message); }
      });
    }
  }
});

// --------------------------------------------------------- settings ----

function renderSettings() {
  const cap = state.settings.rolloverCapPoints;
  $('#rollover-status').textContent = cap === null
    ? 'Current: unlimited rollover — points never expire.'
    : `Current: each kid keeps ${cap} points into a new week.`;
  if (document.activeElement !== $('#rollover-cap')) {
    $('#rollover-cap').value = cap === null ? '' : cap;
  }
  const b = state.settings.bonusPoints || { daily: 5, weekly: 15, monthly: 30 };
  if (document.activeElement !== $('#bonus-daily')) $('#bonus-daily').value = b.daily;
  if (document.activeElement !== $('#bonus-weekly')) $('#bonus-weekly').value = b.weekly;
  if (document.activeElement !== $('#bonus-monthly')) $('#bonus-monthly').value = b.monthly;
}

$('#save-bonus-btn').addEventListener('click', async () => {
  const pin = askPin();
  if (pin === null) return;
  try {
    await api('/api/settings/bonuses', {
      daily: Number($('#bonus-daily').value),
      weekly: Number($('#bonus-weekly').value),
      monthly: Number($('#bonus-monthly').value),
      pin,
    });
    renderAll();
    toast('Bonus settings saved.');
  } catch (e) { toast(e.message); }
});

$('#save-cap-btn').addEventListener('click', async () => {
  const pin = askPin();
  if (pin === null) return;
  const raw = $('#rollover-cap').value;
  try {
    await api('/api/settings/rollover', { cap: raw === '' ? null : Number(raw), pin });
    renderAll();
    toast('Rollover setting saved.');
  } catch (e) { toast(e.message); }
});

$('#save-pin-btn').addEventListener('click', async () => {
  try {
    await api('/api/settings/pin', {
      currentPin: $('#pin-current').value,
      newPin: $('#pin-new').value,
    });
    $('#pin-current').value = '';
    $('#pin-new').value = '';
    toast('PIN changed.');
  } catch (e) { toast(e.message); }
});

// ------------------------------------------------------------ sheet ----

function openSheet(title, html) {
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = html;
  $('#sheet').classList.remove('hidden');
}
function closeSheet() {
  $('#sheet').classList.add('hidden');
}
$('#sheet-close').addEventListener('click', closeSheet);
$('#sheet').addEventListener('click', (ev) => {
  if (ev.target.id === 'sheet') closeSheet();
});

// ------------------------------------------------------------ render ---

function renderAll() {
  renderFamilyGoal();
  renderFamily();
  renderGoals();
  renderFoodPicker();
  renderExchange();
  renderWorkouts();
  renderActivity();
  renderLeaderboard();
  renderSettings();
}

// ------------------------------------------------ combined app ----
function familyGoalHtml(){
  const fg=state.familyGoal; if(!fg) return '';
  const pct=Math.max(0,Math.min(100,Math.round(fg.progress/fg.target*100)));
  const contrib=state.kids.map(k=>`${esc(k.name)}: ${fg.perPerson[k.id]||0}`).join(' · ');
  return `<div class="card" style="margin-bottom:12px;border-top:6px solid #16a34a">
    <h3>🎯 ${esc(fg.title)} ${fg.reached?'— reached! 🎉':''}</h3>
    <div class="big">${fg.progress} <small>/ ${fg.target} family contributions</small></div>
    <div class="progress"><div class="progress-fill" style="width:${pct}%;background:#16a34a"></div></div>
    <div class="hint">Reward: <strong>${esc(fg.reward||'—')}</strong> · ${esc(fg.weekLabel)}<br>${contrib}</div></div>`;
}
function renderFamilyGoal(){ const el=$('#family-goal'); if(el) el.innerHTML=familyGoalHtml(); }
function renderGoals(){
  const fgEl=$('#goals-family'); if(fgEl) fgEl.innerHTML=familyGoalHtml();
  const sel=$('#goal-kid');
  if(sel && document.activeElement!==sel) sel.innerHTML=state.kids.map(k=>`<option value="${k.id}">${esc(k.name)}${k.role==='adult'?' (adult)':''}${k.eatingOptIn?' · eating opt-in':''}</option>`).join('');
  const fg=state.familyGoal;
  if(fg){ if(document.activeElement!==$('#fg-title'))$('#fg-title').value=fg.title;
    if(document.activeElement!==$('#fg-target'))$('#fg-target').value=fg.target;
    if(document.activeElement!==$('#fg-reward'))$('#fg-reward').value=fg.reward||''; }
  const list=$('#goals-list'); if(!list) return;
  list.innerHTML=(state.memberGoals||[]).length ? state.memberGoals.map(g=>{
    const pct=Math.min(100,Math.round(g.checkInsThisWeek/g.targetPerWeek*100));
    return `<div class="card" style="margin-bottom:10px"><h3>${g.done?'⭐':''} ${esc(kidName(g.kidId))} — ${esc(g.title)}</h3>
    <div class="hint">${esc(g.kind)} · ${g.checkInsThisWeek}/${g.targetPerWeek} this week${g.pointsReward?` · +${g.pointsReward} pts when reached`:''}</div>
    <div class="progress"><div class="progress-fill" style="width:${pct}%"></div></div>
    <div class="row"><button class="btn" data-goal-check="${g.id}">Done today ✓</button>
    <button class="btn ghost" data-goal-del="${g.id}">Remove (PIN)</button></div></div>`;}).join('')
    : '<p class="hint">No goals yet. Add one below — start with whoever is not participating.</p>';
}
$('#save-goal-btn').addEventListener('click',async()=>{
  const pin=askPin(); if(pin===null)return;
  try{ await api('/api/member-goals',{kidId:Number($('#goal-kid').value),title:$('#goal-title').value,
    kind:$('#goal-kind').value,targetPerWeek:Number($('#goal-target').value),
    pointsReward:Number($('#goal-points').value),pin});
    $('#goal-title').value=''; renderAll(); toast('Goal saved.');
  }catch(e){toast(e.message);}
});
$('#save-fg-btn').addEventListener('click',async()=>{
  const pin=askPin(); if(pin===null)return;
  try{ await api('/api/family-goal',{title:$('#fg-title').value,target:Number($('#fg-target').value),
    reward:$('#fg-reward').value,pin}); renderAll(); toast('Family goal saved.');
  }catch(e){toast(e.message);}
});
document.addEventListener('click',async(ev)=>{
  const chk=ev.target.closest('[data-goal-check]');
  if(chk){ try{ const r=await api('/api/goal-checkins',{goalId:Number(chk.dataset.goalCheck)});
    renderAll(); toast(r.awarded?`Goal reached — +${r.awarded} points!`:'Checked in. Family bar moved!'); }
    catch(e){toast(e.message);} return; }
  const del=ev.target.closest('[data-goal-del]');
  if(del){ const pin=askPin(); if(pin===null)return;
    try{ await apiMethod('/api/member-goals/'+del.dataset.goalDel,'DELETE',{pin}); renderAll(); toast('Goal removed.'); }
    catch(e){toast(e.message);} }
});
// Food tab (same for everyone, no PIN gate)
let nutrition=null;
async function foodApi(path,method,body){
  const res=await fetch(path,{method:method||(body?'POST':'GET'),
    headers:{'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined});
  const j=await res.json().catch(()=>({}));
  if(!res.ok){ throw new Error(j.error||'Something went wrong.'); }
  if(j.nutrition)nutrition=j.nutrition; return j;
}
function renderFoodPicker(){
  const sel=$('#food-person'); if(!sel)return;
  if(document.activeElement!==sel) sel.innerHTML=state.kids.map(k=>`<option value="${k.id}">${esc(k.name)}</option>`).join('');
  const d=$('#food-date'); if(d&&!d.value)d.value=new Date().toLocaleDateString('en-CA',{timeZone:'America/Chicago'});
}
async function openFood(){
  try{ nutrition=await foodApi(`/api/nutrition/${$('#food-person').value}?date=${$('#food-date').value}`);
    renderFood(); }catch(e){toast(e.message);}
}
$('#food-unlock').addEventListener('click',openFood);
function bar(label,val,goal,unit){ const pct=goal?Math.min(100,Math.round(val/goal*100)):0;
  return `<div class="hint">${label}: <strong>${Math.round(val)}${unit}</strong>${goal?` / ${goal}${unit}`:''}</div>
  <div class="progress"><div class="progress-fill" style="width:${pct}%;background:${goal&&val>goal?'#dc2626':'#16a34a'}"></div></div>`; }
function renderFood(){
  const n=nutrition, el=$('#food-body'); if(!n||!el)return;
  const meals=['Breakfast','Lunch','Dinner','Snacks'];
  const maxCal=Math.max(1,...n.last14.map(d=>d.calories),n.targets?n.targets.calories:0);
  const logged=n.last14.filter(d=>d.calories>0).slice(-7);
  const avg=logged.length?Math.round(logged.reduce((a,d)=>a+d.calories,0)/logged.length):0;
  el.innerHTML=`
  <div class="row"><button class="btn ghost" id="food-prev">‹ Prev</button>
  <button class="btn ghost" id="food-today">Today</button>
  <button class="btn ghost" id="food-next">Next ›</button></div>
  ${n.targets?`<div class="card"><h3>${esc(n.person.name)} — ${esc(n.date)}</h3>
    <div class="big">${Math.max(0,n.targets.calories-n.totals.calories)} <small>kcal left of ${n.targets.calories}</small></div>
    ${bar('Calories',n.totals.calories,n.targets.calories,'')}
    ${bar('Protein',n.totals.protein,n.targets.protein,'g')}
    ${bar('Carbs',n.totals.carbs,n.targets.carbs,'g')}
    ${bar('Fat',n.totals.fat,n.targets.fat,'g')}
    <button class="btn ghost" id="food-targets-btn">Adjust macros</button></div>`
  :`<div class="card"><h3>Set ${esc(n.person.name)}'s targets</h3><p class="hint">Macro-first: enter grams, calories calculate (4/4/9). Nothing is pre-filled.</p>
    <button class="btn" id="food-targets-btn">Set targets</button></div>`}
  <div class="row"><button class="btn" id="food-add-btn">+ Add food</button>
  <button class="btn secondary" id="food-copy-btn">Copy previous day</button></div>
  ${meals.map(m=>{const items=n.entries.filter(f=>f.meal===m);
    return `<h3 style="margin-top:14px">${m} <small class="hint">${items.reduce((a,f)=>a+f.calories,0)} kcal</small>${items.length?` <button class="btn ghost" data-save-meal="${m}">Save as meal</button>`:''}</h3>`+
    (items.length?items.map(f=>`<div class="card" style="margin-bottom:6px"><strong>${esc(f.name)}</strong> ${f.brand?esc(f.brand):''}
      <span class="hint">${f.quantity&&f.quantity!==1?esc(f.quantity)+' '+esc(f.unit||'serving')+' · ':''}${f.calories} kcal · P${f.protein} C${f.carbs} F${f.fat}${f.source==='ai'?' · AI est.':''}</span>
      <button class="btn ghost" data-food-edit="${f.id}">Edit</button>
      <button class="btn ghost" data-food-del="${f.id}">Delete</button></div>`).join(''):'<p class="hint">Nothing logged yet.</p>');}).join('')}
  <div class="card" style="margin-top:14px"><h3>Saved meals</h3>
    ${n.savedMeals&&n.savedMeals.length?n.savedMeals.map(m=>`<div style="margin-bottom:8px"><strong>${esc(m.name)}</strong>
      <span class="hint">${m.totals.calories} kcal · P${Math.round(m.totals.protein)} C${Math.round(m.totals.carbs)} F${Math.round(m.totals.fat)} · ${m.items.length} item${m.items.length===1?'':'s'}${m.timesUsed?` · logged ${m.timesUsed}×`:''}</span><br>
      <span class="hint">${m.items.map((i,idx)=>esc(i.name)+' ('+(i.quantity||1)+' '+esc(i.unit||'serving')+') <button class="btn ghost" data-meal-item-del="${m.id}:${idx}" title="Remove item">×</button>').join(', ')||'No items yet — add some.'}</span><br>
      <button class="btn secondary" data-meal-add-item="${m.id}" data-meal-name="${esc(m.name)}">+ Add item (scan/search/manual)</button><br>
      ${['Breakfast','Lunch','Dinner','Snacks'].map(slot=>`<button class="btn secondary" data-log-meal="${m.id}" data-meal-slot="${slot}">Log ${slot}</button>`).join(' ')}
      <button class="btn ghost" data-meal-del="${m.id}">Delete</button></div>`).join('')
    :'<p class="hint">No saved meals yet. Log a meal once and tap "Save as meal", or start one below and add items by scanning. Saved meals are shared by the whole family.</p>'}
    <button class="btn secondary" id="new-saved-meal">+ New saved meal</button>
  </div>
  <div class="card" style="margin-top:14px"><h3>Last 14 days</h3>
    <div style="display:flex;align-items:flex-end;gap:3px;height:80px">${n.last14.map(d=>
      `<div title="${d.date}: ${d.calories} kcal" style="flex:1;background:${n.targets&&d.calories>n.targets.calories?'#dc2626':'#16a34a'};height:${Math.max(3,Math.round(d.calories/maxCal*100))}%"></div>`).join('')}</div>
    <p class="hint">Red = over target.${avg?` Avg ${avg} kcal · ${logged.length} logged day${logged.length===1?'':'s'} (last 7 logged).`:''}</p></div>
  <div class="card" style="margin-top:12px"><h3>Weight</h3>
    ${n.weights.length&&n.targets&&n.targets.startWeight&&n.targets.goalWeight&&n.targets.startWeight!==n.targets.goalWeight?`<p class="hint">${Math.max(0,Math.min(100,Math.round((n.targets.startWeight-n.weights[n.weights.length-1].weight)/(n.targets.startWeight-n.targets.goalWeight)*100)))}% of the way to goal</p>
    <div class="progress"><div class="progress-fill" style="width:${Math.max(0,Math.min(100,Math.round((n.targets.startWeight-n.weights[n.weights.length-1].weight)/(n.targets.startWeight-n.targets.goalWeight)*100)))}%;background:#16a34a"></div></div>`:''}
    ${n.weights.length>=2?`<svg viewBox="0 0 300 80" style="width:100%;height:80px">${(()=>{const ws=n.weights.map(w=>w.weight);const mn=Math.min(...ws,n.targets&&n.targets.goalWeight||1e9),mx=Math.max(...ws);const pts=n.weights.map((w,i)=>`${Math.round(i/(n.weights.length-1)*290+5)},${Math.round(75-(w.weight-mn)/Math.max(1,mx-mn)*65)}`).join(' ');return `<polyline fill="none" stroke="#2563eb" stroke-width="2" points="${pts}"/>`;})()}</svg>`:''}
    ${n.weights.length?`<p class="hint">Latest: <strong>${n.weights[n.weights.length-1].weight} lb</strong> (${esc(n.weights[n.weights.length-1].date)})${n.targets&&n.targets.goalWeight?` · goal ${n.targets.goalWeight} lb`:''}</p>`:'<p class="hint">No weigh-ins yet.</p>'}
    ${n.weights.slice().reverse().slice(0,10).map(w=>`<div class="hint">${esc(w.date)} — ${w.weight} lb <button class="btn ghost" data-weight-del="${w.id}">Delete</button></div>`).join('')}
    <label>Today's weight (lb) <input id="food-weight" type="number" step="0.1"></label>
    <button class="btn" id="food-weight-btn">Log weight</button></div>
  ${n.savedFoods.length?`<div class="card" style="margin-top:12px"><h3>Quick add — usual foods</h3>
    ${n.savedFoods.map(f=>`<span><button class="btn secondary" data-quick-add="${f.id}">${esc(f.name)} · ${f.calories} kcal</button><button class="btn ghost" data-saved-del="${f.id}" title="Remove from quick add">×</button></span>`).join(' ')}</div>`:''}`;
  const shiftDay=async(days)=>{const d=new Date(n.date+'T12:00:00');d.setDate(d.getDate()+days);
    $('#food-date').value=d.toISOString().slice(0,10);openFood();};
  $('#food-prev').addEventListener('click',()=>shiftDay(-1));
  $('#food-next').addEventListener('click',()=>shiftDay(1));
  $('#food-today').addEventListener('click',()=>{$('#food-date').value=new Date().toLocaleDateString('en-CA',{timeZone:'America/Chicago'});openFood();});
  $('#food-targets-btn').addEventListener('click',targetsSheet);
  $('#food-add-btn').addEventListener('click',addFoodSheet);
  $('#food-copy-btn').addEventListener('click',async()=>{try{
    await foodApi(`/api/nutrition/${n.person.id}/copy-previous`,'POST',{date:n.date});renderFood();toast('Copied.');}catch(e){toast(e.message);}});
  $('#food-weight-btn').addEventListener('click',async()=>{try{
    await foodApi(`/api/nutrition/${n.person.id}/weight`,'POST',{date:n.date,weight:Number($('#food-weight').value)});renderFood();toast('Weight logged.');}catch(e){toast(e.message);}});
  el.querySelectorAll('[data-food-del]').forEach(b=>b.addEventListener('click',async()=>{try{
    await foodApi(`/api/nutrition/${n.person.id}/food/${b.dataset.foodDel}`,'DELETE',{});renderFood();}catch(e){toast(e.message);}}));
  el.querySelectorAll('[data-save-meal]').forEach(b=>b.addEventListener('click',async()=>{
    const name=window.prompt('Name this meal (e.g. "Taco night", "Usual breakfast"):'); if(!name)return;
    try{ await foodApi(`/api/nutrition/${n.person.id}/saved-meals`,'POST',{name,fromDate:n.date,fromMeal:b.dataset.saveMeal,date:n.date});
      renderFood();toast('Meal saved — log it anytime from Saved meals.');}catch(e){toast(e.message);}}));
  el.querySelectorAll('[data-log-meal]').forEach(b=>b.addEventListener('click',()=>{
    const meal=(n.savedMeals||[]).find(m=>m.id===Number(b.dataset.logMeal));
    if(!meal)return;
    const slot=b.dataset.mealSlot;
    openSheet('Log '+meal.name+' — '+slot,`
      <p class="hint">How much of each this time? Amounts start at what you saved; change any of them (0 skips an item). Macros scale with the amount.</p>
      ${meal.items.map((i,idx)=>`<label>${esc(i.name)} <span class="hint">(${i.calories} kcal per ${i.quantity||1} ${esc(i.unit||'serving')})</span>
        <input type="number" step="any" min="0" data-log-qty="${idx}" value="${i.quantity||1}" style="width:90px"> ${esc(i.unit||'serving')}
        <span class="hint" data-log-scaled="${idx}"></span></label>`).join('')}
      <p class="hint" id="log-meal-total"></p>
      <button class="btn" id="sheet-save">Log to ${slot}</button>`);
    const upd=()=>{let tot=0;
      meal.items.forEach((i,idx)=>{
        const q=Number(document.querySelector(`[data-log-qty="${idx}"]`).value)||0;
        const s=q/(i.quantity||1); const cal=Math.round(i.calories*s); tot+=cal;
        document.querySelector(`[data-log-scaled="${idx}"]`).textContent=
          q>0?'= '+cal+' kcal · P'+Math.round(i.protein*s*10)/10+' C'+Math.round(i.carbs*s*10)/10+' F'+Math.round(i.fat*s*10)/10:'(skipped)';});
      $('#log-meal-total').textContent='Total: '+tot+' kcal';};
    document.querySelectorAll('[data-log-qty]').forEach(inp=>inp.addEventListener('input',upd));upd();
    $('#sheet-save').addEventListener('click',async()=>{try{
      const quantities=meal.items.map((i,idx)=>({index:idx,
        quantity:Number(document.querySelector(`[data-log-qty="${idx}"]`).value)||0}));
      const r=await foodApi(`/api/nutrition/${n.person.id}/log-meal`,'POST',
        {date:n.date,savedMealId:meal.id,meal:slot,quantities});
      closeSheet();renderFood();toast('Logged '+r.logged+' items to '+slot+'.');
    }catch(e){toast(e.message);}});
  }));
  el.querySelectorAll('[data-meal-del]').forEach(b=>b.addEventListener('click',async()=>{
    if(!window.confirm('Delete this saved meal for the whole family?'))return;
    try{ await foodApi(`/api/nutrition/${n.person.id}/saved-meals/${b.dataset.mealDel}`,'DELETE',{date:n.date});
      renderFood();toast('Saved meal deleted.');}catch(e){toast(e.message);}}));
  document.querySelectorAll('[data-meal-add-item]').forEach(b=>b.addEventListener('click',()=>
    addFoodSheet({savedMealId:Number(b.dataset.mealAddItem),savedMealName:b.dataset.mealName})));
  document.querySelectorAll('[data-meal-item-del]').forEach(b=>b.addEventListener('click',async()=>{
    const [mid,idx]=b.dataset.mealItemDel.split(':');
    try{ await foodApi(`/api/nutrition/${n.person.id}/saved-meals/${mid}/items/${idx}`,'DELETE',{date:n.date});
      renderFood(); }catch(e){toast(e.message);}}));
  const nsm=$('#new-saved-meal'); if(nsm)nsm.addEventListener('click',async()=>{
    const name=window.prompt('Name the saved meal (e.g. Bagel breakfast):'); if(!name)return;
    try{ const r=await foodApi(`/api/nutrition/${n.person.id}/saved-meals`,'POST',{name,date:n.date});
      renderFood();
      addFoodSheet({savedMealId:r.savedMeal.id,savedMealName:r.savedMeal.name});
    }catch(e){toast(e.message);}});

  el.querySelectorAll('[data-food-edit]').forEach(b=>b.addEventListener('click',()=>{
    const f=n.entries.find(x=>x.id===Number(b.dataset.foodEdit)); if(f)addFoodSheet(f);}));
  el.querySelectorAll('[data-weight-del]').forEach(b=>b.addEventListener('click',async()=>{try{
    await foodApi(`/api/nutrition/${n.person.id}/weight/${b.dataset.weightDel}`,'DELETE',{date:n.date});renderFood();toast('Weigh-in deleted.');}catch(e){toast(e.message);}}));
  el.querySelectorAll('[data-saved-del]').forEach(b=>b.addEventListener('click',async()=>{try{
    await foodApi(`/api/nutrition/${n.person.id}/saved-food/${b.dataset.savedDel}`,'DELETE',{date:n.date});renderFood();toast('Removed from quick add.');}catch(e){toast(e.message);}}));
  el.querySelectorAll('[data-quick-add]').forEach(b=>b.addEventListener('click',async()=>{try{
    await foodApi(`/api/nutrition/${n.person.id}/quick-add`,'POST',{date:n.date,savedFoodId:Number(b.dataset.quickAdd),meal:'Snacks'});renderFood();toast('Added.');}catch(e){toast(e.message);}}));
}
function targetsSheet(){
  const t=nutrition.targets||{protein:'',carbs:'',fat:'',startWeight:'',goalWeight:''};
  openSheet('Adjust macros — '+nutrition.person.name,`
    <label>Protein (g) <input id="t-protein" type="number" value="${t.protein}"></label>
    <label>Carbs (g) <input id="t-carbs" type="number" value="${t.carbs}"></label>
    <label>Fat (g) <input id="t-fat" type="number" value="${t.fat}"></label>
    <p class="hint" id="t-cal"></p>
    <div class="card"><h3>Estimate my target (TDEE)</h3>
    <label>Sex <select id="t-sex"><option value="male">Male</option><option value="female">Female</option></select></label>
    <label>Age <input id="t-age" type="number"></label>
    <label>Height feet <input id="t-hft" type="number"></label>
    <label>Height inches <input id="t-hin" type="number"></label>
    <label>Current weight (lb) <input id="t-cw" type="number" value="${t.startWeight||''}"></label>
    <label>Pace of loss (lb/week) <select id="t-pace"><option>0.5</option><option selected>1</option><option>1.5</option><option>2</option></select></label>
    <label>Activity <select id="t-act"><option value="1.2">Desk job</option><option value="1.375">Light, 1-3 days</option><option value="1.55" selected>Moderate, 3-5 days</option><option value="1.725">Hard, 6-7 days</option><option value="1.9">Physical job + training</option></select></label>
    <p class="hint" id="t-tdee"></p><button class="btn secondary" id="t-use">Use suggested target</button></div>
    <div class="row"><button class="btn ghost" data-preset="30,40,30">Balanced 30/40/30</button>
    <button class="btn ghost" data-preset="40,30,30">High protein 40/30/30</button>
    <button class="btn ghost" data-preset="35,25,40">Lower carb 35/25/40</button></div>
    <label>Start weight (lb) <input id="t-start" type="number" value="${t.startWeight||''}"></label>
    <label>Goal weight (lb) <input id="t-goal" type="number" value="${t.goalWeight||''}"></label>
    <button class="btn" id="sheet-save">Save targets</button>`);
  const upd=()=>{$('#t-cal').textContent='= '+(Number($('#t-protein').value||0)*4+Number($('#t-carbs').value||0)*4+Number($('#t-fat').value||0)*9)+' kcal/day';};
  ['t-protein','t-carbs','t-fat'].forEach(id=>$('#'+id).addEventListener('input',upd));upd();
  const applySplit=(cal,pp,cc,ff)=>{$('#t-protein').value=Math.round(cal*pp/100/4);
    $('#t-carbs').value=Math.round(cal*cc/100/4);$('#t-fat').value=Math.round(cal*ff/100/9);upd();};
  document.querySelectorAll('[data-preset]').forEach(b=>b.addEventListener('click',()=>{
    const cal=Number($('#t-protein').value||0)*4+Number($('#t-carbs').value||0)*4+Number($('#t-fat').value||0)*9||2000;
    const [pp,cc,ff]=b.dataset.preset.split(',').map(Number);applySplit(cal,pp,cc,ff);}));
  const tdee=()=>{const age=Number($('#t-age').value),ft=Number($('#t-hft').value),inch=Number($('#t-hin').value),lb=Number($('#t-cw').value);
    if(!age||!ft||!lb)return null;const kg=lb*0.453592,cm=(ft*12+inch)*2.54;
    const bmr=10*kg+6.25*cm-5*age+($('#t-sex').value==='male'?5:-161);
    const burn=Math.round(bmr*Number($('#t-act').value));
    const target=Math.max(1200,Math.round((burn-Number($('#t-pace').value)*500)/10)*10);
    $('#t-tdee').textContent=`Burn about ${burn} kcal/day · suggested target ${target} kcal/day`;
    return target;};
  ['t-sex','t-age','t-hft','t-hin','t-cw','t-pace','t-act'].forEach(id=>$('#'+id).addEventListener('input',tdee));
  $('#t-use').addEventListener('click',()=>{const target=tdee();if(!target){toast('Fill in age, height, and current weight first.');return;}
    if(!$('#t-start').value)$('#t-start').value=$('#t-cw').value;applySplit(target,30,40,30);});
  $('#sheet-save').addEventListener('click',async()=>{try{
    const cal=Number($('#t-protein').value||0)*4+Number($('#t-carbs').value||0)*4+Number($('#t-fat').value||0)*9;
    if(cal<800||cal>6000)throw new Error('Targets must total 800–6,000 kcal/day (currently '+cal+').');
    await foodApi(`/api/nutrition/${nutrition.person.id}/targets`,'POST',{date:nutrition.date,
      protein:Number($('#t-protein').value),carbs:Number($('#t-carbs').value),fat:Number($('#t-fat').value),
      startWeight:Number($('#t-start').value)||null,goalWeight:Number($('#t-goal').value)||null});
    closeSheet();renderFood();toast('Targets saved.');}catch(e){toast(e.message);}});
}
// Units of measure: nutrition is entered per a base amount+unit, then
// scaled by how much was eaten, converting within weight/volume groups.
const FF_UNITS=[
  {id:'serving',label:'serving',group:'count',factor:1},
  {id:'piece',label:'piece',group:'count',factor:1},
  {id:'g',label:'gram (g)',group:'weight',factor:1},
  {id:'oz',label:'ounce (oz)',group:'weight',factor:28.3495},
  {id:'lb',label:'pound (lb)',group:'weight',factor:453.592},
  {id:'kg',label:'kilogram (kg)',group:'weight',factor:1000},
  {id:'ml',label:'milliliter (ml)',group:'volume',factor:1},
  {id:'floz',label:'fluid ounce (fl oz)',group:'volume',factor:29.5735},
  {id:'cup',label:'cup',group:'volume',factor:236.588},
  {id:'tbsp',label:'tablespoon (tbsp)',group:'volume',factor:14.7868},
  {id:'tsp',label:'teaspoon (tsp)',group:'volume',factor:4.92892},
  {id:'l',label:'liter (L)',group:'volume',factor:1000}];
function ffUnit(id){return FF_UNITS.find(u=>u.id===id)||FF_UNITS[0];}
function ffScale(baseQty,baseUnit,eatenQty,eatenUnit){
  const b=ffUnit(baseUnit),e=ffUnit(eatenUnit);
  if(b.group!==e.group)return null;
  if(!(baseQty>0)||!(eatenQty>0))return null;
  return (eatenQty*e.factor)/(baseQty*b.factor);}
function ffUnitOptions(selected){return FF_UNITS.map(u=>
  `<option value="${u.id}"${u.id===selected?' selected':''}>${u.label}</option>`).join('');}
function addFoodSheet(prefill){
  const p=prefill||{};
  if(!p.meal){const h=new Date().getHours();p.meal=h<11?'Breakfast':h<15?'Lunch':h<21?'Dinner':'Snacks';}
  openSheet(p.savedMealId?('Add to saved meal — '+p.savedMealName):((p.id?'Edit food — ':'Add food — ')+nutrition.person.name),`
    <label>Meal <select id="f-meal">${['Breakfast','Lunch','Dinner','Snacks'].map(m=>`<option${p.meal===m?' selected':''}>${m}</option>`).join('')}</select></label>
    <div class="row"><button class="btn secondary" id="f-scan-btn">Scan barcode</button>
    <button class="btn secondary" id="f-search-btn">Search</button>
    <button class="btn secondary" id="f-describe-btn">Describe</button></div>
    <div id="f-scanner"></div>
    <div id="f-results"></div>
    <label>Name <input id="f-name" type="text" value="${esc(p.name||'')}"></label>
    <label>Brand <input id="f-brand" type="text" value="${esc(p.brand||'')}"></label>
    <label>Calories <input id="f-cal" type="number" value="${p.calories||''}"></label>
    <label>Protein (g) <input id="f-protein" type="number" step="0.1" value="${p.protein||''}"></label>
    <label>Carbs (g) <input id="f-carbs" type="number" step="0.1" value="${p.carbs||''}"></label>
    <label>Fat (g) <input id="f-fat" type="number" step="0.1" value="${p.fat||''}"></label>
    <div class="card"><h3>Unit of measure</h3>
    <p class="hint">Enter the nutrition above as it reads on the label — per ounce, per gram, per fluid ounce, per serving — then say how much you ate. The math (including oz ↔ g and fl oz ↔ cup conversions) is done for you.</p>
    <label>Nutrition above is per <input id="f-base-qty" type="number" step="any" value="1" style="width:80px">
      <select id="f-base-unit">${ffUnitOptions('serving')}</select></label>
    <label>Unit name (optional, e.g. bagel) <input id="f-unit-name" type="text" placeholder="bagel, slice, can…" value="${esc(p.unitName||'')}"></label>
    <label>I ate <input id="f-qty" type="number" step="any" value="${p.quantity||1}" style="width:80px">
      <select id="f-unit">${ffUnitOptions(FF_UNITS.some(u=>u.id===p.unit)?p.unit:'serving')}</select></label>
    <p class="hint" id="f-scaled"></p></div>
    <label><input id="f-save" type="checkbox" style="width:auto"> Save to quick add</label>
    ${nutrition.savedFoods.length?`<h3>Quick add</h3>${nutrition.savedFoods.map(f=>`<button class="btn secondary" data-sheet-quick="${f.id}">${esc(f.name)} · ${f.calories} kcal</button>`).join(' ')}`:''}
    <p class="hint">Manual entry always works. Search uses Open Food Facts (per 100 g). Describe uses AI only if a key is configured on the server; otherwise enter your estimate here — check the numbers either way.</p>
    <button class="btn" id="sheet-save">${p.savedMealId?'Add to saved meal':(p.id?'Save changes':'Add')}</button>`);


  const fillProduct=(x)=>{
    $('#f-name').value=x.name;$('#f-brand').value=x.brand||'';
    if(x.serving&&x.serving.calories>0){
      $('#f-cal').value=x.serving.calories;$('#f-protein').value=x.serving.protein;
      $('#f-carbs').value=x.serving.carbs;$('#f-fat').value=x.serving.fat;
      $('#f-base-qty').value=x.serving.quantity;$('#f-base-unit').value='piece';
      $('#f-unit-name').value=x.serving.unitName==='serving'?'':x.serving.unitName;
      $('#f-qty').value=x.serving.quantity;$('#f-unit').value='piece';
      toast('Filled per '+x.serving.label+' — set how much you ate (0.5 for half).');
    }else{
      $('#f-cal').value=x.calories;$('#f-protein').value=x.protein;
      $('#f-carbs').value=x.carbs;$('#f-fat').value=x.fat;
      $('#f-base-qty').value=100;$('#f-base-unit').value='g';
      $('#f-qty').value=100;$('#f-unit').value='g';
      toast('Filled per 100 g — set how much you ate, in grams or ounces.');
    }
    $('#f-cal').dispatchEvent(new Event('input'));};
  const lookupBarcode=async(code)=>{
    const r=await foodApi('/api/food-barcode?code='+encodeURIComponent(code));
    fillProduct(r.product);};
  $('#f-scan-btn').addEventListener('click',async()=>{
    const secure=window.isSecureContext;
    if(!secure||typeof Html5Qrcode==='undefined'||!navigator.mediaDevices){
      const code=window.prompt('Camera scanning needs an HTTPS page. Type or paste the barcode number instead:');
      if(code){try{await lookupBarcode(code.trim());}catch(e){toast(e.message);}}
      return;}
    const box=$('#f-scanner');
    box.innerHTML='<div id="f-scan-view" style="width:100%"></div>'+
      '<button class="btn secondary" id="f-scan-stop">Stop camera</button>'+
      '<button class="btn secondary" id="f-scan-type">Type number instead</button>';
    const scanner=new Html5Qrcode('f-scan-view');
    const stop=async()=>{try{await scanner.stop();}catch(e){} box.innerHTML='';};
    $('#f-scan-stop').addEventListener('click',stop);
    $('#f-scan-type').addEventListener('click',async()=>{await stop();
      const code=window.prompt('Barcode number:');
      if(code){try{await lookupBarcode(code.trim());}catch(e){toast(e.message);}}});
    try{
      await scanner.start({facingMode:'environment'},
        {fps:10,qrbox:{width:260,height:160},
         formatsToSupport:[Html5QrcodeSupportedFormats.EAN_13,
           Html5QrcodeSupportedFormats.EAN_8,Html5QrcodeSupportedFormats.UPC_A,
           Html5QrcodeSupportedFormats.UPC_E]},
        async(decoded)=>{await stop();
          try{await lookupBarcode(decoded);}catch(e){toast(e.message);}},
        ()=>{});
    }catch(e){box.innerHTML='';toast('Camera unavailable ('+e.message+'). Type the barcode number instead.');
      const code=window.prompt('Barcode number:');
      if(code){try{await lookupBarcode(code.trim());}catch(err){toast(err.message);}}}
  });
  $('#f-search-btn').addEventListener('click',async()=>{
    const q=window.prompt('Search Open Food Facts:'); if(!q)return;
    try{ const r=await foodApi('/api/food-search?q='+encodeURIComponent(q));
      $('#f-results').innerHTML='<p class="hint">'+esc(r.note)+'</p>'+r.results.map((x,i)=>
        `<button class="btn secondary" data-search-pick="${i}">${esc(x.name)} ${esc(x.brand)} · ${x.calories} kcal/100g</button>`).join(' ');
      $('#f-results').querySelectorAll('[data-search-pick]').forEach(b=>b.addEventListener('click',()=>{
        fillProduct(r.results[Number(b.dataset.searchPick)]);}));
    }catch(e){toast(e.message);}
  });
  const updScaled=()=>{const s=ffScale(Number($('#f-base-qty').value),$('#f-base-unit').value,
      Number($('#f-qty').value),$('#f-unit').value);
    $('#f-scaled').textContent=s===null
      ?'Units do not convert (weight vs volume vs serving) — pick matching kinds.'
      :'You ate: '+Math.round(Number($('#f-cal').value||0)*s)+' kcal · P'+
       Math.round(Number($('#f-protein').value||0)*s*10)/10+' C'+
       Math.round(Number($('#f-carbs').value||0)*s*10)/10+' F'+
       Math.round(Number($('#f-fat').value||0)*s*10)/10;};
  ['f-base-qty','f-base-unit','f-qty','f-unit','f-cal','f-protein','f-carbs','f-fat']
    .forEach(id=>$('#'+id).addEventListener('input',updScaled));updScaled();
  document.querySelectorAll('[data-sheet-quick]').forEach(b=>b.addEventListener('click',async()=>{try{
    await foodApi(`/api/nutrition/${nutrition.person.id}/quick-add`,'POST',{date:nutrition.date,savedFoodId:Number(b.dataset.sheetQuick),meal:$('#f-meal').value});
    closeSheet();renderFood();toast('Added.');}catch(e){toast(e.message);}}));
  $('#f-describe-btn').addEventListener('click',async()=>{
    const text=window.prompt('Describe the meal in plain words:'); if(!text)return;
    try{ const r=await foodApi('/api/describe-food','POST',{text});
      const items=r.items||[]; const x=items[0]; if(!x)throw new Error('No estimate returned.');
      $('#f-name').value=x.name||text;$('#f-cal').value=x.calories||'';
      $('#f-protein').value=x.protein||'';$('#f-carbs').value=x.carbs||'';$('#f-fat').value=x.fat||'';
      if(items.length>1){$('#f-results').innerHTML='<p class="hint">AI estimate — check the numbers. '+
        items.length+' items found:</p>'+items.map(i=>`<div class="hint">${esc(i.name)} · ${i.calories} kcal · P${i.protein} C${i.carbs} F${i.fat}</div>`).join('')+
        `<button class="btn" id="f-add-all">Add all ${items.length} items</button>`;
        $('#f-add-all').addEventListener('click',async()=>{try{
          for(const i of items)await foodApi(`/api/nutrition/${nutrition.person.id}/food`,'POST',
            {date:nutrition.date,meal:$('#f-meal').value,name:i.name,calories:i.calories,protein:i.protein,carbs:i.carbs,fat:i.fat,source:'ai'});
          closeSheet();renderFood();toast('Added '+items.length+' items.');}catch(e){toast(e.message);}});}
      toast(r.note||'AI estimate — check the numbers before saving.');
    }catch(e){toast(e.message); $('#f-name').value=text;}
  });
  $('#sheet-save').addEventListener('click',async()=>{try{
    const scale=p.id?1:ffScale(Number($('#f-base-qty').value),$('#f-base-unit').value,
      Number($('#f-qty').value),$('#f-unit').value);
    if(scale===null)throw new Error('Units do not convert — nutrition per and amount eaten must both be weight, both volume, or both servings.');
    const payload={date:nutrition.date,
      meal:$('#f-meal').value,name:$('#f-name').value,brand:$('#f-brand').value,
      calories:Math.round(Number($('#f-cal').value)*scale),protein:Math.round(Number($('#f-protein').value)*scale*10)/10,
      carbs:Math.round(Number($('#f-carbs').value)*scale*10)/10,fat:Math.round(Number($('#f-fat').value)*scale*10)/10,
      quantity:Number($('#f-qty').value)||1,unit:($('#f-unit-name').value.trim()||ffUnit($('#f-unit').value).label),
      saveFood:$('#f-save').checked,source:p.source||'manual'};
    if(p.savedMealId){await foodApi(`/api/nutrition/${nutrition.person.id}/saved-meals/${p.savedMealId}/items`,'POST',payload);
      closeSheet();renderFood();toast('Added to '+p.savedMealName+'.');}
    else if(p.id){await foodApi(`/api/nutrition/${nutrition.person.id}/food/${p.id}`,'PUT',payload);
      closeSheet();renderFood();toast('Food updated.');}
    else{await foodApi(`/api/nutrition/${nutrition.person.id}/food`,'POST',payload);
      closeSheet();renderFood();toast('Food logged.');}}catch(e){toast(e.message);}});
}

load().catch(() => toast('Could not reach the server. Is it running?'));
