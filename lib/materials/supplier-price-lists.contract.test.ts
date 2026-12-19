import { compatibleSupplierUnit, supplierEstimateUnit } from "../estimates/supplier-unit";
import assert from "node:assert/strict";
import { getEffectiveSupplierPrice, parseSupplierPriceCsv } from "./supplier-price-lists";

const parsed = parseSupplierPriceCsv(`SKU,Description,Brand,Model,Pack,UOM,Unit Price,Contractor Price,Availability
ABC-1,"2x4, kiln dried",Acme,SPF24,1,each,$4.98,$4.49,In stock
ABC-2,Concrete Mix,BuildCo,CM80,2,bag,8.25,,Limited`);

assert.equal(parsed.rows.length, 2);
assert.equal(parsed.rows[0].productDescription, "2x4, kiln dried");
assert.equal(parsed.rows[0].unitPrice, 4.98);
assert.equal(getEffectiveSupplierPrice(parsed.rows[0]), 4.49);
assert.equal(parsed.rows[1].packageQuantity, 2);
assert.deepEqual(parsed.rows.flatMap((row) => row.errors), []);

const invalid = parseSupplierPriceCsv(`item number,item description,price
DUP,Valid item,10
DUP,,nope`);
assert.deepEqual(invalid.duplicateSkus, ["dup"]);
assert.ok(invalid.rows[1].errors.includes("Description is required"));
assert.ok(invalid.rows[1].errors.includes("Valid unit price is required"));
assert.ok(invalid.rows.every((row) => row.errors.includes("Duplicate SKU in this file")));

console.log("supplier price-list contract passed");

for (const unit of ["SF", "sq. ft.", "ft²", "square_foot"]) assert.equal(supplierEstimateUnit(unit), "square_foot");
for (const unit of ["LF", "Lin Ft", "linear foot"]) assert.equal(supplierEstimateUnit(unit), "linear_foot");
assert.equal(supplierEstimateUnit("CY"), "cubic_yard");
assert.equal(supplierEstimateUnit("EA"), "each");
for (const unit of ["box", "m²", "sheet", ""]) assert.equal(supplierEstimateUnit(unit), undefined);
assert.equal(compatibleSupplierUnit("EA", "square_foot", true), undefined);
assert.equal(compatibleSupplierUnit("SF", "square_foot", true), "square_foot");
assert.equal(compatibleSupplierUnit("LF", "each", false), "linear_foot");

assert.equal(compatibleSupplierUnit("EA", "square_foot", false), "each");
assert.equal(compatibleSupplierUnit("SF", "linear_foot", true), undefined);
assert.equal(compatibleSupplierUnit("LF", "linear_foot", true), "linear_foot");

import { estimateTakeoffIds } from "../blueprints/operations";

async function verifyTakeoffLookup() {
  const ids = Array.from({ length: 76 }, (_, i) => String(i));
  let calls = 0;
  const query = {
    from(table: string) { assert.equal(table, "blueprint_operational_links"); return this; },
    select(column: string) { assert.equal(column, "target_id"); return this; },
    eq(column: string, value: string) {
      assert.equal(value, column === "company_id" ? "test-company" : "estimate_line_item");
      return this;
    },
    in(column: string, values: string[]) {
      assert.equal(column, "target_id");
      assert.ok(values.length <= 75);
      calls++;
      return calls > 2 ? { error: true } : { data: [{ target_id: values[0] }] };
    },
  };
  const db = query as unknown as Parameters<typeof estimateTakeoffIds>[0];
  assert.deepEqual(await estimateTakeoffIds(db, "test-company", []), new Set());
  assert.deepEqual(await estimateTakeoffIds(db, "test-company", ids), new Set(["0", "75"]));
  assert.equal(await estimateTakeoffIds(db, "test-company", ids), null);
}
void verifyTakeoffLookup().catch((error) => { throw error; });
