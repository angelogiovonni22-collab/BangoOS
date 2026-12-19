-- Align authenticated Data API writes with the existing estimates.manage permission.
-- Restrictive policies compose with current tenant, parent, and profile policies;
-- never replace those policies or grant new permissions.
create policy bos_estimates_manage_insert on public.estimates
as restrictive for insert to authenticated
with check (public.bos_role_has_permission(company_id, 'estimates.manage'));
create policy bos_estimates_manage_update on public.estimates
as restrictive for update to authenticated
using (public.bos_role_has_permission(company_id, 'estimates.manage'))
with check (public.bos_role_has_permission(company_id, 'estimates.manage'));
create policy bos_estimates_manage_delete on public.estimates
as restrictive for delete to authenticated
using (public.bos_role_has_permission(company_id, 'estimates.manage'));

create policy bos_estimate_line_items_manage_insert on public.estimate_line_items
as restrictive for insert to authenticated
with check (public.bos_role_has_permission(company_id, 'estimates.manage'));
create policy bos_estimate_line_items_manage_update on public.estimate_line_items
as restrictive for update to authenticated
using (public.bos_role_has_permission(company_id, 'estimates.manage'))
with check (public.bos_role_has_permission(company_id, 'estimates.manage'));
create policy bos_estimate_line_items_manage_delete on public.estimate_line_items
as restrictive for delete to authenticated
using (public.bos_role_has_permission(company_id, 'estimates.manage'));

-- A direct estimate-source link is an estimate mutation, not just a blueprint
-- annotation operation. Keep all other polymorphic link workflows unchanged.
create policy bos_blueprint_estimate_link_manage_insert on public.blueprint_operational_links
as restrictive for insert to authenticated
with check (target_type <> 'estimate_line_item'
  or public.bos_role_has_permission(company_id, 'estimates.manage'));
