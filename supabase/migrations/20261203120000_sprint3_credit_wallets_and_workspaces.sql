-- ============================================================
-- Sprint 3: Dompet Kartu Kredit / PayLater & Shared Workspaces
-- (additive, idempotent, RLS multi-member zero recursion)
-- ============================================================
BEGIN;

-- 1. Credit Card & PayLater wallet columns and kind constraint
ALTER TABLE public.wallets DROP CONSTRAINT IF EXISTS wallets_kind_check;
ALTER TABLE public.wallets
  ADD CONSTRAINT wallets_kind_check
  CHECK (kind IN ('bank', 'cash', 'ewallet', 'credit_card', 'paylater'));

ALTER TABLE public.wallets
  ADD COLUMN IF NOT EXISTS credit_limit numeric(20,2),
  ADD COLUMN IF NOT EXISTS billing_day smallint,
  ADD COLUMN IF NOT EXISTS due_day smallint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wallets_credit_limit_nonnegative') THEN
    ALTER TABLE public.wallets
      ADD CONSTRAINT wallets_credit_limit_nonnegative
      CHECK (credit_limit IS NULL OR credit_limit >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wallets_billing_day_range') THEN
    ALTER TABLE public.wallets
      ADD CONSTRAINT wallets_billing_day_range
      CHECK (billing_day IS NULL OR (billing_day BETWEEN 1 AND 31));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wallets_due_day_range') THEN
    ALTER TABLE public.wallets
      ADD CONSTRAINT wallets_due_day_range
      CHECK (due_day IS NULL OR (due_day BETWEEN 1 AND 31));
  END IF;
END $$;

-- 2. Shared Workspace tables
CREATE TABLE IF NOT EXISTS public.workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workspace_members (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_members_pkey PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.workspace_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  invite_code text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'editor' CHECK (role IN ('editor', 'viewer')),
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  used_by uuid,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workspace_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  tanggal date NOT NULL,
  tipe text NOT NULL CHECK (tipe IN ('Pemasukan', 'Pengeluaran')),
  kategori text NOT NULL CHECK (char_length(trim(kategori)) BETWEEN 1 AND 80),
  nominal numeric(20,2) NOT NULL CHECK (nominal > 0),
  keterangan text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user_id
  ON public.workspace_members (user_id, workspace_id);

CREATE INDEX IF NOT EXISTS idx_workspace_transactions_ws_date
  ON public.workspace_transactions (workspace_id, tanggal DESC, id);

CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws
  ON public.workspace_invites (workspace_id, expires_at DESC);

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_transactions ENABLE ROW LEVEL SECURITY;

-- 3. Zero-recursion membership helper & RPCs (pinned search_path)
CREATE OR REPLACE FUNCTION public.is_workspace_member(
  p_workspace_id uuid,
  p_min_role text DEFAULT 'viewer'
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members m
    WHERE m.workspace_id = p_workspace_id
      AND m.user_id = auth.uid()
      AND public.is_active_user()
      AND (
        CASE p_min_role
          WHEN 'owner' THEN m.role = 'owner'
          WHEN 'editor' THEN m.role IN ('owner', 'editor')
          ELSE m.role IN ('owner', 'editor', 'viewer')
        END
      )
  );
$$;

REVOKE ALL ON FUNCTION public.is_workspace_member(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_shared_workspace(p_name text)
RETURNS TABLE (id uuid, name text, owner_id uuid, role text, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_name text := trim(coalesce(p_name, ''));
  v_ws public.workspaces%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Akun tidak aktif atau belum terautentikasi.';
  END IF;
  IF char_length(v_name) < 1 OR char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'Nama workspace harus 1 sampai 80 karakter.';
  END IF;

  INSERT INTO public.workspaces (name, owner_id)
  VALUES (v_name, v_uid)
  RETURNING * INTO v_ws;

  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_ws.id, v_uid, 'owner')
  ON CONFLICT ON CONSTRAINT workspace_members_pkey DO NOTHING;

  RETURN QUERY
  SELECT v_ws.id, v_ws.name, v_ws.owner_id, 'owner'::text, v_ws.created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_shared_workspace(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_shared_workspace(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_workspace_invite(
  p_workspace_id uuid,
  p_role text DEFAULT 'editor'
)
RETURNS TABLE (invite_code text, role text, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := CASE WHEN lower(trim(coalesce(p_role, 'editor'))) = 'viewer' THEN 'viewer' ELSE 'editor' END;
  v_code text;
  v_exp timestamptz := now() + interval '7 days';
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Akun tidak aktif.';
  END IF;
  IF NOT public.is_workspace_member(p_workspace_id, 'owner') THEN
    RAISE EXCEPTION 'Hanya pemilik workspace yang dapat membuat kode undangan.';
  END IF;

  v_code := 'MK-' || upper(encode(extensions.gen_random_bytes(5), 'hex'));
  INSERT INTO public.workspace_invites (workspace_id, invite_code, role, created_by, expires_at)
  VALUES (p_workspace_id, v_code, v_role, v_uid, v_exp);

  RETURN QUERY SELECT v_code, v_role, v_exp;
END;
$$;

REVOKE ALL ON FUNCTION public.create_workspace_invite(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_workspace_invite(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_workspace_by_code(p_invite_code text)
RETURNS TABLE (workspace_id uuid, name text, role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_invite_code, '')));
  v_inv public.workspace_invites%ROWTYPE;
  v_ws_name text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Akun tidak aktif.';
  END IF;
  IF v_code = '' THEN
    RAISE EXCEPTION 'Kode undangan wajib diisi.';
  END IF;

  SELECT * INTO v_inv
  FROM public.workspace_invites
  WHERE upper(invite_code) = v_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kode undangan tidak ditemukan.';
  END IF;
  IF v_inv.used_by IS NOT NULL THEN
    RAISE EXCEPTION 'Kode undangan sudah digunakan.';
  END IF;
  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'Kode undangan sudah kedaluwarsa.';
  END IF;

  SELECT w.name INTO v_ws_name FROM public.workspaces w WHERE w.id = v_inv.workspace_id;

  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_inv.workspace_id, v_uid, v_inv.role)
  ON CONFLICT ON CONSTRAINT workspace_members_pkey DO NOTHING;

  UPDATE public.workspace_invites
  SET used_by = v_uid, used_at = now()
  WHERE id = v_inv.id;

  RETURN QUERY SELECT v_inv.workspace_id, coalesce(v_ws_name, 'Workspace'), v_inv.role;
END;
$$;

REVOKE ALL ON FUNCTION public.join_workspace_by_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_workspace_by_code(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_workspace_members_info(p_workspace_id uuid)
RETURNS TABLE (user_id uuid, role text, joined_at timestamptz, display_name text, email text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_workspace_member(p_workspace_id, 'viewer') THEN
    RAISE EXCEPTION 'Anda bukan anggota workspace ini.';
  END IF;

  RETURN QUERY
  SELECT
    m.user_id,
    m.role,
    m.joined_at,
    coalesce(nullif(trim(p.display_name), ''), split_part(coalesce(p.email, ''), '@', 1), 'Anggota')::text AS display_name,
    coalesce(p.email, '')::text AS email
  FROM public.workspace_members m
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.workspace_id = p_workspace_id
  ORDER BY (m.role = 'owner') DESC, m.joined_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_workspace_members_info(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_workspace_members_info(uuid) TO authenticated;

-- 4. RLS policies for Shared Workspaces
DROP POLICY IF EXISTS workspaces_select_member ON public.workspaces;
CREATE POLICY workspaces_select_member ON public.workspaces
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(id, 'viewer') OR owner_id = auth.uid());

DROP POLICY IF EXISTS workspaces_insert_owner ON public.workspaces;
CREATE POLICY workspaces_insert_owner ON public.workspaces
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() AND public.is_active_user());

DROP POLICY IF EXISTS workspaces_update_owner ON public.workspaces;
CREATE POLICY workspaces_update_owner ON public.workspaces
  FOR UPDATE TO authenticated
  USING (public.is_workspace_member(id, 'owner'))
  WITH CHECK (public.is_workspace_member(id, 'owner'));

DROP POLICY IF EXISTS workspaces_delete_owner ON public.workspaces;
CREATE POLICY workspaces_delete_owner ON public.workspaces
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid() AND public.is_active_user());

DROP POLICY IF EXISTS workspace_members_select_member ON public.workspace_members;
CREATE POLICY workspace_members_select_member ON public.workspace_members
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id, 'viewer'));

DROP POLICY IF EXISTS workspace_members_delete_owner_or_self ON public.workspace_members;
CREATE POLICY workspace_members_delete_owner_or_self ON public.workspace_members
  FOR DELETE TO authenticated
  USING (
    public.is_active_user()
    AND (
      user_id = auth.uid()
      OR public.is_workspace_member(workspace_id, 'owner')
    )
    AND role <> 'owner'
  );

DROP POLICY IF EXISTS workspace_invites_select_owner ON public.workspace_invites;
CREATE POLICY workspace_invites_select_owner ON public.workspace_invites
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id, 'owner'));

DROP POLICY IF EXISTS workspace_invites_delete_owner ON public.workspace_invites;
CREATE POLICY workspace_invites_delete_owner ON public.workspace_invites
  FOR DELETE TO authenticated
  USING (public.is_workspace_member(workspace_id, 'owner'));

DROP POLICY IF EXISTS workspace_tx_select_member ON public.workspace_transactions;
CREATE POLICY workspace_tx_select_member ON public.workspace_transactions
  FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id, 'viewer'));

DROP POLICY IF EXISTS workspace_tx_insert_editor ON public.workspace_transactions;
CREATE POLICY workspace_tx_insert_editor ON public.workspace_transactions
  FOR INSERT TO authenticated
  WITH CHECK (public.is_workspace_member(workspace_id, 'editor') AND created_by = auth.uid());

DROP POLICY IF EXISTS workspace_tx_update_editor ON public.workspace_transactions;
CREATE POLICY workspace_tx_update_editor ON public.workspace_transactions
  FOR UPDATE TO authenticated
  USING (public.is_workspace_member(workspace_id, 'editor'))
  WITH CHECK (public.is_workspace_member(workspace_id, 'editor'));

DROP POLICY IF EXISTS workspace_tx_delete_editor ON public.workspace_transactions;
CREATE POLICY workspace_tx_delete_editor ON public.workspace_transactions
  FOR DELETE TO authenticated
  USING (public.is_workspace_member(workspace_id, 'editor'));

COMMIT;
