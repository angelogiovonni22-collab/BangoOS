import "./engine/scaled-takeoff.test";
import { createClient } from "@supabase/supabase-js";
import { loadBlueprintTakeoffSummary, summarizeBlueprintTakeoffs } from "./takeoff-register";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compatibleMeasurementSource, drawingArea, drawingDistance, MEASUREMENT_METRIC_VERSION, validMeasurementMetric, type MeasurementLine } from "./measurement-metric";

function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
}

// These are physical pixel offsets, independently normalized as pointer events
// are. Include the letterboxed surface observed on Production, both page
// orientations, square/image surfaces, zoom, and vertical/diagonal calibration.
let cases = 0;
for (const [width, height] of [[1216.32, 720], [932, 720], [556, 720], [800, 800], [1440, 900]]) {
  for (const zoom of [0.5, 0.96, 1, 2.5]) {
    for (const [cx, cy, known] of [[72, 0, 4], [0, 72, 4], [54, 72, 5]]) {
      const aspect = width / height;
      const normalized = (x: number, y: number): MeasurementLine => ({ x1: 0.1, y1: 0.1, x2: 0.1 + x * zoom / (width * zoom), y2: 0.1 + y * zoom / (height * zoom) });
      const scale = known / drawingDistance(normalized(cx, cy), aspect);
      close(drawingDistance(normalized(360, 0), aspect) * scale, 20);
      close(drawingDistance(normalized(0, 216), aspect) * scale, 12);
      close(drawingDistance(normalized(360, 216), aspect) * scale, Math.hypot(20, 12));
      close(drawingArea(normalized(360, 216), aspect) * scale ** 2, 240);
      close(drawingArea(normalized(-360, -216), aspect) * scale ** 2, 240);
      const metric = { measurementMetricVersion: MEASUREMENT_METRIC_VERSION, coordinateAspectRatio: aspect, sourceAspectRatio: aspect, surfaceToSourceWidthRatio: 1 };
      assert.ok(compatibleMeasurementSource(metric, aspect));
      assert.ok(!compatibleMeasurementSource(metric, aspect * 1.2));
      cases++;
    }
  }
}
// A fixed 792pt source appears at different sizes in letterboxed viewports.
// Calibration and measurement happen after different toolbar/viewport layouts.
const sourceAspect = 792 / 612;
const calibrationScale = 4 / (72 / 792);
for (const [w, h, renderedWidth] of [[1216,720,932],[1216,690,893],[600,450,582],[1400,800,1035]]) {
  const line = { x1: 0, y1: 0, x2: (360 / 792) * renderedWidth / w, y2: (216 / 792) * renderedWidth / h };
  close(drawingDistance({ ...line, y2: 0 }, w/h, w/renderedWidth) * calibrationScale, 20);
  close(drawingDistance({ ...line, x2: 0 }, w/h, w/renderedWidth) * calibrationScale, 12);
  close(drawingArea(line, w/h, w/renderedWidth) * calibrationScale ** 2, 240);
  assert.ok(compatibleMeasurementSource({measurementMetricVersion:2,coordinateAspectRatio:w/h,sourceAspectRatio:sourceAspect,surfaceToSourceWidthRatio:w/renderedWidth},sourceAspect));
}
for (const bad of [{}, { measurementMetricVersion: 1, coordinateAspectRatio: 1 }, { measurementMetricVersion: 2, coordinateAspectRatio: 0 }, { measurementMetricVersion: 2, coordinateAspectRatio: NaN }, { measurementMetricVersion: 2, coordinateAspectRatio: "1" }]) {
  assert.equal(validMeasurementMetric(bad), false);
  assert.equal(compatibleMeasurementSource(bad, 1), false);
}
const source = readFileSync("components/plans/blueprint-markup-surface.tsx", "utf8");
const room = readFileSync("components/plans/plans-workspace.tsx", "utf8");
assert.match(room, /<RefreshTakeoffs.Provider value=\{refreshTakeoffs\}>\s*<PlansPreview/);
assert.match(room, /<BlueprintTakeoffRegister key=\{\[companyId, projectId, reloadToken, takeoffRevision\]/);
assert.match(source, /await createBlueprintMarkup\(.*\);\s*if \(type === "distance" \|\| type === "area"\) refreshTakeoffs\?\.\(\);/);
assert.match(source, /await deleteBlueprintMarkup\(.*\);\s*if \(markup.type === "distance" \|\| markup.type === "area"\) refreshTakeoffs\?\.\(\);/);
assert.match(source, /await createEstimateLineItemFromBlueprintTakeoff\(.*\);\s*refreshTakeoffs\?\.\(\);/);
assert.equal(source.match(/refreshTakeoffs\?\.\(\)/g)?.length, 3, "Unrelated markups should not refresh takeoffs");
assert.ok(source.includes("drawingDistance(line, coordinateAspectRatio, surfaceToSourceWidthRatio)"));
assert.ok(source.includes("drawingArea(line, coordinateAspectRatio, surfaceToSourceWidthRatio)"));
assert.ok(source.includes("compatibleMeasurementSource(calibration.geometry, sourceAspectRatio)"));
assert.ok(source.includes("calibrationId: calibration.id"));
assert.ok(source.includes("Earlier measurements need verification."));
assert.ok(source.includes("Boolean(selectedEstimateId) && validMeasurementMetric(markup.geometry)"));
assert.ok(!source.includes("normalizedDistance("));
console.log(`PASS: ${cases + 4} calibrated geometry scenarios, invalid/legacy metric rejection, source guards, and viewer integration`);

const metric = { measurementMetricVersion:2, coordinateAspectRatio:1.6, sourceAspectRatio:1.3, surfaceToSourceWidthRatio:1.2, calibrationId:"calibration-1" };
const totals = summarizeBlueprintTakeoffs([
  { id:"legacy", annotation_type:"area", geometry:{value:412.55,unit:"ft²"} },
  { id:"length", annotation_type:"distance", geometry:{...metric,value:20,unit:"ft"} },
  { id:"area", annotation_type:"area", geometry:{...metric,value:240,unit:"ft²"} },
  { id:"metric-length", annotation_type:"distance", geometry:{...metric,value:1,unit:"m"} },
  { id:"metric-area", annotation_type:"area", geometry:{...metric,value:1,unit:"m²"} },
  { id:"invalid", annotation_type:"area", geometry:{...metric,value:Infinity,unit:"ft²"} },
  { id:"unknown-unit", annotation_type:"distance", geometry:{...metric,value:100,unit:"yards"} },
], new Set(["legacy","length"]));
assert.equal(totals.distances,2); assert.equal(totals.areas,2);
close(totals.linearFeet,23.2808); close(totals.squareFeet,250.7639);
assert.equal(totals.linked,1); assert.equal(totals.unlinked,3); assert.equal(totals.unverified,3);
console.log("PASS: legacy/invalid takeoffs excluded from totals and coverage; valid ft/m conversions preserved");

// Model the same 2 m² source as the authenticated PostgreSQL fixture.
async function checkRevisions() {
  const db = createClient("https://fixture.invalid", "synthetic", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input));
      const query = url.searchParams;
      assert.equal(query.get("project_id"), "eq.site");
      assert.equal(query.get("company_id"), "eq.company");
      assert.equal(query.get("order"), "id.asc");
      if (url.pathname.endsWith("/blueprint_versions")) {
        return Response.json([
          { id: "new", blueprint_sheet_id: "A", version_number: 10 },
          { id: "old", blueprint_sheet_id: "A", version_number: 9 },
          { id: "other", blueprint_sheet_id: "B", version_number: 1 },
        ]);
      }
      if (url.pathname.endsWith("/blueprint_operational_links")) {
        assert.equal(query.get("target_type"), "eq.estimate_line_item");
        return Response.json([{ annotation_id: "old-area", blueprint_version_id: "old" },
          { annotation_id: "current-area", blueprint_version_id: "new" }]);
      }
      assert.ok(url.pathname.endsWith("/blueprint_annotations"));
      assert.equal(query.get("blueprint_version_id"), "in.(new,other)");
      return Response.json([
        {id:"current-area", annotation_type:"area", geometry:{...metric,value:2,unit:"m²"}},
        ...Array.from({length: 2}, (_,i)=>({id:"line-"+i,annotation_type:"distance",geometry:{...metric,value:1,unit:"m"}})),
        ...[{value:0},{value:0.00001},{calibrationId:"  "},{value:1e10}].map((patch,i)=>({
          id:"bad-"+i,annotation_type:"area",geometry:{...metric,unit:"m2",value:2,...patch}
        })),
      ]);
    } },
  });
  const summary = await loadBlueprintTakeoffSummary(db, {companyId:"company", projectId:"site"});
  assert.deepEqual(summary, {areas:1,distances:2,linearFeet:6.5616,squareFeet:21.5278,
    linked:1,unlinked:2,unverified:4,previousLinks:1});
  console.log("PASS revision scope, prior estimate links, invalid sources and per-line rounding");
}
void checkRevisions().catch(error => { console.error(error); process.exitCode=1; });
