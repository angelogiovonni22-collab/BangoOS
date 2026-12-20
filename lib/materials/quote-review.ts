import type { SupplierProductQuote } from "./supplier-commerce";

const units: Record<string, string> = {
  ea: "each",
  each: "each",
  ft: "linear_foot",
  lf: "linear_foot",
  linearfoot: "linear_foot",
  sf: "square_foot",
  sqft: "square_foot",
  squarefoot: "square_foot",
  "ft²": "square_foot",
  box: "box",
  bag: "bag",
  sheet: "sheet",
  roll: "roll",
  gal: "gallon",
  gallon: "gallon",
};
function unit(value: unknown) {
  if (typeof value !== "string") return null;
  const normalized = value.toLowerCase().replace(/[ ._-]/g, "");
  return Object.hasOwn(units, normalized) ? units[normalized] : null;
}

export type QuoteRequest = {
  sku: string;
  store: string;
  unit: string;
  quantity: number;
};
export function reviewQuote(
  request: QuoteRequest,
  quotes: SupplierProductQuote[],
  now = Date.now(),
) {
  const manual = (reason: string) => ({
    status: "manual_review" as const,
    reason,
  });
  const matches = quotes.filter(
    (q) => q.supplierSku === request.sku && q.storeId === request.store,
  );
  if (matches.length !== 1) return manual("sku_or_store");
  const quote = matches[0];
  const uom = unit(quote.metadata.unitOfMeasure ?? quote.metadata.uom);
  if (!uom || uom !== unit(request.unit)) return manual("unit");
  if (quote.metadata.currency !== "USD") return manual("currency");
  const observedAt = quote.metadata.priceUpdatedAt;
  if (typeof observedAt !== "string" || !/(Z|[+-]\d\d:\d\d)$/.test(observedAt))
    return manual("unverified_time");
  const age = now - Date.parse(observedAt);
  if (!Number.isFinite(age) || age < 0 || age > 86400000)
    return manual("stale");
  const price = quote.contractorPrice ?? quote.unitPrice;
  if (price === null || !Number.isFinite(price) || price <= 0)
    return manual("price");
  if (
    !Number.isFinite(request.quantity) ||
    request.quantity <= 0 ||
    quote.stockQuantity === null ||
    !Number.isFinite(quote.stockQuantity) ||
    quote.stockQuantity < request.quantity ||
    quote.availability?.toLowerCase() !== "in_stock"
  )
    return manual("stock");
  return {
    status: "review" as const,
    sku: quote.supplierSku,
    store: quote.storeId,
    unit: uom,
    price,
    currency: "USD",
    kind: quote.contractorPrice == null ? "catalog" : "contract",
    stock: quote.stockQuantity,
    priceUpdatedAt: observedAt,
    retrievedAt: quote.observedAt,
  };
}
