-- Disposable PostgreSQL only. No Supabase connection, customer rows or credentials.
\set ON_ERROR_STOP on
begin;
create schema auth;
create role anon;
create role authenticated;
create function auth.uid() returns uuid language sql stable as 'select md5(''synthetic user'')::uuid';
create function public.is_company_member(uuid) returns boolean language sql as 'select true';
create table public.companies (id uuid primary key);
create table public.projects (id uuid primary key, company_id uuid references public.companies(id) on delete cascade);
create table public.blueprint_versions (id uuid primary key, company_id uuid references public.companies(id) on delete cascade, project_id uuid references public.projects(id) on delete cascade, unique(id,company_id,project_id));
create table public.blueprint_annotations (id uuid primary key default gen_random_uuid(), company_id uuid, project_id uuid, blueprint_version_id uuid, annotation_type text, color text, geometry jsonb, content text, status text, created_by uuid, created_at timestamp with time zone, updated_at timestamp with time zone, discipline text, layer_id uuid, priority text, due_at timestamp with time zone, escalated_at timestamp with time zone, takeoff_name text, takeoff_category text, cost_code_id uuid);
create table public.blueprint_operational_links (id uuid primary key default gen_random_uuid(), company_id uuid, project_id uuid, blueprint_version_id uuid, annotation_id uuid, target_type text, target_id uuid, created_by uuid, created_at timestamp with time zone);
create table public.cost_codes (id uuid primary key default gen_random_uuid(), company_id uuid, code text, name text, description text, status text, division text, category text, trade text, parent_cost_code_id uuid, default_labor_rate_id uuid, default_material_category_id uuid, default_equipment_category_id uuid, budget numeric, committed_cost numeric, actual_cost numeric, created_by uuid, updated_by uuid, created_at timestamp with time zone, updated_at timestamp with time zone);
create table public.estimate_line_items (id uuid primary key default gen_random_uuid(), company_id uuid, estimate_id uuid, sort_order integer, item_code text, category text, description text, quantity numeric, unit text, unit_cost numeric, markup_percent numeric, unit_price numeric, line_total numeric, notes text, created_at timestamp with time zone, updated_at timestamp with time zone, material_id uuid, supplier_price_entry_id uuid, supplier_vendor_id uuid, cost_source text, cost_verified_on date, supplier_unit_cost_snapshot numeric, cost_override boolean);
create table public.supplier_price_entries (id uuid primary key, company_id uuid, unit_of_measure text);
create table public.estimates (id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid, project_id uuid, estimate_number text, title text, description text, status text, subtotal numeric, tax_rate numeric, tax_amount numeric, total_amount numeric, issue_date date, expiration_date date, created_at timestamp with time zone, updated_at timestamp with time zone, prepared_by uuid, direct_cost_subtotal numeric, markup_total numeric, discount_total numeric, additional_fee numeric, scope_inclusions text, scope_exclusions text, terms text, payment_terms text, archived_at timestamp with time zone, version_number integer, previous_estimate_id uuid, currency_code text, discount_type text, discount_value numeric, discount_amount numeric, internal_cost_total numeric, gross_profit numeric, gross_margin_percent numeric, customer_notes text, internal_notes text, customer_snapshot jsonb, created_by uuid, updated_by uuid, deleted_at timestamp with time zone, deleted_by uuid, generated_by_ai boolean, ai_context jsonb, pdf_snapshot jsonb, agreement_version_id uuid, agreement_snapshot jsonb, agreement_hash text, approval_signature_id uuid, approved_at timestamp with time zone, declined_at timestamp with time zone, decline_reason text, revision_requested_at timestamp with time zone, revision_request_notes text, followup_due_at timestamp with time zone, conversion_state text, converted_project_id uuid, converted_at timestamp with time zone, deposit_type text, deposit_value numeric, deposit_amount numeric, deposit_invoice_id uuid, public_token_last_issued_at timestamp with time zone);
alter table public.estimate_line_items add unique(id, company_id);
alter table public.estimate_line_items add foreign key(company_id) references public.companies(id) on delete cascade;
alter table public.blueprint_annotations add foreign key(company_id) references public.companies(id) on delete cascade;
alter table public.blueprint_operational_links add foreign key(company_id) references public.companies(id) on delete cascade;
alter table public.blueprint_operational_links add foreign key(annotation_id) references public.blueprint_annotations(id) on delete cascade;
alter table public.blueprint_operational_links add foreign key(project_id) references public.projects(id) on delete cascade;
alter table public.blueprint_operational_links add foreign key(blueprint_version_id,company_id,project_id) references public.blueprint_versions(id,company_id,project_id) on delete cascade;
alter table public.estimates add foreign key(company_id) references public.companies(id) on delete cascade;
alter table public.estimate_line_items add foreign key(estimate_id) references public.estimates(id) on delete cascade;
create function public.recalc_estimate_totals(uuid) returns void language sql as $$
  update public.estimates set total_amount = (select sum(line_total) from public.estimate_line_items where estimate_id=$1) where id=$1;
