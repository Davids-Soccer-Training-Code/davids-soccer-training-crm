'use client';

import { useCallback, useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import { formatArizonaDate } from '@/lib/timezone';

type Status = {
  enabled: boolean;
  hasLogin: boolean;
  invitedAt: string | null;
  lastLoginAt: string | null;
  mustFinishSetup: boolean;
};

type Props = { kind: 'parent' | 'staff'; id: number; email: string | null; compact?: boolean };

export default function AppAccessCard({ kind, id, email, compact = false }: Props) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ severity: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const url = `/api/app-access/${kind}/${id}`;

  const load = useCallback(async () => {
    const res = await fetch(url);
    if (res.ok) setStatus(await res.json());
  }, [url]);

  useEffect(() => {
    load();
  }, [load]);

  async function grant() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(url, { method: 'POST' });
      const body = await res.json();
      if (!res.ok) {
        setNotice({ severity: 'error', text: body.error ?? 'Could not create the account.' });
        return;
      }
      setStatus(body.status);
      setNotice(
        body.emailSent
          ? { severity: 'success', text: `Emailed a temporary password to ${email}.` }
          : {
              severity: 'warning',
              text: `The email failed (${body.emailError}). Text them this temporary password instead. It is shown only once: ${body.tempPassword}`,
            }
      );
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!window.confirm('Turn off app access? They will not be able to log in until you resend.')) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(url, { method: 'DELETE' });
      const body = await res.json();
      if (res.ok) setStatus(body);
      else setNotice({ severity: 'error', text: body.error ?? 'Could not turn off access.' });
    } finally {
      setBusy(false);
    }
  }

  const detail = status?.enabled
    ? [
        status.invitedAt ? `Invited ${formatArizonaDate(status.invitedAt)}` : null,
        `Last login ${status.lastLoginAt ? formatArizonaDate(status.lastLoginAt) : 'never'}`,
        status.mustFinishSetup ? 'Has not finished setup' : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  const body = (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant={compact ? 'subtitle2' : 'h6'} sx={{ fontWeight: 600 }}>
          App access
        </Typography>
        {status && (
          <Chip
            size="small"
            label={status.enabled ? 'Active' : 'Off'}
            color={status.enabled ? 'success' : 'default'}
            variant={status.enabled ? 'filled' : 'outlined'}
          />
        )}
      </Box>
      {detail && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {detail}
        </Typography>
      )}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {status?.enabled ? (
          <>
            <Button size="small" variant="outlined" disabled={busy || !email} onClick={grant}>
              Resend / reset password
            </Button>
            <Button size="small" color="error" disabled={busy} onClick={revoke}>
              Turn off app access
            </Button>
          </>
        ) : (
          <Button size="small" variant="contained" disabled={busy || !email || !status} onClick={grant}>
            Create app account
          </Button>
        )}
      </Box>
      {!email && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Add an email address first. The invite is sent by email.
        </Typography>
      )}
      {notice && (
        <Alert severity={notice.severity} sx={{ mt: 1.5 }}>
          {notice.text}
        </Alert>
      )}
    </>
  );

  if (compact) return <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>{body}</Box>;
  return (
    <Card sx={{ mb: 3 }}>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
