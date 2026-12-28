-- Pause mk-account-cleanup before migration. Deploy both Edge functions
-- and client before resuming. No deletion or backdated warning at install.
begin;
alter table public.profiles
 add column if not exists suspended_at timestamptz,
 add column if not exists suspend_reason text check(suspend_reason in ('manual','dormant_auto')),
 add column if not exists dormant_since timestamptz,
 add column if not exists reminder_at timestamptz,
 add column if not exists reminder_day int,
 add column if not exists final_warning_at timestamptz,
 add column if not exists deletion_claimed_at timestamptz;
update public.profiles set suspended_at=now(),suspend_reason='manual' where status='suspended' and suspend_reason is null;
alter table public.admin_notifications drop constraint admin_notifications_type_check,
 add constraint admin_notifications_type_check check(type in
 ('deletion_warning','deletion_done','account_suspended_auto','unsuspend_request','unsuspend_approved','unsuspend_rejected'));
revoke update on public.user_notifications from authenticated;
grant update(read_at) on public.user_notifications to authenticated;

create table if not exists public.unsuspend_requests(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 reason text not null default '' check(length(reason)<=400),
 status text not null default 'pending' check(status in ('pending','approved','rejected','closed')),
 created_at timestamptz not null default now(), decided_at timestamptz,
 decided_by uuid references public.profiles(id) on delete set null,
 decision_note text check(length(decision_note)<=400)
);
create unique index if not exists one_pending_per_user on public.unsuspend_requests(user_id) where status='pending';
create index if not exists request_history on public.unsuspend_requests(user_id,created_at desc);
alter table public.unsuspend_requests enable row level security;
revoke all on public.unsuspend_requests from public,anon,authenticated;
grant select on public.unsuspend_requests to authenticated;
grant all on public.unsuspend_requests to service_role;
drop policy if exists read_request on public.unsuspend_requests;
create policy read_request on public.unsuspend_requests for select to authenticated using
 ((select public.is_admin()) or (user_id=(select auth.uid()) and exists(select 1 from public.profiles p
 where p.id=(select auth.uid()) and p.status='suspended' and p.suspend_reason='dormant_auto')));

-- Profiles are changed by trusted functions only. Preserve the pre-login clock.
create or replace function public.dormancy_transition() returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- A database operator can clear a stranded claim only after stopping
 -- the worker and verifying the Auth result. No client may clear it.
 if old.deletion_claimed_at is not null and new is distinct from old
   and not (new.deletion_claimed_at is null and session_user='postgres'
     and current_setting('app.reconcile_dormancy',true) is not distinct from 'confirmed') then
   raise exception 'Deletion in progress';
 end if;
 if new.status='active' and old.status='suspended' then
   new.last_activity_at:=now();
   new.suspend_reason:=null; new.suspended_at:=null; new.dormant_since:=null;
   update public.unsuspend_requests set status='closed',decided_at=now()
     where user_id=new.id and status='pending';
 elsif new.status='suspended' and old.status='active' then
   new.suspended_at:=now();
   new.suspend_reason:=coalesce(new.suspend_reason,'manual');
   delete from auth.sessions where user_id=new.id;
 end if;
 if new.status='suspended' then
   new.last_activity_at:=old.last_activity_at;
   if new.role='admin' or new.suspend_reason='manual' then
     new.suspend_reason:='manual'; new.dormant_since:=null;
     update public.unsuspend_requests set status='closed',decided_at=now()
       where user_id=new.id and status='pending';
   end if;
 end if;
 if new.status='active' and (new.last_activity_at is distinct from old.last_activity_at or old.status='suspended') then
   new.reminder_day:=null; new.reminder_at:=null; new.final_warning_at:=null;
   new.deletion_warning_sent_at:=null;
 end if;
 return new;
end $$;
revoke all on function public.dormancy_transition() from public,anon,authenticated;
drop trigger if exists dormancy_state on public.profiles;
create trigger dormancy_state before update on public.profiles for each row execute function public.dormancy_transition();

CREATE OR REPLACE FUNCTION public.touch_profile_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path=''
AS $function$
declare
  v_user_id uuid;