$$;
\ir ../../supabase/migrations/20261218160406_protect_blueprint_estimate_targets.sql
\ir ../../supabase/migrations/20261218161838_preserve_estimate_line_identity.sql
\ir ../../supabase/migrations/20261219015639_guard_blueprint_estimate_pricing.sql
grant truncate on public.blueprint_operational_links, public.estimate_line_items to anon, authenticated;
\ir ../../supabase/migrations/20261219165453_guard_blueprint_estimate_source.sql
create trigger qa after insert on public.blueprint_operational_links for each row execute function public.apply_blueprint_takeoff_classification_on_link();

grant usage on schema auth to authenticated;
grant select, update, delete on public.estimate_line_items to authenticated;
grant select, delete on public.companies, public.projects, public.blueprint_versions, public.blueprint_annotations, public.estimates to authenticated;
grant insert, update, delete on public.blueprint_operational_links to authenticated;
grant select on public.blueprint_operational_links, public.supplier_price_entries to authenticated;
savepoint before_examples;
do $qa$
declare c uuid:=gen_random_uuid();p uuid:=gen_random_uuid();v uuid:=gen_random_uuid();a uuid:=gen_random_uuid();e uuid:=gen_random_uuid();x uuid;st text; bad uuid:=gen_random_uuid(); good uuid:=gen_random_uuid(); foreign_price uuid:=gen_random_uuid(); manual uuid:=gen_random_uuid();other_company uuid:=gen_random_uuid();other_estimate uuid:=gen_random_uuid();other_line uuid:=gen_random_uuid();
begin
insert into public.companies values(c),(other_company);
insert into public.projects values(p,c);
insert into public.blueprint_versions values(v,c,p);
insert into public.estimates(id,company_id,status) values(other_estimate,other_company,'draft');
insert into public.estimate_line_items(id,company_id,estimate_id,unit) values(other_line,other_company,other_estimate,'square_foot');
insert into public.estimates(id,company_id,project_id,status) values(e,c,p,'draft');
insert into public.blueprint_annotations(id,company_id,project_id,blueprint_version_id,annotation_type,geometry) values(a,c,p,v,'distance','{"value":2,"unit":"m","measurementMetricVersion":2,"calibrationId":"test","coordinateAspectRatio":1,"sourceAspectRatio":1,"surfaceToSourceWidthRatio":1}');
foreach st in array array['approved','sent','viewed','rejected','expired','archived','void','superseded'] loop
update public.estimates set status=st;
begin perform public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e);raise exception 'allowed locked estimate';exception when sqlstate 'P0002' then null;end;
end loop;
update public.estimates set status='draft';
x:=public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e);
if x is distinct from public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e) or (select count(*) from public.estimate_line_items where company_id=c)<>1 then raise exception 'duplicate';end if;
if not exists(select from public.estimate_line_items where company_id=c and quantity=6.5617 and unit='linear_foot' and line_total=0) then raise exception 'quantity';end if;
perform public.classify_blueprint_takeoff(c,p,v,a,'First','labor',null);
update public.estimates set status='approved';
perform public.classify_blueprint_takeoff(c,p,v,a,'Second','materials',null);
if not exists(select from public.estimate_line_items where description='First' and category='labor') then raise exception 'classification';end if;
update public.estimates set status='draft', approval_signature_id=gen_random_uuid();
for i in 1..4 loop
begin perform public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e);raise exception 'unexpected protected export';exception when sqlstate 'P0002' then null;end;
update public.estimates set approval_signature_id=null, public_token_last_issued_at=case when i=1 then now() end,archived_at=case when i=2 then now() end,conversion_state=case when i=3 then 'converted' end;
end loop;
e:=gen_random_uuid();
insert into public.estimates(id,company_id,project_id,status) values(e,c,p,'draft');
begin perform public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e);raise exception 'wrong destination';exception when sqlstate '22023' then null;end;
a:=gen_random_uuid();
insert into public.blueprint_annotations(id,company_id,project_id,blueprint_version_id,annotation_type,geometry) values(a,c,p,v,'area','{"value":2,"unit":"ft","measurementMetricVersion":2,"calibrationId":"test","coordinateAspectRatio":1,"sourceAspectRatio":1,"surfaceToSourceWidthRatio":1}');
begin perform public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e);raise exception 'wrong unit';exception when sqlstate '22023' then null;end;
update public.blueprint_annotations set geometry=jsonb_set(geometry,'{unit}','"m²"') where id=a;
x:=public.create_estimate_line_item_from_blueprint_takeoff(c,p,v,a,e);
if not exists(select from public.estimate_line_items where id=x and quantity=21.5278 and unit='square_foot') then raise exception 'area';end if;

