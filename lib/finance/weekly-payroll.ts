import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllSupabaseRows } from "../supabase/pagination";
import { calculatePrevailingWageCompliance } from "./ap-prevailing-wage";

type Dates = { effective_date: string | null; expiration_date: string | null };
type Profile = Dates & { id: string; determination_number: string | null };
type Classification = Dates & {
  id: string;
  classification_name: string;
  base_hourly_rate: number;
  fringe_hourly_rate: number;
  overtime_multiplier: number;
  apprentice_allowed: boolean;
  active: boolean;
};
type Assignment = {
  id: string;
  employee_id: string | null;
  trade_partner_assignment_id: string | null;
  classification_id: string;
  effective_date: string;
  end_date: string | null;
  apprentice: boolean;
  apprentice_program_name: string | null;
  apprentice_registration_number: string | null;
  apprentice_percentage: number | null;
};
type Time = {
  id: string;
  worker_assignment_id: string;
  work_date: string;
  regular_hours: number;
  overtime_hours: number;
  doubletime_hours: number;
  actual_base_rate: number;
  actual_cash_fringe: number;
  actual_bona_fide_fringe: number;
  gross_wages: number;
  source_time_entry_id: string | null;
};
type Certified = {
  worker_assignment_id: string;
  classification_id: string;
  regular_hours: number;
  overtime_hours: number;
  gross_amount: number;
  deductions_amount: number;
  net_wages: number;
  compliance_status: string;
};
type Period = { id: string; week_ending_date: string; status: string };
function valid(d: Dates, date: string) {
  return (
    (!d.effective_date || d.effective_date <= date) &&
    (!d.expiration_date || d.expiration_date >= date)
  );
}
const cents = (n: number) => Math.round(n * 100);
export function reviewWeek(
  profile: Profile,
  classes: Classification[],
  assignments: Assignment[],
  entries: Time[],
  certified: Certified[],
) {
  const counts = new Map<string, number>();
  const byAssignment = new Map(assignments.map((a) => [a.id, a]));
  const employeeHundredths = new Map<string, number>();
  for (const entry of entries) {
    const employee = byAssignment.get(entry.worker_assignment_id)?.employee_id;
    if (employee)
      employeeHundredths.set(
        employee,
        (employeeHundredths.get(employee) ?? 0) + Math.round(entry.regular_hours * 100),
      );
    if (entry.source_time_entry_id)
      counts.set(
        entry.source_time_entry_id,
        (counts.get(entry.source_time_entry_id) ?? 0) + 1,
      );
  }
  const ids = new Set(
    [...entries, ...certified].map((r) => r.worker_assignment_id),
  );
  return [...ids].map((id) => {
    const a = byAssignment.get(id);
    const c = classes.find((x) => x.id === a?.classification_id);
    const times = entries.filter((x) => x.worker_assignment_id === id);
    const rows = certified.filter((x) => x.worker_assignment_id === id);
    const flags = new Set<string>();
    if (!profile.determination_number?.trim() || !profile.effective_date)
      flags.add("determination");
    if (!a || !c?.active) flags.add("classification");
    if (!times.length) flags.add("missing_time");
    if (a?.trade_partner_assignment_id)
      flags.add("verify_subcontractor_payroll");
    if (!a?.trade_partner_assignment_id && !a?.employee_id) flags.add("worker");
    if (a?.apprentice) {
      flags.add("verify_apprentice_schedule_and_ratio");
      if (
        !c?.apprentice_allowed ||
        !a.apprentice_program_name?.trim() ||
        !a.apprentice_registration_number?.trim() ||
        !a.apprentice_percentage ||
        a.apprentice_percentage > 100
      )
        flags.add("apprentice_evidence");
    }
    let regular = 0,
      ot = 0,
      dt = 0,
      gross = 0,
      shortfall = 0;
    for (const t of times) {
      if (t.source_time_entry_id) {
        if ((counts.get(t.source_time_entry_id) ?? 0) > 1)
          flags.add("duplicate_time");
      }
      regular += t.regular_hours;
      ot += t.overtime_hours;
      dt += t.doubletime_hours;
      gross += t.gross_wages;
      if (
        !valid(profile, t.work_date) ||
        !c ||
        !valid(c, t.work_date) ||
        !a ||
        a.effective_date > t.work_date ||
        (a.end_date && a.end_date < t.work_date)
      )
        flags.add("dates");
      if (c && a && !a.apprentice) {
        const result = calculatePrevailingWageCompliance({
          requiredBaseHourly: c.base_hourly_rate,
          requiredFringeHourly: c.fringe_hourly_rate,
          overtimeMultiplier: c.overtime_multiplier,
          actualBaseHourly: t.actual_base_rate,
          actualCashFringeHourly: t.actual_cash_fringe,
          actualBonaFideFringeHourly: t.actual_bona_fide_fringe,
          regularHours: t.regular_hours,
          overtimeHours: t.overtime_hours,
          doubletimeHours: t.doubletime_hours,
        });
        shortfall += result.estimatedDeficiencyAmount;
        if (!result.compliant) flags.add("rate_review");
        const expected =
          (t.regular_hours +
            t.overtime_hours * c.overtime_multiplier +
            t.doubletime_hours * 2) *
            t.actual_base_rate +
          (t.regular_hours + t.overtime_hours + t.doubletime_hours) *
            t.actual_cash_fringe;
        if (cents(expected) !== cents(t.gross_wages)) flags.add("gross_review");
      }
    }
    const weeklyRegular = a?.employee_id
      ? (employeeHundredths.get(a.employee_id) ?? 0) / 100
      : regular;
    if (weeklyRegular > 40 || dt > 0) flags.add("verify_premium_hours");
    const r = rows.length === 1 ? rows[0] : undefined;
    if (!r) flags.add("missing_or_duplicate_payroll");
    else {
      if (
        r.classification_id !== c?.id ||
        cents(r.gross_amount) !== cents(gross) ||
        cents(r.regular_hours) !== cents(regular) ||
        cents(r.overtime_hours) !== cents(ot + dt)
      )
        flags.add("reconcile_correction");
      if (
        cents(r.gross_amount) - cents(r.deductions_amount) !==
        cents(r.net_wages)
      )
        flags.add("net_pay");
      if (r.compliance_status !== "compliant") flags.add("status_review");
    }
    return {
      id,
      classification: c?.classification_name ?? "",
      regular,
      ot,
      dt,
      gross,
      shortfall:
        !times.length || !c || !a || a.apprentice || flags.has("dates")
          ? null
          : shortfall,
      flags: [...flags],
      times,
      certified: r,
    };
  });
}

