// Family Fitness Rewards — standalone self-hosted server.
// Kids earn points with exercise; 1 point buys 1 minute of screen time.
// Data lives in data.json (created from seed.json on first start).
// No build step, no native dependencies: just `npm install && npm start`.

const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');
const SEED_FILE = path.join(__dirname, 'seed.json');
const TIMEZONE = 'America/Chicago';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------- data ----

function loadData() {
  if (fs.existsSync(DATA_FILE)) {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  }
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  fs.writeFileSync(DATA_FILE, JSON.stringify(seed, null, 2));
  return seed;
}

let data = loadData();

function save() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function nextEntryId() { return data.nextEntryId++; }
function nextKidId() { return data.nextKidId++; }
function nextRuleId() { return data.nextRuleId++; }

function addEntry(kidId, type, label, points, minutes, note) {
  data.entries.unshift({
    id: nextEntryId(),
    kidId,
    type, // earn | convert | spend | adjust | rollover
    label,
    points,
    minutes,
    note: note || '',
    at: new Date().toISOString(),
  });
  // Keep history bounded.
  if (data.entries.length > 500) data.entries.length = 500;
}

// ------------------------------------------------------- week / rollover ----
// Weeks start Sunday in America/Chicago. The week key is the ISO date of
// that Sunday, computed from the Chicago calendar date (day-of-week for a
// calendar date is timezone-independent, so UTC math on the Chicago y/m/d
// is safe).

function chicagoYMD(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

function currentWeekKey() {
  const { year, month, day } = chicagoYMD(new Date());
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay()); // back to Sunday
  return d.toISOString().slice(0, 10);
}

// Use-it-or-lose-it: when a new week starts and a cap is set, each kid
// keeps only that many points. Banked screen time is never capped.
// Runs at most once per week; setting a cap mid-week starts the clock
// from the current week (no immediate trim).
function maybeRollover() {
  const week = currentWeekKey();
  const cap = data.settings.rolloverCapPoints;
  if (data.settings.lastRolloverWeek === week) return;
  if (data.settings.lastRolloverWeek == null || cap == null) {
    // First run, or no cap: just record the week, trim nothing.
    data.settings.lastRolloverWeek = week;
    save();
    return;
  }
  for (const kid of data.kids) {
    if (kid.pointsBalance > cap) {
      const lost = kid.pointsBalance - cap;
      kid.pointsBalance = cap;
      addEntry(kid.id, 'rollover', 'Weekly rollover', -lost, 0,
        `New week started — kept ${cap} points, ${lost} expired.`);
    }
  }
  data.settings.lastRolloverWeek = week;
  save();
}

maybeRollover();
app.use('/api', (req, res, next) => { maybeRollover(); next(); });

// ------------------------------------------------------------- helpers ----

function requirePin(req, res) {
  if (req.body && req.body.pin === data.settings.parentPin) return true;
  res.status(403).json({ error: 'Wrong parent PIN — try again.' });
  return false;
}

function findKid(id) { return data.kids.find((k) => k.id === Number(id)); }
function findRule(id) { return data.rules.find((r) => r.id === Number(id)); }

function publicState() {
  return {
    kids: data.kids,
    rules: data.rules,
    settings: { rolloverCapPoints: data.settings.rolloverCapPoints },
    entries: data.entries,
    weekStart: currentWeekKey(),
  };
}

// ----------------------------------------------------------------- API ----

app.get('/api/state', (req, res) => res.json(publicState()));

// Kid action: log a workout. Points are pro-rata, rounded to nearest.
app.post('/api/log-points', (req, res) => {
  const kid = findKid(req.body.kidId);
  const rule = findRule(req.body.ruleId);
  const qty = Number(req.body.quantity);
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  if (!rule) return res.status(404).json({ error: 'Workout rule not found.' });
  if (!Number.isFinite(qty) || qty <= 0) {
    return res.status(400).json({ error: 'Enter a quantity greater than 0.' });
  }
  const points = Math.round((qty / rule.amount) * rule.points);
  if (points <= 0) {
    return res.status(400).json({ error: 'That is not enough to earn a point yet.' });
  }
  kid.pointsBalance += points;
  const unit = rule.basis === 'minutes' ? 'min' : 'x';
  addEntry(kid.id, 'earn', rule.name, points, 0, `${qty} ${unit} → +${points} pts`);
  save();
  res.json({ ok: true, points, state: publicState() });
});

// Kid action: convert points to banked screen minutes, 1 point = 1 minute.
app.post('/api/convert', (req, res) => {
  const kid = findKid(req.body.kidId);
  const minutes = Math.floor(Number(req.body.minutes));
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return res.status(400).json({ error: 'Enter minutes greater than 0.' });
  }
  if (minutes > kid.pointsBalance) {
    return res.status(400).json({ error: `Only ${kid.pointsBalance} points available.` });
  }
  kid.pointsBalance -= minutes;
  kid.balanceMinutes += minutes;
  addEntry(kid.id, 'convert', 'Bought screen time', -minutes, minutes,
    `${minutes} pts → ${minutes} min banked`);
  save();
  res.json({ ok: true, state: publicState() });
});

