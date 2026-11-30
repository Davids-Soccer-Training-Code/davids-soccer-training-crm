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
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PhotoIcon from '@mui/icons-material/Photo';
import VideocamIcon from '@mui/icons-material/Videocam';
import {
  formatDate,
  kpiFetch,
  todayLocalIso,
  type DateRange,
  type KpiAd,
  type KpiMediaType,
} from './kpi-types';

interface AdFormState {
  name: string;
  media_type: KpiMediaType;
  platform: string;
  started_on: string;
  ended_on: string;
  post_url: string;
  notes: string;
  keywords: string;
}

function emptyForm(): AdFormState {
  return {
    name: '',
    media_type: 'photo',
    platform: 'instagram',
    started_on: todayLocalIso(),
    ended_on: '',
    post_url: '',
    notes: '',
    keywords: '',
  };
}

function formFromAd(ad: KpiAd): AdFormState {
  return {
    name: ad.name,
    media_type: ad.media_type,
    platform: ad.platform,
    started_on: ad.started_on,
    ended_on: ad.ended_on ?? '',
    post_url: ad.post_url ?? '',
    notes: ad.notes ?? '',
    keywords: ad.keywords.map((keyword) => keyword.keyword).join(', '),
  };
}

export default function AdsPanel({
  range,
  onDataChanged,
  refreshToken,
}: {
  range: DateRange;
  onDataChanged: () => void;
  refreshToken: number;
}) {
  const [ads, setAds] = useState<KpiAd[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingAd, setEditingAd] = useState<KpiAd | null>(null);
  const [form, setForm] = useState<AdFormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      setLoading(true);
      try {
        const data = await kpiFetch<{ ads: KpiAd[] }>(
          `/api/kpi/ads?from=${range.from}&to=${range.to}`
        );
        if (cancelled) return;
        setAds(data.ads);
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
  }, [range.from, range.to, refreshToken]);

  const keywordCount = useMemo(
    () => ads.reduce((total, ad) => total + ad.keywords.length, 0),
    [ads]
  );

  const openNew = () => {
    setEditingAd(null);
    setForm(emptyForm());
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (ad: KpiAd) => {
    setEditingAd(ad);
    setForm(formFromAd(ad));
    setFormError(null);
    setDialogOpen(true);
  };

  const keywordList = useMemo(
    () =>
      form.keywords
        .split(/[\n,]/)
        .map((keyword) => keyword.trim())
        .filter(Boolean),
    [form.keywords]
  );

  const handleSave = async () => {
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: form.name,
        media_type: form.media_type,
        platform: form.platform,
        started_on: form.started_on,
        ended_on: form.ended_on || null,
        post_url: form.post_url || null,
        notes: form.notes || null,
        keywords: keywordList,
      };

      if (editingAd) {
        await kpiFetch(`/api/kpi/ads/${editingAd.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await kpiFetch('/api/kpi/ads', { method: 'POST', body: JSON.stringify(payload) });
      }

      setDialogOpen(false);
      onDataChanged();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (ad: KpiAd) => {
    const confirmed = window.confirm(
      `Delete "${ad.name}"? Its ${ad.keywords.length} keyword(s) and ${ad.total_leads} lead(s) go with it. This cannot be undone.`
    );
    if (!confirmed) return;

    try {
      await kpiFetch(`/api/kpi/ads/${ad.id}`, { method: 'DELETE' });
      onDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const videoKeywordWarning =
    form.media_type === 'video' && keywordList.length > 1
      ? `A video ad keeps one keyword — only "${keywordList[0]}" will be saved.`
      : null;

  return (
    <Box>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'center' }}
        spacing={2}
        sx={{ mb: 2 }}
      >
        <Typography variant="body2" color="text.secondary">
          {ads.length} ad{ads.length === 1 ? '' : 's'} · {keywordCount} keyword
          {keywordCount === 1 ? '' : 's'} · lead counts below are for{' '}
          {formatDate(range.from)}–{formatDate(range.to)}
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openNew}>
          New ad
        </Button>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {loading ? (
        <Typography color="text.secondary">Loading ads…</Typography>
      ) : ads.length === 0 ? (
        <Card variant="outlined">
          <CardContent>
            <Typography color="text.secondary">
              No ads yet. Add one, give it the keyword(s) you told people to DM, then log the
              people who used them on the Leads tab.
            </Typography>
          </CardContent>
        </Card>
      ) : (
        <Stack spacing={2}>
          {ads.map((ad) => (
            <Card key={ad.id} variant="outlined">
              <CardContent>
                <Stack
                  direction={{ xs: 'column', md: 'row' }}
                  justifyContent="space-between"
                  spacing={2}
                >
                  <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
                      {ad.media_type === 'video' ? (
                        <VideocamIcon fontSize="small" color="primary" />
                      ) : (
                        <PhotoIcon fontSize="small" color="primary" />
                      )}
                      <Typography variant="h6" sx={{ fontWeight: 600 }}>
                        {ad.name}
                      </Typography>
                      {ad.post_url && (
                        <Tooltip title="Open post">
                          <IconButton
                            size="small"
                            component="a"
                            href={ad.post_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <OpenInNewIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </Stack>

                    <Typography variant="body2" color="text.secondary">
                      {ad.platform} · {ad.media_type} · started {formatDate(ad.started_on)}
                      {ad.ended_on ? ` · ended ${formatDate(ad.ended_on)}` : ' · still running'}
                    </Typography>

                    <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
                      {ad.keywords.map((keyword) => (
                        <Chip
                          key={keyword.id}
                          label={keyword.keyword}
                          size="small"
                          color="primary"
                          variant="outlined"
                        />
                      ))}
                    </Stack>

                    {ad.notes && (
                      <Typography variant="body2" sx={{ mt: 1.5, whiteSpace: 'pre-wrap' }}>
                        {ad.notes}
                      </Typography>
                    )}
                  </Box>

                  <Stack
                    direction={{ xs: 'row', md: 'column' }}
                    spacing={2}
                    alignItems={{ xs: 'center', md: 'flex-end' }}
                  >
                    <Box sx={{ textAlign: { xs: 'left', md: 'right' } }}>
                      <Typography variant="h5" sx={{ fontWeight: 700 }}>
                        {ad.range_leads}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        leads in range ({ad.range_responded} replied)
                      </Typography>
                      <Typography variant="caption" display="block" color="text.secondary">
                        {ad.total_leads} all time
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={0.5}>
                      <IconButton size="small" onClick={() => openEdit(ad)}>
                        <EditIcon fontSize="small" />
                      </IconButton>
                      <IconButton size="small" color="error" onClick={() => handleDelete(ad)}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editingAd ? 'Edit ad' : 'New ad'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {formError && <Alert severity="error">{formError}</Alert>}

            <TextField
              label="Ad name"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              fullWidth
              required
              autoFocus
            />

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                select
                label="Type"
                value={form.media_type}
                onChange={(event) =>
                  setForm({ ...form, media_type: event.target.value as KpiMediaType })
                }
                fullWidth
              >
                <MenuItem value="photo">Photo (multiple keywords)</MenuItem>
                <MenuItem value="video">Video (one keyword)</MenuItem>
              </TextField>
              <TextField
                label="Platform"
                value={form.platform}
                onChange={(event) => setForm({ ...form, platform: event.target.value })}
                fullWidth
              />
            </Stack>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Started"
                type="date"
                value={form.started_on}
                onChange={(event) => setForm({ ...form, started_on: event.target.value })}
                fullWidth
                required
                InputLabelProps={{ shrink: true }}
              />
              <TextField
                label="Ended (optional)"
                type="date"
                value={form.ended_on}
                onChange={(event) => setForm({ ...form, ended_on: event.target.value })}
                fullWidth
                InputLabelProps={{ shrink: true }}
              />
            </Stack>

            <TextField
              label={form.media_type === 'video' ? 'Keyword' : 'Keywords (comma separated)'}
              value={form.keywords}
              onChange={(event) => setForm({ ...form, keywords: event.target.value })}
              fullWidth
              required
              multiline
              minRows={2}
              helperText={
                videoKeywordWarning ??
                (form.media_type === 'video'
                  ? 'Reels auto-reply on a single trigger word.'
                  : 'e.g. TRAIN, FOOTWORK, SPEED')
              }
              error={Boolean(videoKeywordWarning)}
            />

            <TextField
              label="Post URL (optional)"
              value={form.post_url}
              onChange={(event) => setForm({ ...form, post_url: event.target.value })}
              fullWidth
            />

            <TextField
              label="Notes (optional)"
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
              fullWidth
              multiline
              minRows={2}
            />

            {editingAd && (
              <Typography variant="caption" color="text.secondary">
                Removing a keyword keeps its leads — they just stop being tied to that keyword.
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving || !form.name.trim() || keywordList.length === 0}
          >
            {saving ? 'Saving…' : editingAd ? 'Save changes' : 'Create ad'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
