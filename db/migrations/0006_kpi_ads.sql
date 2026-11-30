-- KPI tracking for Instagram ads and the leads each keyword brings in.
-- Mirrors ensureKpiSchema() in lib/kpi-db.ts.

CREATE TABLE IF NOT EXISTS crm_kpi_ads (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
  platform TEXT NOT NULL DEFAULT 'instagram',
  started_on DATE NOT NULL,
  ended_on DATE,
  post_url TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS crm_kpi_ad_keywords (
  id BIGSERIAL PRIMARY KEY,
  ad_id BIGINT NOT NULL REFERENCES crm_kpi_ads(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS crm_kpi_leads (
  id BIGSERIAL PRIMARY KEY,
  ad_id BIGINT NOT NULL REFERENCES crm_kpi_ads(id) ON DELETE CASCADE,
  keyword_id BIGINT REFERENCES crm_kpi_ad_keywords(id) ON DELETE SET NULL,
  instagram_username TEXT NOT NULL,
  used_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded BOOLEAN NOT NULL DEFAULT FALSE,
  worth_it TEXT CHECK (worth_it IN ('yes', 'no', 'maybe')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_kpi_ad_keywords_unique
  ON crm_kpi_ad_keywords (ad_id, lower(keyword));

CREATE INDEX IF NOT EXISTS idx_crm_kpi_leads_ad
  ON crm_kpi_leads (ad_id, used_at DESC);

CREATE INDEX IF NOT EXISTS idx_crm_kpi_leads_keyword
  ON crm_kpi_leads (keyword_id);

CREATE INDEX IF NOT EXISTS idx_crm_kpi_leads_used_at
  ON crm_kpi_leads (used_at DESC);
