'use client';

import { useCallback, useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import ButtonGroup from '@mui/material/ButtonGroup';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import AdsPanel from './AdsPanel';
import LeadsPanel from './LeadsPanel';
import ReportPanel from './ReportPanel';
import {
  kpiFetch,
  shiftDays,
  todayLocalIso,
  type DateRange,
  type KpiAd,
} from './kpi-types';

const PRESETS = [
  { label: '7d', days: 6 },
  { label: '30d', days: 29 },
  { label: '90d', days: 89 },
  { label: '1y', days: 364 },
];

export default function KpiPage() {
  const today = todayLocalIso();
  const [range, setRange] = useState<DateRange>({ from: shiftDays(today, -29), to: today });
  const [tab, setTab] = useState(0);
  const [ads, setAds] = useState<KpiAd[]>([]);
  const [refreshToken, setRefreshToken] = useState(0);

  const refresh = useCallback(() => setRefreshToken((token) => token + 1), []);

  // The ad list drives the pickers on the Leads and Report tabs, so it lives
  // here rather than being fetched three times.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const data = await kpiFetch<{ ads: KpiAd[] }>(
          `/api/kpi/ads?from=${range.from}&to=${range.to}`
        );
        if (!cancelled) setAds(data.ads);
      } catch {
        // The panels surface their own load errors; the pickers just stay empty.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [range.from, range.to, refreshToken]);

  const applyPreset = (days: number) => {
    const to = todayLocalIso();
    setRange({ from: shiftDays(to, -days), to });
  };

  return (
    <Box>
      <Typography variant="h4" sx={{ fontWeight: 700, mb: 0.5 }}>
        KPI
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Instagram ads, the keywords people DM, and how each one actually performed.
      </Typography>

      <Card variant="outlined" sx={{ mb: 3 }}>
        <CardContent>
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            spacing={2}
            alignItems={{ xs: 'stretch', md: 'center' }}
          >
            <TextField
              label="From"
              type="date"
              size="small"
              value={range.from}
              onChange={(event) => setRange({ ...range, from: event.target.value })}
              InputLabelProps={{ shrink: true }}
            />
            <TextField
              label="To"
              type="date"
              size="small"
              value={range.to}
              onChange={(event) => setRange({ ...range, to: event.target.value })}
              InputLabelProps={{ shrink: true }}
            />
            <ButtonGroup size="small" variant="outlined">
              {PRESETS.map((preset) => (
                <Button key={preset.label} onClick={() => applyPreset(preset.days)}>
                  {preset.label}
                </Button>
              ))}
            </ButtonGroup>
            <Box sx={{ flexGrow: 1 }} />
            <Button size="small" onClick={refresh}>
              Refresh
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <Tabs value={tab} onChange={(_event, value) => setTab(value)} sx={{ mb: 3 }}>
        <Tab label="Ads" />
        <Tab label="Leads" />
        <Tab label="Report" />
      </Tabs>

      {tab === 0 && (
        <AdsPanel range={range} onDataChanged={refresh} refreshToken={refreshToken} />
      )}
      {tab === 1 && (
        <LeadsPanel
          range={range}
          ads={ads}
          onDataChanged={refresh}
          refreshToken={refreshToken}
        />
      )}
      {tab === 2 && <ReportPanel range={range} ads={ads} refreshToken={refreshToken} />}
    </Box>
  );
}
