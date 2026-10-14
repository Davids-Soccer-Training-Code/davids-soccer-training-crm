'use client';

import { useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import MenuItem from '@mui/material/MenuItem';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Alert from '@mui/material/Alert';
import { PAY_METHODS, azToday, money, sameMoney, type PayrollMemo } from './payroll-utils';

export async function saveMemo(memo: Omit<PayrollMemo, 'amount_paid'> & { amount_paid: number | string | null }): Promise<PayrollMemo> {
  const res = await fetch('/api/payroll/memos', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(memo),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to save memo');
  return data;
}

interface WeekMemoEditorProps {
  staffId: number;
  weekStart: string;
  owed: number;
  memo: PayrollMemo | undefined;
  onSaved: (memo: PayrollMemo) => void;
}

/** Note + paid tracking for one coach's week. */
export function WeekMemoEditor({ staffId, weekStart, owed, memo, onSaved }: WeekMemoEditorProps) {
  const [note, setNote] = useState('');
  const [paid, setPaid] = useState(false);
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [method, setMethod] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNote(memo?.note ?? '');
    setPaid(memo?.paid ?? false);
    setAmount(memo?.amount_paid != null ? String(memo.amount_paid) : owed.toFixed(2));
    setPaidOn(memo?.paid_on ?? azToday());
    setMethod(memo?.method ?? '');
    setError(null);
  }, [memo, owed, staffId, weekStart]);

  const dirty =
    note !== (memo?.note ?? '') ||
    paid !== (memo?.paid ?? false) ||
    (paid && (amount !== String(memo?.amount_paid ?? owed.toFixed(2)) || paidOn !== (memo?.paid_on ?? azToday()) || method !== (memo?.method ?? '')));

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      onSaved(await saveMemo({
        staff_id: staffId,
        period_type: 'week',
        period_start: weekStart,
        note,
        paid,
        amount_paid: paid ? amount : null,
        paid_on: paid ? paidOn : null,
        method: paid ? method || null : null,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save memo');
    } finally {
      setSaving(false);
    }
  }

  const mismatch = memo?.paid && memo.amount_paid != null && !sameMoney(memo.amount_paid, owed);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 1.5, p: 1.5, borderRadius: 1, bgcolor: 'action.hover' }}>
      {mismatch && (
        <Alert severity="warning" sx={{ py: 0 }}>
          Owed now {money(owed)} vs paid {money(memo!.amount_paid!)} — sessions changed after this week was paid.
        </Alert>
      )}
      <TextField
        label="Week memo"
        size="small"
        multiline
        minRows={1}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="e.g. +$20 gas money, covered Saturday group"
      />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
        <FormControlLabel
          control={<Switch checked={paid} onChange={(e) => setPaid(e.target.checked)} color="success" />}
          label={paid ? 'Paid' : 'Not paid yet'}
        />
        {paid && (
          <>
            <TextField
              label="Amount"
              size="small"
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              sx={{ width: 120 }}
              slotProps={{ htmlInput: { step: '0.01', min: 0 } }}
            />
            <TextField
              label="Paid on"
              size="small"
              type="date"
              value={paidOn}
              onChange={(e) => setPaidOn(e.target.value)}
              sx={{ width: 160 }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              label="Method"
              size="small"
              select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              sx={{ width: 130 }}
            >
              <MenuItem value="">—</MenuItem>
              {PAY_METHODS.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
            </TextField>
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" size="small" onClick={handleSave} disabled={saving || !dirty}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </Box>
      {error && <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>}
    </Box>
  );
}

interface MonthNoteEditorProps {
  staffId: number;
  monthStart: string;
  memo: PayrollMemo | undefined;
  onSaved: (memo: PayrollMemo) => void;
}

/** Free-text note for one coach's month. */
export function MonthNoteEditor({ staffId, monthStart, memo, onSaved }: MonthNoteEditorProps) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setNote(memo?.note ?? ''); setError(null); }, [memo, staffId, monthStart]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      onSaved(await saveMemo({
        staff_id: staffId,
        period_type: 'month',
        period_start: monthStart,
        note,
        paid: false,
        amount_paid: null,
        paid_on: null,
        method: null,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save memo');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', mt: 1.5 }}>
      <TextField
        label="Month memo"
        size="small"
        fullWidth
        multiline
        minRows={1}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        error={!!error}
        helperText={error ?? undefined}
      />
      <Button variant="outlined" size="small" onClick={handleSave} disabled={saving || note === (memo?.note ?? '')} sx={{ mt: 0.5 }}>
        {saving ? 'Saving…' : 'Save'}
      </Button>
    </Box>
  );
}
