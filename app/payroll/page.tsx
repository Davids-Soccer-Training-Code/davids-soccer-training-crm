'use client';

import { useEffect, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import Alert from '@mui/material/Alert';
import CircularProgress from '@mui/material/CircularProgress';
import TextField from '@mui/material/TextField';
import MenuItem from '@mui/material/MenuItem';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import { MonthNoteEditor, WeekMemoEditor, saveMemo } from './MemoEditors';
import {
  KIND_LABELS,
  addDays,
  addMonths,
  azDate,
  azToday,
  formatDay,
  formatMonth,
  formatTime,
  formatWeekRange,
  memoKey,
  mondayOf,
  monthStart,
  money,
  paymentMemoText,
  sumPayout,
  weeksOverlappingMonth,
  type PayLine,
  type PayrollCoach,
  type PayrollMemo,
} from './payroll-utils';

type View = 'all' | 'month' | 'week' | 'day';

interface PayrollData {
  coaches: PayrollCoach[];
  lines: PayLine[];
  memos: PayrollMemo[];
}

/** A pay line with its Arizona calendar date resolved once. */
type DatedLine = PayLine & { day: string };

export default function PayrollPage() {
  const [data, setData] = useState<PayrollData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<View>('all');
  const [anchor, setAnchor] = useState(azToday());
  const [coachFilter, setCoachFilter] = useState<'all' | number>('all');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/payroll', { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load payroll');
        setData(json);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load payroll');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const lines: DatedLine[] = useMemo(
    () => (data?.lines ?? []).map((line) => ({ ...line, day: azDate(line.session_date) })),
    [data]
  );

  const memos = useMemo(() => {
    const map = new Map<string, PayrollMemo>();
    for (const memo of data?.memos ?? []) map.set(memoKey(memo.staff_id, memo.period_type, memo.period_start), memo);
    return map;
  }, [data]);

  function upsertMemo(memo: PayrollMemo) {
    setData((prev) => {
      if (!prev) return prev;
      const others = prev.memos.filter(
        (m) => memoKey(m.staff_id, m.period_type, m.period_start) !== memoKey(memo.staff_id, memo.period_type, memo.period_start)
      );
      return { ...prev, memos: [...others, memo] };
    });
  }

  async function quickMarkPaid(staffId: number, weekStart: string, owed: number) {
    const existing = memos.get(memoKey(staffId, 'week', weekStart));
    try {
      upsertMemo(await saveMemo({
        staff_id: staffId,
        period_type: 'week',
        period_start: weekStart,
        note: existing?.note ?? null,
        paid: true,
        amount_paid: owed.toFixed(2),
        paid_on: azToday(),
        method: existing?.method ?? null,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save memo');
    }
  }

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>;
  if (!data) return <Alert severity="error">{error ?? 'Failed to load payroll'}</Alert>;

  const visibleCoaches = data.coaches.filter((c) => coachFilter === 'all' || c.id === coachFilter);
  const today = azToday();

  // The period on screen, as [start, end) Arizona dates.
  let periodStart: string;
  let periodEnd: string;
  let periodLabel: string;
  if (view === 'all') {
    periodStart = '0000-01-01';
    periodEnd = '9999-12-31';
    periodLabel = 'All history';
  } else if (view === 'month') {
    periodStart = monthStart(anchor);
    periodEnd = addMonths(anchor, 1);
    periodLabel = formatMonth(periodStart);
  } else if (view === 'week') {
    periodStart = mondayOf(anchor);
    periodEnd = addDays(periodStart, 7);
    periodLabel = `Week of ${formatWeekRange(periodStart)}`;
  } else {
    periodStart = anchor;
    periodEnd = addDays(anchor, 1);
    periodLabel = formatDay(anchor, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }

  const linesBetween = (coachId: number | null, start: string, end: string) =>
    lines.filter((l) => l.coach_id === coachId && l.day >= start && l.day < end);

  function step(direction: -1 | 1) {
    if (view === 'month') setAnchor(addMonths(anchor, direction));
    else if (view === 'week') setAnchor(addDays(mondayOf(anchor), 7 * direction));
    else setAnchor(addDays(anchor, direction));
  }

  // Every week a coach has work in, newest first.
  const weeksWorked = (coachId: number) =>
    Array.from(new Set(lines.filter((l) => l.coach_id === coachId).map((l) => mondayOf(l.day)))).sort().reverse();

  // The weeks a coach's card lists (and the header summary covers).
  const weeksFor = (coachId: number) =>
    view === 'all' ? weeksWorked(coachId) : view === 'month' ? weeksOverlappingMonth(periodStart) : [mondayOf(periodStart)];

  // Header summary for the period: owed from the sessions in it, and for the
  // weeks it covers, how much of that has been marked paid.
  let periodOwed = 0;
  let weeksPaid = 0;
  let weeksUnpaid = 0;
  for (const coach of visibleCoaches) {
    periodOwed += sumPayout(linesBetween(coach.id, periodStart, periodEnd));
    for (const week of weeksFor(coach.id)) {
      const memo = memos.get(memoKey(coach.id, 'week', week));
      if (memo?.paid) weeksPaid += memo.amount_paid ?? 0;
      // Only sessions already held are owed; booked ones aren't due yet.
      else weeksUnpaid += sumPayout(linesBetween(coach.id, week, addDays(week, 7)).filter((l) => l.day <= today));
    }
  }

  const unassigned = linesBetween(null, periodStart, periodEnd);
  const coachesWithWork = visibleCoaches.filter((c) => linesBetween(c.id, periodStart, periodEnd).length > 0);

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 2 }}>Payroll</Typography>

      {error && <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 2 }}>{error}</Alert>}

      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
        <TextField
          select
          size="small"
          label="Coach"
          value={coachFilter}
          onChange={(e) => setCoachFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
          sx={{ minWidth: 200 }}
        >
          <MenuItem value="all">All coaches</MenuItem>
          {data.coaches.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
        </TextField>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="all">All</ToggleButton>
          <ToggleButton value="month">Month</ToggleButton>
          <ToggleButton value="week">Week</ToggleButton>
          <ToggleButton value="day">Day</ToggleButton>
        </ToggleButtonGroup>
        {view !== 'all' && <Box sx={{ display: 'flex', gap: 0.5 }}>
          <Button size="small" onClick={() => step(-1)}>◀ Prev</Button>
          <Button size="small" onClick={() => setAnchor(azToday())}>Today</Button>
          <Button size="small" onClick={() => step(1)}>Next ▶</Button>
        </Box>}
      </Box>

      <Card variant="outlined" sx={{ mb: 2, bgcolor: 'action.hover' }}>
        <CardContent sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', py: 1.5, '&:last-child': { pb: 1.5 } }}>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{periodLabel}</Typography>
            <Typography variant="body2" color="text.secondary">
              {view === 'all' ? 'Owed all time' : `Owed for this ${view}`}: <b>{money(periodOwed)}</b>
            </Typography>
          </Box>
          {view !== 'day' && (
            <Box sx={{ textAlign: 'right' }}>
              <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 600 }}>Paid {money(weeksPaid)}</Typography>
              <Typography variant="body2" sx={{ color: weeksUnpaid > 0 ? 'warning.main' : 'text.secondary', fontWeight: 600 }}>
                Still owed {money(weeksUnpaid)}
              </Typography>
              {view === 'month' && (
                <Typography variant="caption" color="text.secondary">across the weeks touching this month</Typography>
              )}
            </Box>
          )}
        </CardContent>
      </Card>

      {coachesWithWork.length === 0 && unassigned.length === 0 && (
        <Card variant="outlined">
          <CardContent sx={{ textAlign: 'center', py: 5 }}>
            <Typography color="text.secondary">No coach sessions {view === 'all' ? 'yet' : `this ${view}`}.</Typography>
          </CardContent>
        </Card>
      )}

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {coachesWithWork.map((coach) => {
          const coachLines = linesBetween(coach.id, periodStart, periodEnd);
          const owed = sumPayout(coachLines);
          const weekMemo = memos.get(memoKey(coach.id, 'week', periodStart));
          return (
            <Card key={coach.id} variant="outlined">
              <CardContent>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{coach.name}</Typography>
                    <Chip label={`${Math.round(coach.payout_rate * 100)}% split`} size="small" variant="outlined" sx={{ height: 20 }} />
                    <Typography variant="body2" color="text.secondary">
                      {coachLines.length} session{coachLines.length === 1 ? '' : 's'}
                    </Typography>
                    {view === 'week' && (
                      <Chip
                        label={weekMemo?.paid ? `Paid ${money(weekMemo.amount_paid ?? 0)}` : 'Unpaid'}
                        size="small"
                        color={weekMemo?.paid ? 'success' : 'warning'}
                        variant={weekMemo?.paid ? 'filled' : 'outlined'}
                        sx={{ height: 20 }}
                      />
                    )}
                  </Box>
                  <Typography variant="subtitle1" sx={{ fontWeight: 700, color: 'success.main' }}>{money(owed)}</Typography>
                </Box>
                <Divider sx={{ my: 1 }} />

                {view === 'month' || view === 'all' ? (
                  <WeekRows
                    coachId={coach.id}
                    coachName={coach.name}
                    weeks={weeksFor(coach.id)}
                    monthHeaders={view === 'all'}
                    linesBetween={linesBetween}
                    memos={memos}
                    today={today}
                    onOpenWeek={(week) => { setView('week'); setAnchor(week); }}
                    onQuickPaid={quickMarkPaid}
                  />
                ) : (
                  <LineList lines={coachLines} showDate={view === 'week'} />
                )}

                {view === 'week' && (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5, p: 1, borderRadius: 1, border: 1, borderColor: 'divider' }}>
                    <Typography variant="body2" sx={{ flex: 1, fontFamily: 'monospace', fontSize: '0.8rem' }}>
                      {paymentMemoText(coach.name, periodStart, coachLines)}
                    </Typography>
                    <CopyMemoButton text={paymentMemoText(coach.name, periodStart, coachLines)} label="Copy for Zelle" />
                  </Box>
                )}
                {view === 'week' && (
                  <WeekMemoEditor
                    staffId={coach.id}
                    weekStart={periodStart}
                    owed={owed}
                    memo={weekMemo}
                    onSaved={upsertMemo}
                  />
                )}
                {view === 'month' && (
                  <MonthNoteEditor
                    staffId={coach.id}
                    monthStart={periodStart}
                    memo={memos.get(memoKey(coach.id, 'month', periodStart))}
                    onSaved={upsertMemo}
                  />
                )}
              </CardContent>
            </Card>
          );
        })}

        {unassigned.length > 0 && coachFilter === 'all' && view !== 'all' && (
          <Card variant="outlined" sx={{ borderColor: 'warning.main' }}>
            <CardContent>
              <Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'warning.main' }}>
                ⚠ No coach assigned · {unassigned.length} session{unassigned.length === 1 ? '' : 's'}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Not counted toward anyone&apos;s pay. Set a coach on the session (or its package/player) if someone other than you ran it.
              </Typography>
              <LineList lines={unassigned} showDate={view !== 'day'} hidePayout />
            </CardContent>
          </Card>
        )}
      </Box>

      {(view === 'month' || view === 'all') && <AllTime coaches={visibleCoaches} lines={lines} memos={data.memos} today={today} />}
    </Box>
  );
}

