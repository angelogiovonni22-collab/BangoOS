-- Preserve the persisted takeoff unit on every estimate-line update, including direct Data API writes.
-- The existing RLS policies still decide which rows the caller may access.
create or replace function public.guard_blueprint_estimate_pricing()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  supplier_unit text;
begin
  -- No new pricing-source or identity change: ordinary description/classification edits remain valid.
  if new.unit is not distinct from old.unit
     and new.supplier_price_entry_id is not distinct from old.supplier_price_entry_id
     and new.id is not distinct from old.id
     and new.company_id is not distinct from old.company_id
     and new.estimate_id is not distinct from old.estimate_id then
    return new;
  end if;

  -- A profile-based line policy may be broader than the membership-based link policy.
  -- Fail closed for authenticated callers who cannot establish membership.
  if current_user = 'authenticated' and
     (auth.uid() is null or not coalesce(public.is_company_member(old.company_id), false)) then
    raise exception 'Estimate access denied.' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.blueprint_operational_links l
    where l.company_id = old.company_id and l.target_type = 'estimate_line_item' and l.target_id = old.id
  ) then
    return new;
  end if;

  if new.unit is distinct from old.unit or new.id is distinct from old.id
     or new.company_id is distinct from old.company_id or new.estimate_id is distinct from old.estimate_id then
    raise exception 'Keep the linked blueprint line and its measurement unit.' using errcode = '22023';
  end if;

  if new.supplier_price_entry_id is not null then
    select regexp_replace(lower(s.unit_of_measure), '[ ._-]+', '', 'g')
      into supplier_unit from public.supplier_price_entries s
      where s.id = new.supplier_price_entry_id and s.company_id = old.company_id;
    if not found or not coalesce(
      (old.unit = 'square_foot' and supplier_unit in ('sqft','sf','ft²','ft2','squarefoot','squarefeet'))
      or (old.unit = 'linear_foot' and supplier_unit in ('lf','ft','linft','linearfoot','linearfeet')), false) then
      raise exception 'Supplier pricing requires the blueprint measurement unit; convert manually.' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_blueprint_estimate_pricing() from public, anon, authenticated;
create trigger trg_guard_blueprint_estimate_pricing
before update of unit, supplier_price_entry_id, id, company_id, estimate_id on public.estimate_line_items
for each row execute function public.guard_blueprint_estimate_pricing();
