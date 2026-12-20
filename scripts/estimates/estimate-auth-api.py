#!/usr/bin/env python3
"""Run real local Supabase Auth + PostgREST against a minimal BOS pricing schema.
Never attach the harness to a remote project. The stack is disposable and fully synthetic.
"""
from decimal import Decimal, ROUND_HALF_UP
import json
import os
from pathlib import Path
import secrets
import shlex
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MIGRATIONS = ROOT / "supabase/migrations"

def fail(message):
    raise AssertionError(message)

def check(condition, message):
    if not condition:
        fail(message)

def extract_function(filename, name):
    source = (MIGRATIONS / filename).read_text()
    marker = "create or replace function " + name + "("
    start = source.lower().index(marker)
    end = source.index("\n$$;", start) + len("\n$$;")
    return source[start:end] + "\n"

def fixture_sql():
    # Reuse the exact existing transfer schema, constraints and migration includes.
    baseline = (HERE / "blueprint-transfer.sql").read_text()
    start = baseline.index("create table public.companies")
    end = baseline.index("create function public.recalc_estimate_totals")
    schema = baseline[start:end]
    schema = schema.replace("create table public.companies (id uuid primary key);",
                            "create table public.companies (id uuid primary key, owner_id uuid);")
    migration_start = baseline.index("\\ir ", end)
    migration_end = baseline.index("savepoint before_examples;")
    migrations = baseline[migration_start:migration_end]
    # The other tables are deliberately empty or populated only with synthetic rows.
    support = """create schema if not exists private;
create table public.profiles(id uuid primary key, company_id uuid not null);
create table public.company_memberships(user_id uuid not null, company_id uuid not null, role text not null, status text not null, permission_overrides jsonb, primary key(user_id,company_id));
create table public.customers(id uuid primary key, company_id uuid not null);
create table public.bos_platform_admins(user_id uuid primary key, active boolean not null);
create table public.employees(id uuid primary key, company_id uuid, profile_id uuid);
create table public.workforce_assignments(company_id uuid, project_id uuid, employee_id uuid, crew_id uuid, status text);
create table public.crew_memberships(company_id uuid, crew_id uuid, employee_id uuid, status text);
create table public.estimate_sections(id uuid primary key, estimate_id uuid, deleted_at timestamptz, customer_visible boolean, section_subtotal numeric, section_internal_cost numeric);
create table public.estimate_items(estimate_id uuid, section_id uuid, deleted_at timestamptz, customer_visible boolean, taxable boolean, item_type text, customer_line_total numeric);
"""
    helpers = "".join(extract_function(file, name) for file, name in [
        ("20260729170000_multi_company_foundation.sql", "public.is_company_member"),
        ("20260815163000_role_department_access_control.sql", "public.bos_role_has_permission"),
        ("20260812090000_blueprints_plan_room_foundation.sql", "public.blueprint_project_belongs_to_company"),
        ("20260823030000_platform_customer_administration.sql", "private.is_bos_platform_admin"),
        ("20260831014748_field_project_access_hardening.sql", "private.can_access_internal_project"),
        ("20260726110000_estimate_numbering_and_recalc_rpcs.sql", "public.round_money"),
        ("20260808181500_estimate_line_item_recalc_alignment.sql", "public.recalc_estimate_totals"),
    ])
    grants = """revoke usage on schema private from public, anon, authenticated;
grant execute on function private.is_bos_platform_admin(), private.can_access_internal_project(uuid,uuid) to authenticated;
grant select on public.profiles, public.projects, public.customers, public.estimate_sections, public.estimate_items, public.cost_codes to authenticated;
grant select,insert,update,delete on public.estimates, public.estimate_line_items, public.blueprint_annotations, public.blueprint_operational_links to authenticated;
grant select on public.supplier_price_entries to authenticated;
"""
    rls = "\n".join(f"alter table public.{t} enable row level security;" for t in [
        "profiles", "companies", "company_memberships", "customers", "projects", "blueprint_versions",
        "blueprint_annotations", "blueprint_operational_links", "estimates", "estimate_line_items",
        "supplier_price_entries", "bos_platform_admins", "employees", "workforce_assignments",
        "crew_memberships", "estimate_sections", "estimate_items", "cost_codes"
    ])
    # Legacy sections/items and cost codes are empty in this specific pricing scenario;
    # production predicates for the tested path are captured in the policy fixture.
    return ("\\set ON_ERROR_STOP on\nbegin;\n" + schema + support + helpers + migrations
            + grants + rls + "\n" + (HERE / "estimate-auth-policy-baseline.sql").read_text()
            + "\n\\ir ../../supabase/migrations/20261219171102_guard_estimate_write_roles.sql\n"
            + "\\ir ../../supabase/migrations/20261219201304_guard_estimate_collaborator_references.sql\n"
            + "\\ir ../../supabase/migrations/20261219232810_guard_blueprint_estimate_link_insert.sql\n"
            + "commit;\nnotify pgrst, 'reload schema';\n")

