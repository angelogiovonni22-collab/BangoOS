-- Isolated PG fixture after transfer/concurrency tests; never runs against production.
\set ON_ERROR_STOP on
begin;
create table public.profiles (id uuid primary key, company_id uuid not null);
create table public.qa_estimate_memberships (
  user_id uuid primary key, company_id uuid not null, role text not null, active boolean not null
);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
-- Relevant behavior of the production membership and role functions; real PG RLS
-- is enabled below. No auth users or customer data are copied from production.
create or replace function public.is_company_member(uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.qa_estimate_memberships m where m.company_id=$1 and m.user_id=auth.uid() and m.active)
$$;
create function public.bos_role_has_permission(p_company_id uuid,p_permission text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.qa_estimate_memberships m
     where m.company_id=p_company_id and m.user_id=auth.uid() and m.active
       and (case p_permission
       when 'estimates.view' then m.role in ('owner','administrator','operations_manager','project_manager','estimator','office_manager','accountant')
       when 'estimates.manage' then m.role in ('owner','administrator','operations_manager','project_manager','estimator','office_manager')
       else false end))
$$;
create function public.blueprint_project_belongs_to_company(uuid,uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.projects p where p.id=$1 and p.company_id=$2)
$$;

grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.estimates, public.estimate_line_items to authenticated;
grant select, insert on public.blueprint_operational_links to authenticated;
grant select on public.blueprint_annotations, public.supplier_price_entries to authenticated;
alter table public.profiles enable row level security;
create policy qa_own_profile on public.profiles for select to authenticated using (id=auth.uid());
alter table public.estimates enable row level security;
create policy qa_estimate_profile on public.estimates for all to authenticated
using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.company_id=estimates.company_id))
with check (exists(select 1 from public.profiles p where p.id=auth.uid() and p.company_id=estimates.company_id));
create policy qa_estimate_view on public.estimates as restrictive for all to authenticated
using (public.bos_role_has_permission(company_id,'estimates.view'))
with check (public.bos_role_has_permission(company_id,'estimates.view'));

alter table public.estimate_line_items enable row level security;
create policy qa_line_profile on public.estimate_line_items for all to authenticated
using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.company_id=estimate_line_items.company_id)
  and exists(select 1 from public.estimates e where e.id=estimate_line_items.estimate_id and e.company_id=estimate_line_items.company_id))
with check (exists(select 1 from public.profiles p where p.id=auth.uid() and p.company_id=estimate_line_items.company_id)
  and exists(select 1 from public.estimates e where e.id=estimate_line_items.estimate_id and e.company_id=estimate_line_items.company_id));
alter table public.blueprint_annotations enable row level security;
create policy qa_annotation_read on public.blueprint_annotations for select to authenticated using(public.is_company_member(company_id));
alter table public.blueprint_operational_links enable row level security;
create policy qa_link_read on public.blueprint_operational_links for select to authenticated using(public.is_company_member(company_id));
create policy qa_link_insert on public.blueprint_operational_links for insert to authenticated
with check(public.is_company_member(company_id) and public.blueprint_project_belongs_to_company(project_id,company_id) and created_by=auth.uid());
alter table public.supplier_price_entries enable row level security;
create policy qa_supplier_read on public.supplier_price_entries for select to authenticated using(public.is_company_member(company_id));
\ir ../../supabase/migrations/20261219171102_guard_estimate_write_roles.sql

do $qa$
declare c uuid:=gen_random_uuid();foreign_c uuid:=gen_random_uuid();p uuid:=gen_random_uuid();v uuid:=gen_random_uuid();
  a uuid:=gen_random_uuid();e uuid:=gen_random_uuid();x uuid;owner_id uuid:=gen_random_uuid();estimator_id uuid:=gen_random_uuid();
  accountant_id uuid:=gen_random_uuid();outside_id uuid:=gen_random_uuid();
  good uuid:=gen_random_uuid();wrong_unit uuid:=gen_random_uuid();foreign_price uuid:=gen_random_uuid();n integer;
