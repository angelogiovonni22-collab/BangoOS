import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root=process.cwd(),clock=readFileSync(resolve(root,"components/crews/mobile-workforce-time-clock.tsx"),"utf8"),hook=readFileSync(resolve(root,"lib/crews/use-mobile-field-operations.ts"),"utf8"),workspace=readFileSync(resolve(root,"components/crews/mobile-field-operations-workspace.tsx"),"utf8");
assert.match(clock,/mutationRef\s*=\s*useRef\(false\)/);
assert.ok(clock.includes("const canRecord = Boolean(hasSelectedEmployee && assignmentId && projectId && verified && !busy)"));
assert.ok(clock.includes('if (!canRecord || mutationRef.current || (action === "clock_in" && clockedIn) || (action === "clock_out" && !clockedIn)) return'));
assert.match(clock,/parsedBreak\s*<\s*0\s*\|\|\s*parsedBreak\s*>\s*1440/);
assert.match(clock,/location: evidence.location/);
assert.ok(clock.includes('evidence.location ? "Location captured." : workforceLocationFailure(evidence.failureCode)'));
assert.match(hook,/addEventListener\("offline", markOffline\)/);
assert.match(hook,/removeEventListener\("offline", markOffline\)/);
assert.match(workspace,/Offline · field actions remain safely queued/);
assert.match(workspace,/<MobileWorkforceTimeClock key=/);

console.log("Mobile time clock reliability contract checks passed.");