def local_config(status_file):
    config = {}
    for line in Path(status_file).read_text().splitlines():
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        if k in {"API_URL", "DB_URL", "ANON_KEY", "SERVICE_ROLE_KEY"}:
            parsed = shlex.split(v)
            check(len(parsed) == 1, "invalid local CLI status")
            config[k] = parsed[0]
    check(set(config) == {"API_URL", "DB_URL", "ANON_KEY", "SERVICE_ROLE_KEY"}, "missing local Auth stack status")
    api, db = urlsplit(config["API_URL"]), urlsplit(config["DB_URL"])
    check(api.hostname in {"127.0.0.1", "localhost"} and api.port == 54321 and api.scheme == "http"
          and db.hostname in {"127.0.0.1", "localhost"} and db.port == 54322 and db.scheme in {"postgresql","postgres"},
          "refusing nonlocal Supabase endpoint")
    return config

class LocalStack:
    def __init__(self, config):
        self.config = config
        self.api = config["API_URL"].rstrip("/")
        self.anon = config["ANON_KEY"]
        self.service = config["SERVICE_ROLE_KEY"]
    def sql(self, source):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".sql", dir=HERE, encoding="utf-8") as f:
            f.write(source)
            f.flush()
            subprocess.run(["psql", self.config["DB_URL"], "-X", "-v", "ON_ERROR_STOP=1", "-f", f.name], check=True)
    def request(self, method, path, data=None, token=None, admin=False, expected=(200,201,204)):
        headers = {"apikey": self.service if admin else self.anon, "Content-Type":"application/json",
                   "Prefer":"return=representation"}
        if admin or token:
            headers["Authorization"] = "Bearer " + (self.service if admin else token)
        req = Request(self.api + path, data=None if data is None else json.dumps(data).encode(),
                      headers=headers, method=method)
        try:
            with urlopen(req, timeout=15) as response:
                status, raw = response.status, response.read()
        except HTTPError as error:
            status, raw = error.code, error.read()
        result = json.loads(raw) if raw else None
        if status not in expected:
            # No token, password, authorization header, or full response logged.
            code = result.get("code", result.get("error_code", "")) if isinstance(result, dict) else ""
            detail = result.get("message", "") if isinstance(result, dict) else ""
            fail(f"{method} {path.split('?')[0]} returned {status} {code}: {detail}")
        return result
    def sign_in(self, email, password):
        response = self.request("POST", "/auth/v1/token?grant_type=password", {"email": email, "password": password})
        check(response.get("access_token") and response.get("user", {}).get("id"), "Auth login missing session")
        return response["access_token"], str(UUID(response["user"]["id"]))
    def create_user(self, label):
        email = f"{label}-{uuid4().hex}@example.invalid"
        password = secrets.token_urlsafe(32)
        response = self.request("POST", "/auth/v1/admin/users", {"email":email,"password":password,"email_confirm":True}, admin=True)
        token, user_id = self.sign_in(email, password)
        check(str(UUID(response["id"])) == user_id, "Auth signed in as different user")
        return {"id":user_id,"token":token,"email":email,"password":password}
    def rest(self, method, path, token, data=None, expected=(200,201,204)):
        return self.request(method, "/rest/v1/" + path, data, token, expected=expected)
    def rows(self, table, user, id):
        return self.rest("GET", f"{table}?id=eq.{id}", user["token"])