perform public.save_estimate_revision_lines(c,e,jsonb_build_object('updated_by',auth.uid(),'title','Priced'),
  jsonb_build_array(jsonb_build_object('id',x,'description','Floor','quantity',21.5278,'unit','square_foot','unit_cost',10,'unit_price',12,'line_total',258.33)));
if not exists(select 1 from public.blueprint_operational_links bl join public.estimate_line_items li on li.id=bl.target_id join public.estimates es on es.id=li.estimate_id where bl.annotation_id=a and li.id=x and es.total_amount=258.33) then raise exception 'lost priced takeoff';end if;
insert into public.supplier_price_entries values (bad,c,'EA'), (good,c,'Sq. Ft.'), (foreign_price,gen_random_uuid(),'SF');
insert into public.estimate_line_items(id,company_id,estimate_id,description,unit) values(manual,c,e,'Manual','each');
set local role authenticated;
begin
  update public.estimate_line_items set unit='each' where id=x;
  raise exception 'unit bypass';
exception when sqlstate '22023' then null; end;
begin
  update public.estimate_line_items set supplier_price_entry_id=bad where id=x;
  raise exception 'incompatible supplier accepted';
exception when sqlstate '22023' then null; end;
begin
  update public.estimate_line_items set supplier_price_entry_id=foreign_price where id=x;
  raise exception 'foreign supplier accepted';
exception when sqlstate '22023' then null; end;
update public.estimate_line_items set supplier_price_entry_id=good where id=x;
if not exists(select 1 from public.estimate_line_items where id=x and unit='square_foot' and supplier_price_entry_id=good) then raise exception 'compatible price rejected'; end if;
update public.estimate_line_items set supplier_price_entry_id=null where id=x;
update public.estimate_line_items set unit='linear_foot' where id=manual;
if not exists(select 1 from public.estimate_line_items where id=manual and unit='linear_foot') then raise exception 'manual unit blocked'; end if;
-- RLS is simulated here; this asserts the database's own integrity guard even
-- with DELETE/UPDATE privileges. Do not depend on application controls.
set constraints blueprint_operational_links_estimate_line_company_fkey immediate;
if has_table_privilege('authenticated','public.estimate_line_items','TRUNCATE')
   or has_table_privilege('authenticated','public.blueprint_operational_links','TRUNCATE')
   or has_table_privilege('anon','public.estimate_line_items','TRUNCATE')
   or has_table_privilege('anon','public.blueprint_operational_links','TRUNCATE') then
  raise exception 'browser-role truncate privilege remains';
