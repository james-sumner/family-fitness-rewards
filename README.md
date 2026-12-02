# Family Fitness Rewards

Kids earn points with exercise. Points buy screen time — **1 point = 1 minute**.

- **Family tab** — each kid's points balance and banked screen minutes, with buttons to earn points, buy screen time, and spend it. Each card also has Edit (parent PIN required) for the kid's name, card color, and points multiplier.
- **Workouts tab** — manage the points rules (how much each workout is worth, and each workout's weekly points cap). To log a workout, use the Earn points button on a kid's card in the Family tab.
- **Activity tab** — history of everything earned, bought, spent, and adjusted, filterable per kid. Each entry has a Delete button (parent PIN required) that asks "Are you sure?" first, then removes the entry and undoes its points/minutes.
- **Leaderboard tab** — who earned the most points in each period, plus the last period's winner.
- **Settings tab** — parent settings: the use-it-or-lose-it rollover cap, winner bonus amounts, and the parent PIN.

## The points model

Everything earns points — by reps or by minutes, depending on the exercise.
Points are the only currency that buys screen time, at 1 point per minute.
Logging is pro-rata: 10 push-ups on the "20 push-ups = 5 points" rule earns
3 points (rounded to the nearest point).

## Per-kid points multipliers

Each kid has a points multiplier (default 1×), editable on their card
behind the parent PIN — decimals like 1.5 are allowed. It applies only to
points earned from workouts: at 2×, a 5-point workout earns 10 points, and
the Activity entry notes "(2× multiplier)". It never applies to parent
adjustments (exact manual grants), winner bonuses, conversions, or spending.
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
toward a cap — parent adjustments, screen-time buys, spending, rollovers,
and bonuses never do. The Earn points sheet shows each rule's usage for that
kid ("Push-ups — 12/20 pts this week" or "No cap"), and each rule card in the
Workouts tab shows its cap.

## Leaderboard and winner bonuses

The Leaderboard ranks kids by points **earned from workouts, plus parent
adjustments,** in each period. A positive adjustment adds points and a
negative one subtracts them, in the period the adjustment was made.
Screen-time buys, spending, rollovers, and winner bonuses never count —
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
rollover entry. Banked screen time is never capped. The trim is applied
automatically the first time the server sees a new week, and never more than
once per week.

## Parent PIN

Parent actions — adjusting a kid's balance, adding/editing/deleting workout
rules, adding/removing kids, changing the rollover cap, changing the bonus
amounts, deleting an activity entry, and picking a tie winner — require
the parent PIN. Changing the PIN requires entering the current PIN
first; a wrong current PIN is rejected.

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