def run_test(stack):
    stack.sql(fixture_sql())
    users = {role:stack.create_user(role) for role in ("owner","estimator","accountant","outsider")}
    owner, estimator, accountant, outside = (users[key] for key in ("owner","estimator","accountant","outsider"))
    check(len({u["id"] for u in users.values()}) == 4, "Auth did not create distinct accounts")
    c, other, p, v, a, e, good, wrong, foreign = (str(uuid4()) for _ in range(9))
    memberships = ",".join(f"('{u['id']}','{other if role=='outsider' else c}','{'estimator' if role=='outsider' else role}','active', '{{}}')" for role,u in users.items())
    profiles = ",".join(f"('{u['id']}','{other if role=='outsider' else c}')" for role,u in users.items())
    stack.sql(f"""begin;
insert into companies(id,owner_id) values('{c}','{owner['id']}'),('{other}','{outside['id']}');
insert into profiles values {profiles};
insert into company_memberships values {memberships};
insert into projects(id,company_id) values('{p}','{c}');
insert into blueprint_versions(id,company_id,project_id) values('{v}','{c}','{p}');
insert into estimates(id,company_id,project_id,status,created_by,prepared_by,updated_by,title)
 values('{e}','{c}','{p}','draft','{owner['id']}','{owner['id']}','{owner['id']}','QA Owner Draft');
insert into blueprint_annotations(id,company_id,project_id,blueprint_version_id,annotation_type,geometry,created_by)
 values('{a}','{c}','{p}','{v}','area','{{"value":2,"unit":"m²","measurementMetricVersion":2,"calibrationId":"qa","coordinateAspectRatio":1,"sourceAspectRatio":1,"surfaceToSourceWidthRatio":1}}','{owner['id']}');
insert into supplier_price_entries values('{good}','{c}','SF'),('{wrong}','{c}','EA'),('{foreign}','{other}','SF');
commit;""")
    # Wait for the newly installed schema cache, retry reads only.
    for attempt in range(20):
        try:
            found = stack.rows("estimates", owner, e)
            if len(found)==1:
                break
        except AssertionError:
            if attempt == 19:
                raise
        time.sleep(1)
    else:
        fail("Local schema cache or owner SELECT never ready")
    transfer = {"p_company_id":c,"p_project_id":p,"p_blueprint_version_id":v,"p_annotation_id":a,"p_estimate_id":e}
    def rpc(user, name, body, expected=(200,204)):
        return stack.rest("POST", "rpc/"+name, user["token"], body, expected)
    line = str(UUID(rpc(owner, "create_estimate_line_item_from_blueprint_takeoff", transfer)))
    check(rpc(owner, "create_estimate_line_item_from_blueprint_takeoff", transfer)==line, "duplicate transfer")
    print("PASS owner real Auth session transferred calibrated area and retry retained identity", flush=True)
    def save_payload(user, cost, price, total):
        return {"p_company_id":c,"p_estimate_id":e,"p_header":{"updated_by":user["id"],"title":"QA role-priced"},
                "p_lines":[{"id":line,"description":"Area","quantity":21.5278,"unit":"square_foot",
                            "unit_cost":cost,"unit_price":price,"markup_percent":20,"line_total":total,
                            "supplier_price_entry_id":good}]}
    rpc(owner,"save_estimate_revision_lines",save_payload(owner,10,12,258.33))
    check(stack.rows("estimates",owner,e)[0]["total_amount"] == 258.33,"owner priced total missing")
    print("PASS owner persisted linked supplier price through production RPC", flush=True)
    link_path = f"blueprint_operational_links?target_id=eq.{line}"
    links = stack.rest("GET",link_path,owner["token"])
    check(len(links)==1 and links[0]["annotation_id"]==a,"source link missing")
    for price_id in (wrong,foreign):
        stack.rest("PATCH",f"estimate_line_items?id=eq.{line}",owner["token"],
                   {"supplier_price_entry_id":price_id},(400,403))
    stack.rest("DELETE", f"blueprint_operational_links?id=eq.{links[0]['id']}",owner["token"],expected=(400,403,409))
    check(len(stack.rest("GET",link_path,owner["token"]))==1,"source deletion was not rejected")
    check(len(stack.rows("estimate_line_items",accountant,line))==1,"accountant view not allowed")
    check(stack.rest("PATCH",f"estimate_line_items?id=eq.{line}",accountant["token"],{"unit_cost":0})==[],"accountant changed line")
    check(stack.rest("PATCH",f"estimates?id=eq.{e}",accountant["token"],{"total_amount":0})==[],"accountant changed header")
    stack.rest("POST","estimate_line_items",accountant["token"],{"company_id":c,"estimate_id":e,"unit":"each"},(403,))
    stack.rest("POST","blueprint_operational_links",accountant["token"],
               {"company_id":c,"project_id":p,"blueprint_version_id":v,"annotation_id":a,"target_type":"estimate_line_item","target_id":line,"created_by":accountant["id"]},(403,))
    check(stack.rows("estimate_line_items",outside,line)==[],"foreign tenant read line")
    check(stack.rest("GET",link_path,outside["token"])==[],"foreign tenant read link")
    check(stack.rest("PATCH",f"estimate_line_items?id=eq.{line}",outside["token"],{"unit_cost":0})==[],"foreign tenant changed line")
    print("PASS incompatible/foreign supplier, source deletion, accountant writes, and foreign tenant denied", flush=True)
    # Preserve the original creator/preparer; the estimator's independent session
    # must price an existing owner-created estimate instead of impersonating owner.
    rpc(estimator,"save_estimate_revision_lines",save_payload(estimator,20,24,516.67))
    estimator["token"], signed_id = stack.sign_in(estimator["email"],estimator["password"])
    check(signed_id==estimator["id"],"re-login identity changed")
    items=stack.rows("estimate_line_items",estimator,line)
    headers=stack.rows("estimates",estimator,e)
    check(len(items)==1 and items[0]["supplier_price_entry_id"]==good and items[0]["unit_cost"]==20
          and items[0]["quantity"]==21.5278 and items[0]["unit"]=="square_foot","linked price not persisted after sign-in")
    check(headers[0]["total_amount"]==516.67 and headers[0]["created_by"]==owner["id"]
          and headers[0]["prepared_by"]==owner["id"] and headers[0]["updated_by"]==estimator["id"],"header or protected creator/preparer changed")
    persisted_links = stack.rest("GET",link_path,estimator["token"])
    check(len(persisted_links) == 1 and persisted_links[0]["id"] == links[0]["id"]
          and persisted_links[0]["annotation_id"] == a and persisted_links[0]["blueprint_version_id"] == v
          and persisted_links[0]["project_id"] == p and persisted_links[0]["company_id"] == c,
          "source revision or identity changed")
    expected_total = (Decimal(str(items[0]["quantity"])) * Decimal(str(items[0]["unit_price"]))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP)
    check(items[0]["estimate_id"] == e and expected_total == Decimal(str(items[0]["line_total"]))
          == Decimal(str(headers[0]["total_amount"])), "priced takeoff and estimate header disagree")
    check(stack.rows("profiles",estimator,owner["id"])==[],"profile privacy was expanded")
    for mutation in ({"created_by":estimator["id"],"updated_by":estimator["id"]},
                     {"created_by":None,"updated_by":estimator["id"]},
                     {"prepared_by":outside["id"],"updated_by":estimator["id"]},
                     {"updated_by":owner["id"]}):
        stack.rest("PATCH",f"estimates?id=eq.{e}",estimator["token"],mutation,(403,))
    rpc(accountant,"save_estimate_revision_lines",save_payload(accountant,1,1.2,25.83),(403,))
    outsider_payload=save_payload(outside,1,1.2,25.83)
    outsider_payload["p_company_id"]=other
    rpc(outside,"save_estimate_revision_lines",outsider_payload,(403,))
    final=stack.rows("estimates",estimator,e)[0]
    check(final["created_by"]==owner["id"] and final["prepared_by"]==owner["id"] and final["updated_by"]==estimator["id"]
          and final["total_amount"]==516.67,"denied identity mutation changed estimate")
    print("PASS independent estimator Auth repricing and re-login persisted original source identity and totals",flush=True)
    print("PASS original creator immutable, foreign preparer denied, editor impersonation denied, profile privacy retained",flush=True)

    # Direct PostgREST insertion must not attach a manual each-unit line to a calibrated area.
    fresh, manual = str(uuid4()), str(uuid4())
    stack.sql(f"""begin;
insert into blueprint_annotations(id,company_id,project_id,blueprint_version_id,annotation_type,geometry,created_by)
 select '{fresh}',company_id,project_id,blueprint_version_id,annotation_type,geometry,created_by from blueprint_annotations where id='{a}';
insert into estimate_line_items(id,company_id,estimate_id,unit,quantity) values('{manual}','{c}','{e}','each',21.5278);
commit;""")
    direct = {"company_id":c,"project_id":p,"blueprint_version_id":v,"annotation_id":fresh,
              "target_type":"estimate_line_item","target_id":manual,"created_by":estimator["id"]}
    def expect_measurement_error():
        error = stack.rest("POST","blueprint_operational_links",estimator["token"],direct,(400,))
        check(error.get("code") == "22023" and "calibrated quantity" in error.get("message",""),
              "expected calibrated measurement rejection")
    expect_measurement_error()
    stack.sql(f"update estimate_line_items set unit='square_foot', quantity=1 where id='{manual}' and company_id='{c}';")
    expect_measurement_error()
    check(stack.rest("GET",f"blueprint_operational_links?target_id=eq.{manual}",estimator["token"])==[],"invalid direct link persisted")
    stack.sql(f"update estimate_line_items set quantity=21.5278 where id='{manual}' and company_id='{c}';")
    linked = stack.rest("POST","blueprint_operational_links",estimator["token"],direct,(201,))
    check(len(linked)==1 and linked[0]["annotation_id"]==fresh and linked[0]["target_id"]==manual,
          "canonical direct link failed")
    print("PASS direct link requires both canonical unit and quantity",flush=True)


if __name__ == "__main__":
    check(len(sys.argv)==2,"provide local supabase status env file")
    run_test(LocalStack(local_config(sys.argv[1])))
