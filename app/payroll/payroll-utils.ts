/**
 * Calendar helpers for the Payroll page. Everything works on plain Arizona
 * calendar dates ("YYYY-MM-DD"), which sort and compare as strings, and does
 * its arithmetic in UTC so the browser's own timezone can't shift a day.
 */

export type PayLineKind = 'first' | 'package' | 'session' | 'group';

export interface PayLine {
  key: string;
  id: number;
  kind: PayLineKind;
  session_date: string;
  coach_id: number | null;
  coach_name: string | null;
  coach_source: 'session' | 'package' | 'player' | null;
  parent_name: string;
  player_names: string[];
  value: number;
  payout: number;
}

export interface PayrollCoach {
  id: number;
  name: string;
  payout_rate: number;
}

export interface PayrollMemo {
  staff_id: number;
  period_type: 'week' | 'month';
  period_start: string;
  note: string | null;
  paid: boolean;
  amount_paid: number | null;
  paid_on: string | null;
  method: string | null;
}

export const KIND_LABELS: Record<PayLineKind, string> = {
  first: 'First session',
  package: 'Package',
  session: 'Session',
  group: 'Group',
};

export const PAY_METHODS = ['Venmo', 'Zelle', 'Cash', 'Check', 'Other'] as const;

export function memoKey(staffId: number, type: 'week' | 'month', start: string): string {
  return `${staffId}|${type}|${start}`;
}

/** The Arizona calendar date an ISO timestamp falls on. */
export function azDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });
}

export function azToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });
}

function parse(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fmt(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

export function addDays(dateStr: string, days: number): string {
  const dt = parse(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return fmt(dt);
}

export function mondayOf(dateStr: string): string {
  const dow = parse(dateStr).getUTCDay(); // 0 Sun .. 6 Sat
  return addDays(dateStr, dow === 0 ? -6 : 1 - dow);
}

export function monthStart(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`;
}

export function addMonths(dateStr: string, months: number): string {
  const dt = parse(monthStart(dateStr));
  dt.setUTCMonth(dt.getUTCMonth() + months);
  return fmt(dt);
}

/** Mondays of every Mon–Sun week that overlaps the month. */
export function weeksOverlappingMonth(monthStartStr: string): string[] {
  const nextMonth = addMonths(monthStartStr, 1);
  const weeks: string[] = [];
  for (let w = mondayOf(monthStartStr); w < nextMonth; w = addDays(w, 7)) weeks.push(w);
  return weeks;
}

export function formatDay(dateStr: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  return parse(dateStr).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
}

export function formatWeekRange(monday: string): string {
  return `${formatDay(monday, { month: 'short', day: 'numeric' })} – ${formatDay(addDays(monday, 6), { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

export function formatMonth(monthStartStr: string): string {
  return formatDay(monthStartStr, { month: 'long', year: 'numeric' });
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/Phoenix', hour: 'numeric', minute: '2-digit' });
}

export function money(value: number): string {
  return `$${(value || 0).toFixed(2)}`;
}

export function sumPayout(lines: PayLine[]): number {
  return lines.reduce((sum, line) => sum + line.payout, 0);
}

/** Cents-level comparison, so float noise never shows a false mismatch. */
export function sameMoney(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

function shortMoney(value: number): string {
  return Number.isInteger(Math.round(value * 100) / 100) ? `$${Math.round(value)}` : `$${value.toFixed(2)}`;
}

/** Who a pay line was for, as it should read in a payment memo. */
function memoLabel(line: PayLine): string {
  if (line.kind === 'group') return 'Group';
  if (line.player_names.length > 0) return line.player_names.join(' & ');
  return line.kind === 'first' ? `${line.parent_name} trial` : line.parent_name;
}

/**
 * One-line text to paste into a Zelle/Venmo memo, e.g.
 * "Tyrone Oct 5–11: Liam x2 $50, Ethan $32.50, Group x2 $80 = $162.50".
 * Lines for the same player are combined, in the order they first appeared.
 */
export function paymentMemoText(coachName: string, weekStart: string, lines: PayLine[]): string {
  const byLabel = new Map<string, { count: number; payout: number }>();
  for (const line of lines) {
    const label = memoLabel(line);
    const entry = byLabel.get(label) ?? { count: 0, payout: 0 };
    entry.count += 1;
    entry.payout += line.payout;
    byLabel.set(label, entry);
  }
  const parts = Array.from(byLabel, ([label, { count, payout }]) =>
    `${label}${count > 1 ? ` x${count}` : ''} ${shortMoney(payout)}`
  );
  const end = addDays(weekStart, 6);
  const range = weekStart.slice(0, 7) === end.slice(0, 7)
    ? `${formatDay(weekStart, { month: 'short', day: 'numeric' })}–${Number(end.slice(8))}`
    : `${formatDay(weekStart, { month: 'short', day: 'numeric' })}–${formatDay(end, { month: 'short', day: 'numeric' })}`;
  return `${coachName.split(' ')[0]} ${range}: ${parts.join(', ')} = ${shortMoney(sumPayout(lines))}`;
}
