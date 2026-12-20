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
async function verifyReplay(){
 const seen=new Map<string,unknown>();
 const client={from:()=>({upsert:(rows:{provider_transaction_id:string}[],opts:{onConflict:string})=>{
   assert.equal(opts.onConflict,"company_id,provider,provider_transaction_id");
   assert.equal(rows.length,1);
   seen.set(rows[0].provider_transaction_id,rows[0]);
   return {select:()=>({data:rows,error:null})};
 }})};
 const tx={providerTransactionId:"fixture",amount:12,direction:"credit" as const,transactionDate:"2026-01-01",description:"Test"};
 const params={supabase:client as never,provider:"demo",companyId:"A",bankAccountId:"bank",transactions:[tx,tx]};
 for(let i=0;i<2;i++)assert.equal((await ingestBankTransactions(params)).error,null);
 assert.equal(seen.size,1);
 assert.ok((await ingestBankTransactions({...params,transactions:[tx,{...tx,amount:13}]})).error);
}
void verifyReplay().catch(e=>{console.error(e);process.exitCode=1});
