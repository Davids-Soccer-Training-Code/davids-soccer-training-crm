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

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await res.json();
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function errorText(body: Record<string, unknown> | null, fallback: string): string {
  return typeof body?.error === 'string' && body.error ? body.error : fallback;
}

const POST_UNKNOWN = 'Could not confirm whether the account was created. Reload this card before trying again.';

export default function AppAccessCard({ kind, id, email, compact = false }: Props) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ severity: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const url = `/api/app-access/${kind}/${id}`;

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch(url);
      const data = await readJson(res);
      if (!res.ok || !data || typeof data.enabled !== 'boolean') {
        setLoadError(true);
        return;
      }
      setStatus(data as unknown as Status);
    } catch {
      setLoadError(true);
    }
  }, [url]);

  useEffect(() => {
    setNotice(null);
    setStatus(null);
    void load();
  }, [load]);

  async function grant() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(url, { method: 'POST' });
      const body = await readJson(res);
      if (!body) {
        setNotice({ severity: 'error', text: POST_UNKNOWN });
        await load();
        return;
      }
      if (!res.ok) {
        setNotice({ severity: 'error', text: errorText(body, 'Could not create the account.') });
        await load();
        return;
      }
      if (body.status && typeof body.status === 'object') setStatus(body.status as Status);
      else await load();
      const textedTo = typeof body.textedTo === 'string' && body.textedTo ? body.textedTo : null;
      const emailFailed = `The email failed (${String(body.emailError ?? 'unknown error')}).`;
      const textFailed = body.textError ? ` The text failed (${String(body.textError)}).` : '';
      if (body.emailSent && textedTo) {
        setNotice({ severity: 'success', text: `Emailed ${email} and texted ${textedTo} the login and a temporary password.` });
      } else if (body.emailSent) {
        setNotice({
          severity: textFailed ? 'warning' : 'success',
          text: `Emailed a temporary password to ${email}.${textFailed}`,
        });
      } else if (textedTo) {
        setNotice({ severity: 'warning', text: `${emailFailed} Texted the login and temporary password to ${textedTo} instead.` });
      } else {
        const temp = typeof body.tempPassword === 'string' && body.tempPassword ? body.tempPassword : null;
        setNotice({
          severity: 'warning',
          text: temp
            ? `${emailFailed}${textFailed} Send them this temporary password yourself. It is shown only once: ${temp}`
            : `${emailFailed}${textFailed} Use Resend to try again.`,
        });
      }
    } catch {
      setNotice({ severity: 'error', text: POST_UNKNOWN });
      await load();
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
      const body = await readJson(res);
      if (!body) setNotice({ severity: 'error', text: 'Could not turn off access. Try again.' });
      else if (res.ok) setStatus(body as unknown as Status);
      else setNotice({ severity: 'error', text: errorText(body, 'Could not turn off access.') });
    } catch {
      setNotice({ severity: 'error', text: 'Could not turn off access. Try again.' });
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
            {status?.hasLogin ? 'Turn app access back on' : 'Create app account'}
          </Button>
        )}
      </Box>
      {!email && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Add an email address first. The invite is emailed, and also texted if they have a phone number.
        </Typography>
      )}
      {loadError && (
        <Alert
          severity="error"
          sx={{ mt: 1.5 }}
          action={
            <Button color="inherit" size="small" onClick={() => void load()}>
              Retry
            </Button>
          }
        >
          Could not load app access status.
        </Alert>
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
