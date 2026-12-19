"""Run with pg_virtualenv only. Keep uncommitted writes open until the other session blocks."""
import os
import subprocess
import time
from pathlib import Path
from uuid import uuid4

PSQL = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1"]


def query(sql):
    return subprocess.check_output(PSQL + ["-c", sql], text=True).strip()


def exercise(case):
    company, project, version, annotation, first, second = [str(uuid4()) for _ in range(6)]
    query(f"""
      insert into companies(id) values ('{company}');
      insert into projects(id, company_id) values ('{project}', '{company}');
      insert into blueprint_versions(id, company_id, project_id) values ('{version}', '{company}', '{project}');
      insert into estimates(id, company_id, project_id, status) values
        ('{first}', '{company}', '{project}', 'draft'),
        ('{second}', '{company}', '{project}', 'draft');
      insert into blueprint_annotations(id, company_id, project_id, blueprint_version_id, annotation_type, geometry)
        values ('{annotation}', '{company}', '{project}', '{version}', 'area',
          '{{"value":2,"unit":"m²","measurementMetricVersion":2,"calibrationId":"qa",
            "coordinateAspectRatio":1,"sourceAspectRatio":1,"surfaceToSourceWidthRatio":1}}');
    """)

    def transfer(target):
        return f"""select create_estimate_line_item_from_blueprint_takeoff(
          '{company}', '{project}', '{version}', '{annotation}', '{target}');"""

    contender = transfer(second if case == "different" else first)
    expected_error = {"different": "already linked to another estimate",
                      "stale": "Keep the linked blueprint lines"}.get(case)
    if case == "stale":
        contender = f"""select save_estimate_revision_lines('{company}','{first}',
          jsonb_build_object('updated_by', auth.uid(), 'title','stale'), '[]');"""

    with subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as writer:
        writer.stdin.write("begin; select pg_backend_pid(); " + transfer(first) + "\n")
        writer.stdin.flush()
        pid = int(writer.stdout.readline())
        original = writer.stdout.readline().strip()
        assert original
        name = "qa_" + uuid4().hex
        with subprocess.Popen(PSQL + ["-c", contender], env=dict(os.environ, PGAPPNAME=name),
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as other:
            try:
                deadline = time.monotonic() + 15
                while query(f"""select exists(select 1 from pg_stat_activity where application_name='{name}'
                              and {pid}=any(pg_blocking_pids(pid)))""") != "t":
                    if other.poll() is not None or time.monotonic() > deadline:
                        raise RuntimeError(f"{case}: no overlapping lock observed")
                    time.sleep(0.05)
            finally:
                writer.communicate("rollback;\n" if case == "rollback" else "commit;\n", timeout=10)
            assert writer.returncode == 0
            output, error = other.communicate(timeout=10)
            if expected_error:
                assert other.returncode != 0 and expected_error in error, error
            else:
                assert other.returncode == 0, error
                assert (output.strip() == original) == (case == "retry")
    winner = output.strip() if case == "rollback" else original
    assert query(f"""
      select (select count(*) from estimate_line_items where company_id='{company}')=1
        and (select count(*) from blueprint_operational_links where company_id='{company}')=1
        and exists(select 1 from estimate_line_items i join blueprint_operational_links l on i.id=l.target_id
          join estimates e on e.id=i.estimate_id where i.id='{winner}' and l.annotation_id='{annotation}'
          and e.id='{first}' and e.title is null and i.quantity=21.5278);
    """) == "t"
    print(f"PASS {case}: blocked contender, one surviving linked area", flush=True)


if __name__ == "__main__":
    if not query("select current_setting('cluster_name')").endswith("/regress"):
        raise SystemExit("Use a fresh pg_virtualenv cluster")
    subprocess.run(PSQL + ["-v", "isolated_races=1", "-f",
                   str(Path(__file__).with_name("blueprint-transfer.sql"))], check=True)
    for scenario in ("retry", "different", "rollback", "stale"):
        exercise(scenario)

    # Run after concurrency fixtures so temporary RLS changes cannot affect them.
    subprocess.run(PSQL + ["-f", str(Path(__file__).with_name("estimate-write-role-guard-test.sql"))], check=True)
