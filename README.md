# Family Fitness Rewards

Kids earn points with exercise and spend them in the **Exchange** — a shop
of things, treats, outings, and screen time, stocked by a parent.

- **Family tab** — each kid's points balance, with buttons to earn points and spend points. Each card also shows how many points the kid has earned this week (Friday 7:00 PM → Friday 7:00 PM) and progress toward each automatic weekly reward threshold, plus the rewards already earned this week (pending until the Friday 7:00 PM close, or granted), and has Parent adjust and Edit (parent PIN required) for the kid's name, card color, and points multiplier.
- **Exchange tab** — manage the shop items. A parent adds, edits, and deletes items there (PIN required). Buying happens on the Family tab, from the Spend points button on a kid's card.
- **Workouts tab** — manage the points rules (how much each workout is worth, and each workout's weekly points cap). To log a workout, use the Earn points button on a kid's card in the Family tab.
- **Activity tab** — history of everything earned, bought, spent, and adjusted, filterable per kid. Each entry has a Delete button (parent PIN required) that asks "Are you sure?" first, then removes the entry and undoes its points.
- **Leaderboard tab** — who earned the most points in each period, plus the last period's winner.
- **Settings tab** — parent settings: the use-it-or-lose-it rollover cap, winner bonus amounts, and the parent PIN.

## The points model

Everything earns points — by reps or by minutes, depending on the exercise.
Points are spent in the Exchange (see below). Logging is pro-rata:
10 push-ups on the "20 push-ups = 5 points" rule earns 3 points (rounded
to the nearest point).

## The Exchange

Points are spent only in the Exchange, on plain items: each item is a
**name** and a **cost in points** (whole points, 1 or more), plus an
optional **automatic weekly reward threshold**. The parent fulfills an item
when a kid buys it. There are no banked screen minutes anywhere in the
app — if the family wants screen time, a parent adds it as an exchange
item like anything else. The list starts empty — a parent adds everything.
Adding, editing, and deleting items all require the parent PIN. Deleting an
item does not delete past purchases or rewards of it — history stays.

To buy, use the Spend points button on a kid's card in the Family tab,
which lists every item for that kid with the affordability check. The cost
comes out of their points balance and the purchase is recorded in
Activity. If they can't afford an item, its Buy button is greyed out with
how many more points they need ("Need 3 more points") instead of failing
on click; the server still validates every purchase as a backstop ("Not
enough points — Movie night costs 15 pts, Philip has 12.").

### One-time migration: screen-time points restored

When this version first starts against a data file from before the
removal, it restores every point ever spent on screen time back to
unspent points, and drops banked minutes entirely. Per kid, the refund is
the points from old `convert` entries (the old points→minutes trade) plus
the points from `purchase` entries that banked minutes; plain-thing
purchases are not refunded. The refund is added to the kid's points
balance and recorded as one `migration` entry ("Screen-time points
restored") so the history shows what happened. The migration runs exactly
once (a flag in `data.json` guards it) and never edits or deletes the old
history entries. The refund is not earned points, so it does not count
toward the leaderboard or automatic weekly rewards.

### Automatic weekly rewards

An item with a threshold is an automatic weekly reward: any kid who
**earns** at least that many points in the week (Friday 7:00 PM → next
Friday 7:00 PM, America/Chicago) gets the item free at the week's close,
without spending any points. Earned means the same basis as the
leaderboard — logged workouts plus parent adjustments; winner bonuses,
purchases, rewards, spending, and rollovers don't count. The grant is
recorded in Activity as a reward entry. Each kid gets each automatic
reward at most once per week, and a
kid who already bought the same item that week still gets the grant — they
earned it. Grants are settled the first time the server sees a week has
ended, looking back 8 weeks, so weeks that ended while the server was off
are still granted on the next start. Each kid's card on the Family tab
shows their progress toward each threshold for the current week — points
earned so far, and how many more each free reward needs — and the rewards
they have earned this week — "Earned this week: Movie night — granted
Friday 7:00 PM" while the week is still open, and "Movie night —
granted!" once it has been granted.

## Per-kid points multipliers

Each kid has a points multiplier (default 1×), editable on their card
behind the parent PIN — decimals like 1.5 are allowed. It applies only to
points earned from workouts: at 2×, a 5-point workout earns 10 points, and
the Activity entry notes "(2× multiplier)". It never applies to parent
adjustments (exact manual grants), winner bonuses, or exchange purchases.
The leaderboard needs no special handling — entries record the multiplied
points, so standings reflect multipliers automatically. The weekly
per-workout cap counts post-multiplier points, so a 2× kid reaches a points
cap twice as fast.

## Weekly per-workout points caps

Each workout rule can have a weekly points cap (blank = no cap), set when
adding or editing the rule in the Workouts tab, behind the parent PIN. The
cap applies per kid: every kid can earn up to that many points from that
workout each week. The cap week runs **Friday 7:00 PM → next Friday
7:00 PM** (America/Chicago) — the same window as the weekly leaderboard
period.

When a kid logs a workout that would take them past the cap, they are
awarded only the points left under the cap (e.g. 3 points left of a 20 cap,
a 5-point log earns 3), and the entry notes "(weekly cap)". Once the cap is
reached, further logs of that workout earn nothing until the week resets,
and the app says so: "Weekly cap reached for Push-ups (20 pts/week)." Other
workouts and other kids are unaffected, and only workout-earned points count
toward a cap — parent adjustments, exchange purchases, rollovers,
and bonuses never do. The Earn points sheet shows each rule's usage for that
kid ("Push-ups — 12/20 pts this week" or "No cap"), and each rule card in the
Workouts tab shows its cap.

## Leaderboard and winner bonuses

The Leaderboard ranks kids by points **earned from workouts, plus parent
adjustments,** in each period. A positive adjustment adds points and a
negative one subtracts them, in the period the adjustment was made.
Exchange purchases, rollovers, and winner bonuses never count —
a bonus for winning a past period must not inflate the current period's
standings. All periods end at 7:00 PM America/Chicago time:

- **Daily:** 7:00 PM → 7:00 PM the next day.
- **Weekly:** Friday 7:00 PM → next Friday 7:00 PM.
- **Monthly:** 7:00 PM on the last day of the previous month → 7:00 PM on
  the last day of the current month.

When a period ends, the kid who earned the most points in it
automatically gets a bonus added to their points balance, recorded in
Activity as a bonus entry. Bonus points do not count toward future
leaderboard totals. The bonus is awarded the first time the server sees
that the period has ended, and each period is settled exactly once —
restarts can't double-award. On Friday at 7:00 PM the daily and weekly
periods both end, so both bonuses are processed.

Bonus amounts are set in Settings (defaults: **daily 5, weekly 15,
monthly 30** points), behind the parent PIN.

**Ties:** a bonus is never awarded automatically on a tie. The tie stays
pending and shows on the Leaderboard tab as "Tie — parent picks the
winner", listing the tied kids. A parent picks the winner there (PIN
required); only the chosen kid gets the bonus. A tie stays pending with
no bonus until a parent picks.

## Use it or lose it

The rollover cap is blank by default: points roll over forever. Set a number
and each kid keeps only that many points when a new week starts on Sunday
(America/Chicago time); the excess expires and is shown in Activity as a
rollover entry. The trim is applied automatically the first time the
server sees a new week, and never more than once per week.

## Parent PIN

Parent actions — adjusting a kid's balance, adding/editing/deleting workout
rules, adding/editing/deleting exchange items, adding/removing kids,
changing the rollover cap, changing the bonus amounts, deleting an activity
entry, and picking a tie winner — require the parent PIN. Changing the PIN
requires entering the current PIN first; a wrong current PIN is rejected.

**Default PIN: `4892`.** Change it in the Settings tab after your first login.

The PIN is a family gate, not real security. Anyone who can reach the server
on your network can use the kids' side of the app, and the PIN is stored in
the data file — don't expose this server to the public internet without a
reverse proxy and real authentication in front of it.

## Install and run

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Then open http://localhost:3000 in a browser. The port can be changed with
the `PORT` environment variable, e.g. `PORT=8080 npm start`.

## Where the data lives

All data (kids, rules, balances, history, settings) is stored in `data.json`
in the project folder. It is created from `seed.json` on first start, and
`data.json` is gitignored so it never gets committed. To reset the app to its
starting state, stop the server, delete `data.json`, and start it again.

## Putting it on your home network

Run it on a computer that stays on (a home server, a Raspberry Pi, an old
laptop). Other devices on the same Wi-Fi can then open it at
`http://<that-computer's-LAN-IP>:3000`. If you want to reach it away from
home, put it behind a reverse proxy (Caddy, nginx, or Tailscale are the
simple options) rather than opening the port directly to the internet — see
the PIN note above.

## About this copy

This is a standalone copy of the Family Fitness Rewards app, forked from the
version hosted in Muse. The two copies do not sync: changes made in one will
not appear in the other.

## Combined app additions (v2, Dec 31, 2026)

- **Shared family goal** on the Family tab and Goals tab: one weekly bar
  (Friday 7:00 PM → Friday 7:00 PM, America/Chicago) counting everyone
  however they contribute — active minutes, 10 per rep-workout session,
  10 per goal check-in, 10 per food-log day. Title, target, and
  reward are editable in the Goals tab (parent PIN). Default suggestion:
  "Family active week", 1,000 contributions, "Family movie night".
- **Per-person goals** (Goals tab): a parent sets activity, habit, or
  eating goals per person with a times-per-week target and optional
  points awarded once when reached. Eating goals are voluntary
  (opt-in per kid in Edit) and positive/additive only — protein at a
  meal, fruit/vegetable, water, breakfast, trying a new food. Kids
  never get calorie caps or weight goals, and kids who don't opt in
  have no eating section. Goal points are spendable; they do not count
  on the leaderboard (base workout points + parent adjustments only,
  as before).
- **Food tab (same for everyone, no PIN):** each person has their own
  nutrition page — macro-first targets (calories auto-calculate
  at 4/4/9 kcal/g), Breakfast/Lunch/Dinner/Snacks, Add food via Open
  Food Facts search (per 100 g, community data), Describe, Manual, and
  Quick add of saved foods, copy previous day, last-14-days chart, and
  one weigh-in per day. James's targets migrate in as 210/140/95 g
  (2,255 kcal), 255 → 230 lb. Helen's profile is created by the
  migration with nothing pre-filled — she sets her own targets.
  Nutrition data is never sent in the public family state.
- **Per-item amounts when logging a saved meal:** Log asks how much
  of each item this time (defaults to the saved amount, 0 skips);
  macros scale proportionally — e.g. bagel 0.5, sausage 3.1 oz.
- **Serving-size units:** when Open Food Facts knows the serving
  (e.g. "1 bagel (95 g)"), scans/searches fill per that serving with
  the unit named (bagel/slice/can); enter 0.5 for half. A custom unit
  name can also be typed on any manual entry. Saved meals can be
  built item by item ("+ New saved meal", "+ Add item" with
  scan/search/manual) and items removed individually.
- **Barcode scanner:** Scan barcode in Add food uses the phone camera
  (bundled html5-qrcode, Apache-2.0, no CDN or paid service) and looks
  the code up in Open Food Facts (per 100 g). Camera requires an HTTPS
  page; on plain HTTP it falls back to typing/pasting the number.
- **Units of measure:** nutrition can be entered per serving, piece,
  gram, ounce, pound, kilogram, milliliter, fluid ounce, cup,
  tablespoon, teaspoon, or liter; enter how much was eaten (any unit
  in the same weight/volume group) and calories/macros scale with
  conversion. Search results start as per 100 g.
- **Saved meals:** log a meal once, tap "Save as meal", name it;
  after that anyone logs the whole meal (all items and macros) in one
  tap to any day/meal slot. Saved meals are shared by the whole family.
- **Describe without AI:** this self-hosted app has no Muse AI.
  Describe returns a clear fallback to manual estimate entry unless
  `AI_API_KEY` (optionally `AI_API_URL`, `AI_MODEL`) is set in the
  server environment, in which case estimates are labeled
  "AI estimate — check the numbers" and editable before saving.
- **Migration:** additive only. On first start against the existing
  `data.json`, new collections are created, Helen's profile is added,
  roles/opt-ins/targets are filled in, and all balances, rules,
  entries, exchange items, caps, multipliers, and settings are
  preserved. Back up `data.json` before deploying anyway.
