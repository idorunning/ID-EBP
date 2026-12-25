-- Administrator invitations expire after seven days, can be cancelled, and stop
-- working when the administrator who sent them loses access. Password changes are
-- recorded so that an interrupted acknowledgement can be completed later.

-- 1. Expiring administrator invitations.
alter table private.admin_invitations add column expires_at timestamptz;
update private.admin_invitations set expires_at=created_at+interval '7 days';
alter table private.admin_invitations
 alter column expires_at set default (now()+interval '7 days'),
 alter column expires_at set not null;
update private.admin_invitations set state='revoked' where state='pending' and expires_at<=now();

create function private.revoke_issued_admin_invitations() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='DELETE' then
  update private.admin_invitations set state='revoked' where invited_by=OLD.user_id and state='pending';
 elsif NEW.state<>'active' then
  update private.admin_invitations set state='revoked' where invited_by=OLD.user_id and state='pending';
 end if;
 return null;
end;$$;
revoke all on function private.revoke_issued_admin_invitations() from public,anon,authenticated;
create trigger revoke_issued_admin_invitations after update or delete on private.admin_roles
 for each row execute function private.revoke_issued_admin_invitations();

-- 2. Password changes. Auth and this database commit separately, so record what
-- the stored credential looked like before the change and compare afterwards.
create table private.password_change_attempts (
 user_id uuid primary key references auth.users(id) on delete cascade,
 password_fingerprint text not null,
 completed boolean not null default false,
 started_at timestamptz not null default now(),
 confirmed_at timestamptz
);
comment on table private.password_change_attempts is 'One row per member. Holds a digest of the salted hash kept by Auth, never a password.';
alter table private.password_change_attempts enable row level security;
revoke all on private.password_change_attempts from public,anon,authenticated;
grant select,insert,update,delete on private.password_change_attempts to service_role;

create function private.password_fingerprint(actor uuid) returns text
language sql stable security definer set search_path='' as $$
 select case when coalesce(to_jsonb(u)->>'encrypted_password','')<>'' then md5(to_jsonb(u)->>'encrypted_password') else '' end from auth.users u where u.id=actor;
$$;
revoke all on function private.password_fingerprint(uuid) from public,anon,authenticated;
grant execute on function private.password_fingerprint(uuid) to service_role;

create function private.reconcile_password_change(actor uuid) returns boolean
language plpgsql set search_path='' as $$
declare attempt private.password_change_attempts%rowtype; current_fingerprint text;
begin
 select * into attempt from private.password_change_attempts where user_id=actor for update;
 if not found or attempt.completed then return false;end if;
 current_fingerprint:=coalesce(private.password_fingerprint(actor),'');
 if current_fingerprint='' or current_fingerprint=attempt.password_fingerprint then return false;end if;
 update private.admin_roles set must_set_password=false where user_id=actor and must_set_password;
 update private.password_change_attempts set completed=true,confirmed_at=now() where user_id=actor;
 insert into private.audit_events(actor_id,action,reason) values(actor,'password_changed','Password updated through authenticated account service');
 return true;
end;$$;
revoke all on function private.reconcile_password_change(uuid) from public,anon,authenticated;
grant execute on function private.reconcile_password_change(uuid) to service_role;

create function private.begin_password_change(actor uuid) returns jsonb
language plpgsql set search_path='' as $$
declare recent boolean;
begin
 perform private.reconcile_password_change(actor);
 -- True when a change was confirmed minutes ago, so a repeated request carrying
 -- the same password is a retry. Never true while a new password is still owed.
 select coalesce(bool_or(a.confirmed_at>now()-interval '15 minutes'),false)
   and not exists(select 1 from private.admin_roles r where r.user_id=actor and r.must_set_password)
  into recent from private.password_change_attempts a where a.user_id=actor;
 insert into private.password_change_attempts(user_id,password_fingerprint) values(actor,coalesce(private.password_fingerprint(actor),''))
  on conflict(user_id) do update set password_fingerprint=excluded.password_fingerprint,completed=false,started_at=now();
 return jsonb_build_object('reconciled',recent);
