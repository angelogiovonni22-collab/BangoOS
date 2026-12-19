import { Button, Input, Select } from "@/components/ui";
import { ESTIMATE_CATEGORY_OPTIONS, ESTIMATE_UNIT_OPTIONS } from "@/lib/estimates/constants";
import { lineItemMoney } from "@/lib/estimates/calculations";
import type { EstimateLineItemDraft, EstimateSupplierPriceOption } from "@/lib/estimates/types";

import { compatibleSupplierUnit } from "@/lib/estimates/supplier-unit";

export function EstimateLineItemRow({ index, item, supplierPrices, localeTag, onChange, onMoveUp, onMoveDown, onRemove }: { index: number; item: EstimateLineItemDraft; supplierPrices: EstimateSupplierPriceOption[]; localeTag: string; onChange: (index: number, next: EstimateLineItemDraft) => void; onMoveUp: (index: number) => void; onMoveDown: (index: number) => void; onRemove: (index: number) => void; }) {
  const es = localeTag.toLowerCase().startsWith("es");
  const label = (english: string, spanish: string) => es ? `Partida ${index + 1}, ${spanish}` : `Line ${index + 1}, ${english}`;
  const money = lineItemMoney(item);
  const currency = new Intl.NumberFormat(localeTag, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <tr data-orion-line-item-row={index}>
      <td className="px-3 py-2 min-w-[140px]"><Input className="min-w-[116px]" aria-label={label("Item code", "Código")} data-orion-line-item-field="itemCode" value={item.itemCode} onChange={(event) => onChange(index, { ...item, itemCode: event.target.value })} placeholder="CC-001" /></td>
      <td className="px-3 py-2 min-w-[170px]"><Select className="min-w-[146px]" aria-label={label("Category", "Categoría")} data-orion-line-item-field="category" value={item.category} onChange={(event) => onChange(index, { ...item, category: event.target.value as EstimateLineItemDraft["category"] })}>{ESTIMATE_CATEGORY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</Select></td>
      <td className="px-3 py-2 min-w-[300px]">
        {item.category === "materials" ? <div className="space-y-1"><Select aria-label={label("Supplier price", "Precio del proveedor")} className="min-w-[276px]" value={item.supplierPriceEntryId || ""} onChange={(event) => {
          const price = supplierPrices.find((option) => option.id === event.target.value);
          if (!price) { onChange(index, { ...item, supplierPriceEntryId: "", supplierVendorId: "", supplierName: "", costSource: "", costVerifiedOn: "", supplierUnitCostSnapshot: "", costOverride: false }); return; }
          const normalizedUnit = compatibleSupplierUnit(price.unitOfMeasure, item.unit, Boolean(item.unitProtection));
          if (!normalizedUnit) return;
          onChange(index, { ...item, itemCode: price.supplierSku, description: price.description, unit: normalizedUnit, unitCost: String(price.effectiveUnitCost), materialId: price.materialId || "", supplierPriceEntryId: price.id, supplierVendorId: price.vendorId, supplierName: price.vendorName, costSource: price.sourceFilename, costVerifiedOn: price.verifiedOn, supplierUnitCostSnapshot: String(price.effectiveUnitCost), costOverride: false });
        }}><option value="">Manual material cost</option>{supplierPrices.map((price) => <option key={price.id} value={price.id} disabled={!compatibleSupplierUnit(price.unitOfMeasure, item.unit, Boolean(item.unitProtection))}>{price.description} · {price.vendorName} · {currency.format(price.effectiveUnitCost)} / {price.unitOfMeasure}{!compatibleSupplierUnit(price.unitOfMeasure, item.unit, Boolean(item.unitProtection)) ? (es ? " · Convertir manualmente" : " · Convert manually") : ""}</option>)}</Select>{item.supplierPriceEntryId ? <p className="text-xs text-slate-500">Verified {item.costVerifiedOn}{item.costOverride ? " · Manual override" : " · Supplier price"}</p> : null}</div> : <span className="text-sm text-slate-400">Not applicable</span>}
      </td>
      <td className="px-3 py-2 min-w-[360px]"><Input className="min-w-[336px]" aria-label={label("Description", "Descripción")} data-orion-line-item-field="description" value={item.description} onChange={(event) => onChange(index, { ...item, description: event.target.value })} placeholder="Describe scope and materials" /></td>
      <td className="px-3 py-2 min-w-[130px]"><Input className="min-w-[106px] tabular-nums" aria-label={label("Quantity", "Cantidad")} data-orion-line-item-field="quantity" type="number" min={0} step="0.0001" value={item.quantity} onChange={(event) => onChange(index, { ...item, quantity: event.target.value })} /></td>
      <td className="px-3 py-2 min-w-[170px]"><Select className="min-w-[146px]" aria-label={label("Unit", "Unidad")} disabled={Boolean(item.unitProtection)} data-orion-line-item-field="unit" value={item.unit} onChange={(event) => onChange(index, { ...item, unit: event.target.value as EstimateLineItemDraft["unit"] })}>{ESTIMATE_UNIT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
        {item.unitProtection && <small className="block mt-1 whitespace-normal">{item.unitProtection === "blueprint"
          ? (es ? "Unidad del plano" : "Blueprint unit")
          : (es ? "Recarga para verificar la unidad" : "Reload to verify unit")}</small>}</td>
      <td className="px-3 py-2 min-w-[150px]"><Input className="min-w-[126px] tabular-nums" aria-label={label("Unit cost", "Costo unitario")} data-orion-line-item-field="unitCost" type="number" min={0} step="0.0001" value={item.unitCost} onChange={(event) => onChange(index, { ...item, unitCost: event.target.value, costOverride: Boolean(item.supplierPriceEntryId) })} /></td>
      <td className="px-3 py-2 min-w-[150px]"><Input className="min-w-[126px] tabular-nums" aria-label={label("Markup %", "Recargo %")} data-orion-line-item-field="markupPercent" type="number" min={0} step="0.0001" value={item.markupPercent} onChange={(event) => onChange(index, { ...item, markupPercent: event.target.value })} /></td>
      <td className="px-3 py-2 min-w-[130px] whitespace-nowrap text-sm tabular-nums text-[var(--color-text-secondary)]">{currency.format(money.unitPrice)}</td>
      <td className="px-3 py-2 min-w-[130px] whitespace-nowrap text-sm font-semibold tabular-nums text-[var(--color-text-primary)]">{currency.format(money.lineTotal)}</td>
      <td className="px-3 py-2 min-w-[280px]"><Input className="min-w-[256px]" aria-label={label("Notes", "Notas")} data-orion-line-item-field="notes" value={item.notes} onChange={(event) => onChange(index, { ...item, notes: event.target.value })} placeholder="Optional notes" /></td>
      <td className="px-3 py-2 min-w-[210px]"><div className="flex gap-1"><Button type="button" size="sm" variant="secondary" aria-label="Move line item up" onClick={() => onMoveUp(index)}>↑</Button><Button type="button" size="sm" variant="secondary" aria-label="Move line item down" onClick={() => onMoveDown(index)}>↓</Button><Button type="button" size="sm" variant="danger" disabled={Boolean(item.unitProtection)} aria-label="Remove line item" onClick={() => onRemove(index)}>Remove</Button></div></td>
    </tr>
  );
}