begin
  if tg_op = 'DELETE' then
    v_user_id := old.user_id;
  else
    v_user_id := new.user_id;
  end if;
  if v_user_id is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  update public.profiles
     set last_activity_at = now(),
         deletion_warning_sent_at = null
   where profiles.id = v_user_id and status='active'
     and (profiles.last_activity_at is null
          or profiles.last_activity_at < now() - interval '1 hour'
          or profiles.deletion_warning_sent_at is not null);

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.touch_own_activity()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path=''
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  update public.profiles
     set last_activity_at = now(),
         deletion_warning_sent_at = null
   where id = auth.uid() and status='active';
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_log_action(p_action text, p_target_user_id uuid DEFAULT NULL::uuid, p_target_email text DEFAULT ''::text, p_details jsonb DEFAULT '{}'::jsonb, p_actor_user_id uuid DEFAULT NULL::uuid, p_actor_email text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid;
  v_actor_email text := '';
  v_action text := btrim(coalesce(p_action, ''));
begin
  if v_action !~ '^(role_(user|admin)|status_(active|suspended)|unlink_telegram|delete_user|reset_password|reauth_failed|reauth_lockout|unsuspend_approved|unsuspend_rejected)$' then
    raise exception 'Aksi audit tidak dikenal: %', left(v_action, 60);
  end if;

  if auth.role() = 'service_role' then
    if p_actor_user_id is null then
      raise exception 'admin_log_action via service_role wajib menyertakan p_actor_user_id.';
    end if;
    select email into v_actor_email
      from public.profiles
     where id = p_actor_user_id
       and role = 'admin'
       and status = 'active';
    if not found then
      raise exception 'admin_log_action via service_role: actor bukan admin aktif.';
    end if;
    v_actor_id := p_actor_user_id;
  else
    if not public.is_admin() then
      raise exception 'Hanya admin aktif yang dapat mencatat audit log.';
    end if;
    v_actor_id := auth.uid();
    select coalesce(email, '') into v_actor_email from public.profiles where id = v_actor_id;
  end if;

  insert into public.admin_audit_logs (
    actor_user_id, actor_email, action, target_user_id, target_email, details
  ) values (
    v_actor_id, coalesce(v_actor_email, ''), v_action,
    p_target_user_id, left(coalesce(p_target_email, ''), 160), coalesce(p_details, '{}'::jsonb)
  );
end;
$function$
;

create or replace function public.request_unsuspend(p_reason text default '') returns uuid
language plpgsql security definer set search_path='' as $$
declare p public.profiles; rid uuid;
begin
 select * into p from public.profiles where id=auth.uid() and role='user' and status='suspended'
 and suspend_reason='dormant_auto' and deletion_claimed_at is null for update;
 if not found or length(p_reason)>400 or (now() at time zone 'Asia/Jakarta')::date >=
 greatest((p.dormant_since at time zone 'Asia/Jakarta')::date+37,(p.suspended_at at time zone 'Asia/Jakarta')::date+9) then raise exception 'Request unavailable'; end if;
 if exists(select 1 from public.unsuspend_requests where user_id=p.id and status='rejected'
 and decided_at>=p.suspended_at and decided_at>now()-interval '24 hours') then raise exception 'Wait 24 hours'; end if;
 insert into public.unsuspend_requests(user_id,reason) values(p.id,trim(coalesce(p_reason,''))) returning id into rid;
 insert into public.admin_notifications(type,target_user_id,target_email,title,body)
 values('unsuspend_request',p.id,p.email,'Permintaan buka akun','Tinjau permintaan di panel admin.');
 return rid;
end $$;
revoke all on function public.request_unsuspend(text) from public,anon;
grant execute on function public.request_unsuspend(text) to authenticated;

-- Only admin-user-ops can decide, after consuming a fresh proof.
create or replace function public.decide_unsuspend_request(p_user uuid,p_request uuid,p_actor uuid,p_approve boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare p public.profiles; kind text; msg text;
begin
 if p_actor=p_user or p_approve is null or length(p_note)>400 then raise exception 'Invalid decision'; end if;
 perform 1 from public.profiles where id=p_actor and role='admin' and status='active' for share;
 if not found then raise exception 'Forbidden'; end if;
 select * into p from public.profiles where id=p_user and status='suspended' and role='user'
 and suspend_reason='dormant_auto' and deletion_claimed_at is null for update;
 if not found then raise exception 'Account changed'; end if;
 update public.unsuspend_requests set status=case when p_approve then 'approved' else 'rejected' end,
 decided_by=p_actor,decided_at=now(),decision_note=trim(p_note)
 where id=p_request and user_id=p.id and status='pending' and created_at>=p.suspended_at;
 if not found then raise exception 'Request changed'; end if;
 kind:=case when p_approve then 'unsuspend_approved' else 'unsuspend_rejected' end;
 msg:=case when p_approve then 'Akun aktif kembali' else 'Permintaan ditolak' end;
 if p_approve then update public.profiles set status='active' where id=p.id; end if;
 perform public.admin_log_action(kind,p.id,p.email,jsonb_build_object('request_id',p_request),p_actor,'');
 insert into public.user_notifications(user_id,type,title,body) values(p.id,kind,msg,coalesce(nullif(trim(p_note),''),msg));
 insert into public.admin_notifications(type,target_user_id,target_email,title,body) values(kind,p.id,p.email,msg,'Permintaan selesai.');
end $$;
revoke all on function public.decide_unsuspend_request(uuid,uuid,uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.decide_unsuspend_request(uuid,uuid,uuid,boolean,text) to service_role;

-- One locked transaction for each transition. If the Auth call fails after
-- a claim, leave it quarantined for operator reconciliation, never auto-retry.
create or replace function public.advance_dormancy(p_user uuid,p_action text,p_day int,p_preview boolean default true)
returns text language plpgsql security definer set search_path='' as $$
declare
 p public.profiles; signin timestamptz; base timestamptz; d int; prior int:=0;
 today date:=(now() at time zone 'Asia/Jakarta')::date;
 msg text; kind text; heading text; auto boolean;
begin
 select last_sign_in_at into signin from auth.users where id=p_user for share;
 if not found then return null; end if;
 select * into p from public.profiles where id=p_user and role='user' and deletion_claimed_at is null for update;
 if not found then return null; end if;
 auto:=p.status='suspended' and p.suspend_reason is not distinct from 'dormant_auto';
 if auto then
   if p.suspended_at is null or p.dormant_since is null then return null; end if;
   base:=p.dormant_since;
 elsif p.status='active' then base:=greatest(p.created_at,p.last_activity_at,signin);
 else return null; end if;
 d:=today-(base at time zone 'Asia/Jakarta')::date;
 if d is null or d<7 or p_day is distinct from d then return null; end if;
 if p.reminder_at>=base then prior:=coalesce(p.reminder_day,0); end if;
 if p_action='remind' then
   if auto then
     if d not in (21,28) or prior>=d then return null; end if;
     msg:=format('Akun ditangguhkan. Tersisa %s hari hingga jadwal penghapusan. Masuk untuk meminta bantuan admin.',30-d);
   else
     if prior>0 and (d<>14 or prior>=14) then return null; end if;
     msg:=format('Tidak aktif %s hari. Masuk sekarang untuk membatalkan penangguhan (hari ke-20) dan penghapusan (paling cepat hari ke-30).',d);
   end if;
   heading:='Pengingat aktivitas'; kind:='dormant_reminder';
   if p_preview is not false then return msg; end if;
   update public.profiles set reminder_day=d,reminder_at=now() where id=p.id;
 elsif p_action='suspend' then
   if auto or d<20 or prior<7 or p.reminder_at is null or (p.reminder_at at time zone 'Asia/Jakarta')::date>=today then return null; end if;
   heading:='Akun ditangguhkan'; kind:='account_suspended';
   msg:='Data masih tersimpan. Masuk dan minta admin membuka akun sebelum penghapusan permanen, paling cepat hari ke-30.';
   if p_preview is not false then return msg; end if;
   update public.profiles set status='suspended',suspend_reason='dormant_auto',dormant_since=base,
     final_warning_at=null,deletion_warning_sent_at=null where id=p.id;
   insert into public.admin_audit_logs(actor_email,action,target_user_id,target_email,details)
     values('system:account-cleanup','account_suspended_auto',p.id,p.email,jsonb_build_object('day',d));
 elsif p_action='warn' then
   if not auto or d<29 or p.final_warning_at is not null or (p.suspended_at at time zone 'Asia/Jakarta')::date>=today then return null; end if;
   heading:='Peringatan terakhir'; kind:='deletion_warning';
   msg:='Penghapusan permanen paling cepat besok pukul 02.00 WIB. Masuk sekarang untuk meminta admin membuka akun. Permintaan tertunda menunda penghapusan maksimal 7 hari dari jadwal awal.';
   if p_preview is not false then return msg; end if;
   update public.profiles set final_warning_at=now(),deletion_warning_sent_at=now() where id=p.id;
 elsif p_action='delete' then
   if not auto or today<(p.suspended_at at time zone 'Asia/Jakarta')::date+2 or d<30 or p.final_warning_at is null or p.final_warning_at<=p.suspended_at
     or (p.final_warning_at at time zone 'Asia/Jakarta')::date>=today
     or (p.final_warning_at at time zone 'Asia/Jakarta')::date-(base at time zone 'Asia/Jakarta')::date<29
     or not exists(select 1 from public.user_notifications where user_id=p.id and type='deletion_warning' and created_at=p.final_warning_at)
     or ((d<37 or today<(p.suspended_at at time zone 'Asia/Jakarta')::date+9) and exists(select 1 from public.unsuspend_requests where user_id=p.id and status='pending'))
     then return null; end if;
   if p_preview is not false then return 'eligible'; end if;
   update public.profiles set deletion_claimed_at=now() where id=p.id;
   insert into public.admin_audit_logs(actor_email,action,target_user_id,target_email,details)
    values('system:account-cleanup','dormant_delete_claim',p.id,p.email,jsonb_build_object('day',d));
   return 'claimed';
 else return null; end if;
 insert into public.user_notifications(user_id,type,title,body,created_at) values(p.id,kind,heading,msg,now());
 if kind<>'dormant_reminder' then
   insert into public.admin_notifications(type,target_user_id,target_email,title,body)
    values(case when auto then 'deletion_warning' else 'account_suspended_auto' end,p.id,p.email,heading,msg);
 end if;
 return msg;
end $$;
revoke all on function public.advance_dormancy(uuid,text,int,boolean) from public,anon,authenticated;
grant execute on function public.advance_dormancy(uuid,text,int,boolean) to service_role;

drop function public.get_admin_user_activity();
create or replace function public.get_admin_user_activity()
returns table(user_id uuid,email text,display_name text,role text,status text,created_at timestamptz,
 last_sign_in_at timestamptz,last_activity_at timestamptz,last_change_at timestamptz,days_inactive int,
 deletion_due_in_days int,warning_sent_at timestamptz,suspended_at timestamptz,suspend_reason text,
 suspend_due_in_days int,request_id uuid,request_reason text,requested_at timestamptz,deletion_claimed_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'Forbidden'; end if;
 return query
 with activity as (
  select p.*,u.last_sign_in_at as signin,coalesce(p.dormant_since,greatest(p.created_at,p.last_activity_at,u.last_sign_in_at)) as base
  from public.profiles p join auth.users u on u.id=p.id
 ), days as (
  select a.*,greatest(0,(now() at time zone 'Asia/Jakarta')::date-(a.base at time zone 'Asia/Jakarta')::date) as n from activity a
 )
 select a.id,a.email,a.display_name,a.role,a.status,a.created_at,a.signin,a.last_activity_at,a.base,a.n,
 case when a.role='user' and a.suspend_reason is distinct from 'manual'
 then greatest(0,greatest(30,(a.suspended_at at time zone 'Asia/Jakarta')::date-(a.base at time zone 'Asia/Jakarta')::date+2)+case when r.id is null then 0 else 7 end-a.n) end,
 a.final_warning_at,a.suspended_at,a.suspend_reason,
 case when a.status='active' and a.role='user' then greatest(0,20-a.n) end,r.id,r.reason,r.created_at,a.deletion_claimed_at
 from days a left join public.unsuspend_requests r on r.user_id=a.id and r.status='pending' order by a.created_at desc;
end $$;
revoke all on function public.get_admin_user_activity() from public,anon;
grant execute on function public.get_admin_user_activity() to authenticated;
create or replace function public.own_dormancy() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('user_id',p.id,'suspended_at',p.suspended_at,'due',dates.due,'cap',dates.due+7,
   'status',r.status,'note',r.decision_note,'warning',p.final_warning_at is not null,
   'can_request',p.deletion_claimed_at is null and (now() at time zone 'Asia/Jakarta')::date<dates.due+7
    and (r.id is null or (r.status='rejected' and r.decided_at<=now()-interval '24 hours')))
 from public.profiles p
 cross join lateral (select greatest((p.dormant_since at time zone 'Asia/Jakarta')::date+30,
    (p.suspended_at at time zone 'Asia/Jakarta')::date+2) as due) dates
 left join lateral (select * from public.unsuspend_requests where user_id=p.id and created_at>=p.suspended_at
 order by created_at desc limit 1) r on true
 where p.id=auth.uid() and p.status='suspended' and p.suspend_reason='dormant_auto';
$$;
revoke all on function public.own_dormancy() from public,anon;
grant execute on function public.own_dormancy() to authenticated;
commit;
