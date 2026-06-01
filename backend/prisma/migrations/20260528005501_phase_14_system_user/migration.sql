-- Phase 14: reserved system user for automated operations (feature flag seed audit, etc.)
-- INSERT IF NOT EXISTS — safe to re-run.
INSERT INTO "iam"."users" (id, email, password, name, role, status, deleted, created_at, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000000',
  'system@flash-sale.local',
  '__no_login__',
  'System',
  'ADMIN',
  1,
  0,
  NOW(),
  NOW()
)
ON CONFLICT (id) DO NOTHING;
