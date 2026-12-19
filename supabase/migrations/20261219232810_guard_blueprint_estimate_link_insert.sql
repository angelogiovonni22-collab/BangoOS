-- Canonical calibrated measurement shared by normal transfer and direct-link integrity.
-- Pure calculation: no table or tenant access.
create or replace function public.canonical_blueprint_takeoff(p_type text, p_geometry jsonb)
returns table(quantity numeric, unit text)
language plpgsql immutable security invoker set search_path = ''
as $$
declare
  v_quantity numeric(14,4);
  v_source_unit text;
begin
  if p_type is null or p_type not in ('distance','area')
    or jsonb_typeof(p_geometry->'value') is distinct from 'number'
    or nullif(trim(p_geometry->>'calibrationId'), '') is null
    or (p_geometry->'measurementMetricVersion') is distinct from '2'::jsonb
    or exists (
      select 1 from unnest(array['coordinateAspectRatio','sourceAspectRatio','surfaceToSourceWidthRatio']) as m(k)
      where case when jsonb_typeof(p_geometry->k) = 'number'
        then (p_geometry->>k)::numeric <= 0 else true end
    ) then
    raise exception 'Blueprint takeoff does not contain a valid calibrated quantity.' using errcode = '22023';
  end if;
  v_quantity := (p_geometry->>'value')::numeric;
  v_source_unit := lower(coalesce(p_geometry->>'unit', ''));
  if v_quantity is null or v_quantity <= 0
    or (p_type = 'distance' and v_source_unit not in ('m','ft'))
    or (p_type = 'area' and v_source_unit not in ('m²','m2','ft²','ft2')) then
    raise exception 'Blueprint takeoff does not contain a valid calibrated quantity.' using errcode = '22023';
  end if;
  if p_type = 'distance' then
    unit := 'linear_foot';
    if v_source_unit = 'm' then v_quantity := v_quantity * 3.280839895; end if;
  else
    unit := 'square_foot';
    if v_source_unit in ('m²','m2') then v_quantity := v_quantity * 10.763910417; end if;
  end if;
  quantity := round(v_quantity, 4);
  return next;
end;
$$;
revoke all on function public.canonical_blueprint_takeoff(text,jsonb) from public, anon;
grant execute on function public.canonical_blueprint_takeoff(text,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.create_estimate_line_item_from_blueprint_takeoff(p_company_id uuid, p_project_id uuid, p_blueprint_version_id uuid, p_annotation_id uuid, p_estimate_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_annotation public.blueprint_annotations%rowtype;
  v_line_item_id uuid;
  v_quantity numeric(14,4);
  v_unit text;
  v_sort_order integer;
begin
  if auth.uid() is null or not public.is_company_member(p_company_id) then
    raise exception 'Blueprint takeoff export is not authorized.' using errcode = '42501';
  end if;

  perform 1 from public.estimates
  where id = p_estimate_id and company_id = p_company_id and project_id = p_project_id
    and archived_at is null and deleted_at is null and approved_at is null and status in ('draft','internal_review','ready','revision_requested')
      and approval_signature_id is null and public_token_last_issued_at is null
      and conversion_state is distinct from 'converted'
  for update;
  if not found then
    raise exception 'Choose an unsent, editable project estimate.' using errcode = 'P0002';
  end if;

  select * into v_annotation from public.blueprint_annotations
  where id = p_annotation_id and company_id = p_company_id
    and project_id = p_project_id and blueprint_version_id = p_blueprint_version_id
    and annotation_type in ('distance', 'area');
  if not found then
    raise exception 'Blueprint distance or area takeoff was not found.' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_annotation_id::text, 901));
  select target_id into v_line_item_id from public.blueprint_operational_links
  where company_id = p_company_id and annotation_id = p_annotation_id
    and target_type = 'estimate_line_item'
  order by created_at limit 1;
  if v_line_item_id is not null then
    if exists (select 1 from public.estimate_line_items where id = v_line_item_id
      and estimate_id = p_estimate_id and company_id = p_company_id) then
      return v_line_item_id;
    end if;
    raise exception 'This measurement is already linked to another estimate.' using errcode = '22023';
  end if;

  select q.quantity, q.unit into v_quantity, v_unit
  from public.canonical_blueprint_takeoff(v_annotation.annotation_type, v_annotation.geometry::jsonb) q;

  perform pg_advisory_xact_lock(hashtext(p_estimate_id::text));
  select coalesce(max(sort_order), -1) + 1 into v_sort_order
  from public.estimate_line_items where company_id = p_company_id and estimate_id = p_estimate_id;

  insert into public.estimate_line_items (
    company_id, estimate_id, sort_order, category, description, quantity, unit,
    unit_cost, markup_percent, unit_price, line_total, notes
  ) values (
    p_company_id, p_estimate_id, v_sort_order, 'other',
    case when v_annotation.annotation_type = 'distance' then 'Blueprint distance takeoff' else 'Blueprint area takeoff' end,
    round(v_quantity, 4), v_unit, 0, 0, 0, 0,
    'Source annotation ' || p_annotation_id::text || ' · revision ' || p_blueprint_version_id::text
  ) returning id into v_line_item_id;

  insert into public.blueprint_operational_links (
    company_id, project_id, blueprint_version_id, annotation_id, target_type, target_id, created_by
  ) values (
    p_company_id, p_project_id, p_blueprint_version_id, p_annotation_id,
    'estimate_line_item', v_line_item_id, auth.uid()
  );
  return v_line_item_id;
