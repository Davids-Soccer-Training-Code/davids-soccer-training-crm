'use client';

import { useEffect, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import MenuItem from '@mui/material/MenuItem';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Paper from '@mui/material/Paper';
import Chip from '@mui/material/Chip';
import Switch from '@mui/material/Switch';
import IconButton from '@mui/material/IconButton';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import {
  datetimeLocalToIso,
  formatDateTime,
  kpiFetch,
  nowDatetimeLocal,
  toDatetimeLocalInput,
  type DateRange,
  type KpiAd,
  type KpiLead,
  type KpiWorthValue,
} from './kpi-types';

const PAGE_SIZE = 50;

interface LeadFormState {
  ad_id: string;
  keyword_id: string;
  instagram_username: string;
  used_at: string;
  responded: boolean;
  worth_it: '' | KpiWorthValue;
  notes: string;
}

function emptyForm(ads: KpiAd[]): LeadFormState {
  const firstAd = ads[0];
  return {
    ad_id: firstAd ? String(firstAd.id) : '',
    keyword_id: firstAd?.keywords[0] ? String(firstAd.keywords[0].id) : '',
    instagram_username: '',
    used_at: nowDatetimeLocal(),
    responded: false,
    worth_it: '',
    notes: '',
  };
}

function formFromLead(lead: KpiLead): LeadFormState {
  return {
    ad_id: String(lead.ad_id),
    keyword_id: lead.keyword_id == null ? '' : String(lead.keyword_id),
    instagram_username: lead.instagram_username,
    used_at: toDatetimeLocalInput(lead.used_at),
    responded: lead.responded,
    worth_it: lead.worth_it ?? '',
    notes: lead.notes ?? '',
  };
}

const WORTH_COLORS: Record<KpiWorthValue, 'success' | 'error' | 'warning'> = {
  yes: 'success',
  no: 'error',
  maybe: 'warning',
};

export default function LeadsPanel({
  range,
  ads,
  onDataChanged,
  refreshToken,
}: {
  range: DateRange;
  ads: KpiAd[];
  onDataChanged: () => void;
  refreshToken: number;
}) {
  const [leads, setLeads] = useState<KpiLead[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(0);
  const [adFilter, setAdFilter] = useState('');
  const [respondedFilter, setRespondedFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<KpiLead | null>(null);
  const [form, setForm] = useState<LeadFormState>(() => emptyForm([]));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setPage(0);
  }, [range.from, range.to, adFilter, respondedFilter]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      setLoading(true);
      const params = new URLSearchParams({
        from: range.from,
        to: range.to,
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      if (adFilter) params.set('ad_id', adFilter);
      if (respondedFilter) params.set('responded', respondedFilter);

      try {
        const data = await kpiFetch<{ leads: KpiLead[]; total_count: number }>(
          `/api/kpi/leads?${params.toString()}`
        );
        if (cancelled) return;
        setLeads(data.leads);
        setTotalCount(data.total_count);
        setError(null);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [range.from, range.to, adFilter, respondedFilter, page, refreshToken]);

  const selectedAd = useMemo(
    () => ads.find((ad) => String(ad.id) === form.ad_id) ?? null,
    [ads, form.ad_id]
  );

  const openNew = () => {
    setEditingLead(null);
    setForm(emptyForm(adFilter ? ads.filter((ad) => String(ad.id) === adFilter) : ads));
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (lead: KpiLead) => {
    setEditingLead(lead);
    setForm(formFromLead(lead));
    setFormError(null);
    setDialogOpen(true);
  };

  const handleAdChange = (adId: string) => {
    const nextAd = ads.find((ad) => String(ad.id) === adId) ?? null;
    setForm({
      ...form,
      ad_id: adId,
      keyword_id: nextAd?.keywords[0] ? String(nextAd.keywords[0].id) : '',
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        ad_id: Number(form.ad_id),
        keyword_id: form.keyword_id ? Number(form.keyword_id) : null,
        instagram_username: form.instagram_username,
        used_at: datetimeLocalToIso(form.used_at),
        responded: form.responded,
        worth_it: form.worth_it || null,
        notes: form.notes || null,
      };

      if (editingLead) {
        await kpiFetch(`/api/kpi/leads/${editingLead.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await kpiFetch('/api/kpi/leads', { method: 'POST', body: JSON.stringify(payload) });
      }

      setDialogOpen(false);
      onDataChanged();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const toggleResponded = async (lead: KpiLead) => {
    // Flip it locally first so the switch doesn't lag a round trip behind.
    setLeads((current) =>
      current.map((row) => (row.id === lead.id ? { ...row, responded: !row.responded } : row))
    );
    try {
      await kpiFetch(`/api/kpi/leads/${lead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ responded: !lead.responded }),
      });
      onDataChanged();
    } catch (err) {
      setLeads((current) =>
        current.map((row) => (row.id === lead.id ? { ...row, responded: lead.responded } : row))
      );
      setError((err as Error).message);
    }
  };

  const handleDelete = async (lead: KpiLead) => {
    if (!window.confirm(`Delete lead @${lead.instagram_username}? This cannot be undone.`)) return;
    try {
      await kpiFetch(`/api/kpi/leads/${lead.id}`, { method: 'DELETE' });
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <Box>
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={2}
        alignItems={{ xs: 'stretch', md: 'center' }}
        sx={{ mb: 2 }}
      >
        <TextField
          select
          size="small"
          label="Ad"
          value={adFilter}
          onChange={(event) => setAdFilter(event.target.value)}
          sx={{ minWidth: 200 }}
        >
          <MenuItem value="">All ads</MenuItem>
          {ads.map((ad) => (
            <MenuItem key={ad.id} value={String(ad.id)}>
              {ad.name}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          select
          size="small"
          label="Replied"
          value={respondedFilter}
          onChange={(event) => setRespondedFilter(event.target.value)}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="">Everyone</MenuItem>
          <MenuItem value="false">Not replied yet</MenuItem>
          <MenuItem value="true">Replied</MenuItem>
        </TextField>

        <Box sx={{ flexGrow: 1 }} />

        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={openNew}
          disabled={ads.length === 0}
        >
          Log lead
        </Button>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {ads.length === 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Add an ad first — leads attach to an ad and one of its keywords.
        </Alert>
      )}

      <Card variant="outlined">
        <CardContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {loading ? 'Loading…' : `${totalCount} lead${totalCount === 1 ? '' : 's'} in range`}
          </Typography>

          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Instagram</TableCell>
                  <TableCell>Ad</TableCell>
                  <TableCell>Keyword</TableCell>
                  <TableCell>When</TableCell>
                  <TableCell align="center">Replied</TableCell>
                  <TableCell>Worth it</TableCell>
                  <TableCell>Notes</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {leads.length === 0 && !loading && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <Typography color="text.secondary" sx={{ py: 2 }}>
                        No leads in this date range.
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}

                {leads.map((lead) => (
                  <TableRow key={lead.id} hover>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Typography variant="body2" sx={{ fontWeight: 500 }}>
                          @{lead.instagram_username}
                        </Typography>
                        <Tooltip title="Open profile">
                          <IconButton
                            size="small"
                            component="a"
                            href={`https://instagram.com/${lead.instagram_username}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <OpenInNewIcon sx={{ fontSize: 14 }} />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                    <TableCell>{lead.ad_name}</TableCell>
                    <TableCell>
                      {lead.keyword ? (
                        <Chip label={lead.keyword} size="small" variant="outlined" />
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          —
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{formatDateTime(lead.used_at)}</TableCell>
                    <TableCell align="center">
                      <Switch
                        size="small"
                        checked={lead.responded}
                        onChange={() => toggleResponded(lead)}
                      />
                    </TableCell>
                    <TableCell>
                      {lead.worth_it ? (
                        <Chip
                          label={lead.worth_it}
                          size="small"
                          color={WORTH_COLORS[lead.worth_it]}
                        />
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          —
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ maxWidth: 240 }}>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                        {lead.notes || '—'}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <IconButton size="small" onClick={() => openEdit(lead)}>
                        <EditIcon fontSize="small" />
                      </IconButton>
                      <IconButton size="small" color="error" onClick={() => handleDelete(lead)}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {totalCount > PAGE_SIZE && (
            <Stack direction="row" spacing={2} alignItems="center" justifyContent="flex-end" sx={{ mt: 2 }}>
              <Button size="small" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Typography variant="body2" color="text.secondary">
                Page {page + 1} of {pageCount}
              </Typography>
              <Button
                size="small"
                disabled={page + 1 >= pageCount}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </Stack>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editingLead ? 'Edit lead' : 'Log lead'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {formError && <Alert severity="error">{formError}</Alert>}

            <TextField
              select
              label="Ad"
              value={form.ad_id}
              onChange={(event) => handleAdChange(event.target.value)}
              fullWidth
              required
            >
              {ads.map((ad) => (
                <MenuItem key={ad.id} value={String(ad.id)}>
                  {ad.name}
                </MenuItem>
              ))}
            </TextField>

            <TextField
              select
              label="Keyword they used"
              value={form.keyword_id}
              onChange={(event) => setForm({ ...form, keyword_id: event.target.value })}
              fullWidth
              helperText={
                selectedAd && selectedAd.keywords.length === 0
                  ? 'This ad has no keywords yet.'
                  : undefined
              }
            >
              <MenuItem value="">Not sure / none</MenuItem>
              {(selectedAd?.keywords ?? []).map((keyword) => (
                <MenuItem key={keyword.id} value={String(keyword.id)}>
                  {keyword.keyword}
                </MenuItem>
              ))}
            </TextField>

            <TextField
              label="Instagram username"
              value={form.instagram_username}
              onChange={(event) => setForm({ ...form, instagram_username: event.target.value })}
              fullWidth
              required
              placeholder="username"
            />

            <TextField
              label="Day / time they used it"
              type="datetime-local"
              value={form.used_at}
              onChange={(event) => setForm({ ...form, used_at: event.target.value })}
              fullWidth
              required
              InputLabelProps={{ shrink: true }}
              helperText="Arizona time"
            />

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
              <TextField
                select
                label="Worth it?"
                value={form.worth_it}
                onChange={(event) =>
                  setForm({ ...form, worth_it: event.target.value as '' | KpiWorthValue })
                }
                fullWidth
              >
                <MenuItem value="">Not judged yet</MenuItem>
                <MenuItem value="yes">Yes</MenuItem>
                <MenuItem value="maybe">Maybe</MenuItem>
                <MenuItem value="no">No</MenuItem>
              </TextField>

              <Stack direction="row" alignItems="center" spacing={1} sx={{ minWidth: 170 }}>
                <Switch
                  checked={form.responded}
                  onChange={(event) => setForm({ ...form, responded: event.target.checked })}
                />
                <Typography variant="body2">They replied to me</Typography>
              </Stack>
            </Stack>

            <TextField
              label="Notes"
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
              fullWidth
              multiline
              minRows={2}
              placeholder="Age group, what they asked about, whether they're worth chasing…"
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving || !form.ad_id || !form.instagram_username.trim() || !form.used_at}
          >
            {saving ? 'Saving…' : editingLead ? 'Save changes' : 'Add lead'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
