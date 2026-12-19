-- Candidate migration: promote to the Supabase ledger only after disposable PostgreSQL tests.
-- The generated nullable pointer gives polymorphic estimate links a real tenant-scoped FK.
-- Deferred NO ACTION allows complete company deletion (both sides cascade) without allowing
-- a surviving source link to point to a missing line.
alter table public.blueprint_operational_links
  add column estimate_line_item_id uuid generated always as (
    case when target_type = 'estimate_line_item' then target_id else null end
  ) stored;

alter table public.blueprint_operational_links
  add constraint blueprint_operational_links_estimate_line_company_fkey
  foreign key (estimate_line_item_id, company_id)
  references public.estimate_line_items(id, company_id)
  deferrable initially deferred;

create index blueprint_operational_links_estimate_line_idx
  on public.blueprint_operational_links(estimate_line_item_id, company_id)
  where estimate_line_item_id is not null;

-- Direct writes run under caller RLS. PostgreSQL RI cascades execute as the
-- referencing table owner. Permit a full company cascade only when the parent
-- company actually no longer exists; never use caller-visible absence as a bypass.
create or replace function public.guard_blueprint_estimate_source()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.target_type <> 'estimate_line_item' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' then
    if new.target_type is distinct from old.target_type
       or new.target_id is distinct from old.target_id
       or new.company_id is distinct from old.company_id
       or new.annotation_id is distinct from old.annotation_id
       or new.blueprint_version_id is distinct from old.blueprint_version_id
       or new.project_id is distinct from old.project_id then
      raise exception 'Keep the source of the linked estimate line.' using errcode = '23503';
    end if;
    return new;
  end if;
  if current_user in ('authenticated', 'anon')
     or exists (select 1 from public.companies c where c.id = old.company_id) then
    raise exception 'Keep the source of the linked estimate line.' using errcode = '23503';
  end if;
  return old;
end;
$$;
revoke all on function public.guard_blueprint_estimate_source() from public, anon, authenticated;
create trigger trg_guard_blueprint_estimate_source
before delete or update of target_type, target_id, company_id, annotation_id, blueprint_version_id, project_id
on public.blueprint_operational_links
for each row execute function public.guard_blueprint_estimate_source();

-- TRUNCATE bypasses row triggers and RLS. Neither browser role needs it.
revoke truncate on public.blueprint_operational_links, public.estimate_line_items from public, anon, authenticated;
