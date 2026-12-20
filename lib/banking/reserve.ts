import type { CashFlowDay } from "./service";

export function reserveScenario(
  forecast: CashFlowDay[],
  income: string,
  rate: string,
  prepaid: string,
) {
  const money = /^\d{1,10}(\.\d{1,2})?$/;
  if (
    !forecast.length ||
    !money.test(income) ||
    !money.test(prepaid) ||
    !/^\d{1,3}(\.\d{1,2})?$/.test(rate) ||
    Number(rate) > 100
  )
    return null;
  const tax = Math.round(
    (Math.round(Number(income) * 100) * Math.round(Number(rate) * 100)) / 10000,
  );
  const due = Math.max(0, tax - Math.round(Number(prepaid) * 100));
  const rows = forecast.map((day) => ({
    ...day,
    afterReserve: (Math.round(day.projectedBalance * 100) - due) / 100,
  }));
  return {
    estimatedTax: tax / 100,
    reserve: due / 100,
    endingCash: rows[rows.length - 1].afterReserve,
    firstShortfall: rows.find((row) => row.afterReserve < 0)?.date,
    rows,
  };
}

export function forecastCsv(
  plan: NonNullable<ReturnType<typeof reserveScenario>>,
) {
  return [
    "Date,Estimated inflow,Estimated outflow,Projected cash,Estimated reserve held,Cash after reserve",
    ...plan.rows.map((row) =>
      [
        row.date,
        ...[
          row.inflow,
          row.outflow,
          row.projectedBalance,
          plan.reserve,
          row.afterReserve,
        ].map((v) => v.toFixed(2)),
      ].join(","),
    ),
  ].join("\r\n");
}
