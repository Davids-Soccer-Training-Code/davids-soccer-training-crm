# Coach Payroll tab — design

## Goal
Stop guessing what each coach is owed. A `/payroll` page shows every non-owner
coach's earnings history by month, week and day, and lets the owner keep a
memo per coach per week (note + paid tracking) and per month (note only).

## What counts as pay
One shared module, `lib/payroll.ts`, produces a flat list of pay lines for a
UTC time range. Both the existing Staff → Coach Payments section
(`/api/staff/payments`) and the new Payroll page use it, so the numbers always
agree.

- **Private / package / first sessions** — same rules as today:
  - coach = session's `coach_id`, else its package's coach, else the modal
    coach of its players (tie → lowest staff id); first sessions use their own
    `coach_id` only
  - value = package price ÷ total sessions for package sessions, else the
    session's own price
  - cancelled sessions (`cancelled = true` or `status = 'cancelled'`) excluded
  - payout = value × the coach's `payout_rate` (default 0.5); owner = 0
- **Group trainings** — every non-owner coach in `group_session_coaches` earns a
  flat **$40** (`GROUP_SESSION_COACH_PAY`) per group session. Value shown is
  the $40; owner coaches on a group earn nothing. Group sessions are new to the
  Payroll page only; the Staff page's weekly section keeps excluding them.
- Sessions with no resolvable coach are returned as `coach_id = null` lines and
  shown in an "Unassigned" box with $0 payout.

## Periods
Arizona time (UTC−7, no DST). Weeks are Monday–Sunday. The month view lists
every week that overlaps the month, each with its full-week owed (that's what
gets paid); the month total counts only lines dated inside the month, so week
rows at the edges can include days from the neighbouring month. Day/week/month bucketing is
done in the browser from each line's Arizona date.

## Memos — `crm_payroll_memos`
| column | type |
|---|---|
| id | SERIAL PK |
| staff_id | INTEGER → crm_staff ON DELETE CASCADE |
| period_type | TEXT, 'week' or 'month' |
| period_start | DATE (Monday for week, 1st for month) |
| note | TEXT |
| paid | BOOLEAN default false (weeks only) |
| amount_paid | NUMERIC(10,2) |
| paid_on | DATE |
| method | TEXT (Venmo / Zelle / Cash / Check / Other) |
| created_at, updated_at | TIMESTAMPTZ |

Unique on (staff_id, period_type, period_start). Created by an
`ensurePayrollTables()` self-healing helper like the other tables.

## API
- `GET /api/payroll?from=YYYY-MM-DD&to=YYYY-MM-DD` (inclusive Arizona dates) →
  `{ coaches: [{id, name, payout_rate}], lines: PayLine[], memos: Memo[] }`.
  Without params, returns all history from the earliest session to the end of
  next month. Owner coaches are omitted from `coaches`; their lines are omitted.
- `PUT /api/payroll/memos` body `{staff_id, period_type, period_start, note,
  paid, amount_paid, paid_on, method}` → upserts and returns the memo.
  Validates period_type and that period_start is a Monday (week) or the 1st
  (month). Paid fields are ignored for month memos.

## Page `/payroll`
- Nav item "Payroll" under Staff.
- Top controls: coach selector (All or one coach), view toggle Month / Week /
  Day, ◀ Today ▶ stepping.
- **Summary bar** for the period: total owed, paid (sum of `amount_paid` on
  paid week memos in range), still owed (owed on unpaid weeks).
- **Month view:** card per coach: month total + month note field; rows per week
  (Mon–Sun range, sessions, owed, Paid ✓/Unpaid chip). Clicking a week row jumps
  to Week view.
- **Week view:** card per coach: each line (date/time, family/players, kind
  chip, value, payout) and the week memo editor — note, Paid toggle, amount
  (prefilled with owed), date (prefilled today), method; Save button.
  If paid and `amount_paid` ≠ current owed → amber "Owed now $X vs paid $Y".
- **Day view:** lines for that day per coach.
- **All-time strip** at the bottom of Month view: per-coach lifetime owed, paid,
  and outstanding.
- Unassigned lines shown in a warning card in every view.

## Testing
No test runner in the repo. Verify by:
1. `npx tsc --noEmit` and `npm run lint` on touched files.
2. Staff page weekly totals unchanged for a past week after the refactor
   (compare API JSON before/after).
3. Payroll API totals match the SQL export (George $632.50, Simpson $1,037.50,
   Simon $1,482.00, Tyrone $862.50 for sessions) plus Tyrone's 4 groups = $160.
4. Click through Month/Week/Day and save a memo in the preview; delete the test
   memo afterwards.
