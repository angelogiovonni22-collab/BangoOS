-- Preserve source links when pricing an existing draft. Caller RLS applies throughout.
create or replace function public.save_estimate_revision_lines(
  p_company_id uuid, p_estimate_id uuid, p_header jsonb, p_lines jsonb
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  current_estimate public.estimates%rowtype;
  header public.estimates%rowtype;
  item public.estimate_line_items%rowtype;
  payload jsonb;
  kept uuid[] := '{}';
  affected integer;
  expected integer;
begin
  if auth.uid() is null or not public.is_company_member(p_company_id) then
    raise exception 'Estimate access denied.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_typeof(p_header) is distinct from 'object' then
    raise exception 'Invalid estimate payload.';
  end if;
  select * into strict current_estimate from public.estimates
    where company_id = p_company_id and id = p_estimate_id for update;
  if current_estimate.approval_signature_id is not null or current_estimate.approved_at is not null
    or current_estimate.status in ('approved','archived','void','superseded')
    or current_estimate.conversion_state = 'converted' or current_estimate.deleted_at is not null
    or current_estimate.archived_at is not null then
    raise exception 'This estimate is locked. Duplicate it to start a revision.';
  end if;
  header := jsonb_populate_record(current_estimate, p_header);
  if header.updated_by is distinct from auth.uid() then
    raise exception 'Invalid estimate editor.';
  end if;
  for payload in select value from jsonb_array_elements(p_lines) loop
    item := jsonb_populate_record(null::public.estimate_line_items, payload);
    if item.id = any(kept) then raise exception 'Duplicate estimate line.'; end if;
    if exists (select 1 from public.estimate_line_items where id = item.id and company_id = p_company_id and estimate_id = p_estimate_id) then
      update public.estimate_line_items set
      sort_order = item.sort_order,
      item_code = item.item_code,
      category = item.category,
      description = item.description,
      quantity = item.quantity,
      unit = item.unit,
      unit_cost = item.unit_cost,
      markup_percent = item.markup_percent,
      unit_price = item.unit_price,
      line_total = item.line_total,
      notes = item.notes,
      material_id = item.material_id,
      supplier_price_entry_id = item.supplier_price_entry_id,
      supplier_vendor_id = item.supplier_vendor_id,
      cost_source = item.cost_source,
      cost_verified_on = item.cost_verified_on,
      supplier_unit_cost_snapshot = item.supplier_unit_cost_snapshot,
      cost_override = item.cost_override
      where id = item.id and estimate_id = p_estimate_id and company_id = p_company_id;
      if not found then raise exception 'Estimate line changed. Reload before saving.'; end if;
    else
      insert into public.estimate_line_items (id, company_id, estimate_id, sort_order, item_code, category, description, quantity, unit, unit_cost, markup_percent, unit_price, line_total, notes, material_id, supplier_price_entry_id, supplier_vendor_id, cost_source, cost_verified_on, supplier_unit_cost_snapshot, cost_override)
      values (coalesce(item.id, gen_random_uuid()), p_company_id, p_estimate_id, item.sort_order, item.item_code, item.category, item.description, item.quantity, item.unit, item.unit_cost, item.markup_percent, item.unit_price, item.line_total, item.notes, item.material_id, item.supplier_price_entry_id, item.supplier_vendor_id, item.cost_source, item.cost_verified_on, item.supplier_unit_cost_snapshot, item.cost_override)
      returning id into item.id;
    end if;
    kept := array_append(kept, item.id);
  end loop;

  if exists (
    select 1 from public.estimate_line_items li
    join public.blueprint_operational_links bl on bl.company_id = li.company_id
      and bl.target_type = 'estimate_line_item' and bl.target_id = li.id
    where li.company_id = p_company_id and li.estimate_id = p_estimate_id
      and (not (li.id = any(kept)) or bl.project_id is distinct from header.project_id)
  ) then
    raise exception 'Keep the linked blueprint lines and their project. Reload if a takeoff was added.';
  end if;
  select count(*) into expected from public.estimate_line_items
    where company_id = p_company_id and estimate_id = p_estimate_id and not (id = any(kept));
  delete from public.estimate_line_items
    where company_id = p_company_id and estimate_id = p_estimate_id and not (id = any(kept));
  get diagnostics affected = row_count;
  if affected <> expected then raise exception 'Could not reconcile estimate lines.'; end if;
  update public.estimates set
      title = header.title,
      estimate_number = header.estimate_number,
      customer_id = header.customer_id,
      project_id = header.project_id,
      issue_date = header.issue_date,
      expiration_date = header.expiration_date,
      prepared_by = header.prepared_by,
      status = header.status,
      description = header.description,
      direct_cost_subtotal = header.direct_cost_subtotal,
      markup_total = header.markup_total,
      subtotal = header.subtotal,
      discount_type = header.discount_type,
      discount_value = header.discount_value,
      discount_total = header.discount_total,
      tax_rate = header.tax_rate,
      tax_amount = header.tax_amount,
      additional_fee = header.additional_fee,
      total_amount = header.total_amount,
      deposit_type = header.deposit_type,
      deposit_value = header.deposit_value,
      deposit_amount = header.deposit_amount,
      internal_notes = header.internal_notes,
      customer_notes = header.customer_notes,
      scope_inclusions = header.scope_inclusions,
      scope_exclusions = header.scope_exclusions,
      terms = header.terms,
      payment_terms = header.payment_terms,
      updated_by = header.updated_by,
      archived_at = header.archived_at
    where company_id = p_company_id and id = p_estimate_id;
  if not found then raise exception 'Estimate update denied.'; end if;
  perform public.recalc_estimate_totals(p_estimate_id);
end;
$$;
revoke all on function public.save_estimate_revision_lines(uuid,uuid,jsonb,jsonb) from public, anon;
grant execute on function public.save_estimate_revision_lines(uuid,uuid,jsonb,jsonb) to authenticated;