end;$$;
revoke all on function private.begin_password_change(uuid) from public,anon,authenticated;
grant execute on function private.begin_password_change(uuid) to service_role;

-- 3. Change the live service functions in place. Every target must be present
-- exactly once; otherwise the whole migration stops and nothing is changed.
create function pg_temp.patch_function(target regprocedure,old_text text,new_text text) returns void
language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
 if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
  raise exception 'Expected exactly one match in % for: %',target,left(old_text,80);
 end if;
 execute replace(definition,old_text,new_text);
end;$$;

do $patch$
declare access regprocedure:='private.directory_access(text,jsonb,uuid,uuid,text)'; core regprocedure:='private.directory_core(text,jsonb,uuid,uuid,text)';
 definition text; old_block text;
begin
 -- Password acknowledgement: replace the whole existing branch.
 definition:=pg_get_functiondef(access);
 old_block:=substring(definition from ' if p_action=''password_changed'' then.*?\n end if;\n');
 if old_block is null then raise exception 'Password acknowledgement patch target missing';end if;
 perform pg_temp.patch_function(access,old_block,$new$ if p_action in ('password_change_begin','password_changed') then
  if address is null then raise exception 'Sign in required' using errcode='42501';end if;
  if p_action='password_change_begin' then return private.begin_password_change(p_actor);end if;
  perform private.reconcile_password_change(p_actor);
  if not coalesce((select completed from private.password_change_attempts where user_id=p_actor),false) then raise exception 'Password update not yet confirmed' using errcode='40001';end if;
  return jsonb_build_object('updated',true);
 elsif p_action='session' and address is not null then
  perform private.reconcile_password_change(p_actor);
 end if;
$new$);
 perform pg_temp.patch_function(access,$old$ from private.source_managers m join public.sources s on s.id=m.source_id),'[]'::jsonb),$old$,
  $new$ from private.source_managers m join public.sources s on s.id=m.source_id),'[]'::jsonb),
   'adminInvitations',coalesce((select jsonb_agg(jsonb_build_object('email',email,'expiresAt',expires_at) order by expires_at) from private.admin_invitations where state='pending' and expires_at>now()),'[]'::jsonb),$new$);
 perform pg_temp.patch_function(access,$old$on conflict(email) do update set state='pending',invited_by=p_actor;$old$,
  $new$on conflict(email) do update set state='pending',invited_by=p_actor,created_at=now(),expires_at=now()+interval '7 days',accepted_at=null,accepted_by=null,require_password_change=true;
  elsif p_payload->>'operation'='revoke_admin_invitation' then
   update private.admin_invitations set state='revoked' where email=lower(p_payload->>'email') and state='pending';
   if not found then raise exception 'Invitation no longer pending' using errcode='22023';end if;$new$);
 perform pg_temp.patch_function(access,$old$    insert into private.source_team_invitations(source_id,email,invited_by)$old$,
  $new$    update private.source_team_invitations set state='revoked' where source_id=src.id and email=lower(p_payload->>'email') and state='pending' and expires_at<=now();
    insert into private.source_team_invitations(source_id,email,invited_by)$new$);
 -- Acceptance: unexpired, and sent by someone who is still an administrator. An
 -- invitation with no sender is honoured only while no administrator exists.
 perform pg_temp.patch_function(core,$old$ai.email=actor_email and ai.state='pending' for update$old$,
  $new$ai.email=actor_email and ai.state='pending' and ai.expires_at>now()
      and ((ai.invited_by is null and not exists(select 1 from private.admin_roles where state='active'))
       or exists(select 1 from private.admin_roles issuer where issuer.user_id=ai.invited_by and issuer.state='active' and not issuer.must_set_password
        and not exists(select 1 from private.member_profiles mp where mp.user_id=issuer.user_id and mp.state='suspended'))) for update$new$);
end;$patch$;
drop function pg_temp.patch_function(regprocedure,text,text);
