import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { payrollWorksheet, reviewWeek } from "./weekly-payroll";
const dates = { effective_date: "2026-01-01", expiration_date: null };
const profile = { ...dates, id: "p", determination_number: "fixture" };
const rate = {
  ...dates,
  id: "c",
  classification_name: "Trade",
  base_hourly_rate: 30,
  fringe_hourly_rate: 5,
  overtime_multiplier: 1.5,
  apprentice_allowed: true,
  active: true,
};
const worker = {
  id: "w",
  employee_id: "a",
  trade_partner_assignment_id: null,
  classification_id: "c",
  effective_date: dates.effective_date,
  end_date: null,
  apprentice: false,
  apprentice_program_name: null,
  apprentice_registration_number: null,
  apprentice_percentage: null,
};
const time = {
  id: "t",
  worker_assignment_id: "w",
  work_date: "2026-01-02",
  regular_hours: 40,
  overtime_hours: 2,
  doubletime_hours: 0,
  actual_base_rate: 30,
  actual_cash_fringe: 2,
  actual_bona_fide_fringe: 3,
  gross_wages: 1374,
  source_time_entry_id: "s",
};
const paid = {
  worker_assignment_id: "w",
  classification_id: "c",
  regular_hours: 40,
  overtime_hours: 2,
  gross_amount: 1374,
  deductions_amount: 100,
  net_wages: 1274,
  compliance_status: "compliant",
};
const [ok] = reviewWeek(profile, [rate], [worker], [time], [paid]);
assert.deepEqual(ok.flags, []);
assert.equal(ok.shortfall, 0);
const [bad] = reviewWeek(
  profile,
  [rate],
  [worker],
  [{ ...time, actual_base_rate: 28, doubletime_hours: 1 }],
  [{ ...paid, net_wages: 0 }],
);
assert.equal(bad.shortfall, 90);
for (const flag of [
  "rate_review",
  "net_pay",
  "verify_premium_hours",
  "reconcile_correction",
])
  assert.ok(bad.flags.includes(flag));
const [apprentice] = reviewWeek(
  profile,
  [rate],
  [
    {
      ...worker,
      apprentice: true,
      trade_partner_assignment_id: "sub",
      employee_id: null,
    },
  ],
  [time],
  [],
);
assert.equal(apprentice.shortfall, null);
assert.ok(
  apprentice.flags.includes("apprentice_evidence") &&
    apprentice.flags.includes("verify_subcontractor_payroll"),
);
assert.ok(
  reviewWeek(
    { ...profile, expiration_date: "2026-01-01" },
    [rate],
    [worker],
    [time],
    [paid],
  )[0].flags.includes("dates"),
);
assert.ok(
  reviewWeek(profile, [], [worker], [time], [paid])[0].flags.includes(
    "classification",
  ),
);
assert.ok(
  reviewWeek(profile, [rate], [worker], [time, time], [paid])[0].flags.includes(
    "duplicate_time",
  ),
);

// Keep classification rows separate, but review premium hours per employee.
for (const [employee, hours, expected] of [
  ["a", 24, true],
  ["a", 16, false],
  ["b", 24, false],
] as const) {
  const split = reviewWeek(
    profile,
    [rate, { ...rate, id: "c2" }],
    [worker, { ...worker, id: "w2", classification_id: "c2", employee_id: employee }],
    [
      { ...time, regular_hours: 24, overtime_hours: 0, gross_wages: 768 },
      {
        ...time,
        id: "t2",
        source_time_entry_id: "s2",
        worker_assignment_id: "w2",
        regular_hours: hours,
        overtime_hours: 0,
        gross_wages: hours * 32,
      },
    ],
    [],
  );
  assert.deepEqual(split.map((row) => row.regular), [24, hours]);
  for (const row of split)
    assert.equal(row.flags.includes("verify_premium_hours"), expected);
}

async function verifyWorksheetColumns() {
  const fixtures: Record<string, unknown[]> = {
    prevailing_wage_time_entries: [time],
    prevailing_wage_worker_assignments: [worker],
    certified_payroll_worker_rows: [{ ...paid, gross_amount: 1375, net_wages: 1275 }],
  };
  const db = createClient("https://fixture.invalid", "fixture", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        return Response.json(fixtures[url.pathname.split("/").pop()!]);
      },
    },
  });
  const csv = await payrollWorksheet(db, "company", "project", profile, [rate], {
    id: "period",
    week_ending_date: "2026-01-04",
    status: "accepted",
  });
  assert.ok(csv);
  const [headers, values] = csv.split("\r\n").map(line => line.slice(1, -1).split('","'));
  assert.equal(headers.length, 34);
  assert.equal(values.length, headers.length);
  assert.equal(new Set(headers).size, headers.length);
  const row = Object.fromEntries(headers.map((key, i) => [key, values[i]]));
  assert.equal(row["Week ending (DRAFT WH-347 review only)"], "2026-01-04");
  assert.equal(row["Period ID"], "period");
  assert.equal(row["2026-01-02 OT"], "2.00");
  assert.equal(row["Time-entry gross"], "1374.00");
  assert.equal(row["Payroll gross"], "1375.00");
  assert.equal(row["Payroll deductions"], "100.00");
  assert.equal(row["Payroll net"], "1275.00");
  assert.equal(row["Review flags"], "reconcile_correction");
}
void verifyWorksheetColumns().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