end;
$function$
;
-- The existing transfer RPC uses caller RLS and the same canonical quantity helper.
revoke all on function public.create_estimate_line_item_from_blueprint_takeoff(uuid,uuid,uuid,uuid,uuid) from public, anon;
grant execute on function public.create_estimate_line_item_from_blueprint_takeoff(uuid,uuid,uuid,uuid,uuid) to authenticated;

-- One measured source belongs to one estimate line, and vice versa.
-- Other operational link types retain their existing cardinality.
create unique index blueprint_estimate_link_one_source
  on public.blueprint_operational_links(company_id, annotation_id)
  where target_type = 'estimate_line_item';
create unique index blueprint_estimate_link_one_target
  on public.blueprint_operational_links(company_id, target_id)
  where target_type = 'estimate_line_item';

create or replace function public.guard_blueprint_estimate_link_insert()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  v_estimate uuid;
  v_line public.estimate_line_items%rowtype;
  v_annotation public.blueprint_annotations%rowtype;
  v_quantity numeric;
  v_unit text;
  v_supplier_unit text;
begin
  if new.target_type is distinct from 'estimate_line_item' then return new; end if;
  if current_user = 'authenticated' then
    if auth.uid() is null or not coalesce(public.is_company_member(new.company_id), false)
      or not coalesce(public.bos_role_has_permission(new.company_id, 'estimates.manage'), false) then
      raise exception 'Estimate access denied.' using errcode = '42501';
    end if;
  end if;

  -- Find the parent, lock parent before line (same order as transfer/save),
  -- then recheck the line while holding its row lock.
  select estimate_id into v_estimate from public.estimate_line_items
    where id = new.target_id and company_id = new.company_id;
  if not found then
    raise exception 'Blueprint estimate target not found in this company.' using errcode = '23503';
  end if;
  perform 1 from public.estimates
    where id = v_estimate and company_id = new.company_id and project_id = new.project_id
      and archived_at is null and deleted_at is null and approved_at is null
      and status in ('draft','internal_review','ready','revision_requested')
      and approval_signature_id is null and public_token_last_issued_at is null
      and conversion_state is distinct from 'converted'
    for update;
  if not found then
    raise exception 'Choose an unsent, editable project estimate.' using errcode = '22023';
  end if;
  select * into v_line from public.estimate_line_items
    where id = new.target_id and company_id = new.company_id and estimate_id = v_estimate
    for update;
  if not found then
    raise exception 'Blueprint estimate target changed. Reload before linking.' using errcode = '23503';
  end if;
  select * into v_annotation from public.blueprint_annotations
    where id = new.annotation_id and company_id = new.company_id and project_id = new.project_id
      and blueprint_version_id = new.blueprint_version_id
    for share;
  if not found then
    raise exception 'Blueprint source does not belong to this project and revision.' using errcode = '23503';
  end if;
  select q.quantity, q.unit into v_quantity, v_unit
    from public.canonical_blueprint_takeoff(v_annotation.annotation_type, v_annotation.geometry::jsonb) q;
  if v_line.unit is distinct from v_unit or v_line.quantity is distinct from v_quantity then
    raise exception 'Blueprint estimate source requires its calibrated quantity and measurement unit.' using errcode = '22023';
  end if;
  if v_line.supplier_price_entry_id is not null then
    select regexp_replace(lower(s.unit_of_measure), '[ ._-]+', '', 'g') into v_supplier_unit
      from public.supplier_price_entries s
      where s.id = v_line.supplier_price_entry_id and s.company_id = new.company_id;
    if not found or not coalesce(
      (v_unit = 'square_foot' and v_supplier_unit in ('sqft','sf','ft²','ft2','squarefoot','squarefeet'))
      or (v_unit = 'linear_foot' and v_supplier_unit in ('lf','ft','linft','linearfoot','linearfeet')), false) then
      raise exception 'Supplier pricing requires the blueprint measurement unit; convert manually.' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_blueprint_estimate_link_insert() from public, anon, authenticated;
create trigger trg_blueprint_estimate_link_insert
before insert on public.blueprint_operational_links
for each row execute function public.guard_blueprint_estimate_link_insert();