function cell(value: unknown) {
  const s = String(value ?? "");
  return (
    '"' + (/^\s*[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"'
  );
}

export async function payrollWorksheet(
  db: SupabaseClient,
  company: string,
  project: string,
  profile: Profile,
  classes: Classification[],
  period: Period,
) {
  const end = period.week_ending_date;
  const start = new Date(Date.parse(end + "T00:00:00Z") - 6 * 86400000)
    .toISOString()
    .slice(0, 10);
  const table = (name: string, fields: string) =>
    db.from(name).select(fields).eq("company_id", company).order("id");
  const [time, workers, paid] = await Promise.all([
    readAllSupabaseRows((a, b) =>
      table(
        "prevailing_wage_time_entries",
        "id,worker_assignment_id,work_date,regular_hours,overtime_hours,doubletime_hours,actual_base_rate,actual_cash_fringe,actual_bona_fide_fringe,gross_wages,source_time_entry_id",
      )
        .eq("project_id", project)
        .gte("work_date", start)
        .lte("work_date", end)
        .range(a, b),
    ),
    readAllSupabaseRows((a, b) =>
      table(
        "prevailing_wage_worker_assignments",
        "id,employee_id,trade_partner_assignment_id,classification_id,apprentice,apprentice_program_name,apprentice_registration_number,apprentice_percentage,effective_date,end_date",
      )
        .eq("project_id", project)
        .range(a, b),
    ),
    readAllSupabaseRows((a, b) =>
      table(
        "certified_payroll_worker_rows",
        "worker_assignment_id,classification_id,regular_hours,overtime_hours,gross_amount,deductions_amount,net_wages,compliance_status",
      )
        .eq("certified_payroll_period_id", period.id)
        .range(a, b),
    ),
  ]);
  if (time.error || workers.error || paid.error)
    throw new Error("Incomplete records");
  const report = reviewWeek(
    profile,
    classes,
    workers.data as unknown as Assignment[],
    time.data as unknown as Time[],
    paid.data as unknown as Certified[],
  );
  if (!report.length) return null;
  const dates = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10),
  );
  const header = [
    "Week ending (DRAFT WH-347 review only)",
    "Period ID",
    "Status",
    "Determination",
    "Assignment",
    "Classification",
    ...dates.flatMap((d) => [d + " ST", d + " OT", d + " DT"]),
    "Time-entry gross",
    "Payroll gross",
    "Payroll deductions",
    "Payroll net",
    "Estimated rate gap",
    "Review flags",
    "Daily evidence (date/base/cash fringe/benefit fringe/time ID)",
  ];
  return [
    header,
    ...report.map((r) => [
      end,
      period.id,
      period.status,
      profile.determination_number,
      r.id,
      r.classification,
      ...dates.flatMap((date) =>
        (["regular_hours", "overtime_hours", "doubletime_hours"] as const).map(
          (k) =>
            r.times
              .filter((t) => t.work_date === date)
              .reduce((s, t) => s + t[k], 0)
              .toFixed(2),
        ),
      ),
      r.gross.toFixed(2),
      r.certified?.gross_amount.toFixed(2),
      r.certified?.deductions_amount.toFixed(2),
      r.certified?.net_wages.toFixed(2),
      r.shortfall?.toFixed(2),
      r.flags.join(" | "),
      r.times
        .map((t) =>
          [
            t.work_date,
            t.actual_base_rate,
            t.actual_cash_fringe,
            t.actual_bona_fide_fringe,
            t.id,
          ].join("/"),
        )
        .join(" | "),
    ]),
  ]
    .map((row) => row.map(cell).join(","))
    .join("\r\n");
}
