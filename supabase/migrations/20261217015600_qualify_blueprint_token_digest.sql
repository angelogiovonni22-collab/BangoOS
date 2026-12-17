-- pgcrypto lives in extensions. Do not widen the definer search path or reset existing grants.
CREATE OR REPLACE FUNCTION public.validate_blueprint_plan_package(package_token text)
 RETURNS TABLE(package_name text, expires_at timestamp with time zone, snapshot jsonb, is_valid boolean, failure_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare token_digest text; package_row public.blueprint_plan_packages%rowtype;
begin
  if package_token is null or btrim(package_token) = '' then return query select null::text, null::timestamptz, null::jsonb, false, 'token_missing'::text; return; end if;
  token_digest := encode(extensions.digest(package_token, 'sha256'::text), 'hex');
  select * into package_row from public.blueprint_plan_packages where token_hash = token_digest limit 1;
  if not found then return query select null::text, null::timestamptz, null::jsonb, false, 'token_not_found'::text; return; end if;
  if package_row.revoked_at is not null then return query select package_row.package_name, package_row.expires_at, null::jsonb, false, 'token_revoked'::text; return; end if;
  if package_row.expires_at <= now() then return query select package_row.package_name, package_row.expires_at, null::jsonb, false, 'token_expired'::text; return; end if;
  return query select package_row.package_name, package_row.expires_at, package_row.snapshot, true, null::text;
end; $function$
;

-- Fail atomically if the digest cannot resolve or public sharing loses its existing grants.
DO $check$
BEGIN
  IF NOT has_function_privilege('anon', 'public.validate_blueprint_plan_package(text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.validate_blueprint_plan_package(text)', 'EXECUTE')
     OR NOT EXISTS (
       SELECT 1 FROM public.validate_blueprint_plan_package(gen_random_uuid()::text) AS result
       WHERE result.is_valid IS FALSE AND result.snapshot IS NULL AND result.failure_reason = 'token_not_found'
     ) THEN
    RAISE EXCEPTION 'Blueprint sharing validator smoke check failed';
  END IF;
END
$check$;
