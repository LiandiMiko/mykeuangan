-- S2 (audit 15 Des 2026): kuota Gemini bot persisten di Postgres.
--
-- Sebelumnya consumeGeminiQuota (telegram-bot/ai.ts) adalah
-- counter in-memory per instance Edge Function: restart/isolate
-- baru mengosongkan hitungan, dan beberapa instance berjalan
-- bersamaan masing-masing punya kuota sendiri. Batas biaya
-- Gemini (OCR 10/jam, parse 30/jam, insight 3/jam per pengguna)
-- jadi jauh lebih longgar dari yang tertulis.
--
-- Desain: satu baris per (pengguna, jenis) berisi awal jendela
-- 1 jam + hitungan. RPC consume_gemini_quota() menaikkan
-- hitungan secara ATOMIK (insert ... on conflict do update ...
-- where jendela kedaluwarsa atau hitungan < batas): panggilan
-- bersamaan tidak bisa sama-sama lolos melewati batas, dan
-- hitungan selamat dari restart instance. Jendela dimulai saat
-- pemakaian pertama lalu bergeser penuh sesudah 1 jam (semantik
-- yang sama dengan counter in-memory sebelumnya).
--
-- Hanya service_role (Edge Function) yang boleh memanggil RPC.
-- Batas (p_limit) datang dari konstanta handler yang tepercaya,
-- tetap divalidasi rentangnya di sini. Bila RPC/tabel gagal,
-- handler menolak panggilan Gemini (fail-closed) — lihat ai.ts.
--
-- Idempotent (IF NOT EXISTS / CREATE OR REPLACE), aman
-- dijalankan ulang. JANGAN diterapkan ke produksi tanpa
-- persetujuan Liandi (branch+PR; lihat docs/ROTASI-KUNCI.md).
begin;

create table if not exists public.gemini_quota_usage (
  user_id      uuid not null
                 references auth.users(id) on delete cascade,
  kind         text not null check (kind in ('ocr', 'parse', 'insight')),
  window_start timestamptz not null default now(),
  count        int not null default 0 check (count >= 0),
  primary key (user_id, kind)
);

alter table public.gemini_quota_usage enable row level security;

-- Klien tidak membaca/menulis tabel langsung sama sekali.
revoke all on table public.gemini_quota_usage
  from public, anon, authenticated;
grant select on table public.gemini_quota_usage to service_role;

-- Konsumsi 1 kuota secara atomik. true = boleh panggil Gemini
-- (kuota terpakai), false = kuota habis untuk jendela ini.
create or replace function public.consume_gemini_quota(
  p_user_id uuid,
  p_kind    text,
  p_limit   int
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if p_user_id is null then
    raise exception 'p_user_id wajib diisi';
  end if;
  if p_kind is null or p_kind not in ('ocr', 'parse', 'insight') then
    raise exception 'kind kuota tidak dikenal';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'batas kuota tidak valid';
  end if;

  insert into public.gemini_quota_usage as q
    (user_id, kind, window_start, count)
  values (p_user_id, p_kind, now(), 1)
  on conflict (user_id, kind) do update
    set window_start = case
          when q.window_start <= now() - interval '1 hour'
          then now() else q.window_start end,
        count = case
          when q.window_start <= now() - interval '1 hour'
          then 1 else q.count + 1 end
    where q.window_start <= now() - interval '1 hour'
       or q.count < p_limit
  returning q.count into v_count;

  return v_count is not null;
end;
$$;

revoke all on function public.consume_gemini_quota(uuid, text, int)
  from public, anon, authenticated;
grant execute on function public.consume_gemini_quota(uuid, text, int)
  to service_role;

commit;
