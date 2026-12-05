-- Disposable full migration chain only. Use authenticated role, not elevated setup.
begin;
insert into auth.users (id, email) values ('5f161200-0000-4000-8000-000000000001', 'restore-fixture@example.test');
set local role authenticated;
select set_config('request.jwt.claim.sub','5f161200-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare
  p jsonb := '{
    "schemaVersion":2,
    "wallets":[
      {"name":"Restore credit","kind":"credit_card","openingBalance":0,"creditLimit":1000000.25,"billingDay":17,"dueDay":31},
      {"name":"Restore paylater","kind":"paylater","openingBalance":0,"creditLimit":50000,"billingDay":null,"dueDay":5}
    ],
    "transactions":[
      {"legacyId":"restore-split-1","tanggal":"2026-12-03","tipe":"Pengeluaran","kategori":"First","nominal":5.25,"walletName":"Restore credit","splitGroupId":"5f161200-0000-4000-8000-000000000010"},
      {"legacyId":"restore-split-2","tanggal":"2026-12-03","tipe":"Pengeluaran","kategori":"Second","nominal":6.75,"walletName":"Restore credit","splitGroupId":"5f161200-0000-4000-8000-000000000010"}
    ],
    "budgets":[{"bulan":"2026-12","kategori":"Restore budget","jumlah":225000.25,"rolloverEnabled":true,"rolloverCap":25000.25}],
    "recurring":[
      {"tipe":"Pengeluaran","kategori":"Restore recurring","nominal":20.25,"dayOfMonth":3,"frequency":"weekly","isSubscription":true,"anchorDate":"2026-12-03","lastRun":"2026-12-10","active":false},
      {"tipe":"Pengeluaran","kategori":"Restore recurring","nominal":20.25,"dayOfMonth":3,"frequency":"yearly","isSubscription":false,"anchorDate":"2026-12-03"}
    ],
    "debtDueDates":{"Legacy date":"2026-12-12","New date":"2026-12-18"}
  }';
  r jsonb;
  w uuid;
begin
  insert into public.settings(user_id, key, value) values (auth.uid(),'debtDueDates','{"Legacy date":"2026-12-10"}');
  r := public.restore_backup_v2(p);
  if (r->'inserted'->>'wallets')::int<>2 or (r->'inserted'->>'transactions')::int<>2
     or (r->'inserted'->>'budgets')::int<>1 or (r->'inserted'->>'recurring')::int<>2 then
    raise exception 'Unexpected restore counts: %', r;
  end if;
  select id into w from public.wallets where name='Restore credit' and kind='credit_card'
    and credit_limit=1000000.25 and billing_day=17 and due_day=31;
  if w is null or not exists(select 1 from public.wallets where name='Restore paylater'
      and kind='paylater' and credit_limit=50000 and billing_day is null and due_day=5) then
    raise exception 'Wallet kind or metadata lost';
  end if;
  if (select count(*) from public.transactions where wallet_id=w and legacy_id like 'restore-split-%'
      and split_group_id='5f161200-0000-4000-8000-000000000010') <> 2
     or public.wallet_balance_locked(w) is distinct from -12.00 then
    raise exception 'Transaction wallet, grouping or statement value lost';
  end if;
  if not exists(select 1 from public.budgets where kategori='Restore budget' and jumlah=225000.25
     and rollover_enabled and rollover_cap=25000.25) then
    raise exception 'Budget rollover metadata lost';
  end if;
  if not exists(select 1 from public.recurring where kategori='Restore recurring' and frequency='weekly'
     and is_subscription and anchor_date='2026-12-03' and last_run='2026-12-10' and not active)
     or not exists(select 1 from public.recurring where kategori='Restore recurring' and frequency='yearly'
     and not is_subscription and anchor_date='2026-12-03') then
    raise exception 'Recurring metadata or distinct frequency lost';
  end if;
  if (select value::jsonb from public.settings where key='debtDueDates')
     is distinct from '{"Legacy date":"2026-12-10","New date":"2026-12-18"}'::jsonb then
    raise exception 'Restore overwrote an existing due date or skipped a new one';
  end if;

  update public.wallets set credit_limit=500000 where id=w;
  update public.recurring set active=true where kategori='Restore recurring' and frequency='weekly';
  update public.budgets set rollover_cap=10000 where kategori='Restore budget';
  r := public.restore_backup_v2(p);
  if exists(select 1 from jsonb_each_text(r->'inserted') where value::int<>0)
     or not exists(select 1 from public.wallets where id=w and credit_limit=500000)
     or not exists(select 1 from public.recurring where kategori='Restore recurring' and frequency='weekly' and active)
     or not exists(select 1 from public.budgets where kategori='Restore budget' and rollover_cap=10000) then
    raise exception 'Retry duplicated or overwrote existing records';
  end if;

  -- Legacy backups parse to v2 request envelopes without optional fields.
  r := public.restore_backup_v2('{"schemaVersion":2,"wallets":[{"name":"Old wallet"}],
    "recurring":[{"tipe":"Pengeluaran","kategori":"Old schedule","dayOfMonth":3,"nominal":12}],
    "budgets":[{"kategori":"Old budget","bulan":"2026-11","jumlah":12}]}');
  if not exists(select 1 from public.wallets where name='Old wallet' and kind='bank' and credit_limit is null)
     or not exists(select 1 from public.recurring where kategori='Old schedule' and frequency='monthly' and not is_subscription)
     or not exists(select 1 from public.budgets where kategori='Old budget' and not rollover_enabled) then
    raise exception 'Legacy backup defaults broken';
  end if;

  begin
    perform public.restore_backup_v2('{"schemaVersion":2,"wallets":[{"name":"Restore must roll back","kind":"bank"}],
      "budgets":[{"kategori":"Bad cap","bulan":"2026-12","jumlah":12,"rolloverCap":-1}]}');
    raise exception 'Bad cap accepted';
  exception when others then
    if sqlerrm not like 'Batas rollover pada backup tidak valid.%' then raise; end if;
  end;
  if exists(select 1 from public.wallets where name='Restore must roll back') then
    raise exception 'Invalid budget did not roll back earlier wallet insert';
  end if;
  begin
    perform public.restore_backup_v2('{"schemaVersion":2,"wallets":[{"name":"Restore credit","kind":"bank"}]}');
    raise exception 'Incompatible existing wallet accepted';
  exception when others then
    if sqlerrm not like 'Jenis dompet berbeda%' then raise; end if;
  end;
end
$$;
reset role;
rollback;
select 'PASS: restore v2 preserves credit, split, rollover, schedule metadata and existing rows' as result;