/** Copies a payment memo line to the clipboard, with a brief check mark. */
function CopyMemoButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy this memo:', text);
    }
  }

  const icon = copied ? <CheckIcon fontSize="small" color="success" /> : <ContentCopyIcon fontSize="small" />;
  return label ? (
    <Button size="small" variant="outlined" startIcon={icon} onClick={copy} sx={{ whiteSpace: 'nowrap' }}>
      {copied ? 'Copied' : label}
    </Button>
  ) : (
    <Tooltip title={copied ? 'Copied' : `Copy for Zelle: ${text}`}>
      <IconButton size="small" onClick={copy} sx={{ p: 0.25 }}>{icon}</IconButton>
    </Tooltip>
  );
}

function LineList({ lines, showDate, hidePayout = false }: { lines: DatedLine[]; showDate: boolean; hidePayout?: boolean }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {lines.map((line) => (
        <Box key={line.key} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', minWidth: 0 }}>
            <Typography variant="body2" component="span">
              {showDate ? `${formatDay(line.day)} ` : ''}{formatTime(line.session_date)} —{' '}
              {line.player_names.length > 0 ? `${line.player_names.join(', ')} (${line.parent_name})` : line.parent_name}
            </Typography>
            <Chip
              label={KIND_LABELS[line.kind]}
              size="small"
              variant="outlined"
              color={line.kind === 'group' ? 'secondary' : 'default'}
              sx={{ height: 18, fontSize: '0.65rem' }}
            />
            {(line.coach_source === 'package' || line.coach_source === 'player') && (
              <Chip label={`via ${line.coach_source}`} size="small" color="info" variant="outlined" sx={{ height: 18, fontSize: '0.65rem' }} />
            )}
          </Box>
          <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }} color="text.secondary">
            {line.kind === 'group' || hidePayout ? money(line.value) : `${money(line.value)} → ${money(line.payout)}`}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

interface WeekRowsProps {
  coachId: number;
  coachName: string;
  weeks: string[];
  /** Label each new month (for the long all-history list). */
  monthHeaders: boolean;
  linesBetween: (coachId: number | null, start: string, end: string) => DatedLine[];
  memos: Map<string, PayrollMemo>;
  today: string;
  onOpenWeek: (week: string) => void;
  onQuickPaid: (staffId: number, week: string, owed: number) => void;
}

/** One row per week, with its pay status. */
function WeekRows({ coachId, coachName, weeks, monthHeaders, linesBetween, memos, today, onOpenWeek, onQuickPaid }: WeekRowsProps) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {weeks.map((week, i) => {
        const weekLines = linesBetween(coachId, week, addDays(week, 7));
        const owed = sumPayout(weekLines);
        const memo = memos.get(memoKey(coachId, 'week', week));
        if (weekLines.length === 0 && !memo) return null;
        const started = week <= today;
        const newMonth = monthHeaders && (i === 0 || weeks[i - 1].slice(0, 7) !== week.slice(0, 7));
        return (
          <Box key={week}>
          {newMonth && (
            <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mt: i === 0 ? 0 : 1, lineHeight: 2 }}>
              {formatMonth(monthStart(week))}
            </Typography>
          )}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Button size="small" onClick={() => onOpenWeek(week)} sx={{ textTransform: 'none', minWidth: 0, px: 0.5 }}>
              {formatWeekRange(week)}
            </Button>
            <Typography variant="body2" color="text.secondary">
              {weekLines.length} session{weekLines.length === 1 ? '' : 's'}
            </Typography>
            {memo?.note && <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>“{memo.note}”</Typography>}
            <Box sx={{ flex: 1 }} />
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{money(owed)}</Typography>
            {weekLines.length > 0 && <CopyMemoButton text={paymentMemoText(coachName, week, weekLines)} />}
            {memo?.paid ? (
              <Chip label={`Paid ${money(memo.amount_paid ?? 0)}${memo.method ? ` · ${memo.method}` : ''}`} size="small" color="success" sx={{ height: 22 }} />
            ) : started ? (
              <Button size="small" variant="outlined" color="warning" sx={{ height: 22 }} onClick={() => onQuickPaid(coachId, week, owed)}>
                Mark paid
              </Button>
            ) : (
              <Chip label="Upcoming" size="small" variant="outlined" sx={{ height: 22 }} />
            )}
          </Box>
          </Box>
        );
      })}
    </Box>
  );
}

