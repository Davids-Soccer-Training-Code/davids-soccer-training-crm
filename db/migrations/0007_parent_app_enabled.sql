-- The "app profile" switch. The training app lets a parent log in only when
-- this is true and an app_logins row exists for them. Credentials are kept out
-- of this table on purpose: several CRM routes send SELECT * rows from
-- crm_parents to the browser.
ALTER TABLE crm_parents ADD COLUMN IF NOT EXISTS app_enabled BOOLEAN NOT NULL DEFAULT false
