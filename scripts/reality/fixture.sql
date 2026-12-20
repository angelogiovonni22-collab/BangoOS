create role authenticated;create role anon;create schema auth;grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000004'::uuid$$;
create function public.is_company_member(uuid) returns boolean language sql as $$select $1='00000000-0000-0000-0000-000000000000'::uuid$$;
create function public.bos_role_has_permission(uuid,text) returns boolean language sql as $$select current_setting('test.role')='manager' or $2='projects.view'$$;
create table companies(id uuid primary key);insert into companies values('00000000-0000-0000-0000-000000000000');
create table projects(id uuid primary key);insert into projects values('00000000-0000-0000-0000-000000000001');
create table reality_capture_sessions(id uuid,company_id uuid,project_id uuid,captured_at date,blueprint_version_id uuid,spatial_summary jsonb,capture_type text,status text);
insert into reality_capture_sessions values('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000001','2026-01-01',null,'{"wallCount":2}','roomplan','ready'),('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000001','2026-01-02',null,'{"wallCount":3}','roomplan','ready'),('00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000001','2026-01-03','00000000-0000-0000-0000-000000000004','{}','roomplan','ready');
grant select on reality_capture_sessions to authenticated;
