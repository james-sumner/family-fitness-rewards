// Family Fitness Rewards + Calorie Tracker — standalone self-hosted server.
// Kids earn points with exercise and spend them in the Exchange.
// Everyone gets the same Food tab, no PIN gate; per-person goals and
// a shared weekly family goal sit on top. Eating goals for kids are
// positive/additive only — never calorie caps or weight.
// Data lives in data.json (created from seed.json on first start).
// No build step, no native dependencies: just `npm install && npm start`.

const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST;
const DATA_FILE = path.join(__dirname, 'data.json');
const SEED_FILE = path.join(__dirname, 'seed.json');
const TIMEZONE = 'America/Chicago';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------- data ----

function isLegacyScreenTimePurchase(entry) {
  return entry.type === 'convert' || (entry.type === 'purchase' && entry.minutes > 0);
}

function loadData() {
  let loaded;
  if (fs.existsSync(DATA_FILE)) {
    loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } else {
    loaded = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  }
  // Migrate older data files forward: fields added after first install.
  if (!loaded.settings) loaded.settings = {};
  if (!loaded.settings.bonusPoints) {
    loaded.settings.bonusPoints = { daily: 5, weekly: 15, monthly: 30 };
  }
  if (!loaded.settledPeriods) loaded.settledPeriods = {};
  // Weekly per-workout points caps: a rule's weeklyCap is null (= no cap).
  if (Array.isArray(loaded.rules)) {
    for (const rule of loaded.rules) {
      if (rule.weeklyCap === undefined) rule.weeklyCap = null;
    }
  }
  // Per-kid points multipliers: kids recorded before multipliers existed
  // default to 1×. Invalid values (0, negative, non-numeric) also reset.
  if (Array.isArray(loaded.kids)) {
    for (const kid of loaded.kids) {
      if (kid.pointsMultiplier === undefined
        || !Number.isFinite(kid.pointsMultiplier)
        || kid.pointsMultiplier <= 0) {
        kid.pointsMultiplier = 1;
      }
    }
  }
  // Earn entries recorded before ruleId was stored: match them to their
  // rule by name when exactly one rule has that name. Unmatched entries
  // keep no ruleId and simply don't count toward any cap.
  if (Array.isArray(loaded.entries)) {
    for (const e of loaded.entries) {
      if (e.type === 'earn' && e.ruleId == null) {
        const matches = (loaded.rules || []).filter((r) => r.name === e.label);
        if (matches.length === 1) e.ruleId = matches[0].id;
      }
    }
  }
  // Leaderboard basis: 'earn' entries now carry basePoints — the points
  // before the kid's multiplier — and the leaderboard, winner bonuses,
  // ties, and automatic weekly rewards all count base points, so a
  // multiplier boosts what a kid can spend but never their ranking.
  // Backfill entries logged before basePoints existed: multipliers only
  // shipped Dec 1, 2026, so entries before then were never multiplied
  // and keep their points as base. Entries since then are divided by
  // the kid's current multiplier. This estimates historical base points
  // and only affects period totals, never balances:
  // e.points and pointsBalance are untouched.
  const MULTIPLIER_LAUNCH = Date.parse('2026-12-01T06:00:00Z'); // Dec 1, 00:00 Chicago
  if (Array.isArray(loaded.entries)) {
    for (const e of loaded.entries) {
      if (e.type !== 'earn' || e.basePoints != null) continue;
      const at = Date.parse(e.at);
      if (!Number.isFinite(at) || at < MULTIPLIER_LAUNCH) {
        e.basePoints = e.points;
      } else {
        const kid = (loaded.kids || []).find((k) => k.id === e.kidId);
        const mult = kid && Number.isFinite(kid.pointsMultiplier) && kid.pointsMultiplier > 0
          ? kid.pointsMultiplier : 1;
        e.basePoints = Math.round(e.points / mult);
      }
    }
  }
  // Exchange items: the shop kids spend points in. Auto-reward grants
  // are recorded so each kid gets each automatic reward once per week.
  if (!Array.isArray(loaded.exchangeItems)) loaded.exchangeItems = [];
  if (!loaded.nextExchangeItemId) {
    loaded.nextExchangeItemId = (loaded.exchangeItems || [])
      .reduce((m, i) => Math.max(m, i.id || 0), 0) + 1;
  }
  if (!loaded.grantedRewards) loaded.grantedRewards = {};
  // One-time removal of banked screen minutes: every point ever spent
  // on screen time comes back as unspent points. Refund per kid =
  // points from old 'convert' entries (the points→minutes trade) plus
  // points from 'purchase' entries that banked minutes (minutes > 0).
  // Plain-thing purchases, rollovers, spends, bonuses, adjustments and
  // rewards are NOT refunded. Runs exactly once — the flag below is the
  // guard — and history entries themselves are never edited or deleted.
  if (!loaded.settings.screenTimePointsRestored) {
    if (!Number.isFinite(loaded.nextEntryId)) {
      loaded.nextEntryId = (loaded.entries || [])
        .reduce((m, e) => Math.max(m, e.id || 0), 0) + 1;
    }
    if (Array.isArray(loaded.entries) && Array.isArray(loaded.kids)) {
      for (const kid of loaded.kids) {
        let refund = 0;
        for (const e of loaded.entries) {
          if (e.kidId !== kid.id) continue;
          if (isLegacyScreenTimePurchase(e)) {
            refund += -(e.points || 0);
          }
        }
        // Drop the banked-minutes field from the kid record entirely.
        delete kid.balanceMinutes;
        if (refund > 0) {
          kid.pointsBalance = (kid.pointsBalance || 0) + refund;
          loaded.entries.unshift({
            id: loaded.nextEntryId++,
            kidId: kid.id,
            type: 'migration',
            label: 'Screen-time points restored',
            points: refund,
            minutes: 0,
            note: 'Banked screen minutes were removed — points spent on screen time were returned as unspent points.',
            at: new Date().toISOString(),
          });
        }
      }
    }
    // Strip the minutes field from any stored exchange items: items are
    // plain purchases now (name, cost, auto-reward threshold only).
    if (Array.isArray(loaded.exchangeItems)) {
      for (const item of loaded.exchangeItems) delete item.minutes;
    }
    loaded.settings.screenTimePointsRestored = true;
  }

  // ---- Combined app migration (Dec 31, 2026): additive only. ----
  // Existing kids/rules/entries/balances/settings are untouched.
  if (!Array.isArray(loaded.memberGoals)) loaded.memberGoals = [];
  if (!Array.isArray(loaded.goalCheckIns)) loaded.goalCheckIns = [];
  if (!loaded.goalAwards) loaded.goalAwards = {};
  if (!Array.isArray(loaded.foodEntries)) loaded.foodEntries = [];
  if (!Array.isArray(loaded.savedFoods)) loaded.savedFoods = [];
  if (!Array.isArray(loaded.savedMeals)) loaded.savedMeals = [];
  if (!Array.isArray(loaded.weightEntries)) loaded.weightEntries = [];
  for (const [key, arr] of [['nextGoalId',loaded.memberGoals],['nextCheckInId',loaded.goalCheckIns],
      ['nextFoodId',loaded.foodEntries],['nextSavedFoodId',loaded.savedFoods],['nextWeightId',loaded.weightEntries],['nextSavedMealId',loaded.savedMeals]]) {
    if (!loaded[key]) loaded[key] = arr.reduce((m,x)=>Math.max(m,x.id||0),0)+1;
  }
  if (!loaded.familyGoal) loaded.familyGoal = {
    title: 'Family active week', target: 1000, reward: 'Family movie night', active: true,
  };
  if (Array.isArray(loaded.kids)) {
    for (const kid of loaded.kids) {
      if (!kid.role) kid.role = kid.name === 'James' ? 'adult' : 'kid';
      if (kid.eatingOptIn === undefined) kid.eatingOptIn = kid.role === 'adult';
      if (kid.nutrition === undefined) kid.nutrition = null;
    }
    const james = loaded.kids.find((k)=>k.name==='James');
    if (james && !james.nutrition) james.nutrition = {
      protein: 210, carbs: 140, fat: 95, startWeight: 255, goalWeight: 230,
    };
    if (!loaded.kids.some((k)=>k.name==='Helen')) {
      if (!Number.isFinite(loaded.nextKidId)) loaded.nextKidId = loaded.kids.reduce((m,k)=>Math.max(m,k.id||0),0)+1;
      loaded.kids.push({ id: loaded.nextKidId++, name: 'Helen', color: '#db2777',
        pointsBalance: 0, pointsMultiplier: 1, role: 'adult', eatingOptIn: true, nutrition: null });
    }
  }
  fs.writeFileSync(DATA_FILE, JSON.stringify(loaded, null, 2));
  return loaded;
}

