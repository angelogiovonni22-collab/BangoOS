import assert from "node:assert/strict";
import { zodTextFormat } from "openai/helpers/zod";
import { lineItemMoney } from "@/lib/estimates/calculations";
import {
  allowsScope,
  photoScope,
  reviewedLines,
  photoPricing,
  type Review,
} from "./photo-scope";

assert.equal(allowsScope("owner", null), true);
assert.equal(allowsScope("owner", { "estimates.manage": false }), false);
assert.equal(allowsScope("estimator", null), false);
assert.equal(allowsScope("estimator", { "orion.use": true }), true);
assert.equal(
  allowsScope("customer", { "orion.use": true, "estimates.manage": true }),
  false,
);

const item = {
  category: "materials",
  description: "Replace broken tile",
  unit: "each",
  evidence: "Two cracked tiles at the threshold",
  confidence: "medium",
  visibleCount: 2,
} as const;
const draft = {
  timeline: "After inspection",
  permits: "Check locally",
  verify: "Inspect substrate",
  items: [item],
};
assert.equal(zodTextFormat(photoScope, "photo_scope").strict, true);
assert.deepEqual(photoScope.parse(draft), draft);
for (const extra of [
  { cost: 99 },
  { selected: true },
  { visibleCount: -1 },
  { confidence: "certain" },
]) {
  assert.equal(
    photoScope.safeParse({ ...draft, items: [{ ...item, ...extra }] }).success,
    false,
  );
}
assert.equal(
  photoScope.safeParse({ ...draft, items: Array(9).fill(item) }).success,
  false,
);
const row: Review = { ...item, selected: true, quantity: "2", cost: "10" };
for (const patch of [
  { selected: false },
  { description: " " },
  { quantity: "0" },
  { cost: "" },
  { cost: "1e9" },
]) {
  assert.deepEqual(reviewedLines([{ ...row, ...patch }], "20"), []);
}
for (const margin of ["", "100", "-1", "NaN"])
  assert.deepEqual(reviewedLines([row], margin), []);
const lines = reviewedLines([row, { ...row, selected: false }], "20");
assert.equal(lines.length, 1);
assert.equal(lines[0].markupPercent, "25.00");
assert.equal(lineItemMoney(lines[0]).lineTotal, 25);
assert.equal(lines[0].notes, "");

const mixed = reviewedLines(
  [
    row,
    { ...row, category: "labor", unit: "hour", quantity: "1.5", cost: "40" },
    { ...row, selected: false, cost: "1000" },
  ],
  "20",
);
assert.deepEqual(photoPricing(mixed), {
  labor: 60,
  materials: 20,
  directCost: 80,
  subtotal: 100,
  profit: 20,
  margin: 20,
});
assert.equal(photoPricing([]).margin, null);
assert.equal(
  photoPricing(reviewedLines([{ ...row, quantity: "0.5", cost: "2.01" }], "0"))
    .subtotal,
  1.01,
);

import { suggestRate } from "./photo-rates";
const today = "2026-12-20";
const price = {
  id: "entry",
  materialId: "tile",
  vendorId: "v",
  vendorName: "Shop",
  supplierSku: "T1",
  description: "Tile",
  unitOfMeasure: "EA",
  effectiveUnitCost: 8.25,
  verifiedOn: today,
  effectiveOn: today,
  sourceFilename: "list.csv",
  availability: "In Stock",
};
const match = suggestRate(row, [price], [], today);
assert.equal(match?.cost, 8.25);
for (const change of [
  { availability: "Out of stock" },
  { verifiedOn: "2026-10-01" },
  { effectiveOn: "2027-01-01" },
  { unitOfMeasure: "sqft" },
  { effectiveUnitCost: 0 },
  { description: "Grout" },
])
  assert.equal(suggestRate(row, [{ ...price, ...change }], [], today), null);
assert.equal(
  suggestRate(row, [price, { ...price, id: "other" }], [], today),
  null,
);
const override = reviewedLines(
  [{ ...row, supplier: match?.supplier, cost: "9" }],
  "20",
)[0];
assert.equal(override.supplierPriceEntryId, "entry");
assert.equal(override.supplierUnitCostSnapshot, "8.25");
assert.equal(override.costOverride, true);
const work = { ...row, category: "labor" as const, unit: "hour" as const };
const rate = {
  description: row.description,
  unit: "hr",
  cost: 52,
  date: today,
};
assert.equal(
  suggestRate(
    work,
    [price],
    [rate, { ...rate, cost: 50, date: "2026-12-19" }],
    today,
  )?.cost,
  52,
);
for (const other of [
  [rate, { ...rate, cost: 53 }],
  [{ ...rate, date: "2025-01-01" }],
  [{ ...rate, unit: "each" }],
  [],
])
  assert.equal(suggestRate(work, [price], other, today), null);

import { createClient } from "@supabase/supabase-js";
import { approvedLabor } from "./photo-rates";
async function verifyHistory() {
  let denied = false;
  const db = createClient("https://fixture.invalid", "fixture", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        const q = url.searchParams;
        assert.equal(q.get("company_id"), "eq.company");
        if (url.pathname.endsWith("/estimates")) {
          assert.equal(q.get("status"), "eq.approved");
          assert.equal(q.get("archived_at"), "is.null");
          return Response.json([{ id: "one", issue_date: today }]);
        }
        assert.equal(q.get("category"), "eq.labor");
        assert.equal(q.get("estimate_id"), "in.(one)");
        return denied
          ? Response.json({ message: "denied" }, { status: 403 })
          : Response.json([
              {
                estimate_id: "one",
                description: row.description,
                unit: "hr",
                unit_cost: "52.00",
              },
            ]);
      },
    },
  });
  assert.deepEqual(await approvedLabor(db, "company"), [rate]);
  denied = true;
  assert.deepEqual(await approvedLabor(db, "company"), []);
}
void verifyHistory().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
