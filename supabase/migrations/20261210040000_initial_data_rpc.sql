-- Tambal lag putaran 2 langkah 4 (v3.22.2) — muat awal satu RPC.
--
-- Diagnosis 10 Des 2026: muat awal login = 14 query paralel ke
-- Supabase ap-southeast-2 (Sydney); latensi round-trip yang terasa,
-- bukan volume data (403 baris transaksi total). Fungsi ini
-- mengembalikan PERSIS baris/kolom/urutan yang 14 query klien ambil
-- sekarang (web/supabase-core.js getInitialData), sebagai satu
-- jsonb, supaya klien cukup satu round-trip lalu memformatnya
-- dengan mapper yang sama. Klien tetap punya fallback jalur lama
-- bila RPC ini belum terpasang (web live sesudah merge, migrasi
-- dipasang manual sesudahnya) — urutan deploy tidak boleh memecah
-- aplikasi.
--
-- Keamanan: SECURITY INVOKER (RLS pemanggil tetap berlaku persis
-- seperti 14 query lama, termasuk is_active_user()), search_path
-- kosong + semua nama terkualifikasi skema, filter user_id =
-- auth.uid() eksplisit di tiap subquery (lapis kedua di atas RLS),
-- EXECUTE hanya authenticated. Tanpa parameter: tidak ada cara
-- meminta data pengguna lain.
--
-- Sekalian utang skala dari diagnosis yang sama: indeks user_id
-- recurring/assets yang hilang, dan bungkus auth.uid() policy RLS
-- menjadi (select auth.uid()) supaya dievaluasi sekali per query
-- (initplan), bukan per baris. ALTER POLICY hanya mengganti
-- ekspresi USING/WITH CHECK — perintah, role, dan permissive/
-- restrictive policy tidak disentuh, makna tidak berubah.
-- Rekonstruksi rantai migrasi repo: 49 policy, 26 memakai
-- auth.uid() tanpa bungkus (23 public + 3 storage.objects);
-- diagnosis produksi menyebut 24 — selisihnya dibungkus sekalian,
-- membungkus yang sudah benar tidak mengubah apa pun.
begin;
set local lock_timeout = '5s';

create index if not exists recurring_user_idx
  on public.recurring (user_id);
create index if not exists assets_user_idx
  on public.assets (user_id);

create or replace function public.get_initial_data()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  return jsonb_build_object(
    'transactions', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.tanggal, x.id)
      from (
        select t.id, t.tanggal, t.tipe, t.kategori, t.nominal,
               t.keterangan, t.wallet_id, t.version, t.legacy_id,
               t.split_group_id, t.currency
        from public.transactions t
        where t.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.tipe, x.name)
      from (
        select c.tipe, c.name
        from public.categories c
        where c.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'entities', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.grp, x.name)
      from (
        select e.grp, e.name
        from public.entities e
        where e.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'assets', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.name, x.id)
      from (
        select a.id, a.name, a.type, a.symbol, a.quantity,
               a.buy_price, a.value, a.version
        from public.assets a
        where a.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'budgets', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.bulan, x.kategori)
      from (
        select b.id, b.kategori, b.bulan, b.jumlah,
               b.rollover_enabled, b.rollover_cap, b.version
        from public.budgets b
        where b.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'recurring', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.id)
      from (
        select r.id, r.tipe, r.kategori, r.nominal, r.keterangan,
               r.day_of_month, r.frequency, r.is_subscription,
               r.anchor_date, r.last_run, r.active, r.version,
               r.posting_starts_on, r.interval_count, r.ends_on,
               r.skipped_dates
        from public.recurring r
        where r.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'settings', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.key)
      from (
        select s.key, s.value
        from public.settings s
        where s.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    -- Klien lama: snapshot 5 tahun terakhir dari tanggal perangkat.
    -- Di sini tanggal Asia/Jakarta (zona pengguna aplikasi) supaya
    -- batasnya tidak bergeser sehari karena UTC server.
    'snapshots', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.tanggal)
      from (
        select p.tanggal, p.total_value, p.crypto_value,
               p.cash_value, p.other_value
        from public.portfolio_snapshots p
        where p.user_id = v_uid
          and p.tanggal >= ((now() at time zone 'Asia/Jakarta')::date
                            - interval '5 years')::date
      ) x
    ), '[]'::jsonb),
    'wallets', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.sort, x.name)
      from (
        select w.id, w.name, w.kind, w.currency, w.opening_balance,
               w.credit_limit, w.billing_day, w.due_day, w.sort,
               w.version
        from public.wallets w
        where w.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'transfers', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.tanggal, x.id)
      from (
        select tr.id, tr.tanggal, tr.kind, tr.from_wallet,
               tr.to_wallet, tr.nominal, tr.fee, tr.keterangan,
               tr.legacy_id, tr.to_nominal, tr.from_currency,
               tr.to_currency, tr.exchange_rate
        from public.transfers tr
        where tr.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'goals', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at, x.id)
      from (
        select g.id, g.name, g.target_amount, g.current_amount,
               g.target_date, g.created_at, g.version
        from public.financial_goals g
        where g.user_id = v_uid
      ) x
    ), '[]'::jsonb),
    'asset_history', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from (
        select h.id, h.asset_id, h.asset_name, h.source,
               h.old_quantity, h.new_quantity, h.old_buy_price,
               h.new_buy_price, h.old_value, h.new_value,
               h.wallet_id, h.created_at, h.realized_pnl,
               h.cost_basis, h.proceeds
        from public.asset_value_history h
        where h.user_id = v_uid
        order by h.created_at desc
        limit 100
      ) x
    ), '[]'::jsonb),
    'goal_history', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from (
        select h.id, h.goal_id, h.goal_name, h.source,
               h.old_target_amount, h.new_target_amount,
               h.old_current_amount, h.new_current_amount,
               h.created_at
        from public.financial_goal_history h
        where h.user_id = v_uid
        order by h.created_at desc
        limit 100
      ) x
    ), '[]'::jsonb),
    'receipt_attachments', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at, x.id)
      from (
        select att.id, att.transaction_id, att.storage_path,
               att.mime_type, att.size_bytes, att.width, att.height,
               att.created_at
        from public.transaction_attachments att
        where att.user_id = v_uid
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_initial_data() from public, anon;
grant execute on function public.get_initial_data() to authenticated;

-- ============================================================
-- Bungkus auth.uid() -> (select auth.uid()) di 26 policy.
-- Ekspresi di bawah persis ekspresi policy aktif dari rantai
-- migrasi repo, hanya auth.uid() yang dibungkus.
-- ============================================================

-- 11 policy "own rows" (20261115040200 + financial_goals 20261116000000)
alter policy "own rows" on public.settings
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.categories
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.entities
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.transactions
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.assets
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.budgets
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.portfolio_snapshots
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.recurring
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.wallets
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.transfers
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows" on public.financial_goals
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()) and public.is_active_user());

