import type { EstimateUnit } from "./types";

const units = new Map<string, EstimateUnit>([
  ["ea", "each"], ["each", "each"], ["pc", "each"], ["piece", "each"],
  ["hr", "hour"], ["hour", "hour"], ["day", "day"], ["week", "week"],
  ["sqft", "square_foot"], ["sf", "square_foot"], ["ft²", "square_foot"],
  ["ft2", "square_foot"], ["squarefoot", "square_foot"], ["squarefeet", "square_foot"],
  ["lf", "linear_foot"], ["ft", "linear_foot"], ["linft", "linear_foot"],
  ["linearfoot", "linear_foot"], ["linearfeet", "linear_foot"],
  ["cy", "cubic_yard"], ["cuyd", "cubic_yard"], ["cubicyard", "cubic_yard"],
  ["cubicyards", "cubic_yard"], ["yd³", "cubic_yard"], ["lumpsum", "lump_sum"],
]);

export function supplierEstimateUnit(raw: string): EstimateUnit | undefined {
  return units.get(raw.toLowerCase().replace(/[ ._-]+/g, ""));
}

export function compatibleSupplierUnit(raw: string, unit: EstimateUnit, notes: string) {
  const parsed = supplierEstimateUnit(raw);
  return notes.startsWith("Source annotation ") && parsed !== unit ? undefined : parsed;
}
