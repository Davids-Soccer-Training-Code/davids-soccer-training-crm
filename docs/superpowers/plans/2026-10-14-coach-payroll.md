# Coach Payroll Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/payroll` page with month/week/day earnings history per non-owner coach and weekly/monthly memos with paid tracking.

**Architecture:** Pay-line SQL moves from `app/api/staff/payments/route.ts` into `lib/payroll.ts` (`getPayLines`). The weekly Staff endpoint and a new `/api/payroll` endpoint both call it. Memos live in `crm_payroll_memos`. The page fetches all lines once and buckets them client-side in Arizona time.

**Tech Stack:** Next.js App Router, MUI, `pg` via `lib/db.query`, Neon Postgres.

## Global Constraints
- Group sessions pay non-owner coaches a flat $40 each (`GROUP_SESSION_COACH_PAY = 40`), Payroll page only.
- Owner (`is_owner`) never owed; default payout_rate 0.5.
- Arizona time, weeks Mon–Sun. Paid tracking on week memos only.
- No test runner in repo: verification = `npx tsc --noEmit`, `npx eslint <files>`, API totals vs SQL export, preview click-through.

---

### Task 1: Shared pay-line library + memo table

**Files:**
- Create: `lib/payroll.ts`
- Modify: `app/api/staff/payments/route.ts` (replace inline SQL with `getPayLines`)

**Interfaces — Produces:**
- `type PayLineKind = 'first' | 'package' | 'session' | 'group'`
- `interface PayLine { key: string; id: number; kind: PayLineKind; session_date: string; coach_id: number | null; coach_name: string | null; coach_is_owner: boolean; payout_rate: number; coach_source: 'session'|'package'|'player'|null; parent_name: string; player_names: string[]; value: number; payout: number }`
- `getPayLines(startIso: string, endIso: string, opts?: { includeGroups?: boolean }): Promise<PayLine[]>`
- `ensurePayrollTables(): Promise<void>`
- `GROUP_SESSION_COACH_PAY = 40`, `coachRate(value: unknown): number`

- [ ] Move the two queries (regular + first) verbatim into `getPayLines`; add group query (`group_session_coaches` × `group_sessions`, one line per non-owner coach, value 40) when `includeGroups`.
- [ ] Staff payments route builds its `CoachGroup`s from `getPayLines(start, end)` (no groups).
- [ ] Verify: fetch `/api/staff/payments?week_start=2026-09-07` before and after — identical JSON.
- [ ] Commit.

### Task 2: Payroll API

**Files:**
- Create: `app/api/payroll/route.ts` (GET), `app/api/payroll/memos/route.ts` (PUT)

**Interfaces — Consumes:** Task 1. **Produces:** GET `{ coaches: {id,name,payout_rate}[], lines: PayLine[] (non-owner + unassigned), memos: Memo[] }`; `Memo { staff_id, period_type: 'week'|'month', period_start: 'YYYY-MM-DD', note, paid, amount_paid: number|null, paid_on: string|null, method: string|null }`. PUT upserts on (staff_id, period_type, period_start).

- [ ] GET with optional `from`/`to`; default range = earliest session → end of next month.
- [ ] PUT validates period_type, date format, Monday/1st, staff exists and isn't owner; clears paid fields on month memos.
- [ ] Verify with curl: per-coach payout sums = $632.50 / $1,037.50 / $1,482.00 / $862.50 + Tyrone groups $160.
- [ ] Commit.

### Task 3: Payroll page + nav

**Files:**
- Create: `app/payroll/page.tsx`, `app/payroll/payroll-utils.ts` (date bucketing helpers), `app/payroll/WeekMemoEditor.tsx`
- Modify: `components/layout/AppShell.tsx` (nav item "Payroll" after Staff, `PaymentsIcon`)

- [ ] Utils: `azDate(iso)`, `mondayOf`, `addDays`, `addMonths`, `monthStart`, `weeksOverlappingMonth`, `money`.
- [ ] Page: coach select, Month/Week/Day toggle, ◀ Today ▶, summary bar, per-view coach cards, unassigned card, all-time strip in month view.
- [ ] Week memo editor: note, Paid switch, amount (prefill owed), date (prefill today), method select, Save; mismatch warning.
- [ ] Month note editor (note only).
- [ ] Verify in preview: all three views render, save + clear a test memo.
- [ ] Commit.