let data = loadData();

function save() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function nextEntryId() { return data.nextEntryId++; }
function nextKidId() { return data.nextKidId++; }
function nextRuleId() { return data.nextRuleId++; }
function nextExchangeItemId() { return data.nextExchangeItemId++; }

function addEntry(kidId, type, label, points, minutes, note, ruleId, basePoints) {
  const entry = {
    id: nextEntryId(),
    kidId,
    type, // earn | adjust | rollover | bonus | purchase | reward | migration
    // (older files may also hold 'convert' and 'spend' entries from
    // before banked screen minutes were removed; those are history only)
    label,
    points,
    minutes,
    note: note || '',
    at: new Date().toISOString(),
  };
  // Only workout-earned entries carry a ruleId; it is what the weekly
  // per-workout cap totals are computed from.
  if (ruleId != null) entry.ruleId = ruleId;
  // Base points (before the kid's multiplier) on workout entries: the
  // leaderboard counts these, not the multiplied points.
  if (basePoints != null) entry.basePoints = basePoints;
  data.entries.unshift(entry);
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
// keeps only that many points. Runs at most once per week; setting a
// cap mid-week starts the clock from the current week (no immediate trim).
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

// ------------------------------------------- leaderboard periods ----
// Every leaderboard period ends at 7:00 PM America/Chicago:
//   daily   — 7:00 PM → 7:00 PM the next day
//   weekly  — Friday 7:00 PM → next Friday 7:00 PM
//   monthly — 7:00 PM on the last day of the previous month → 7:00 PM on
//             the last day of the current month
// Boundaries are computed from the Chicago calendar, so DST changes never
// shift the 7 PM local time.

function tzOffsetMs(date) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const asUTC = Date.UTC(get('year'), get('month') - 1, get('day'),
    get('hour'), get('minute'), get('second'));
  return asUTC - date.getTime();
}

// Epoch ms for a Chicago-local date/time (month is 1-12).
// The offset is always subtracted from the original naive value; the
// second pass just re-evaluates the offset at the first estimate, in
// case a DST change falls between the two.
function chicagoToUtcMs(year, month, day, hour, minute) {
  const naive = Date.UTC(year, month - 1, day, hour, minute || 0);
  const once = naive - tzOffsetMs(new Date(naive));
  return naive - tzOffsetMs(new Date(once));
}

function chicagoParts(date) {
  const ymd = chicagoYMD(date);
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  });
  const parts = dtf.formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const d = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day));
  return { ...ymd, hour: get('hour'), minute: get('minute'), weekday: d.getUTCDay() };
}

const pad2 = (n) => String(n).padStart(2, '0');
const dateKey = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;

// Shift a UTC-midnight date by n days; returns {year, month, day}.
function shiftDate(year, month, day, n) {
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + n);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function periodContaining(type, nowMs) {
  const p = chicagoParts(new Date(nowMs));
  if (type === 'daily') {
    let s = { year: p.year, month: p.month, day: p.day };
    if (p.hour < 19) s = shiftDate(s.year, s.month, s.day, -1);
    const e = shiftDate(s.year, s.month, s.day, 1);
    return {
      type, key: `daily:${dateKey(s.year, s.month, s.day)}`,
      start: chicagoToUtcMs(s.year, s.month, s.day, 19, 0),
      end: chicagoToUtcMs(e.year, e.month, e.day, 19, 0),
    };
  }
  if (type === 'weekly') {
    let back = (p.weekday - 5 + 7) % 7; // days since Friday
    if (back === 0 && p.hour < 19) back = 7;
    const s = shiftDate(p.year, p.month, p.day, -back);
    const e = shiftDate(s.year, s.month, s.day, 7);
    return {
      type, key: `weekly:${dateKey(s.year, s.month, s.day)}`,
      start: chicagoToUtcMs(s.year, s.month, s.day, 19, 0),
      end: chicagoToUtcMs(e.year, e.month, e.day, 19, 0),
    };
  }
  // monthly
  let mYear = p.year, mMonth = p.month;
  let end = chicagoToUtcMs(mYear, mMonth, daysInMonth(mYear, mMonth), 19, 0);
  if (nowMs >= end) { // past this month's 7 PM close: next month's period
    mMonth += 1;
    if (mMonth === 13) { mMonth = 1; mYear += 1; }
    end = chicagoToUtcMs(mYear, mMonth, daysInMonth(mYear, mMonth), 19, 0);
  }
  const prev = shiftDate(mYear, mMonth, 1, -1); // last day of previous month
  return {
    type, key: `monthly:${mYear}-${pad2(mMonth)}`,
    start: chicagoToUtcMs(prev.year, prev.month, prev.day, 19, 0),
    end,
  };
}

// The most recently completed period of a type: the one whose end is the
// latest 7 PM boundary at or before `beforeMs`.
function lastCompletedPeriod(type, beforeMs) {
  if (type === 'daily') {
    const p = chicagoParts(new Date(beforeMs));
    let e = { year: p.year, month: p.month, day: p.day };
    if (p.hour < 19) e = shiftDate(e.year, e.month, e.day, -1);
    const s = shiftDate(e.year, e.month, e.day, -1);
    return {
      type, key: `daily:${dateKey(s.year, s.month, s.day)}`,
      start: chicagoToUtcMs(s.year, s.month, s.day, 19, 0),
      end: chicagoToUtcMs(e.year, e.month, e.day, 19, 0),
    };
  }
  if (type === 'weekly') {
    const p = chicagoParts(new Date(beforeMs));
    let back = (p.weekday - 5 + 7) % 7;
    if (back === 0 && p.hour < 19) back = 7;
    const e = shiftDate(p.year, p.month, p.day, -back);
    const s = shiftDate(e.year, e.month, e.day, -7);
    return {
      type, key: `weekly:${dateKey(s.year, s.month, s.day)}`,
      start: chicagoToUtcMs(s.year, s.month, s.day, 19, 0),
      end: chicagoToUtcMs(e.year, e.month, e.day, 19, 0),
    };
  }
  // monthly: the month whose last-day 7 PM is the latest one <= beforeMs
  const p = chicagoParts(new Date(beforeMs));
  let mYear = p.year, mMonth = p.month;
  if (beforeMs < chicagoToUtcMs(mYear, mMonth, daysInMonth(mYear, mMonth), 19, 0)) {
    mMonth -= 1;
    if (mMonth === 0) { mMonth = 12; mYear -= 1; }
  }
  const end = chicagoToUtcMs(mYear, mMonth, daysInMonth(mYear, mMonth), 19, 0);
  const prev = shiftDate(mYear, mMonth, 1, -1);
  return {
    type, key: `monthly:${mYear}-${pad2(mMonth)}`,
    start: chicagoToUtcMs(prev.year, prev.month, prev.day, 19, 0),
    end,
  };
}

