-- Owner-verified contact details and vendor links.
--
-- 1. Source owners and editors may propose `vendorLinks` (official shop,
--    subscription or ordering pages) alongside their public contacts.
-- 2. When an administrator applies an owner revision, the published contact
--    details are stamped with `ownerVerified`, recording the exact values the
--    source confirmed. The website shows a detail as verified only while the
--    live value still matches the stamped value.
--
-- The validation change is applied by editing the live function definition in
-- place, so every other rule in the long directory function stays untouched.

do $migration$
declare
  def text;
  old_keys constant text := $k$e.key not in ('contactName','contactEmail','contactPage','social','logoUrl','portraitUrl','portraitSourceUrl','portraitAlt','imagePermission','summaryGenerated') or (e.key not in ('social','imagePermission','summaryGenerated')$k$;
  new_keys constant text := $k$e.key not in ('contactName','contactEmail','contactPage','social','vendorLinks','ownerVerified','logoUrl','portraitUrl','portraitSourceUrl','portraitAlt','imagePermission','summaryGenerated') or (e.key not in ('social','vendorLinks','ownerVerified','imagePermission','summaryGenerated')$k$;
  anchor constant text := $k$then raise exception 'Invalid social link' using errcode='22023';end if;$k$;
  addition constant text := $k$
  if extra->'publicDetails' ? 'vendorLinks' and (jsonb_typeof(extra->'publicDetails'->'vendorLinks')<>'array' or jsonb_array_length(extra->'publicDetails'->'vendorLinks')>10) then raise exception 'Invalid vendor links' using errcode='22023';end if;
  if exists(select 1 from jsonb_array_elements(coalesce(extra->'publicDetails'->'vendorLinks','[]')) v where jsonb_typeof(v)<>'string' or (v#>>'{}') !~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]+\.[a-zA-Z]{2,}([/?#][^[:space:]@]*)?$') then raise exception 'Invalid vendor link' using errcode='22023';end if;
  if extra->'publicDetails' ? 'ownerVerified' and jsonb_typeof(extra->'publicDetails'->'ownerVerified')<>'object' then raise exception 'Invalid verification record' using errcode='22023';end if;$k$;
begin
  def := pg_get_functiondef('private.directory_before_resources(text,jsonb,uuid,uuid,text)'::regprocedure);
  if position(new_keys in def) > 0 then
    return; -- already applied
  end if;
  if position(old_keys in def) = 0 or position(anchor in def) = 0 then
    raise exception 'directory_before_resources has changed; owner-verified contacts migration needs review';
  end if;
  def := replace(def, old_keys, new_keys);
  def := replace(def, anchor, anchor || addition);
  execute def;
end
$migration$;

create or replace function private.stamp_owner_verified_contacts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  details jsonb;
  revision_id bigint;
begin
  -- A revision may change only the website, so check both columns.
  if new.public_details is not distinct from old.public_details
     and new.website_url is not distinct from old.website_url then
    return new;
  end if;
  details := coalesce(new.public_details, '{}'::jsonb) - 'summaryGenerated';
  -- Only details that came word for word from a source owner's or editor's
  -- revision are stamped. Maintenance and administrator edits are not.
  select r.id into revision_id
    from private.source_revisions r
   where r.source_id = new.id
     and r.state in ('review', 'applied')
     and jsonb_typeof(r.proposed_profile->'publicDetails') = 'object'
     and (r.proposed_profile->'publicDetails') - 'summaryGenerated' = details
     and r.proposed_profile->>'url' is not distinct from new.website_url
   order by r.id desc
   limit 1;
  if revision_id is null then
    return new;
  end if;
  new.public_details := new.public_details || jsonb_build_object('ownerVerified', jsonb_strip_nulls(jsonb_build_object(
    'at', to_jsonb(now()),
    'website', to_jsonb(new.website_url),
    'contactName', to_jsonb(nullif(details->>'contactName', '')),
    'contactEmail', to_jsonb(nullif(details->>'contactEmail', '')),
    'contactPage', to_jsonb(nullif(details->>'contactPage', '')),
    'social', case when jsonb_typeof(details->'social') = 'array' and jsonb_array_length(details->'social') > 0 then details->'social' end,
    'vendorLinks', case when jsonb_typeof(details->'vendorLinks') = 'array' and jsonb_array_length(details->'vendorLinks') > 0 then details->'vendorLinks' end
  )));
  return new;
end
$$;

revoke all on function private.stamp_owner_verified_contacts() from public, anon, authenticated;

drop trigger if exists sources_owner_verified_contacts on public.sources;
create trigger sources_owner_verified_contacts
  before update of public_details, website_url on public.sources
  for each row execute function private.stamp_owner_verified_contacts();
