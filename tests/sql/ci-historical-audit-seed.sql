-- Use the real audit INSERT/hash trigger on one synthetic historical event.
-- Legacy migration 20261130120000 assumes the audit sequence has at least
-- one row (setval(0) is invalid for its default sequence). Do not modify
-- that shipped migration or confuse this seeded baseline with an entirely
-- empty installation.
INSERT INTO public.admin_audit_logs(action)
VALUES ('synthetic_ci_historical_audit_seed');
