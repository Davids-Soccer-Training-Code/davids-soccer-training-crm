export type KpiMediaType = 'photo' | 'video';
export type KpiWorthValue = 'yes' | 'no' | 'maybe';

export interface KpiKeyword {
  id: number;
  keyword: string;
}

export interface KpiAd {
  id: number;
  name: string;
  media_type: KpiMediaType;
  platform: string;
  started_on: string;
  ended_on: string | null;
  post_url: string | null;
  notes: string | null;
  keywords: KpiKeyword[];
  total_leads: number;
  range_leads: number;
  range_responded: number;
}

export interface KpiLead {
  id: number;
  ad_id: number;
  ad_name: string;
  media_type: KpiMediaType;
  keyword_id: number | null;
  keyword: string | null;
  instagram_username: string;
  used_at: string;
  responded: boolean;
  worth_it: KpiWorthValue | null;
  notes: string | null;
}

export interface KpiReportTotals {
  leads: number;
  responded: number;
  response_rate: number;
  worth_yes: number;
  worth_no: number;
  worth_maybe: number;
  unique_people: number;
  ads_with_leads: number;
}

export interface KpiReportAd {
  ad_id: number;
  name: string;
  media_type: KpiMediaType;
  platform: string;
  started_on: string;
  ended_on: string | null;
  post_url: string | null;
  keyword_count: number;
  leads: number;
  responded: number;
  response_rate: number;
  worth_yes: number;
  worth_no: number;
  worth_maybe: number;
  first_lead_at: string | null;
  last_lead_at: string | null;
}

export interface KpiReportKeyword {
  ad_id: number;
  ad_name: string;
  media_type: KpiMediaType;
  keyword_id: number | null;
  keyword: string | null;
  started_on: string;
  leads: number;
  responded: number;
  response_rate: number;
  worth_yes: number;
  worth_no: number;
  worth_maybe: number;
  share_of_leads: number;
  first_lead_at: string | null;
  last_lead_at: string | null;
}

export interface KpiReport {
  range: { from: string; to: string };
  totals: KpiReportTotals;
  ads: KpiReportAd[];
  keywords: KpiReportKeyword[];
}

export interface DateRange {
  from: string;
  to: string;
}

/** Throws with the API's own message so callers can surface it directly. */
export async function kpiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...init?.headers } : init?.headers,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : 'Request failed';
    throw new Error(message);
  }
  return payload as T;
}

export function todayLocalIso(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60 * 1000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

export function shiftDays(dateString: string, days: number): string {
  const base = new Date(`${dateString}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function formatDate(dateValue: string | null): string {
  if (!dateValue) return '—';
  const parts = dateValue.slice(0, 10).split('-');
  if (parts.length !== 3) return dateValue;
  return `${Number(parts[1])}/${Number(parts[2])}/${parts[0]}`;
}

export function formatDateTime(isoString: string | null): string {
  if (!isoString) return '—';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString('en-US', {
    timeZone: 'America/Phoenix',
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** TIMESTAMPTZ from the API → the value a datetime-local input expects (Arizona). */
export function toDatetimeLocalInput(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Phoenix',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(parsed);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

/** Arizona has no DST, so a datetime-local value is always UTC-7. */
export function datetimeLocalToIso(value: string): string {
  if (!value) return '';
  const parsed = new Date(`${value}:00-07:00`);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString();
}

export function nowDatetimeLocal(): string {
  return toDatetimeLocalInput(new Date().toISOString());
}
