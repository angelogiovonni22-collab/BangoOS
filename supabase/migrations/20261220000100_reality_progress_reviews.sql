-- Independent, append-only human observations. Never update the source scans.
create table public.reality_progress_reviews (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  project_id uuid not null references public.projects(id),
  baseline_id uuid not null,
  capture_id uuid not null,
  progress smallint not null check (progress between 0 and 100),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  reviewed_by uuid not null default auth.uid(),
  reviewed_at timestamptz not null default now(),
  snapshot jsonb not null
);
create index reality_reviews_project on public.reality_progress_reviews(company_id, project_id, reviewed_at desc);
alter table public.reality_progress_reviews enable row level security;
revoke all on public.reality_progress_reviews from public, anon, authenticated;
grant select, insert(company_id, project_id, baseline_id, capture_id, progress, reason)
  on public.reality_progress_reviews to authenticated;
create policy review_read on public.reality_progress_reviews for select to authenticated
  using (public.is_company_member(company_id) and public.bos_role_has_permission(company_id,'projects.view'));
create policy review_append on public.reality_progress_reviews for insert to authenticated
  with check (reviewed_by=auth.uid() and public.is_company_member(company_id)
    and public.bos_role_has_permission(company_id,'projects.manage'));

create function public.snapshot_reality_review() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  select jsonb_build_object('revision',a.blueprint_version_id,
    'baseline',a.spatial_summary,'current',b.spatial_summary,
    'baselineAt',a.captured_at,'currentAt',b.captured_at)
  into new.snapshot
  from public.reality_capture_sessions a join public.reality_capture_sessions b
    on a.company_id=b.company_id and a.project_id=b.project_id
    and a.blueprint_version_id is not distinct from b.blueprint_version_id
  where a.company_id=new.company_id and a.project_id=new.project_id
    and a.id=new.baseline_id and b.id=new.capture_id and a.captured_at<b.captured_at
    and a.capture_type='roomplan' and b.capture_type='roomplan'
    and a.status='ready' and b.status='ready';
  if not found then raise exception 'Select two ready RoomPlan captures in order for the same project and revision.' using errcode='22023'; end if;
  return new;
end;
$$;
revoke all on function public.snapshot_reality_review() from public,anon,authenticated;
create trigger reality_review_snapshot before insert on public.reality_progress_reviews
for each row execute function public.snapshot_reality_review();
