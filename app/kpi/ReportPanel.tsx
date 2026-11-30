'use client';

import { useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Paper from '@mui/material/Paper';
import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import LinearProgress from '@mui/material/LinearProgress';
import TextField from '@mui/material/TextField';
import MenuItem from '@mui/material/MenuItem';
import {
  formatDate,
  formatDateTime,
  kpiFetch,
  type DateRange,
  type KpiAd,
  type KpiReport,
} from './kpi-types';

function StatTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <Card variant="outlined" sx={{ flex: '1 1 160px', minWidth: 150 }}>
      <CardContent>
        <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase' }}>
          {label}
        </Typography>
        <Typography variant="h4" sx={{ fontWeight: 700, mt: 0.5 }}>
          {value}
        </Typography>
        {hint && (
          <Typography variant="caption" color="text.secondary">
            {hint}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}

export default function ReportPanel({
  range,
  ads,
  refreshToken,
}: {
  range: DateRange;
  ads: KpiAd[];
  refreshToken: number;
}) {
  const [report, setReport] = useState<KpiReport | null>(null);
  const [adFilter, setAdFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      setLoading(true);
      const params = new URLSearchParams({ from: range.from, to: range.to });
      if (adFilter) params.set('ad_id', adFilter);

      try {
        const data = await kpiFetch<KpiReport>(`/api/kpi/report?${params.toString()}`);
        if (cancelled) return;
        setReport(data);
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
  }, [range.from, range.to, adFilter, refreshToken]);

  if (error) {
    return <Alert severity="error">{error}</Alert>;
  }

  if (!report) {
    return <Typography color="text.secondary">Loading report…</Typography>;
  }

  const { totals } = report;
  const multiKeywordAdIds = new Set(
    report.ads.filter((ad) => ad.keyword_count > 1).map((ad) => ad.ad_id)
  );

  return (
    <Box>
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={2}
        alignItems={{ xs: 'stretch', md: 'center' }}
        sx={{ mb: 2 }}
      >
        <Typography variant="body2" color="text.secondary">
          {formatDate(report.range.from)} – {formatDate(report.range.to)}
          {loading ? ' · refreshing…' : ''}
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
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
      </Stack>

      <Stack direction="row" spacing={2} sx={{ flexWrap: 'wrap', gap: 2, mb: 3 }}>
        <StatTile label="Leads" value={totals.leads} hint={`${totals.unique_people} unique people`} />
        <StatTile
          label="Replied"
          value={`${totals.response_rate}%`}
          hint={`${totals.responded} of ${totals.leads}`}
        />
        <StatTile label="Worth it" value={totals.worth_yes} hint={`${totals.worth_maybe} maybe`} />
        <StatTile label="Not worth it" value={totals.worth_no} />
        <StatTile label="Ads pulling leads" value={totals.ads_with_leads} hint={`${report.ads.length} tracked`} />
      </Stack>

      <Card variant="outlined" sx={{ mb: 3 }}>
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 600, mb: 1.5 }}>
            By ad
          </Typography>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Ad</TableCell>
                  <TableCell>Type</TableCell>
                  <TableCell>Started</TableCell>
                  <TableCell align="right">Keywords</TableCell>
                  <TableCell align="right">Leads</TableCell>
                  <TableCell align="right">Replied</TableCell>
                  <TableCell align="right">Worth it</TableCell>
                  <TableCell>Last lead</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.ads.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <Typography color="text.secondary" sx={{ py: 2 }}>
                        No ads tracked yet.
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
                {report.ads.map((ad) => (
                  <TableRow key={ad.ad_id} hover>
                    <TableCell sx={{ fontWeight: 500 }}>{ad.name}</TableCell>
                    <TableCell>{ad.media_type}</TableCell>
                    <TableCell>{formatDate(ad.started_on)}</TableCell>
                    <TableCell align="right">{ad.keyword_count}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>
                      {ad.leads}
                    </TableCell>
                    <TableCell align="right">
                      {ad.responded} ({ad.response_rate}%)
                    </TableCell>
                    <TableCell align="right">
                      {ad.worth_yes} / {ad.worth_maybe} / {ad.worth_no}
                    </TableCell>
                    <TableCell>{formatDateTime(ad.last_lead_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
            Worth it column reads yes / maybe / no.
          </Typography>
        </CardContent>
      </Card>

      <Card variant="outlined">
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 600, mb: 0.5 }}>
            By keyword
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Which keyword actually pulled the DMs — the part that matters on a photo ad running
            several at once.
          </Typography>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Keyword</TableCell>
                  <TableCell>Ad</TableCell>
                  <TableCell align="right">Leads</TableCell>
                  <TableCell sx={{ width: 160 }}>Share of leads</TableCell>
                  <TableCell align="right">Replied</TableCell>
                  <TableCell align="right">Worth it</TableCell>
                  <TableCell>Last lead</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.keywords.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7}>
                      <Typography color="text.secondary" sx={{ py: 2 }}>
                        No keywords yet.
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
                {report.keywords.map((row) => (
                  <TableRow key={`${row.ad_id}-${row.keyword_id}`} hover>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Chip label={row.keyword ?? '—'} size="small" variant="outlined" />
                        {multiKeywordAdIds.has(row.ad_id) && (
                          <Typography variant="caption" color="text.secondary">
                            multi
                          </Typography>
                        )}
                      </Stack>
                    </TableCell>
                    <TableCell>{row.ad_name}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>
                      {row.leads}
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <LinearProgress
                          variant="determinate"
                          value={Math.min(100, row.share_of_leads)}
                          sx={{ flexGrow: 1, height: 6, borderRadius: 3 }}
                        />
                        <Typography variant="caption" color="text.secondary" sx={{ minWidth: 38 }}>
                          {row.share_of_leads}%
                        </Typography>
                      </Stack>
                    </TableCell>
                    <TableCell align="right">
                      {row.responded} ({row.response_rate}%)
                    </TableCell>
                    <TableCell align="right">
                      {row.worth_yes} / {row.worth_maybe} / {row.worth_no}
                    </TableCell>
                    <TableCell>{formatDateTime(row.last_lead_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>
    </Box>
  );
}