/** Lifetime per-coach totals: earned so far, paid, still owed. */
function AllTime({ coaches, lines, memos, today }: { coaches: PayrollCoach[]; lines: DatedLine[]; memos: PayrollMemo[]; today: string }) {
  const rows = coaches.map((coach) => {
    const coachLines = lines.filter((l) => l.coach_id === coach.id);
    const earned = sumPayout(coachLines.filter((l) => l.day <= today));
    const upcoming = sumPayout(coachLines.filter((l) => l.day > today));
    const paidWeeks = new Set<string>();
    let paid = 0;
    for (const memo of memos) {
      if (memo.staff_id === coach.id && memo.period_type === 'week' && memo.paid) {
        paid += memo.amount_paid ?? 0;
        paidWeeks.add(memo.period_start);
      }
    }
    const outstanding = sumPayout(coachLines.filter((l) => l.day <= today && !paidWeeks.has(mondayOf(l.day))));
    const first = coachLines[0]?.day;
    return { coach, earned, upcoming, paid, outstanding, first };
  });

  return (
    <Card variant="outlined" sx={{ mt: 3 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>All time</Typography>
        <Box sx={{ overflowX: 'auto' }}>
          <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', '& td, & th': { py: 0.75, px: 1, textAlign: 'right', whiteSpace: 'nowrap', borderBottom: 1, borderColor: 'divider' }, '& td:first-of-type, & th:first-of-type': { textAlign: 'left' } }}>
            <thead>
              <tr>
                <th>Coach</th><th>Since</th><th>Earned to date</th><th>Paid</th><th>Still owed</th><th>Booked ahead</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.coach.id}>
                  <td>{r.coach.name}</td>
                  <td>{r.first ? formatDay(r.first, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</td>
                  <td>{money(r.earned)}</td>
                  <td>{money(r.paid)}</td>
                  <td style={{ fontWeight: 700 }}>{money(r.outstanding)}</td>
                  <td>{money(r.upcoming)}</td>
                </tr>
              ))}
            </tbody>
          </Box>
        </Box>
        <Typography variant="caption" color="text.secondary">
          &ldquo;Still owed&rdquo; = sessions already held in weeks not marked paid.
        </Typography>
      </CardContent>
    </Card>
  );
}
