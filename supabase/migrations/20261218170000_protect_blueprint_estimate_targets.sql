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
  v_source_unit text;
  v_sort_order integer;
begin
  if auth.uid() is null or not public.is_company_member(p_company_id) then
    raise exception 'Blueprint takeoff export is not authorized.' using errcode = '42501';
  end if;

  perform 1 from public.estimates
  where id = p_estimate_id and company_id = p_company_id and project_id = p_project_id
    and archived_at is null and status in ('draft','internal_review','ready','revision_requested')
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

  v_quantity := nullif(v_annotation.geometry->>'value', '')::numeric;
  v_source_unit := lower(coalesce(v_annotation.geometry->>'unit', ''));
  if v_quantity is null or v_quantity <= 0 or jsonb_typeof(v_annotation.geometry::jsonb->'value') is distinct from 'number'
    or nullif(trim(v_annotation.geometry->>'calibrationId'), '') is null
    or (v_annotation.geometry::jsonb->'measurementMetricVersion') is distinct from '2'::jsonb
    or exists (
      select 1 from unnest(array['coordinateAspectRatio','sourceAspectRatio','surfaceToSourceWidthRatio']) as m(k)
      where jsonb_typeof(v_annotation.geometry::jsonb->k) is distinct from 'number'
        or (v_annotation.geometry->>k)::numeric <= 0
    )
    or (v_annotation.annotation_type = 'distance' and v_source_unit not in ('m','ft'))
    or (v_annotation.annotation_type = 'area' and v_source_unit not in ('m²','m2','ft²','ft2')) then
    raise exception 'Blueprint takeoff does not contain a valid calibrated quantity.' using errcode = '22023';
  end if;

  if v_annotation.annotation_type = 'distance' then
    v_unit := 'linear_foot';
    if v_source_unit = 'm' then v_quantity := v_quantity * 3.280839895; end if;
  else
    v_unit := 'square_foot';
    if v_source_unit in ('m²', 'm2') then v_quantity := v_quantity * 10.763910417; end if;
  end if;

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

CREATE OR REPLACE FUNCTION public.classify_blueprint_takeoff(p_company_id uuid, p_project_id uuid, p_blueprint_version_id uuid, p_annotation_id uuid, p_takeoff_name text, p_category text, p_cost_code_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
if auth.uid() is null or not public.is_company_member(p_company_id) then raise exception 'Blueprint takeoff classification is not authorized.' using errcode='42501';end if;
if p_category not in('labor','materials','equipment','subcontractors','general_conditions','permits_fees','other') then raise exception 'Invalid estimate category.' using errcode='22023';end if;
if p_cost_code_id is not null then perform 1 from public.cost_codes where id=p_cost_code_id and company_id=p_company_id and status='active';if not found then raise exception 'Active company cost code was not found.' using errcode='P0002';end if;end if;
update public.blueprint_annotations set takeoff_name=nullif(btrim(p_takeoff_name),''),takeoff_category=p_category,cost_code_id=p_cost_code_id,updated_at=now() where id=p_annotation_id and company_id=p_company_id and project_id=p_project_id and blueprint_version_id=p_blueprint_version_id and annotation_type in('distance','area');
if not found then raise exception 'Blueprint takeoff was not found.' using errcode='P0002';end if;
update public.estimate_line_items li set category=p_category,description=coalesce(nullif(btrim(p_takeoff_name),''),li.description),item_code=cc.code,updated_at=now() from public.blueprint_operational_links l left join public.cost_codes cc on cc.id=p_cost_code_id and cc.company_id=p_company_id where l.company_id=p_company_id and l.annotation_id=p_annotation_id and l.target_type='estimate_line_item' and li.id=l.target_id and li.company_id=l.company_id and exists (
    select 1 from public.estimates
    where id = li.estimate_id and company_id = p_company_id and project_id = p_project_id
      and archived_at is null and status in ('draft','internal_review','ready','revision_requested')
      and approval_signature_id is null and public_token_last_issued_at is null
      and conversion_state is distinct from 'converted'
    for update
  );
end;$function$
;

CREATE OR REPLACE FUNCTION public.apply_blueprint_takeoff_classification_on_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
if new.target_type='estimate_line_item' then update public.estimate_line_items li set category=coalesce(a.takeoff_category,li.category),description=coalesce(a.takeoff_name,li.description),item_code=cc.code,updated_at=now() from public.blueprint_annotations a left join public.cost_codes cc on cc.id=a.cost_code_id and cc.company_id=a.company_id where a.id=new.annotation_id and a.company_id=new.company_id and li.id=new.target_id and li.company_id=new.company_id and exists (
    select 1 from public.estimates
    where id = li.estimate_id and company_id = new.company_id and project_id = new.project_id
      and archived_at is null and status in ('draft','internal_review','ready','revision_requested')
      and approval_signature_id is null and public_token_last_issued_at is null
      and conversion_state is distinct from 'converted'
    for update
  );end if;return new;end;$function$
;