// Kid action: spend banked screen time by the minute.
app.post('/api/spend', (req, res) => {
  const kid = findKid(req.body.kidId);
  const minutes = Math.floor(Number(req.body.minutes));
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return res.status(400).json({ error: 'Enter minutes greater than 0.' });
  }
  if (minutes > kid.balanceMinutes) {
    return res.status(400).json({ error: `Only ${kid.balanceMinutes} banked minutes available.` });
  }
  kid.balanceMinutes -= minutes;
  addEntry(kid.id, 'spend', 'Screen time used', 0, -minutes, `${minutes} min watched`);
  save();
  res.json({ ok: true, state: publicState() });
});

// Parent action: manually adjust a kid's points balance.
app.post('/api/adjust-balance', (req, res) => {
  if (!requirePin(req, res)) return;
  const kid = findKid(req.body.kidId);
  const delta = Math.trunc(Number(req.body.deltaPoints));
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  if (!Number.isFinite(delta) || delta === 0) {
    return res.status(400).json({ error: 'Enter a non-zero point adjustment.' });
  }
  if (kid.pointsBalance + delta < 0) {
    return res.status(400).json({ error: 'That would take the balance below 0.' });
  }
  kid.pointsBalance += delta;
  addEntry(kid.id, 'adjust', 'Parent adjustment', delta, 0, req.body.note || '');
  save();
  res.json({ ok: true, state: publicState() });
});

// Parent actions: kids.
app.post('/api/kids', (req, res) => {
  if (!requirePin(req, res)) return;
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Enter a name.' });
  const kid = {
    id: nextKidId(),
    name,
    color: String(req.body.color || '#3b82f6'),
    pointsBalance: 0,
    balanceMinutes: 0,
  };
  data.kids.push(kid);
  save();
  res.json({ ok: true, state: publicState() });
});

app.put('/api/kids/:id', (req, res) => {
  if (!requirePin(req, res)) return;
  const kid = findKid(req.params.id);
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  if (req.body.name) kid.name = String(req.body.name).trim();
  if (req.body.color) kid.color = String(req.body.color);
  save();
  res.json({ ok: true, state: publicState() });
});

app.delete('/api/kids/:id', (req, res) => {
  if (!requirePin(req, res)) return;
  const kid = findKid(req.params.id);
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  data.kids = data.kids.filter((k) => k.id !== kid.id);
  data.entries = data.entries.filter((e) => e.kidId !== kid.id);
  save();
  res.json({ ok: true, state: publicState() });
});

// Parent actions: workout rules.
app.post('/api/rules', (req, res) => {
  if (!requirePin(req, res)) return;
  const name = String(req.body.name || '').trim();
  const basis = req.body.basis === 'minutes' ? 'minutes' : 'count';
  const amount = Number(req.body.amount);
  const points = Number(req.body.points);
  if (!name) return res.status(400).json({ error: 'Enter a workout name.' });
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(points) || points <= 0) {
    return res.status(400).json({ error: 'Amount and points must be greater than 0.' });
  }
  const rule = { id: nextRuleId(), name, basis, amount, points };
  data.rules.push(rule);
  save();
  res.json({ ok: true, state: publicState() });
});

app.put('/api/rules/:id', (req, res) => {
  if (!requirePin(req, res)) return;
  const rule = findRule(req.params.id);
  if (!rule) return res.status(404).json({ error: 'Rule not found.' });
  if (req.body.name) rule.name = String(req.body.name).trim();
  if (req.body.basis === 'minutes' || req.body.basis === 'count') rule.basis = req.body.basis;
  if (Number.isFinite(Number(req.body.amount)) && Number(req.body.amount) > 0) {
    rule.amount = Number(req.body.amount);
  }
  if (Number.isFinite(Number(req.body.points)) && Number(req.body.points) > 0) {
    rule.points = Number(req.body.points);
  }
  save();
  res.json({ ok: true, state: publicState() });
});

app.delete('/api/rules/:id', (req, res) => {
  if (!requirePin(req, res)) return;
  const rule = findRule(req.params.id);
  if (!rule) return res.status(404).json({ error: 'Rule not found.' });
  data.rules = data.rules.filter((r) => r.id !== rule.id);
  save();
  res.json({ ok: true, state: publicState() });
});

// Parent action: use-it-or-lose-it rollover cap. Blank/null = unlimited.
app.post('/api/settings/rollover', (req, res) => {
  if (!requirePin(req, res)) return;
  const raw = req.body.cap;
  let cap = null;
  if (raw !== null && raw !== undefined && raw !== '') {
    cap = Math.floor(Number(raw));
    if (!Number.isFinite(cap) || cap < 0) {
      return res.status(400).json({ error: 'Cap must be 0 or more, or blank for unlimited.' });
    }
  }
  data.settings.rolloverCapPoints = cap;
  // Start the clock from the current week: no immediate trim.
  data.settings.lastRolloverWeek = currentWeekKey();
  save();
  res.json({ ok: true, state: publicState() });
});

// Parent action: change the PIN. Requires the current PIN first.
app.post('/api/settings/pin', (req, res) => {
  if (req.body.currentPin !== data.settings.parentPin) {
    return res.status(403).json({ error: 'Wrong current PIN — try again.' });
  }
  const next = String(req.body.newPin || '').trim();
  if (next.length < 4) {
    return res.status(400).json({ error: 'New PIN must be at least 4 characters.' });
  }
  data.settings.parentPin = next;
  save();
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Family Fitness Rewards running at http://localhost:${PORT}`);
});