const fmtWhen = new Intl.DateTimeFormat('en-US', {
  timeZone: TIMEZONE, month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit',
});
function periodLabel(period) {
  return `${fmtWhen.format(new Date(period.start))} → ${fmtWhen.format(new Date(period.end))}`;
}

// Points EARNED per kid in [start, end): logged workouts ('earn') plus
// parent adjustments ('adjust'), which add or subtract points in the
// period their timestamp falls in. Purchases, rewards, spending,
// rollovers and winner bonuses never count — a bonus for winning a past
// period must not inflate the current period's standings. Workouts count
// at their BASE points (before the kid's multiplier), so a multiplier
// boosts the balance but never the leaderboard. Parent adjustments are
// never multiplied, so they count at face value. This is also the basis
// for automatic weekly rewards and the weekly-earned progress display.
function earnedTotals(start, end) {
  const totals = new Map();
  for (const e of data.entries) {
    if (e.type !== 'earn' && e.type !== 'adjust') continue;
    const at = new Date(e.at).getTime();
    if (at >= start && at < end) {
      const pts = e.type === 'earn' ? (e.basePoints ?? e.points) : e.points;
      totals.set(e.kidId, (totals.get(e.kidId) || 0) + pts);
    }
  }
  return totals;
}

// Points one kid earned from one workout rule in [start, end).
// Only logged workouts count (type 'earn' entries that record the rule).
function earnedForRule(kidId, ruleId, start, end) {
  let total = 0;
  for (const e of data.entries) {
    if (e.type !== 'earn' || e.kidId !== kidId || e.ruleId !== ruleId) continue;
    const at = new Date(e.at).getTime();
    if (at >= start && at < end) total += e.points;
  }
  return total;
}

// Parse a weekly points cap from a request body: blank / null / missing
// means no cap; anything else must be a non-negative integer. Throws on
// invalid input (the caller turns it into a 400).
function parseWeeklyCap(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const cap = Number(raw);
  if (!Number.isFinite(cap) || cap < 0 || Math.floor(cap) !== cap) {
    throw new Error('Weekly cap must be a whole number, 0 or more, or blank for no cap.');
  }
  return cap;
}

function settlePeriod(period) {
  if (data.settledPeriods[period.key]) return;
  const totals = earnedTotals(period.start, period.end);
  const bonus = data.settings.bonusPoints[period.type];
  let max = 0;
  for (const v of totals.values()) if (v > max) max = v;
  const record = {
    type: period.type, key: period.key, bonus,
    start: period.start, end: period.end,
    status: 'none', winnerKidId: null, winnerPoints: 0, tiedKidIds: [],
  };
  if (max <= 0) {
    data.settledPeriods[period.key] = record; // nobody earned: no winner
    save();
    return;
  }
  const leaders = [...totals.entries()]
    .filter(([, v]) => v === max).map(([k]) => k);
  if (leaders.length > 1) {
    // Tie: never auto-award. It stays pending until a parent picks.
    record.status = 'tie';
    record.tiedKidIds = leaders;
    record.winnerPoints = max;
    data.settledPeriods[period.key] = record;
    save();
    return;
  }
  const kid = findKid(leaders[0]);
  kid.pointsBalance += bonus;
  addEntry(kid.id, 'bonus', `${period.type} winner bonus`, bonus, 0,
    `Won ${periodLabel(period)} with ${max} pts — +${bonus} bonus pts.`);
  record.status = 'awarded';
  record.winnerKidId = kid.id;
  record.winnerPoints = max;
  data.settledPeriods[period.key] = record;
  save();
}

// Settle every completed period that hasn't been settled yet, looking back
// far enough to catch periods that ended while the server was off. Each
// period is settled at most once — the record in data.json is the guard,
// so restarts can't double-award.
function maybeSettleBonuses() {
  const now = Date.now();
  for (const type of ['daily', 'weekly', 'monthly']) {
    const lookback = type === 'daily' ? 14 : type === 'weekly' ? 8 : 6;
    let period = lastCompletedPeriod(type, now);
    for (let i = 0; i < lookback && period; i++) {
      if (!data.settledPeriods[period.key]) settlePeriod(period);
      // The previous period is the one ending at this period's start.
      period = lastCompletedPeriod(type, period.start);
    }
  }
}

function leaderboardFor(type) {
  const now = Date.now();
  const current = periodContaining(type, now);
  const totals = earnedTotals(current.start, current.end);
  const standings = data.kids
    .map((k) => ({ kidId: k.id, name: k.name, points: totals.get(k.id) || 0 }))
    .sort((a, b) => b.points - a.points);
  const last = lastCompletedPeriod(type, now);
  const rec = data.settledPeriods[last.key];
  const lastTotals = earnedTotals(last.start, last.end);
  const lastEntry = {
    key: last.key,
    label: periodLabel(last),
    status: rec ? rec.status : 'pending',
    bonus: rec ? rec.bonus : data.settings.bonusPoints[type],
    winner: rec && rec.winnerKidId
      ? { kidId: rec.winnerKidId, name: (findKid(rec.winnerKidId) || {}).name || 'Unknown', points: rec.winnerPoints }
      : null,
    tied: rec && rec.tiedKidIds
      ? rec.tiedKidIds.map((id) => ({
          kidId: id, name: (findKid(id) || {}).name || 'Unknown',
          points: lastTotals.get(id) || 0,
        }))
      : [],
  };
  return {
    type,
    current: { key: current.key, label: periodLabel(current), standings },
    last: lastEntry,
  };
}

function pendingTies() {
  return Object.values(data.settledPeriods)
    .filter((r) => r.status === 'tie')
    .sort((a, b) => b.end - a.end)
    .map((r) => {
      const totals = earnedTotals(r.start, r.end);
      return {
        periodType: r.type, periodKey: r.key, label: periodLabel(r),
        bonus: r.bonus,
        tied: r.tiedKidIds.map((id) => ({
          kidId: id, name: (findKid(id) || {}).name || 'Unknown',
          points: totals.get(id) || 0,
        })),
      };
    });
}

// Automatic weekly rewards: at the close of each week (Friday 7 PM),
// every kid who earned at least an item's autoThreshold points that week
// gets the item free — no points spent. Granted exactly once per kid per
// item per week; the grant record in data.json is the guard, so restarts
// can't double-grant. Looks back 8 weeks to catch weeks that ended while
// the server was off. A kid who already bought the same item that week
// still gets the auto grant — they earned it.
function maybeGrantAutoRewards() {
  const now = Date.now();
  let changed = false;
  let period = lastCompletedPeriod('weekly', now);
  for (let i = 0; i < 8 && period; i++) {
    const totals = earnedTotals(period.start, period.end);
    for (const item of data.exchangeItems) {
      if (item.autoThreshold == null || period.end <= item.rewardConfiguredAt) continue;
      for (const kid of data.kids) {
        const earned = totals.get(kid.id) || 0;
        if (earned < item.autoThreshold) continue;
        const key = `${period.key}|${item.id}|${kid.id}`;
        if (data.grantedRewards[key]) continue;
        data.grantedRewards[key] = true;
        addEntry(kid.id, 'reward', `Weekly reward: ${item.name}`, 0, 0,
          `Earned ${earned} pts in ${periodLabel(period)} (needed ${item.autoThreshold}) — free, no points spent.`);
        changed = true;
      }
    }
    period = lastCompletedPeriod('weekly', period.start);
  }
  if (changed) save();
}

