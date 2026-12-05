-- Disposable DB only; use actual application RLS and account FK actions.
BEGIN;
INSERT INTO auth.users (id,email) VALUES
  ('62f27e49-87b4-4000-8000-000000000001','owner.workspace@example.invalid'),
  ('62f27e49-87b4-4000-8000-000000000002','editor.workspace@example.invalid'),
  ('62f27e49-87b4-4000-8000-000000000003','successor.workspace@example.invalid'),
  ('62f27e49-87b4-4000-8000-000000000004','viewer.workspace@example.invalid');
INSERT INTO public.profiles (id,email,display_name)
SELECT id,email,split_part(email, '@', 1) FROM auth.users WHERE email LIKE '%.workspace@example.invalid'
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','62f27e49-87b4-4000-8000-000000000001',true);
SELECT set_config('mk.test.workspace',w.id::text,true) FROM public.create_shared_workspace('Shared fixture') w;
SELECT set_config('mk.test.archive',w.id::text,true) FROM public.create_shared_workspace('Archive fixture') w;
SELECT set_config('mk.test.invite',i.invite_code,true)
FROM public.create_workspace_invite(current_setting('mk.test.workspace')::uuid,'editor') i;
INSERT INTO public.workspace_transactions(workspace_id,tanggal,tipe,kategori,nominal)
SELECT current_setting('mk.test.workspace')::uuid,'2026-12-01','Pemasukan','Fixture',0.10
FROM generate_series(1,101);
DO $$ DECLARE result jsonb;
BEGIN
  result := public.get_workspace_ledger_page(current_setting('mk.test.workspace')::uuid);
  IF result #>> '{summary,net}' <> '10.10' OR (result #>> '{summary,count}')::int <> 101
    THEN RAISE EXCEPTION 'All-time totals must include the 101st entry: %',result->'summary'; END IF;
END $$;
INSERT INTO public.workspace_transactions(workspace_id,tanggal,tipe,kategori,nominal)
SELECT current_setting('mk.test.workspace')::uuid,'2026-12-01','Pemasukan','Fixture',0.10
FROM generate_series(1,900);

SELECT set_config('request.jwt.claim.sub','62f27e49-87b4-4000-8000-000000000002',true);
SELECT * FROM public.join_workspace_by_code(current_setting('mk.test.invite'));
INSERT INTO public.workspace_transactions(workspace_id,tanggal,tipe,kategori,nominal)
VALUES (current_setting('mk.test.workspace')::uuid,'2026-12-02','Pengeluaran','Contribution',0.15);
RESET ROLE;
INSERT INTO public.workspace_members (workspace_id,user_id,role) VALUES
  (current_setting('mk.test.workspace')::uuid,'62f27e49-87b4-4000-8000-000000000003','viewer'),
  (current_setting('mk.test.workspace')::uuid,'62f27e49-87b4-4000-8000-000000000004','viewer'),
  (current_setting('mk.test.archive')::uuid,'62f27e49-87b4-4000-8000-000000000004','viewer');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','62f27e49-87b4-4000-8000-000000000004',true);
DO $$ DECLARE ws uuid := current_setting('mk.test.workspace')::uuid; a jsonb; b jsonb; curs jsonb;
BEGIN
  IF (SELECT role FROM public.get_my_workspaces() WHERE id = ws) <> 'viewer' THEN
    RAISE EXCEPTION 'Workspace list returned a role other than the requesting member role';
  END IF;
  a := public.get_workspace_ledger_page(ws);
  curs := a #> '{transactions,19}';
  b := public.get_workspace_ledger_page(ws,(curs->>'tanggal')::date,(curs->>'created_at')::timestamptz,(curs->>'id')::uuid);
  IF a #>> '{summary,income}' <> '100.10' OR a #>> '{summary,expense}' <> '0.15'
    OR a #>> '{summary,net}' <> '99.95' OR a #>> '{summary,count}' <> '1002'
    OR a->'summary' IS DISTINCT FROM b->'summary' OR jsonb_array_length(b->'transactions') <> 20
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(a->'transactions') x
       JOIN jsonb_array_elements(b->'transactions') y ON x->>'id' = y->>'id') THEN
    RAISE EXCEPTION 'Paginated entries/totals are not stable: %, %', a->'summary', b->'summary';
  END IF;
  IF EXISTS (SELECT 1 FROM public.get_workspace_members_info(ws) x
    WHERE x.email <> '' OR x.display_name LIKE '%.workspace%') THEN
    RAISE EXCEPTION 'Member listing must suppress email and its generated aliases';
  END IF;
END $$;

SELECT set_config('request.jwt.claim.sub','62f27e49-87b4-4000-8000-000000000001',true);
SELECT public.transfer_workspace_ownership(current_setting('mk.test.workspace')::uuid,'62f27e49-87b4-4000-8000-000000000003');
INSERT INTO public.workspace_transactions(workspace_id,tanggal,tipe,kategori,nominal)
VALUES (current_setting('mk.test.archive')::uuid,'2026-12-01','Pemasukan','Archived example',15.25);
SELECT public.archive_shared_workspace(current_setting('mk.test.archive')::uuid);

RESET ROLE;
DELETE FROM auth.users WHERE id = '62f27e49-87b4-4000-8000-000000000002';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.workspace_transactions
    WHERE workspace_id = current_setting('mk.test.workspace')::uuid AND kategori = 'Contribution'
      AND created_by IS NULL AND nominal = 0.15) THEN RAISE EXCEPTION 'Contributor deletion lost or changed shared data'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_invites WHERE invite_code = current_setting('mk.test.invite')
       AND used_by IS NULL AND used_at IS NOT NULL) THEN RAISE EXCEPTION 'Used invite was not safely anonymized'; END IF;
END $$;
DELETE FROM auth.users WHERE id = '62f27e49-87b4-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','62f27e49-87b4-4000-8000-000000000003',true);
DO $$ DECLARE v jsonb; BEGIN
  v := public.get_workspace_ledger_page(current_setting('mk.test.workspace')::uuid);
  IF v->>'archived' <> 'false' OR v->>'role' <> 'owner' OR v #>> '{summary,net}' <> '99.95'
    THEN RAISE EXCEPTION 'Transferred workspace should retain owner, records, and access after former owner deletion'; END IF;
END $$;

RESET ROLE;
DELETE FROM auth.users WHERE id = '62f27e49-87b4-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','62f27e49-87b4-4000-8000-000000000004',true);
DO $$ DECLARE ws uuid := current_setting('mk.test.workspace')::uuid; v jsonb; closed jsonb;
BEGIN
  v := public.get_workspace_ledger_page(ws);
  closed := public.get_workspace_ledger_page(current_setting('mk.test.archive')::uuid);
  IF v->>'archived' <> 'true' OR v #>> '{summary,net}' <> '99.95' OR v #>> '{summary,count}' <> '1002'
     OR closed->>'archived' <> 'true' OR closed #>> '{summary,net}' <> '15.25'
    THEN RAISE EXCEPTION 'Closure or owner deletion did not preserve readable history'; END IF;
  IF public.is_workspace_member(ws,'editor') THEN RAISE EXCEPTION 'Archived workspace must be read-only'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
