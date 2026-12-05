-- Preserve shared financial records when auth accounts are deleted.
-- Ownership can be transferred explicitly; closed/ownerless workspaces are
-- read-only for remaining members. No existing financial rows are rewritten.
BEGIN;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ALTER COLUMN owner_id DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS workspaces_owner_id_fkey,
  ADD CONSTRAINT workspaces_owner_id_fkey FOREIGN KEY (owner_id)
    REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.workspace_transactions
  ALTER COLUMN created_by DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS workspace_transactions_created_by_fkey,
  ADD CONSTRAINT workspace_transactions_created_by_fkey FOREIGN KEY (created_by)
    REFERENCES auth.users(id) ON DELETE SET NULL;

-- Remove references to deleted invitees, without permitting an old invitation
-- to become valid again (see used_at-based eligibility below).
UPDATE public.workspace_invites i SET used_at = coalesce(i.used_at, i.created_at), used_by = NULL
WHERE i.used_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = i.used_by);
ALTER TABLE public.workspace_invites
  DROP CONSTRAINT IF EXISTS workspace_invites_used_by_fkey,
  ADD CONSTRAINT workspace_invites_used_by_fkey FOREIGN KEY (used_by)
    REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_workspaces_owner ON public.workspaces (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workspace_transactions_creator ON public.workspace_transactions (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workspace_invites_used_by ON public.workspace_invites (used_by) WHERE used_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workspace_transactions_cursor
  ON public.workspace_transactions (workspace_id, tanggal DESC, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION public.is_workspace_member(p_workspace_id uuid, p_min_role text DEFAULT 'viewer')
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members m
    JOIN public.workspaces w ON w.id = m.workspace_id
    WHERE m.workspace_id = p_workspace_id AND m.user_id = auth.uid() AND public.is_active_user()
      AND CASE p_min_role
        WHEN 'viewer' THEN m.role IN ('owner', 'editor', 'viewer')
        WHEN 'editor' THEN m.role IN ('owner', 'editor') AND w.owner_id IS NOT NULL AND w.closed_at IS NULL
        WHEN 'owner' THEN m.role = 'owner' AND w.owner_id = auth.uid() AND w.closed_at IS NULL
        ELSE false
      END
  );
$$;

-- Ensure valid open workspace during an invitation acceptance, ordered with
-- account deletion/archival. SECURITY DEFINER used for the lock only.
CREATE OR REPLACE FUNCTION public.guard_workspace_member_insert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public.workspaces
  WHERE id = NEW.workspace_id AND owner_id IS NOT NULL AND closed_at IS NULL
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace ditutup; undangan tidak dapat digunakan.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_workspace_member_insert() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_workspace_member_insert ON public.workspace_members;
CREATE TRIGGER guard_workspace_member_insert BEFORE INSERT ON public.workspace_members
FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_member_insert();

-- Prevent new ledger writes racing closure. Existing rows may still be updated
-- by the foreign key to anonymize a deleted account without modifying values.
CREATE OR REPLACE FUNCTION public.guard_workspace_ledger_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_workspace uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.workspace_id IS DISTINCT FROM NEW.workspace_id THEN
      RAISE EXCEPTION 'Transaksi tidak dapat dipindahkan antar-workspace.' USING ERRCODE = '23514';
    END IF;
    -- Only the FK-driven attribution removal is valid after closure.
    IF OLD.created_by IS NOT NULL AND NEW.created_by IS NULL AND
       (to_jsonb(OLD) - 'created_by') = (to_jsonb(NEW) - 'created_by') AND
       NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.created_by) THEN
      RETURN NEW;
    END IF;
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'Pencatat transaksi tidak dapat diubah.' USING ERRCODE = '23514';
    END IF;
  END IF;
  v_workspace := CASE WHEN TG_OP = 'DELETE' THEN OLD.workspace_id ELSE NEW.workspace_id END;
  PERFORM 1 FROM public.workspaces
  WHERE id = v_workspace AND owner_id IS NOT NULL AND closed_at IS NULL
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace sudah ditutup; transaksi hanya dapat dibaca.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_workspace_ledger_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_workspace_ledger_write ON public.workspace_transactions;
CREATE TRIGGER guard_workspace_ledger_write BEFORE INSERT OR UPDATE OR DELETE ON public.workspace_transactions
FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_ledger_write();

-- Creation and lifecycle operations must keep owner_id and owner membership
-- consistent. Don't leave the old raw delete/update paths usable.
DROP POLICY IF EXISTS workspaces_insert_owner ON public.workspaces;
DROP POLICY IF EXISTS workspaces_update_owner ON public.workspaces;
DROP POLICY IF EXISTS workspaces_delete_owner ON public.workspaces;
REVOKE INSERT, UPDATE, DELETE ON public.workspaces FROM anon, authenticated;
DROP POLICY IF EXISTS workspaces_select_member ON public.workspaces;
CREATE POLICY workspaces_select_member ON public.workspaces
  FOR SELECT TO authenticated USING (public.is_workspace_member(id, 'viewer'));

DROP POLICY IF EXISTS workspace_invites_select_owner ON public.workspace_invites;
CREATE POLICY workspace_invites_select_owner ON public.workspace_invites
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id, 'owner') AND created_by = auth.uid());

