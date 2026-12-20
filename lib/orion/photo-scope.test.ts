import assert from "node:assert/strict";
import { zodTextFormat } from "openai/helpers/zod";
import { lineItemMoney } from "@/lib/estimates/calculations";
import {
  allowsScope,
  photoScope,
  reviewedLines,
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
