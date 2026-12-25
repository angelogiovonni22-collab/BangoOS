import assert from "node:assert/strict";
import { scoreReconciliationCandidate } from "./service";

const exact = scoreReconciliationCandidate(
  { transactionDate: "2026-09-04", amount: 1250, description: "ACH PAYMENT INV-1042" },
  { date: "2026-09-04", amount: 1250, label: "INV-1042" },
);
assert.ok(exact >= 0.9, `expected strong exact match, received ${exact}`);

const nearby = scoreReconciliationCandidate(
  { transactionDate: "2026-09-06", amount: 500, description: "Vendor payment" },
  { date: "2026-09-04", amount: 500, label: "" },
);
assert.ok(nearby >= 0.7, `expected date-tolerant match, received ${nearby}`);

const wrongAmount = scoreReconciliationCandidate(
  { transactionDate: "2026-09-04", amount: 500, description: "Vendor payment" },
  { date: "2026-09-04", amount: 700, label: "Vendor" },
);
assert.equal(wrongAmount, 0);

const stale = scoreReconciliationCandidate(
  { transactionDate: "2026-09-20", amount: 500, description: "Vendor payment" },
  { date: "2026-09-04", amount: 500, label: "Vendor" },
);
assert.equal(stale, 0);

console.log("banking reconciliation contract tests passed");

import {reserveScenario,forecastCsv} from "./reserve";
import {ingestBankTransactions} from "./service";
const forecast=[{date:"2026-01-01",inflow:0,outflow:0,net:0,projectedBalance:400},{date:"2026-01-02",inflow:900,outflow:0,net:900,projectedBalance:1300}];
const plan=reserveScenario(forecast,"4000","25","500")!;
assert.equal(plan.reserve,500);
assert.equal(plan.firstShortfall,"2026-01-01");
assert.equal(plan.endingCash,800);
assert.equal(forecast[0].projectedBalance,400);
assert.equal(forecastCsv(plan).split("\r\n").length,3);
assert.equal(reserveScenario(forecast,"1","101","0"),null);
assert.equal(reserveScenario(forecast,"1","10","2")?.reserve,0);
async function verifyReplay() {
  const seen = new Map<string, { provider_transaction_id: string; amount: number }>();
  let writes = 0;
  let race = false;
  const client = createClient("https://fixture.invalid", "fixture", {
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (init?.method === "POST") {
          writes++;
          const prefer = new Headers(init.headers).get("prefer") ?? "";
          assert.doesNotMatch(prefer, /merge-duplicates/);
          assert.match(prefer, /count=exact/);
          if (race) return Response.json({ code: "23505", message: "duplicate" }, { status: 409 });
          const rows = JSON.parse(String(init.body));
          for (const row of rows) {
            assert.ok(!seen.has(row.provider_transaction_id));
            seen.set(row.provider_transaction_id, row);
          }
          return new Response(null, { status: 201, headers: { "Content-Range": "*/" + rows.length } });
        }
        assert.equal(url.searchParams.get("company_id"), "eq.A");
        assert.equal(url.searchParams.get("provider"), "eq.demo");
        const ids = url.searchParams.get("provider_transaction_id")!.slice(4, -1).split(",");
        return Response.json(ids.flatMap(id => seen.get(id) ?? []));
      },
    },
  });
  const tx = { providerTransactionId: "fixture", amount: 12, direction: "credit" as const, transactionDate: "2026-01-01", description: "Test" };
  const params = { supabase: client, provider: "demo", companyId: "A", bankAccountId: "bank", transactions: [tx, tx] };
  assert.deepEqual(await ingestBankTransactions(params), { inserted: 1, error: null });
  assert.deepEqual(await ingestBankTransactions(params), { inserted: 0, error: null });
  const fresh = { ...tx, providerTransactionId: "fresh" };
  for (const change of [
    { transactions: [tx, { ...tx, amount: 13 }] },
    { transactions: [fresh, { ...tx, amount: 13 }] },
    { transactions: [{ ...tx, pending: true }] },
    { bankAccountId: "another" },
  ]) {
    const result = await ingestBankTransactions({ ...params, ...change });
    assert.ok(result.error);
    assert.equal(result.inserted, 0);
  }
  assert.equal(writes, 1);
  assert.equal(seen.get("fixture")?.amount, 12);
  const mixed = { ...params, transactions: [tx, fresh] };
  race = true;
  const conflict = await ingestBankTransactions(mixed);
  assert.ok(conflict.error);
  assert.equal(conflict.inserted, 0);
  race = false;
  assert.deepEqual(await ingestBankTransactions(mixed), { inserted: 1, error: null });
  assert.equal(seen.size, 2);
}
void verifyReplay().catch(e=>{console.error(e);process.exitCode=1});

import { createClient } from "@supabase/supabase-js";
import { loadBankingWorkspace } from "./service";

async function verifyDailyRounding() {
  const db = createClient("https://fixture.invalid", "fixture", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        assert.equal(url.searchParams.get("company_id"), "eq.tenant");
        if (url.pathname.endsWith("/vendor_bills")) {
          const due_date = url.searchParams.get("due_date")!.slice(4);
          return Response.json([{ due_date, status: "voided", balance_due: 125 }]);
        }
        if (!url.pathname.endsWith("/cash_flow_forecast_adjustments")) return Response.json([]);
        const forecast_date = url.searchParams.get("forecast_date")!.slice(4);
        return Response.json([
          { forecast_date, direction: "inflow", amount: 2.01, confidence: 0.5 },
          ...[1, 2].map(() => ({ forecast_date, direction: "outflow", amount: 0.01, confidence: 0.5 })),
        ]);
      },
    },
  });
  const { data, error } = await loadBankingWorkspace(db, "tenant", 2);
  assert.equal(error, null);
  const [first, second] = data!.forecast;
  assert.equal(first.inflow, 1.01);
  assert.equal(first.outflow, 0.01);
  assert.equal(first.net, 1);
  assert.equal(second.projectedBalance, 1);
  const scenario = reserveScenario(data!.forecast, "1", "100", "0")!;
  assert.equal(scenario.firstShortfall, undefined);
  assert.equal(forecastCsv(scenario).split("\r\n")[1], first.date + ",1.01,0.01,1.00,1.00,0.00");
}
void verifyDailyRounding().catch(e => { console.error(e); process.exitCode = 1; });
