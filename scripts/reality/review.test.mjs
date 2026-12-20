import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
const ids = Array.from(
  { length: 6 },
  (_, i) => "'00000000-0000-0000-0000-00000000000" + i + "'",
);
const [c, p, a, b, u, d] = ids;
await db.exec(`create role authenticated;create role anon;create schema auth;grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql as $$select ${u}::uuid$$;
create function public.is_company_member(uuid) returns boolean language sql as $$select $1=${c}::uuid$$;
create function public.bos_role_has_permission(uuid,text) returns boolean language sql as $$select current_setting('test.role')='manager' or $2='projects.view'$$;
create table companies(id uuid primary key);insert into companies values(${c});
create table projects(id uuid primary key);insert into projects values(${p});
create table reality_capture_sessions(id uuid,company_id uuid,project_id uuid,captured_at date,blueprint_version_id uuid,spatial_summary jsonb,capture_type text,status text);
insert into reality_capture_sessions values(${a},${c},${p},'2026-01-01',null,'{"wallCount":2}','roomplan','ready'),(${b},${c},${p},'2026-01-02',null,'{"wallCount":3}','roomplan','ready'),(${d},${c},${p},'2026-01-03',${u},'{}','roomplan','ready');
grant select on reality_capture_sessions to authenticated;`);
await db.exec(
  fs.readFileSync(
    "supabase/migrations/20261220000100_reality_progress_reviews.sql",
    "utf8",
  ),
);
await db.exec("set role authenticated; set test.role='viewer'");
const insert = (start = a, end = b, score = 35) =>
  db.exec(
    `insert into reality_progress_reviews(company_id,project_id,baseline_id,capture_id,progress,reason) values(${c},${p},${start},${end},${score},'field checked')`,
  );
await assert.rejects(insert(), /row-level security/);
await db.exec("set test.role='manager'");
await insert();
await insert(a, b, 40);
await assert.rejects(insert(b, a), /Select two/);
await assert.rejects(insert(a, d), /Select two/);
await assert.rejects(
  db.exec("delete from reality_progress_reviews"),
  /permission denied/,
);
await assert.rejects(
  db.exec("update reality_progress_reviews set progress=0"),
  /permission denied/,
);
const { rows } = await db.query(
  "select progress,snapshot from reality_progress_reviews order by progress",
);
assert.deepEqual(
  rows.map((x) => x.progress),
  [35, 40],
);
assert.equal(rows[0].snapshot.current.wallCount, 3);
console.log(
  "PASS SQL review history, role, revision, ordering and immutability",
);
await db.close();