end if;
begin
  delete from public.blueprint_operational_links where target_id=x;
  raise exception 'direct link delete bypass';
exception when foreign_key_violation then null; end;
begin
  update public.blueprint_operational_links set target_type='task' where target_id=x;
  raise exception 'source retarget bypass';
exception when foreign_key_violation then null; end;
begin
  delete from public.blueprint_annotations where id=a;
  raise exception 'annotation cascade bypass';
exception when foreign_key_violation then null; end;
begin
  delete from public.blueprint_versions where id=v;
  raise exception 'version cascade bypass';
exception when foreign_key_violation then null; end;
begin
  delete from public.projects where id=p;
  raise exception 'project cascade bypass';
exception when foreign_key_violation then null; end;
begin
  insert into public.blueprint_operational_links(company_id, annotation_id, target_type, target_id)
    values(c,a,'estimate_line_item',other_line);
  raise exception 'cross-company target accepted';
exception when foreign_key_violation then null; end;
begin
  delete from public.estimate_line_items where id=x;
  raise exception 'direct line delete bypass';
exception when foreign_key_violation then null; end;
begin
  delete from public.estimates where id=e;
  raise exception 'estimate cascade bypass';
exception when foreign_key_violation then null; end;
begin
  insert into public.blueprint_operational_links(company_id, annotation_id, target_type, target_id)
    values(c,a,'estimate_line_item',gen_random_uuid());
  raise exception 'dangling estimate target accepted';
exception when foreign_key_violation then null; end;
if not exists(select 1 from public.blueprint_operational_links where target_id=x)
   or not exists(select 1 from public.blueprint_annotations where id=a)
   or not exists(select 1 from public.estimate_line_items where id=x) then raise exception 'failed delete partially committed';end if;
set constraints blueprint_operational_links_estimate_line_company_fkey deferred;
reset role;
delete from public.estimate_line_items where id=manual;
begin
  perform public.save_estimate_revision_lines(c,e,jsonb_build_object('updated_by',auth.uid(),'title','Forbidden'), jsonb_build_array(jsonb_build_object('id',x,'description','Floor','quantity',21.5278,'unit','each')));
  raise exception 'RPC unit bypass';
exception when sqlstate '22023' then null; end;
begin
  perform public.save_estimate_revision_lines(c,e,jsonb_build_object('updated_by',auth.uid(),'title','Stale'), '[{"description":"other"}]');
  raise exception 'missing guard';
exception when raise_exception then
  if sqlerrm not like 'Keep the linked%' then raise; end if;
end;
if (select count(*) from public.estimate_line_items where estimate_id=e)<>1 or (select title from public.estimates where id=e)<>'Priced' then raise exception 'partial write';end if;
-- Normal non-estimate markup deletion remains possible; company deletion is
-- allowed only as an authorized parent cascade and must remove both sides.
a:=gen_random_uuid();
insert into public.blueprint_annotations(id,company_id,project_id,blueprint_version_id,annotation_type) values(a,c,p,v,'pin');
insert into public.blueprint_operational_links(company_id, annotation_id, target_type, target_id) values(c,a,'task',gen_random_uuid());
set local role authenticated;
delete from public.blueprint_annotations where id=a;
if exists(select 1 from public.blueprint_operational_links where annotation_id=a) then raise exception 'ordinary markup deletion blocked';end if;
delete from public.companies where id=c;
set constraints blueprint_operational_links_estimate_line_company_fkey immediate;
if exists(select 1 from public.blueprint_operational_links where company_id=c) or exists(select 1 from public.estimate_line_items where company_id=c) then raise exception 'company cascade incomplete'; end if;
if not exists(select 1 from public.estimate_line_items where id=other_line and company_id=other_company) then raise exception 'other tenant changed'; end if;
reset role;
end;$qa$;
\if :{?isolated_races}
rollback to before_examples;
commit;
\else
rollback;
\endif