alter policy "users_read_own_profile" on public.profiles
  using (id = (select auth.uid()) or public.is_admin());
alter policy "users_read_own_chats" on public.telegram_chats
  using (user_id = (select auth.uid()) and public.is_active_user());
alter policy "users_read_own_asset_history" on public.asset_value_history
  using (user_id = (select auth.uid()));
alter policy "users_read_own_goal_history" on public.financial_goal_history
  using (user_id = (select auth.uid()));

alter policy "own rows select" on public.transaction_attachments
  using (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows insert" on public.transaction_attachments
  with check (user_id = (select auth.uid()) and public.is_active_user());
alter policy "own rows delete" on public.transaction_attachments
  using (user_id = (select auth.uid()) and public.is_active_user());

alter policy webauthn_credentials_select_own on public.webauthn_credentials
  using ((select auth.uid()) = user_id);
alter policy webauthn_credentials_delete_own on public.webauthn_credentials
  using ((select auth.uid()) = user_id);

alter policy workspace_invites_select_owner on public.workspace_invites
  using (public.is_workspace_member(workspace_id, 'owner')
         and created_by = (select auth.uid()));
alter policy workspace_members_delete_owner_or_self on public.workspace_members
  using (
    public.is_active_user()
    and (
      user_id = (select auth.uid())
      or public.is_workspace_member(workspace_id, 'owner')
    )
    and role <> 'owner'
  );
alter policy workspace_tx_insert_editor on public.workspace_transactions
  with check (public.is_workspace_member(workspace_id, 'editor')
              and created_by = (select auth.uid()));

-- Policy storage.objects hanya ada bila skema storage terpasang
-- (produksi Supabase ya, harness CI lokal tidak) — guard yang sama
-- seperti migrasi lampiran struk asalnya.
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute $receipt$
      alter policy "receipt attachments select own" on storage.objects
        using (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = (select auth.uid())::text
          and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
          and public.is_active_user()
        );
      alter policy "receipt attachments insert own" on storage.objects
        with check (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = (select auth.uid())::text
          and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
          and public.is_active_user()
          and exists (
            select 1 from public.transaction_attachments a
            where a.storage_path = name and a.user_id = (select auth.uid())
          )
        );
      alter policy "receipt attachments delete own" on storage.objects
        using (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = (select auth.uid())::text
          and public.is_active_user()
        );
    $receipt$;
  end if;
end;
$$;

commit;
