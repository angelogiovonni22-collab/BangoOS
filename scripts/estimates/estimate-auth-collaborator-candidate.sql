-- Keep the existing estimates.manage gate and profile-company predicates.
-- The profile table is intentionally self-readable only. Validate reference
-- membership in a private, permission-gated boolean helper, not a new SELECT policy.
create or replace function private.estimate_profile_belongs_to_company(p_company_id uuid, p_profile_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select auth.uid()) is not null
    and public.bos_role_has_permission(p_company_id, 'estimates.manage')
    and exists (
      select 1 from public.profiles actor
      where actor.id = (select auth.uid()) and actor.company_id = p_company_id
    )
    and exists (
      select 1 from public.profiles referenced
      where referenced.id = p_profile_id and referenced.company_id = p_company_id
    )
$$;
revoke all on function private.estimate_profile_belongs_to_company(uuid,uuid) from public, anon, authenticated;
grant execute on function private.estimate_profile_belongs_to_company(uuid,uuid) to authenticated;

-- An authenticated editor cannot replace creation history, including with NULL.
-- System/service operations retain their existing behavior.
create or replace function private.guard_estimate_creator_identity()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.created_by is distinct from old.created_by then
    raise exception 'The original estimate creator cannot be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_estimate_creator_identity() from public, anon, authenticated;
create trigger trg_estimates_preserve_creator_identity
before update of created_by on public.estimates
for each row execute function private.guard_estimate_creator_identity();

-- Only the two reference lookups that otherwise fail under self-only profile RLS
-- are replaced. Keep customer, project, editor and tenant checks exactly scoped.
alter policy estimates_update on public.estimates
with check (
  exists (select 1 from public.profiles p where p.id = auth.uid() and p.company_id = estimates.company_id)
  and (customer_id is null or exists (select 1 from public.customers c where c.id = estimates.customer_id and c.company_id = estimates.company_id))
  and (project_id is null or exists (select 1 from public.projects pr where pr.id = estimates.project_id and pr.company_id = estimates.company_id))
  and (prepared_by is null or private.estimate_profile_belongs_to_company(company_id, prepared_by))
  and (created_by is null or private.estimate_profile_belongs_to_company(company_id, created_by))
  and (updated_by is null or exists (select 1 from public.profiles p_updated where p_updated.id = estimates.updated_by and p_updated.company_id = estimates.company_id))
);