maybeRollover();
maybeSettleBonuses();
maybeGrantAutoRewards();
app.use('/api', (req, res, next) => { maybeRollover(); maybeSettleBonuses(); maybeGrantAutoRewards(); next(); });

// ------------------------------------------------------------- helpers ----

function requirePin(req, res) {
  if (req.body && req.body.pin === data.settings.parentPin) return true;
  res.status(403).json({ error: 'Wrong parent PIN — try again.' });
  return false;
}

function findKid(id) { return data.kids.find((k) => k.id === Number(id)); }
function findRule(id) { return data.rules.find((r) => r.id === Number(id)); }

function publicState() {
  // Points each kid has earned per capped rule in the current weekly
  // period (Friday 7 PM → Friday 7 PM) — what the Earn points sheet shows.
  // Only rules with a cap and kids who used some of it appear.
  const week = periodContaining('weekly', Date.now());
  const capUsage = {};
  for (const kid of data.kids) {
    const perRule = {};
    for (const rule of data.rules) {
      if (rule.weeklyCap == null) continue;
      const used = earnedForRule(kid.id, rule.id, week.start, week.end);
      if (used > 0) perRule[rule.id] = used;
    }
    if (Object.keys(perRule).length) capUsage[kid.id] = perRule;
  }
  // Points each kid earned in the current weekly period — what the
  // Exchange tab shows as progress toward automatic weekly rewards.
  const weeklyTotals = earnedTotals(week.start, week.end);
  const weeklyEarned = {};
  for (const [kidId, pts] of weeklyTotals) weeklyEarned[kidId] = pts;
  // Show awards from the week that just closed alongside this week's progress.
  const previousWeek = lastCompletedPeriod('weekly', Date.now());
  const autoRewards = {};
  for (const kid of data.kids) {
    const earned = weeklyTotals.get(kid.id) || 0;
    const list = [];
    for (const item of data.exchangeItems) {
      const previousGrantKey = `${previousWeek.key}|${item.id}|${kid.id}`;
      if (data.grantedRewards[previousGrantKey]) {
        list.push({ itemId: item.id, name: item.name, status: 'granted' });
      }
      if (item.autoThreshold != null && earned >= item.autoThreshold) {
        list.push({
          itemId: item.id, name: item.name, threshold: item.autoThreshold,
          earned, status: 'pending',
        });
      }
    }
    if (list.length) autoRewards[kid.id] = list;
  }
  return {
    kids: data.kids.map(({ nutrition, ...rest }) => ({ ...rest, hasNutrition: !!nutrition })),
    familyGoal: familyGoalState(week),
    memberGoals: memberGoalsState(week),
    rules: data.rules,
    exchangeItems: data.exchangeItems,
    weeklyEarned,
    autoRewards,
    settings: {
      rolloverCapPoints: data.settings.rolloverCapPoints,
      bonusPoints: data.settings.bonusPoints,
    },
    entries: data.entries,
    weekStart: currentWeekKey(),
    capUsage,
    leaderboard: {
      daily: leaderboardFor('daily'),
      weekly: leaderboardFor('weekly'),
      monthly: leaderboardFor('monthly'),
    },
    pendingTies: pendingTies(),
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
  // Per-kid points multiplier: younger kids earn more per workout (2×
  // turns a 5-point workout into 10). Applies only here — never to parent
  // adjustments, bonuses, or exchange purchases, and never to the
  // leaderboard: the entry also records basePoints (before the
  // multiplier), which is what the leaderboard counts.
  const mult = Number.isFinite(kid.pointsMultiplier) && kid.pointsMultiplier > 0
    ? kid.pointsMultiplier : 1;
  const rawBase = (qty / rule.amount) * rule.points;
  const basePoints = Math.round(rawBase);
  const points = Math.round(rawBase * mult);
  if (points <= 0) {
    return res.status(400).json({ error: 'That is not enough to earn a point yet.' });
  }
  // Weekly per-workout cap: the cap week is the same Friday 7 PM →
  // Friday 7 PM window as the weekly leaderboard period. Award partial
  // points up to the cap; reject when nothing is left of it.
  let awarded = points;
  let capped = false;
  if (rule.weeklyCap != null) {
    const week = periodContaining('weekly', Date.now());
    const used = earnedForRule(kid.id, rule.id, week.start, week.end);
    const remaining = rule.weeklyCap - used;
    if (remaining <= 0) {
      return res.status(400).json({
        error: `Weekly cap reached for ${rule.name} (${rule.weeklyCap} pts/week).`,
      });
    }
    if (points > remaining) {
      awarded = remaining;
      capped = true;
    }
  }
  kid.pointsBalance += awarded;
  // A capped award is truncated in multiplied points, so its base value
  // is the awarded amount divided back by the multiplier.
  const baseAwarded = capped ? Math.round(awarded / mult) : basePoints;
  const unit = rule.basis === 'minutes' ? 'min' : 'x';
  addEntry(kid.id, 'earn', rule.name, awarded, 0,
    `${qty} ${unit} → +${awarded} pts${mult !== 1 ? ` (${mult}× multiplier; ${baseAwarded} base pts)` : ''}${capped ? ' (weekly cap)' : ''}`, rule.id, baseAwarded);
  save();
  res.json({ ok: true, points: awarded, capped, state: publicState() });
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
    pointsMultiplier: 1,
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
  if (req.body.pointsMultiplier !== undefined) {
    const mult = Number(req.body.pointsMultiplier);
    if (!Number.isFinite(mult) || mult <= 0) {
      return res.status(400).json({ error: 'Points multiplier must be a number greater than 0.' });
    }
    kid.pointsMultiplier = mult;
  }
  if (req.body.role === 'adult' || req.body.role === 'kid') kid.role = req.body.role;
  if (req.body.eatingOptIn !== undefined) kid.eatingOptIn = !!req.body.eatingOptIn;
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
  let weeklyCap;
  try {
    weeklyCap = parseWeeklyCap(req.body.weeklyCap);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const rule = { id: nextRuleId(), name, basis, amount, points, weeklyCap };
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
  if ('weeklyCap' in req.body) {
    try {
      rule.weeklyCap = parseWeeklyCap(req.body.weeklyCap);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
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

// ------------------------------------------------------- exchange ----
// Exchange items: the shop kids spend points in. Items are plain
// purchases — a name and a point cost, fulfilled by the parent. If the
// family wants screen time, it is added as an item like anything else.
// autoThreshold blank/null = not an automatic reward; a number = the
// weekly earned-points minimum that grants this item free at the week's
// close (Friday 7 PM).
function parseOptionalWhole(raw, min, label) {
  if (raw === null || raw === undefined || raw === '') return null;
  const v = Number(raw);
  if (!Number.isFinite(v) || Math.floor(v) !== v || v < min) {
    throw new Error(`${label} must be a whole number, ${min} or more, or blank.`);
  }
  return v;
}

// Validate a full item body (POST and PUT both send every field).
// Throws on invalid input (the caller turns it into a 400).
function parseExchangeItemBody(body) {
  const name = String(body.name || '').trim();
  if (!name) throw new Error('Enter an item name.');
  const cost = Number(body.costPoints);
  if (!Number.isFinite(cost) || Math.floor(cost) !== cost || cost < 1) {
    throw new Error('Cost must be a whole number of points, 1 or more.');
  }
  return {
    name,
    costPoints: cost,
    autoThreshold: parseOptionalWhole(body.autoThreshold, 1, 'Automatic reward threshold'),
  };
}

function findExchangeItem(id) {
  return (data.exchangeItems || []).find((i) => i.id === Number(id));
}

// Parent actions: manage exchange items.
app.post('/api/exchange/items', (req, res) => {
  if (!requirePin(req, res)) return;
  let fields;
  try { fields = parseExchangeItemBody(req.body); } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const item = { id: nextExchangeItemId(), ...fields, rewardConfiguredAt: Date.now() };
  data.exchangeItems.push(item);
  save();
  res.json({ ok: true, state: publicState() });
});

app.put('/api/exchange/items/:id', (req, res) => {
  if (!requirePin(req, res)) return;
  const item = findExchangeItem(req.params.id);
  if (!item) return res.status(404).json({ error: 'Item not found.' });
  let fields;
  try { fields = parseExchangeItemBody(req.body); } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (item.autoThreshold !== fields.autoThreshold) item.rewardConfiguredAt = Date.now();
  Object.assign(item, fields);
  save();
  res.json({ ok: true, state: publicState() });
});

app.delete('/api/exchange/items/:id', (req, res) => {
  if (!requirePin(req, res)) return;
  const item = findExchangeItem(req.params.id);
  if (!item) return res.status(404).json({ error: 'Item not found.' });
  data.exchangeItems = data.exchangeItems.filter((i) => i.id !== item.id);
  // Past purchase/reward entries that name this item stay in history.
  save();
  res.json({ ok: true, state: publicState() });
});

// Kid action: buy an exchange item with points. No PIN — kids buy.
app.post('/api/exchange/buy', (req, res) => {
  const kid = findKid(req.body.kidId);
  const item = findExchangeItem(req.body.itemId);
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  if (!item) return res.status(404).json({ error: 'Item not found.' });
  if (kid.pointsBalance < item.costPoints) {
    return res.status(400).json({
      error: `Not enough points — ${item.name} costs ${item.costPoints} pts, ${kid.name} has ${kid.pointsBalance}.`,
    });
  }
  kid.pointsBalance -= item.costPoints;
  addEntry(kid.id, 'purchase', `Bought: ${item.name}`, -item.costPoints, 0,
    `${item.costPoints} pts`);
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

// Parent action: delete one activity entry. Reverses its effect on the
// kid's points balance. Refused if the points have already been used and
// reversing would take the balance below zero. (Older history entries
// may still carry a minutes value from before banked screen minutes
// were removed; minutes are never reversed — only points.)
app.delete('/api/entries/:id', (req, res) => {
  if (!requirePin(req, res)) return;
  const entry = data.entries.find((e) => e.id === Number(req.params.id));
  if (!entry) return res.status(404).json({ error: 'Activity not found.' });
  if (entry.type === 'migration' || isLegacyScreenTimePurchase(entry)) {
    return res.status(400).json({ error: 'Screen-time refund history cannot be deleted.' });
  }
  const kid = findKid(entry.kidId);
  if (!kid) return res.status(404).json({ error: 'Kid not found.' });
  if (kid.pointsBalance - entry.points < 0) {
    return res.status(400).json({
      error: 'That activity can’t be deleted — its points have already been used.',
    });
  }
  kid.pointsBalance -= entry.points;
  data.entries = data.entries.filter((e) => e.id !== entry.id);
  save();
  res.json({ ok: true, state: publicState() });
});

// Parent action: winner bonus amounts per period type (points).
app.post('/api/settings/bonuses', (req, res) => {
  if (!requirePin(req, res)) return;
  const next = {};
  for (const type of ['daily', 'weekly', 'monthly']) {
    const v = Math.floor(Number(req.body[type]));
    if (!Number.isFinite(v) || v < 0) {
      return res.status(400).json({ error: 'Bonus amounts must be 0 or more.' });
    }
    next[type] = v;
  }
  data.settings.bonusPoints = next;
  save();
  res.json({ ok: true, state: publicState() });
});

// Parent action: pick the winner for a pending tie. Awards that period's
// bonus to the chosen kid and records it; the other tied kids get nothing.
app.post('/api/ties/resolve', (req, res) => {
  if (!requirePin(req, res)) return;
  const record = data.settledPeriods[req.body.periodKey];
  if (!record || record.status !== 'tie') {
    return res.status(404).json({ error: 'That tie is no longer pending.' });
  }
  const kid = findKid(req.body.kidId);
  if (!kid || !record.tiedKidIds.includes(kid.id)) {
    return res.status(400).json({ error: 'Pick one of the tied kids.' });
  }
  kid.pointsBalance += record.bonus;
  addEntry(kid.id, 'bonus', `${record.type} winner bonus`, record.bonus, 0,
    `Tie-breaker pick for ${periodLabel(record)} — +${record.bonus} bonus pts.`);
  record.status = 'awarded';
  record.winnerKidId = kid.id;
  record.resolvedByParent = true;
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


// ------------------------------------------------- combined app ----
// Family goal contributions this week (Fri 7pm -> Fri 7pm Chicago):
// workout = active minutes (minutes-basis) or 10 per rep-based session,
// eating/habit goal check-in = 10, food-log day = 10 (max 1/day/person).
// Points themselves never reward calories eaten or body weight.
function familyGoalState(week) {
  const perPerson = {};
  const add = (id, n) => { perPerson[id] = (perPerson[id] || 0) + n; };
  for (const e of data.entries) {
    if (e.type !== 'earn') continue;
    const at = Date.parse(e.at); if (!(at >= week.start && at < week.end)) continue;
    const rule = findRule(e.ruleId);
    const m = /(\d+(?:\.\d+)?) min/.exec(e.note || '');
    add(e.kidId, rule && rule.basis === 'minutes' && m ? Number(m[1]) : 10);
  }
  for (const c of data.goalCheckIns) {
    const at = Date.parse(c.at); if (at >= week.start && at < week.end) add(c.kidId, 10);
  }
  const foodDays = new Set();
  for (const f of data.foodEntries) {
    const at = Date.parse(f.at); if (!(at >= week.start && at < week.end)) continue;
    const key = f.kidId + '|' + f.date;
    if (!foodDays.has(key)) { foodDays.add(key); add(f.kidId, 10); }
  }
  const progress = Object.values(perPerson).reduce((a,b)=>a+b,0);
  return { ...data.familyGoal, progress, perPerson,
    weekLabel: periodLabel(week), reached: progress >= data.familyGoal.target };
}
function memberGoalsState(week) {
  return data.memberGoals.filter(g=>g.active).map(g => {
    const count = data.goalCheckIns.filter(c=>c.goalId===g.id &&
      Date.parse(c.at) >= week.start && Date.parse(c.at) < week.end).length;
    return { ...g, checkInsThisWeek: count, done: count >= g.targetPerWeek };
  });
}
app.post('/api/family-goal', (req,res)=>{
  if (!requirePin(req,res)) return;
  const target = Number(req.body.target);
  if (!String(req.body.title||'').trim() || !Number.isFinite(target) || target<=0)
    return res.status(400).json({error:'Enter a title and a target greater than 0.'});
  data.familyGoal = { title:String(req.body.title).trim(), target,
    reward:String(req.body.reward||'').trim(), active:req.body.active!==false };
  save(); res.json({ok:true,state:publicState()});
});
const GOAL_KINDS=['activity','eating','habit'];
app.post('/api/member-goals',(req,res)=>{
  if(!requirePin(req,res))return;
  const kid=findKid(req.body.kidId); const title=String(req.body.title||'').trim();
  const kind=GOAL_KINDS.includes(req.body.kind)?req.body.kind:'habit';
  const targetPerWeek=Math.trunc(Number(req.body.targetPerWeek));
  const pointsReward=Math.max(0,Math.trunc(Number(req.body.pointsReward)||0));
  if(!kid)return res.status(404).json({error:'Person not found.'});
  if(!title||!(targetPerWeek>0))return res.status(400).json({error:'Enter a goal and times-per-week greater than 0.'});
  if(kind==='eating' && kid.role!=='adult' && !kid.eatingOptIn)
    return res.status(400).json({error:kid.name+' has not opted in to eating goals. Turn on eating opt-in in Edit first.'});
  data.memberGoals.push({id:data.nextGoalId++,kidId:kid.id,title,kind,targetPerWeek,pointsReward,active:true,createdAt:new Date().toISOString()});
  save();res.json({ok:true,state:publicState()});
});
app.delete('/api/member-goals/:id',(req,res)=>{
  if(!requirePin(req,res))return;
  const g=data.memberGoals.find(x=>x.id===Number(req.params.id));
  if(!g)return res.status(404).json({error:'Goal not found.'});
  g.active=false;save();res.json({ok:true,state:publicState()});
});
app.post('/api/goal-checkins',(req,res)=>{
  const g=data.memberGoals.find(x=>x.id===Number(req.body.goalId)&&x.active);
  if(!g)return res.status(404).json({error:'Goal not found.'});
  const kid=findKid(g.kidId);
  data.goalCheckIns.push({id:data.nextCheckInId++,goalId:g.id,kidId:g.kidId,
    date:dateKey(...Object.values(chicagoYMD(new Date()))),at:new Date().toISOString()});
  const week=periodContaining('weekly',Date.now());
  const count=data.goalCheckIns.filter(c=>c.goalId===g.id&&Date.parse(c.at)>=week.start&&Date.parse(c.at)<week.end).length;
  let awarded=0; const key=g.id+'|'+week.key;
  if(count>=g.targetPerWeek && g.pointsReward>0 && !data.goalAwards[key]){
    data.goalAwards[key]=true; awarded=g.pointsReward; kid.pointsBalance+=awarded;
    addEntry(kid.id,'goal','Goal reached: '+g.title,awarded,0,`${count}/${g.targetPerWeek} this week`);
  }
  save();res.json({ok:true,awarded,count,state:publicState()});
});
// Food tracking: same for everyone, no PIN gate (James, Dec 31, 2026).
function personOr404(req,res){
  const kid=findKid(req.params.id);
  if(!kid){res.status(404).json({error:'Person not found.'});return null;}
  
  return kid;
}
const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'');
function nutritionState(kid,date){
  const entries=data.foodEntries.filter(f=>f.kidId===kid.id&&f.date===date);
  const totals=entries.reduce((t,f)=>({calories:t.calories+f.calories,protein:t.protein+f.protein,carbs:t.carbs+f.carbs,fat:t.fat+f.fat}),{calories:0,protein:0,carbs:0,fat:0});
  const n=kid.nutrition;
  const targets=n?{...n,calories:n.protein*4+n.carbs*4+n.fat*9}:null;
  const last14=[]; const [y,m,d]=date.split('-').map(Number);
  for(let i=13;i>=0;i--){const s=shiftDate(y,m,d,-i);const key=dateKey(s.year,s.month,s.day);
    last14.push({date:key,calories:data.foodEntries.filter(f=>f.kidId===kid.id&&f.date===key).reduce((a,f)=>a+f.calories,0)});}
  return {person:{id:kid.id,name:kid.name},date,targets,entries,totals,last14,
    weights:data.weightEntries.filter(w=>w.kidId===kid.id).sort((a,b)=>a.date<b.date?-1:1),
    savedFoods:data.savedFoods.filter(f=>f.kidId===kid.id).sort((a,b)=>b.timesUsed-a.timesUsed).slice(0,20),
    savedMeals:data.savedMeals.slice().sort((a,b)=>b.timesUsed-a.timesUsed),
    describeAvailable:!!(process.env.AI_API_KEY||process.env.OPENAI_API_KEY)};
}
app.get('/api/nutrition/:id',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const date=validDate(req.query.date)?req.query.date:dateKey(...Object.values(chicagoYMD(new Date())));
  res.json(nutritionState(kid,date));
});
app.post('/api/nutrition/:id/targets',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const protein=Number(req.body.protein),carbs=Number(req.body.carbs),fat=Number(req.body.fat);
  const cal=protein*4+carbs*4+fat*9;
  if(![protein,carbs,fat].every(v=>Number.isFinite(v)&&v>=0)||cal<800||cal>6000)
    return res.status(400).json({error:'Macros must total 800-6,000 kcal (protein/carbs 4 kcal/g, fat 9).'});
  kid.nutrition={protein,carbs,fat,startWeight:Number(req.body.startWeight)||null,goalWeight:Number(req.body.goalWeight)||null};
  save();res.json({ok:true,nutrition:nutritionState(kid,req.body.date||dateKey(...Object.values(chicagoYMD(new Date()))))});
});
function parseFood(body){
  const name=String(body.name||'').trim(); if(!name)throw new Error('Enter a food name.');
  const meal=['Breakfast','Lunch','Dinner','Snacks'].includes(body.meal)?body.meal:'Snacks';
  const num=(v,label)=>{const n=Number(v);if(!Number.isFinite(n)||n<0)throw new Error(label+' must be 0 or more.');return n;};
  return {name,brand:String(body.brand||''),meal,calories:num(body.calories,'Calories'),
    protein:num(body.protein,'Protein'),carbs:num(body.carbs,'Carbs'),fat:num(body.fat,'Fat'),
    quantity:Number(body.quantity)||1,unit:String(body.unit||'serving'),
    source:['manual','search','ai','saved'].includes(body.source)?body.source:'manual'};
}
app.post('/api/nutrition/:id/food',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  if(!validDate(req.body.date))return res.status(400).json({error:'Pick a date.'});
  let f;try{f=parseFood(req.body);}catch(e){return res.status(400).json({error:e.message});}
  data.foodEntries.push({id:data.nextFoodId++,kidId:kid.id,date:req.body.date,...f,at:new Date().toISOString()});
  if(req.body.saveFood||f.source==='search'){
    const ex=data.savedFoods.find(x=>x.kidId===kid.id&&x.name.toLowerCase()===f.name.toLowerCase());
    if(ex){ex.timesUsed++;ex.lastUsedAt=new Date().toISOString();}
    else data.savedFoods.push({id:data.nextSavedFoodId++,kidId:kid.id,name:f.name,brand:f.brand,calories:f.calories,protein:f.protein,carbs:f.carbs,fat:f.fat,unit:f.unit,timesUsed:1,lastUsedAt:new Date().toISOString()});
  }
  save();res.json({ok:true,nutrition:nutritionState(kid,req.body.date)});
});
app.put('/api/nutrition/:id/food/:foodId',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const entry=data.foodEntries.find(f=>f.id===Number(req.params.foodId)&&f.kidId===kid.id);
  if(!entry)return res.status(404).json({error:'Entry not found.'});
  try{Object.assign(entry,parseFood(req.body));}catch(e){return res.status(400).json({error:e.message});}
  save();res.json({ok:true,nutrition:nutritionState(kid,entry.date)});
});
app.delete('/api/nutrition/:id/food/:foodId',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const entry=data.foodEntries.find(f=>f.id===Number(req.params.foodId)&&f.kidId===kid.id);
  if(!entry)return res.status(404).json({error:'Entry not found.'});
  data.foodEntries=data.foodEntries.filter(f=>f.id!==entry.id);save();
  res.json({ok:true,nutrition:nutritionState(kid,entry.date)});
});
app.post('/api/nutrition/:id/copy-previous',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  if(!validDate(req.body.date))return res.status(400).json({error:'Pick a date.'});
  const [y,m,d]=req.body.date.split('-').map(Number);const prev=shiftDate(y,m,d,-1);
  const prevKey=dateKey(prev.year,prev.month,prev.day);
  const src=data.foodEntries.filter(f=>f.kidId===kid.id&&f.date===prevKey);
  if(!src.length)return res.status(400).json({error:'Nothing logged yesterday to copy.'});
  for(const f of src)data.foodEntries.push({...f,id:data.nextFoodId++,date:req.body.date,at:new Date().toISOString()});
  save();res.json({ok:true,copied:src.length,nutrition:nutritionState(kid,req.body.date)});
});
app.post('/api/nutrition/:id/quick-add',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const sf=data.savedFoods.find(f=>f.id===Number(req.body.savedFoodId)&&f.kidId===kid.id);
  if(!sf||!validDate(req.body.date))return res.status(400).json({error:'Saved food or date missing.'});
  sf.timesUsed++;sf.lastUsedAt=new Date().toISOString();
  data.foodEntries.push({id:data.nextFoodId++,kidId:kid.id,date:req.body.date,name:sf.name,brand:sf.brand,
    meal:['Breakfast','Lunch','Dinner','Snacks'].includes(req.body.meal)?req.body.meal:'Snacks',
    calories:sf.calories,protein:sf.protein,carbs:sf.carbs,fat:sf.fat,quantity:1,unit:sf.unit,source:'saved',at:new Date().toISOString()});
  save();res.json({ok:true,nutrition:nutritionState(kid,req.body.date)});
});
app.post('/api/nutrition/:id/weight',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const weight=Number(req.body.weight);
  if(!validDate(req.body.date)||!Number.isFinite(weight)||weight<=0)return res.status(400).json({error:'Enter a date and weight.'});
  const ex=data.weightEntries.find(w=>w.kidId===kid.id&&w.date===req.body.date);
  if(ex)ex.weight=weight; else data.weightEntries.push({id:data.nextWeightId++,kidId:kid.id,date:req.body.date,weight});
  save();res.json({ok:true,nutrition:nutritionState(kid,req.body.date)});
});
app.delete('/api/nutrition/:id/saved-food/:savedId',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const sf=data.savedFoods.find(f=>f.id===Number(req.params.savedId)&&f.kidId===kid.id);
  if(!sf)return res.status(404).json({error:'Saved food not found.'});
  data.savedFoods=data.savedFoods.filter(f=>f.id!==sf.id);save();
  res.json({ok:true,nutrition:nutritionState(kid,req.body.date||dateKey(...Object.values(chicagoYMD(new Date()))))});
});
app.delete('/api/nutrition/:id/weight/:weightId',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const w=data.weightEntries.find(x=>x.id===Number(req.params.weightId)&&x.kidId===kid.id);
  if(!w)return res.status(404).json({error:'Weigh-in not found.'});
  data.weightEntries=data.weightEntries.filter(x=>x.id!==w.id);save();
  res.json({ok:true,nutrition:nutritionState(kid,req.body.date||w.date)});
});
// Saved meals: shared family meal templates (James, Dec 31, 2026).
// Save a logged meal once, log the whole thing in one tap after that.
app.post('/api/nutrition/:id/saved-meals',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const name=String(req.body.name||'').trim();
  if(!name)return res.status(400).json({error:'Name the meal.'});
  let items=[];
  if(Array.isArray(req.body.items)&&req.body.items.length){
    try{items=req.body.items.map(i=>{const f=parseFood(i);return{name:f.name,brand:f.brand,calories:f.calories,protein:f.protein,carbs:f.carbs,fat:f.fat,quantity:f.quantity,unit:f.unit};});}
    catch(e){return res.status(400).json({error:e.message});}
  }else if(validDate(req.body.fromDate)&&req.body.fromMeal){
    items=data.foodEntries.filter(f=>f.kidId===kid.id&&f.date===req.body.fromDate&&f.meal===req.body.fromMeal)
      .map(f=>({name:f.name,brand:f.brand,calories:f.calories,protein:f.protein,carbs:f.carbs,fat:f.fat,quantity:f.quantity,unit:f.unit}));
    if(!items.length)return res.status(400).json({error:'Nothing logged in that meal to save.'});
  } // else: empty meal, items added one by one
  const totals=items.reduce((a,i)=>({calories:a.calories+i.calories,protein:a.protein+i.protein,carbs:a.carbs+i.carbs,fat:a.fat+i.fat}),{calories:0,protein:0,carbs:0,fat:0});
  const meal={id:data.nextSavedMealId++,name,items,totals,timesUsed:0,createdBy:kid.name,createdAt:new Date().toISOString(),lastUsedAt:null};
  data.savedMeals.push(meal);save();
  res.json({ok:true,savedMeal:meal,nutrition:nutritionState(kid,req.body.date||req.body.fromDate||dateKey(...Object.values(chicagoYMD(new Date()))))});
});
app.post('/api/nutrition/:id/saved-meals/:mealId/items',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const meal=data.savedMeals.find(m=>m.id===Number(req.params.mealId));
  if(!meal)return res.status(404).json({error:'Saved meal not found.'});
  let f; try{f=parseFood(req.body);}catch(e){return res.status(400).json({error:e.message});}
  meal.items.push({name:f.name,brand:f.brand,calories:f.calories,protein:f.protein,
    carbs:f.carbs,fat:f.fat,quantity:f.quantity,unit:f.unit});
  meal.totals=meal.items.reduce((a,i)=>({calories:a.calories+i.calories,
    protein:a.protein+i.protein,carbs:a.carbs+i.carbs,fat:a.fat+i.fat}),
    {calories:0,protein:0,carbs:0,fat:0});
  save();
  res.json({ok:true,savedMeal:meal,
    nutrition:nutritionState(kid,req.body.date||dateKey(...Object.values(chicagoYMD(new Date()))))});
});
app.delete('/api/nutrition/:id/saved-meals/:mealId/items/:index',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const meal=data.savedMeals.find(m=>m.id===Number(req.params.mealId));
  if(!meal)return res.status(404).json({error:'Saved meal not found.'});
  const idx=Number(req.params.index);
  if(!(idx>=0&&idx<meal.items.length))return res.status(404).json({error:'Item not found.'});
  meal.items.splice(idx,1);
  meal.totals=meal.items.reduce((a,i)=>({calories:a.calories+i.calories,
    protein:a.protein+i.protein,carbs:a.carbs+i.carbs,fat:a.fat+i.fat}),
    {calories:0,protein:0,carbs:0,fat:0});
  save();
  res.json({ok:true,savedMeal:meal,
    nutrition:nutritionState(kid,req.body.date||dateKey(...Object.values(chicagoYMD(new Date()))))});
});
app.post('/api/nutrition/:id/log-meal',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const meal=data.savedMeals.find(m=>m.id===Number(req.body.savedMealId));
  if(!meal||!validDate(req.body.date))return res.status(400).json({error:'Saved meal or date missing.'});
  const slot=['Breakfast','Lunch','Dinner','Snacks'].includes(req.body.meal)?req.body.meal:'Dinner';
  // Optional per-item amounts for this logging: [{index,quantity}].
  // Macros scale in proportion to the saved amount; quantity 0 skips.
  const overrides={};
  if(Array.isArray(req.body.quantities))for(const q of req.body.quantities)
    if(Number.isFinite(Number(q.quantity)))overrides[Number(q.index)]=Number(q.quantity);
  let logged=0;
  meal.items.forEach((i,idx)=>{
    const baseQty=i.quantity||1;
    const qty=idx in overrides?overrides[idx]:baseQty;
    if(!(qty>0))return;
    const s=qty/baseQty;
    data.foodEntries.push({id:data.nextFoodId++,kidId:kid.id,date:req.body.date,
      meal:slot,name:i.name,brand:i.brand||'',
      calories:Math.round(i.calories*s),protein:Math.round(i.protein*s*10)/10,
      carbs:Math.round(i.carbs*s*10)/10,fat:Math.round(i.fat*s*10)/10,
      quantity:qty,unit:i.unit||'serving',source:'saved-meal',at:new Date().toISOString()});
    logged++;});
  if(!logged)return res.status(400).json({error:'Every amount was zero — nothing to log.'});
  meal.timesUsed++;meal.lastUsedAt=new Date().toISOString();save();
  res.json({ok:true,logged,nutrition:nutritionState(kid,req.body.date)});
});
app.delete('/api/nutrition/:id/saved-meals/:mealId',(req,res)=>{
  const kid=personOr404(req,res); if(!kid)return;
  const meal=data.savedMeals.find(m=>m.id===Number(req.params.mealId));
  if(!meal)return res.status(404).json({error:'Saved meal not found.'});
  data.savedMeals=data.savedMeals.filter(m=>m.id!==meal.id);save();
  res.json({ok:true,nutrition:nutritionState(kid,req.body.date||dateKey(...Object.values(chicagoYMD(new Date()))))});
});
function offProduct(prod){
  const n=prod.nutriments||{};
  const per100={calories:Math.round(n['energy-kcal_100g']||0),
    protein:Math.round((n.proteins_100g||0)*10)/10,
    carbs:Math.round((n.carbohydrates_100g||0)*10)/10,
    fat:Math.round((n.fat_100g||0)*10)/10};
  let serving=null;
  if(n['energy-kcal_serving']!=null&&prod.serving_size){
    // e.g. "1 bagel (95 g)" -> qty 1, unit name "bagel", grams 95
    const s=String(prod.serving_size);
    const m=s.match(/^\s*([\d.]+)\s*([A-Za-z][A-Za-z ]*?)?\s*(?:\(([\d.]+)\s*g\))?\s*$/);
    serving={label:s,quantity:m?Number(m[1])||1:1,
      unitName:m&&m[2]?m[2].trim():'serving',
      grams:m&&m[3]?Number(m[3]):(Number(prod.serving_quantity)||null),
      calories:Math.round(n['energy-kcal_serving']||0),
      protein:Math.round((n.proteins_serving||0)*10)/10,
      carbs:Math.round((n.carbohydrates_serving||0)*10)/10,
      fat:Math.round((n.fat_serving||0)*10)/10};
  }
  return{name:prod.product_name||'Unnamed',
    brand:Array.isArray(prod.brands)?prod.brands.join(', '):(prod.brands||''),
    servingSize:prod.serving_size||'',quantity:prod.quantity||'',per100,serving};
}
app.get('/api/food-search',async(req,res)=>{
    const q=String(req.query.q||'').trim(); if(!q)return res.status(400).json({error:'Type a food to search.'});
  try{
    const url='https://search.openfoodfacts.org/search?q='+encodeURIComponent(q)+'&page_size=10&fields=product_name,brands,nutriments,serving_size,serving_quantity';
    const r=await fetch(url,{headers:{'User-Agent':'FamilyFitnessCombined/1.0 (self-hosted family app)'}});
    if(!r.ok)throw new Error('Open Food Facts returned '+r.status);
    const j=await r.json();
    const results=(j.hits||j.products||[]).map(p=>{const o=offProduct(p);
      return{...o,serving:o.servingSize||'100 g',...o.per100};})
      .filter(x=>x.calories>0||(x.serving&&x.serving.calories>0));
    res.json({results,note:'Open Food Facts community data, per 100 g — check the numbers.'});
  }catch(e){res.status(502).json({error:'Food search unavailable ('+e.message+'). Use Manual instead.'});}
});
app.get('/api/food-barcode',async(req,res)=>{
  const code=String(req.query.code||'').replace(/\D/g,'');
  if(code.length<8||code.length>14)return res.status(400).json({error:'That does not look like a barcode number (8–14 digits).'});
  try{
    const url='https://world.openfoodfacts.org/api/v2/product/'+code+
      '.json?fields=product_name,brands,nutriments,serving_size,serving_quantity,quantity';
    const r=await fetch(url,{headers:{'User-Agent':'FamilyFitnessCombined/1.0 (self-hosted family app)'}});
    if(r.status===404)return res.status(404).json({error:'Barcode '+code+' is not in Open Food Facts yet. Enter it manually — check "Save to quick add" so it is one tap next time.'});
    if(!r.ok)throw new Error('Open Food Facts returned '+r.status);
    const j=await r.json(); const prod=j.product;
    if(!prod)return res.status(404).json({error:'Barcode '+code+' is not in Open Food Facts yet. Enter it manually.'});
    const o=offProduct(prod);
    res.json({code,product:{...o,...o.per100},
      note:o.serving?'Open Food Facts community data — filled per serving ('+o.serving.label+'). Check the numbers.'
                     :'Open Food Facts community data, per 100 g — check the numbers.'});
  }catch(e){res.status(502).json({error:'Barcode lookup unavailable ('+e.message+'). Use Manual instead.'});}
});
app.post('/api/describe-food',async(req,res)=>{
    const key=process.env.AI_API_KEY||process.env.OPENAI_API_KEY;
  if(!key)return res.status(501).json({error:'No AI key configured on this server. Describe is manual here: type your best estimate in Manual — it is labeled and editable. Set AI_API_KEY (and optionally AI_API_URL/AI_MODEL) to enable AI estimates.'});
  try{
    const base=process.env.AI_API_URL||'https://api.openai.com/v1/chat/completions';
    const r=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({model:process.env.AI_MODEL||'gpt-4o-mini',response_format:{type:'json_object'},
        messages:[{role:'system',content:'Estimate nutrition. Reply JSON only: {"items":[{"name":"","calories":0,"protein":0,"carbs":0,"fat":0}]}'},
        {role:'user',content:String(req.body.text||'')}]})});
    if(!r.ok)throw new Error('AI service returned '+r.status);
    const j=await r.json();const parsed=JSON.parse(j.choices[0].message.content);
    res.json({items:parsed.items||[],note:'AI estimate — check the numbers before saving.'});
  }catch(e){res.status(502).json({error:'AI estimate failed ('+e.message+'). Use Manual instead.'});}
});

if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`Family Fitness Rewards running at http://${HOST || 'localhost'}:${PORT}`);
  });
}

// Exported so tests can call the period logic directly without a server.
module.exports = { periodContaining };
