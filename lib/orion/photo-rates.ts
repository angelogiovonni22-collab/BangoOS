import { supplierEstimateUnit } from "@/lib/estimates/supplier-unit";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EstimateSupplierPriceOption } from "@/lib/estimates/types";
import type { Review } from "./photo-scope";

export type LaborRate = {
  description: string;
  unit: string;
  cost: number;
  date: string;
};

export async function approvedLabor(
  db: SupabaseClient,
  company: string,
): Promise<LaborRate[]> {
  const { data, error } = await db
    .from("estimates")
    .select("id,issue_date")
    .eq("company_id", company)
    .eq("status", "approved")
    .is("archived_at", null)
    .lte("issue_date", new Date().toISOString().slice(0, 10))
    .order("issue_date", { ascending: false })
    .order("id")
    .limit(50);
  if (error || !data?.length) return [];
  const dates = new Map(data.map((row) => [row.id, row.issue_date]));
  const lines = await db
    .from("estimate_line_items")
    .select("estimate_id,description,unit,unit_cost")
    .eq("company_id", company)
    .eq("category", "labor")
    .in("estimate_id", [...dates.keys()])
    .order("id")
    .limit(1000);
  if (lines.error || !lines.data) return [];
  return lines.data.map((row) => ({
    description: row.description,
    unit: row.unit,
    cost: Number(row.unit_cost),
    date: dates.get(row.estimate_id),
  }));
}

const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
export function suggestRate(
  row: Review,
  prices: EstimateSupplierPriceOption[],
  labor: LaborRate[],
  today = new Date().toISOString().slice(0, 10),
) {
  const name = normalize(row.description);
  const matches = (text: string, unit: string) => {
    if (!name || !text || !unit) return false;
    const label = normalize(text);
    const u = supplierEstimateUnit(unit);
    return (
      u === row.unit &&
      (name === label ||
        (label.length >= 4 && (" " + name + " ").includes(" " + label + " ")))
    );
  };
  const recent = (date: string, days: number) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date <= today &&
    Date.parse(today) - Date.parse(date) <= days * 86400000;
  const valid = (cost: number) =>
    Number.isFinite(cost) &&
    cost > 0 &&
    cost < 1000000 &&
    Number(cost.toFixed(2)) === cost;
  if (row.category === "labor") {
    const candidates = labor.filter(
      (r) =>
        matches(r.description, r.unit) && valid(r.cost) && recent(r.date, 180),
    );
    if (candidates.some((r) => normalize(r.description) === name))
      return latest(
        candidates.filter((r) => normalize(r.description) === name),
      );
    return latest(candidates);
  }
  const candidates = prices.filter(
    (p) =>
      matches(p.description, p.unitOfMeasure) &&
      valid(p.effectiveUnitCost) &&
      recent(p.verifiedOn, 30) &&
      !!p.effectiveOn &&
      p.effectiveOn <= today &&
      /^(in[ _-]?stock|available|yes)$/i.test(p.availability?.trim() ?? ""),
  );
  const exact = candidates.filter((p) => normalize(p.description) === name);
  const pool = exact.length ? exact : candidates;
  if (pool.length !== 1) return null;
  const supplier = pool[0];
  return {
    supplier,
    description: supplier.description,
    date: supplier.verifiedOn,
    cost: supplier.effectiveUnitCost,
  };
}
function latest(rows: LaborRate[]) {
  if (new Set(rows.map((r) => normalize(r.description))).size !== 1)
    return null;
  const first = rows.sort((a, b) => b.date.localeCompare(a.date))[0];
  if (rows.some((r) => r.date === first.date && r.cost !== first.cost))
    return null;
  return { ...first, supplier: undefined };
}