CREATE OR REPLACE FUNCTION public.get_my_workspaces()
RETURNS TABLE (id uuid, name text, role text, created_at timestamptz, archived boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
  SELECT w.id, w.name, m.role, w.created_at, (w.closed_at IS NOT NULL OR w.owner_id IS NULL)
  FROM public.workspace_members m JOIN public.workspaces w ON w.id = m.workspace_id
  WHERE m.user_id = auth.uid()
  ORDER BY w.created_at, w.id;
$$;

CREATE OR REPLACE FUNCTION public.archive_shared_workspace(p_workspace_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_ws public.workspaces%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Akun tidak aktif.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ws FROM public.workspaces w WHERE w.id = p_workspace_id FOR UPDATE;
  IF NOT FOUND OR v_ws.owner_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Hanya pemilik workspace yang dapat menutup workspace.' USING ERRCODE = '42501';
  END IF;
  IF v_ws.closed_at IS NULL THEN
    UPDATE public.workspaces SET closed_at = now() WHERE id = p_workspace_id;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_workspace_ownership(p_workspace_id uuid, p_member_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_ws public.workspaces%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Akun tidak aktif.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ws FROM public.workspaces w WHERE w.id = p_workspace_id FOR UPDATE;
  IF NOT FOUND OR v_ws.closed_at IS NOT NULL OR v_ws.owner_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Hanya pemilik workspace aktif yang dapat mengalihkan kepemilikan.' USING ERRCODE = '42501';
  END IF;
  IF p_member_id IS NULL OR p_member_id = auth.uid() THEN
    RAISE EXCEPTION 'Pilih anggota aktif lain.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.workspace_members m JOIN public.profiles p ON p.id = m.user_id
    WHERE m.workspace_id = p_workspace_id AND m.user_id = p_member_id AND p.status = 'active'
    FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pilih anggota aktif lain.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.workspace_members m SET role = 'editor'
    WHERE m.workspace_id = p_workspace_id AND m.user_id = auth.uid();
  UPDATE public.workspace_members m SET role = 'owner'
    WHERE m.workspace_id = p_workspace_id AND m.user_id = p_member_id;
  UPDATE public.workspaces SET owner_id = p_member_id WHERE id = p_workspace_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_workspace_by_code(p_invite_code text)
RETURNS TABLE (workspace_id uuid, name text, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_invite_code, '')));
  v_inv public.workspace_invites%ROWTYPE;
  v_ws_name text;
  v_role text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Akun tidak aktif.' USING ERRCODE = '42501';
  END IF;
  IF v_code = '' THEN RAISE EXCEPTION 'Kode undangan wajib diisi.'; END IF;

  SELECT * INTO v_inv FROM public.workspace_invites i WHERE i.invite_code = v_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kode undangan tidak ditemukan.'; END IF;
  IF v_inv.used_at IS NOT NULL OR v_inv.used_by IS NOT NULL THEN
    RAISE EXCEPTION 'Kode undangan sudah digunakan.';
  END IF;
  IF v_inv.expires_at <= now() THEN RAISE EXCEPTION 'Kode undangan sudah kedaluwarsa.'; END IF;

  SELECT w.name INTO v_ws_name FROM public.workspaces w
  WHERE w.id = v_inv.workspace_id AND w.closed_at IS NULL AND w.owner_id = v_inv.created_by FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kode undangan tidak lagi aktif.' USING ERRCODE = '55000'; END IF;

  SELECT m.role INTO v_role FROM public.workspace_members m
    WHERE m.workspace_id = v_inv.workspace_id AND m.user_id = v_uid;
  IF FOUND THEN
    RETURN QUERY SELECT v_inv.workspace_id, v_ws_name, v_role;
    RETURN;
  END IF;

  INSERT INTO public.workspace_members (workspace_id, user_id, role)
    VALUES (v_inv.workspace_id, v_uid, v_inv.role)
    ON CONFLICT ON CONSTRAINT workspace_members_pkey DO NOTHING;
  IF NOT FOUND THEN
    SELECT m.role INTO v_role FROM public.workspace_members m
      WHERE m.workspace_id = v_inv.workspace_id AND m.user_id = v_uid;
    RETURN QUERY SELECT v_inv.workspace_id, v_ws_name, v_role;
    RETURN;
  END IF;

  UPDATE public.workspace_invites SET used_by = v_uid, used_at = now() WHERE id = v_inv.id;
  RETURN QUERY SELECT v_inv.workspace_id, v_ws_name, v_inv.role;
END;
$$;

-- Keep the old function's shape for older clients, but never return email.
-- Display names explicitly derived from email's local part are hidden too.
CREATE OR REPLACE FUNCTION public.get_workspace_members_info(p_workspace_id uuid)
RETURNS TABLE (user_id uuid, role text, joined_at timestamptz, display_name text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_workspace_member(p_workspace_id, 'viewer') THEN
    RAISE EXCEPTION 'Anda bukan anggota workspace ini.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT m.user_id, m.role, m.joined_at,
    CASE WHEN nullif(trim(p.display_name), '') IS NULL OR position('@' IN p.display_name) > 0
      OR lower(trim(p.display_name)) = lower(split_part(coalesce(p.email, ''), '@', 1))
      THEN 'Anggota' ELSE trim(p.display_name) END,
    ''::text
  FROM public.workspace_members m LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.workspace_id = p_workspace_id
  ORDER BY (m.role = 'owner') DESC, m.joined_at ASC, m.user_id ASC;
END;
$$;

-- Read exact totals and the selected chronological page on the same MVCC
-- snapshot. A text representation preserves cents above JS safe integers.
CREATE OR REPLACE FUNCTION public.get_workspace_ledger_page(
  p_workspace_id uuid, p_before_date date DEFAULT NULL, p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL, p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 100));
  v_result jsonb;
BEGIN
  IF NOT public.is_workspace_member(p_workspace_id, 'viewer') THEN
    RAISE EXCEPTION 'Anda bukan anggota workspace ini.' USING ERRCODE = '42501';
  END IF;
  IF num_nonnulls(p_before_date, p_before_created_at, p_before_id) NOT IN (0, 3) THEN
    RAISE EXCEPTION 'Posisi halaman tidak valid.' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object(
    'archived', (w.closed_at IS NOT NULL OR w.owner_id IS NULL),
    'role', m.role,
    'summary', jsonb_build_object(
      'income', totals.income::text, 'expense', totals.expense::text,
      'net', (totals.income - totals.expense)::text, 'count', totals.n),
    'transactions', page.items,
    'has_more', page.n > v_limit
  )
  INTO v_result
  FROM public.workspaces w
  JOIN public.workspace_members m ON m.workspace_id = w.id AND m.user_id = auth.uid()
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(t.nominal) FILTER (WHERE t.tipe = 'Pemasukan'), 0) AS income,
           coalesce(sum(t.nominal) FILTER (WHERE t.tipe = 'Pengeluaran'), 0) AS expense, count(*) AS n
    FROM public.workspace_transactions t WHERE t.workspace_id = w.id
  ) totals
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'tanggal', x.tanggal, 'created_at', x.created_at,
      'tipe', x.tipe, 'kategori', x.kategori, 'nominal', x.nominal::text, 'keterangan', x.keterangan
    ) ORDER BY x.tanggal DESC, x.created_at DESC, x.id DESC) FILTER (WHERE x.position <= v_limit), '[]'::jsonb) AS items,
      count(*) AS n
    FROM (
      SELECT t.*, row_number() OVER (ORDER BY t.tanggal DESC, t.created_at DESC, t.id DESC) AS position
      FROM public.workspace_transactions t WHERE t.workspace_id = w.id
        AND (p_before_date IS NULL OR (t.tanggal, t.created_at, t.id) < (p_before_date, p_before_created_at, p_before_id))
      ORDER BY t.tanggal DESC, t.created_at DESC, t.id DESC LIMIT v_limit + 1
    ) x
  ) page
  WHERE w.id = p_workspace_id;
  IF v_result IS NULL THEN RAISE EXCEPTION 'Workspace tidak tersedia.' USING ERRCODE = '42501'; END IF;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_workspaces(), public.archive_shared_workspace(uuid),
  public.transfer_workspace_ownership(uuid, uuid), public.get_workspace_ledger_page(uuid, date, timestamptz, uuid, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_workspaces(), public.archive_shared_workspace(uuid),
  public.transfer_workspace_ownership(uuid, uuid), public.get_workspace_ledger_page(uuid, date, timestamptz, uuid, integer)
  TO authenticated;

COMMIT;
