-- Minimal Auth API fixture: relevant existing production policy expressions captured from pg_policies on Dec 19 2026.
-- New pricing-restriction policies are applied from the reviewed repository migration, not copied.
-- Only used on a disposable stack; never apply this fixture to a real project.
create policy "blueprint_annotations_delete" on public.blueprint_annotations as permissive for delete to authenticated using ((is_company_member(company_id) AND (created_by = auth.uid())));

create policy "blueprint_annotations_insert" on public.blueprint_annotations as permissive for insert to authenticated with check ((is_company_member(company_id) AND blueprint_project_belongs_to_company(project_id, company_id) AND (created_by = auth.uid())));

create policy "blueprint_annotations_select" on public.blueprint_annotations as permissive for select to authenticated using (is_company_member(company_id));

create policy "blueprint_annotations_update" on public.blueprint_annotations as permissive for update to authenticated using (is_company_member(company_id)) with check ((is_company_member(company_id) AND blueprint_project_belongs_to_company(project_id, company_id)));

create policy "blueprint_operational_links_delete" on public.blueprint_operational_links as permissive for delete to authenticated using ((is_company_member(company_id) AND (created_by = auth.uid())));

create policy "blueprint_operational_links_insert" on public.blueprint_operational_links as permissive for insert to authenticated with check ((is_company_member(company_id) AND blueprint_project_belongs_to_company(project_id, company_id) AND (created_by = auth.uid())));

create policy "blueprint_operational_links_select" on public.blueprint_operational_links as permissive for select to authenticated using (is_company_member(company_id));

create policy "bos_role_guard_customers" on public.customers as restrictive for all to authenticated using (bos_role_has_permission(company_id, 'customers.view'::text)) with check (bos_role_has_permission(company_id, 'customers.view'::text));

create policy "customers_select" on public.customers as permissive for select to authenticated using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = customers.company_id)))));

create policy "estimate_line_items_delete" on public.estimate_line_items as permissive for delete to authenticated using (((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimate_line_items.company_id)))) AND (EXISTS ( SELECT 1
   FROM estimates e
  WHERE ((e.id = estimate_line_items.estimate_id) AND (e.company_id = estimate_line_items.company_id))))));

create policy "estimate_line_items_insert" on public.estimate_line_items as permissive for insert to authenticated with check (((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimate_line_items.company_id)))) AND (EXISTS ( SELECT 1
   FROM estimates e
  WHERE ((e.id = estimate_line_items.estimate_id) AND (e.company_id = estimate_line_items.company_id))))));

create policy "estimate_line_items_select" on public.estimate_line_items as permissive for select to authenticated using (((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimate_line_items.company_id)))) AND (EXISTS ( SELECT 1
   FROM estimates e
  WHERE ((e.id = estimate_line_items.estimate_id) AND (e.company_id = estimate_line_items.company_id))))));

create policy "estimate_line_items_update" on public.estimate_line_items as permissive for update to authenticated using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimate_line_items.company_id))))) with check (((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimate_line_items.company_id)))) AND (EXISTS ( SELECT 1
   FROM estimates e
  WHERE ((e.id = estimate_line_items.estimate_id) AND (e.company_id = estimate_line_items.company_id))))));

create policy "bos_role_guard_estimates" on public.estimates as restrictive for all to authenticated using (bos_role_has_permission(company_id, 'estimates.view'::text)) with check (bos_role_has_permission(company_id, 'estimates.view'::text));

create policy "estimates_insert" on public.estimates as permissive for insert to authenticated with check (((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimates.company_id)))) AND ((customer_id IS NULL) OR (EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = estimates.customer_id) AND (c.company_id = estimates.company_id))))) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM projects pr
  WHERE ((pr.id = estimates.project_id) AND (pr.company_id = estimates.company_id))))) AND ((prepared_by IS NULL) OR (EXISTS ( SELECT 1
   FROM profiles p_prepared
  WHERE ((p_prepared.id = estimates.prepared_by) AND (p_prepared.company_id = estimates.company_id))))) AND ((created_by IS NULL) OR (EXISTS ( SELECT 1
   FROM profiles p_created
  WHERE ((p_created.id = estimates.created_by) AND (p_created.company_id = estimates.company_id))))) AND ((updated_by IS NULL) OR (EXISTS ( SELECT 1
   FROM profiles p_updated
  WHERE ((p_updated.id = estimates.updated_by) AND (p_updated.company_id = estimates.company_id)))))));

create policy "estimates_select" on public.estimates as permissive for select to authenticated using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimates.company_id)))));

create policy "estimates_update" on public.estimates as permissive for update to authenticated using ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimates.company_id))))) with check (((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.company_id = estimates.company_id)))) AND ((customer_id IS NULL) OR (EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = estimates.customer_id) AND (c.company_id = estimates.company_id))))) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM projects pr
  WHERE ((pr.id = estimates.project_id) AND (pr.company_id = estimates.company_id))))) AND ((prepared_by IS NULL) OR (EXISTS ( SELECT 1
   FROM profiles p_prepared
  WHERE ((p_prepared.id = estimates.prepared_by) AND (p_prepared.company_id = estimates.company_id))))) AND ((created_by IS NULL) OR (EXISTS ( SELECT 1
   FROM profiles p_created
  WHERE ((p_created.id = estimates.created_by) AND (p_created.company_id = estimates.company_id))))) AND ((updated_by IS NULL) OR (EXISTS ( SELECT 1
   FROM profiles p_updated
  WHERE ((p_updated.id = estimates.updated_by) AND (p_updated.company_id = estimates.company_id)))))));

create policy "profiles_select_own_profile" on public.profiles as permissive for select to authenticated using ((id = ( SELECT auth.uid() AS uid)));

create policy "bos_role_guard_projects" on public.projects as restrictive for all to authenticated using (bos_role_has_permission(company_id, 'projects.view'::text)) with check (bos_role_has_permission(company_id, 'projects.view'::text));

create policy "platform admins read customer project counts" on public.projects as permissive for select to authenticated using (( SELECT private.is_bos_platform_admin() AS is_bos_platform_admin));

create policy "projects_select" on public.projects as permissive for select to authenticated using (( SELECT private.can_access_internal_project(projects.company_id, projects.id) AS can_access_internal_project));

create policy "supplier_price_entries_select" on public.supplier_price_entries as permissive for select to authenticated using (is_company_member(company_id));
