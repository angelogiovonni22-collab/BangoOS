import { calculateEstimateTotals } from "@/lib/estimates/calculations";
import { z } from "zod";
import type {
  EstimateSupplierPriceOption,
  EstimateLineItemDraft,
} from "@/lib/estimates/types";
import {
  canUseOrion,
  hasBosPermission,
  type PermissionOverrides,
} from "@/lib/access-control/permissions";

export const maxPhotoBytes = 4_000_000;
export function allowsScope(
  role: string | null,
  overrides: PermissionOverrides | null,
) {
  return (
    canUseOrion(role, overrides) &&
    hasBosPermission(role, "estimates.manage", overrides)
  );
}

const text = z.string().trim().min(1).max(350);
export const photoScope = z.strictObject({
  timeline: text,
  permits: text,
  verify: text,
  items: z
    .array(
      z.strictObject({
        description: text,
        evidence: text,
        confidence: z.enum(["low", "medium", "high"]),
        category: z.enum(["labor", "materials"]),
        unit: z.enum([
          "each",
          "hour",
          "linear_foot",
          "square_foot",
          "lump_sum",
        ]),
        visibleCount: z.number().int().positive().max(9999).nullable(),
      }),
    )
    .max(8),
});
export type Scope = z.infer<typeof photoScope>;
export type Review = Scope["items"][number] & {
  supplier?: EstimateSupplierPriceOption;
  suggested?: boolean;
  selected: boolean;
  quantity: string;
  cost: string;
};

export function reviewedLines(
  rows: Review[],
  margin: string,
): EstimateLineItemDraft[] {
  const selected = rows.filter((row) => row.selected);
  if (
    !/^\d{1,2}(\.\d{1,2})?$/.test(margin) ||
    !selected.length ||
    selected.some(
      (row) =>
        !row.description.trim() ||
        !/^\d{1,6}(\.\d{1,4})?$/.test(row.quantity) ||
        Number(row.quantity) <= 0 ||
        !/^\d{1,6}(\.\d{1,2})?$/.test(row.cost) ||
        Number(row.cost) <= 0,
    )
  )
    return [];
  // The estimate editor stores markup on cost, not gross margin on sales.
  const markupPercent = (
    (100 * Number(margin)) /
    (100 - Number(margin))
  ).toFixed(2);
  return selected.map((row, sortOrder) => ({
    id: "photo-" + sortOrder,
    sortOrder,
    itemCode: row.supplier?.supplierSku ?? "",
    ...(row.supplier
      ? {
          materialId: row.supplier.materialId ?? "",
          supplierPriceEntryId: row.supplier.id,
          supplierVendorId: row.supplier.vendorId,
          supplierName: row.supplier.vendorName,
          costSource: row.supplier.sourceFilename,
          costVerifiedOn: row.supplier.verifiedOn,
          supplierUnitCostSnapshot: String(row.supplier.effectiveUnitCost),
          costOverride: Number(row.cost) !== row.supplier.effectiveUnitCost,
        }
      : {}),
    category: row.category,
    description: row.description.trim(),
    quantity: row.quantity,
    unit: row.unit,
    unitCost: row.cost,
    markupPercent,
    notes: "",
  }));
}

export function photoPricing(lines: EstimateLineItemDraft[]) {
  const totals = (lineItems: EstimateLineItemDraft[]) =>
    calculateEstimateTotals({
      lineItems,
      discountType: "none",
      discountValue: 0,
      taxRatePercent: 0,
      additionalFee: 0,
    });
  const { directCostSubtotal, estimateSubtotal } = totals(lines);
  const sales = Math.round(estimateSubtotal * 100);
  const profit = sales - Math.round(directCostSubtotal * 100);
  return {
    labor: totals(lines.filter((line) => line.category === "labor"))
      .directCostSubtotal,
    materials: totals(lines.filter((line) => line.category === "materials"))
      .directCostSubtotal,
    directCost: directCostSubtotal,
    subtotal: estimateSubtotal,
    profit: profit / 100,
    margin: sales ? (100 * profit) / sales : null,
  };
}
