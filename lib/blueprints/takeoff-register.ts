import type { SupabaseClient } from "@supabase/supabase-js";
import {
  readAllSupabaseRows,
  readAllSupabaseRowsForIds,
} from "../supabase/pagination";
import { validMeasurementMetric } from "./measurement-metric";

type TakeoffRow = {
  id: string;
  annotation_type: "distance" | "area";
  geometry: Record<string, unknown>;
};
type Revision = {
  id: string;
  blueprint_sheet_id: string;
  version_number: number;
};
type Link = { annotation_id: string; blueprint_version_id: string };
export type BlueprintTakeoffSummary = Awaited<
  ReturnType<typeof loadBlueprintTakeoffSummary>
>;

export function currentRevisionIds(versions: Revision[]) {
  const latest = new Map<string, Revision>();
  for (const version of versions) {
    const prior = latest.get(version.blueprint_sheet_id);
    if (!prior || prior.version_number < version.version_number)
      latest.set(version.blueprint_sheet_id, version);
  }
  return new Set([...latest.values()].map((version) => version.id));
}

export async function loadBlueprintTakeoffSummary(
  supabase: SupabaseClient,
  input: { companyId: string; projectId: string },
) {
  const scoped = (table: string, columns: string) =>
    supabase
      .from(table)
      .select(columns)
      .eq("company_id", input.companyId)
      .eq("project_id", input.projectId)
      .order("id");
  const [versions, links] = await Promise.all([
    readAllSupabaseRows((start, end) =>
      scoped(
        "blueprint_versions",
        "id, blueprint_sheet_id, version_number",
      ).range(start, end),
    ),
    readAllSupabaseRows((start, end) =>
      scoped(
        "blueprint_operational_links",
        "annotation_id, blueprint_version_id",
      )
        .eq("target_type", "estimate_line_item")
        .range(start, end),
    ),
  ]);
  if (versions.error) throw versions.error;
  if (links.error) throw links.error;
  const current = currentRevisionIds(versions.data as unknown as Revision[]);
  const takeoffs = await readAllSupabaseRowsForIds(
    [...current],
    (ids, start, end) =>
      scoped("blueprint_annotations", "id, annotation_type, geometry")
        .in("blueprint_version_id", ids)
        .in("annotation_type", ["distance", "area"])
        .range(start, end),
  );
  if (takeoffs.error) throw takeoffs.error;
  const linked = new Set<string>();
  let previousLinks = 0;
  for (const link of links.data as unknown as Link[]) {
    if (current.has(link.blueprint_version_id)) linked.add(link.annotation_id);
    else previousLinks++;
  }
  return {
    ...summarizeBlueprintTakeoffs(
      takeoffs.data as unknown as TakeoffRow[],
      linked,
    ),
    previousLinks,
  };
}

// Match canonical_blueprint_takeoff: numeric(14,4) before conversion and again
// after conversion. Decimal half ties round up for positive measurements.
function quantityTicks(row: TakeoffRow) {
  const { geometry: g, annotation_type: type } = row;
  if (
    !g ||
    !validMeasurementMetric(g) ||
    typeof g.value !== "number" ||
    !Number.isFinite(g.value) ||
    g.value <= 0 ||
    g.value >= 1e10 ||
    typeof g.calibrationId !== "string" ||
    !g.calibrationId.trim() ||
    typeof g.unit !== "string"
  )
    return null;
  const unit = g.unit.toLowerCase();
  if (
    type === "distance"
      ? !["ft", "m"].includes(unit)
      : !["ft²", "ft2", "m²", "m2"].includes(unit)
  )
    return null;
  const [coefficient, exponent] = g.value.toString().split("e");
  const ticks = Math.round(
    Number(coefficient + "e" + (Number(exponent ?? 0) + 4)),
  );
  if (!ticks || ticks >= 1e14) return null;
  if (!unit.startsWith("m")) return ticks;
  // Fixed point keeps the exact SQL factors 3.280839895 and 10.763910417.
  const factor = BigInt(type === "distance" ? 3280839895 : 10763910417);
  const converted = Number(
    (BigInt(ticks) * factor + BigInt(500000000)) / BigInt(1000000000),
  );
  return converted < 1e14 ? converted : null;
}

export function summarizeBlueprintTakeoffs(
  rows: TakeoffRow[],
  linkedIds: Set<string>,
) {
  let distances = 0,
    areas = 0,
    linked = 0;
  let length = BigInt(0),
    area = BigInt(0);
  for (const row of rows) {
    const ticks = quantityTicks(row);
    if (ticks === null) continue;
    if (row.annotation_type === "distance") {
      distances++;
      length += BigInt(ticks);
    } else {
      areas++;
      area += BigInt(ticks);
    }
    if (linkedIds.has(row.id)) linked++;
  }
  return {
    distances,
    areas,
    linearFeet: Number(length) / 10000,
    squareFeet: Number(area) / 10000,
    linked,
    unlinked: distances + areas - linked,
    unverified: rows.length - distances - areas,
  };
}