begin
  insert into companies values(c),(foreign_c);
  insert into projects values(p,c);
  insert into blueprint_versions values(v,c,p);
  insert into profiles values(owner_id,c),(estimator_id,c),(accountant_id,c),(outside_id,foreign_c);
  insert into qa_estimate_memberships values(owner_id,c,'owner',true),(estimator_id,c,'estimator',true),
    (accountant_id,c,'accountant',true),(outside_id,foreign_c,'estimator',true);
  insert into estimates(id,company_id,project_id,status) values(e,c,p,'draft');
  insert into blueprint_annotations(id,company_id,project_id,blueprint_version_id,annotation_type,geometry)
   values(a,c,p,v,'area','{"value":2,"unit":"m²","measurementMetricVersion":2,"calibrationId":"qa","coordinateAspectRatio":1,"sourceAspectRatio":1,"surfaceToSourceWidthRatio":1}');
  insert into supplier_price_entries values(good,c,'SF'),(wrong_unit,c,'EA'),(foreign_price,foreign_c,'SF');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  x:=public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e);
  if not exists(select 1 from blueprint_operational_links where target_id=x and annotation_id=a) then raise exception 'owner transfer failed';end if;
  perform set_config('request.jwt.claim.sub',estimator_id::text,true);
  perform public.save_estimate_revision_lines(c,e,jsonb_build_object('updated_by',estimator_id,'title','QA role-priced'),
    jsonb_build_array(jsonb_build_object('id',x,'description','Area','quantity',21.5278,'unit','square_foot','unit_cost',10,'unit_price',12,'line_total',258.33,'supplier_price_entry_id',good)));
  if not exists(select 1 from estimate_line_items where id=x and supplier_price_entry_id=good and line_total=258.33) then raise exception 'estimator price did not persist';end if;
  begin
    update estimate_line_items set supplier_price_entry_id=wrong_unit where id=x;
    raise exception 'incompatible supplier permitted';
  exception when sqlstate '22023' then null;end;
  begin
    update estimate_line_items set supplier_price_entry_id=foreign_price where id=x;
    raise exception 'cross-tenant supplier permitted';
  exception when sqlstate '22023' then null;end;
  perform set_config('request.jwt.claim.sub',accountant_id::text,true);
  if not exists(select 1 from estimate_line_items where id=x) then raise exception 'view-only accountant cannot read estimate';end if;
  update estimate_line_items set unit_cost=0 where id=x;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'view-only accountant changed estimate line';end if;
  update estimates set total_amount=0 where id=e;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'view-only accountant changed estimate header';end if;
  begin
    insert into estimate_line_items(company_id,estimate_id,unit) values(c,e,'each');
    raise exception 'view-only accountant inserted estimate line';
  exception when insufficient_privilege then null;end;
  begin
    insert into blueprint_operational_links(company_id,project_id,blueprint_version_id,annotation_id,target_type,target_id,created_by)
      values(c,p,v,a,'estimate_line_item',x,accountant_id);
    raise exception 'view-only accountant inserted estimate source';
  exception when insufficient_privilege then null;end;
  insert into blueprint_operational_links(company_id,project_id,blueprint_version_id,annotation_id,target_type,target_id,created_by)
    values(c,p,v,a,'task',gen_random_uuid(),accountant_id);
  perform set_config('request.jwt.claim.sub',outside_id::text,true);
  if exists(select 1 from estimate_line_items where id=x) or exists(select 1 from blueprint_operational_links where target_id=x) then raise exception 'foreign tenant read';end if;
  update estimate_line_items set unit_cost=0 where id=x;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'foreign tenant write';end if;
  reset role;
  if not exists(select 1 from estimate_line_items where id=x and supplier_price_entry_id=good and unit_cost=10 and line_total=258.33) then raise exception 'protected pricing changed';end if;
end;$qa$;
rollback;
\echo PASS view-only and cross-tenant estimate boundary; authorized linked pricing persists within disposable transaction
