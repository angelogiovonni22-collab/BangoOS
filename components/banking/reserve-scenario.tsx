"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { getInputClassName } from "@/components/ui";
import { forecastCsv, reserveScenario } from "@/lib/banking/reserve";
import type { CashFlowDay } from "@/lib/banking/service";

export function ReserveScenario({
  forecast,
  es,
  money,
}: {
  forecast: CashFlowDay[];
  es: boolean;
  money: Intl.NumberFormat;
}) {
  const [income, setIncome] = useState("");
  const [rate, setRate] = useState("");
  const [prepaid, setPrepaid] = useState("0");
  const plan = reserveScenario(forecast, income, rate, prepaid);
  const fields = [
    {
      name: es
        ? "Ingreso gravable estimado ($)"
        : "Estimated taxable income ($)",
      value: income,
      set: setIncome,
    },
    {
      name: es ? "Tasa efectiva (%)" : "Effective rate (%)",
      value: rate,
      set: setRate,
    },
    {
      name: es ? "Impuestos ya pagados ($)" : "Tax already paid ($)",
      value: prepaid,
      set: setPrepaid,
    },
  ];
  return (
    <details>
      <summary className="cursor-pointer font-semibold">
        {es ? "Reserva fiscal estimada" : "Estimated tax reserve"}
      </summary>
      <p className="my-3 text-sm">
        {es
          ? "Usa cifras del mismo período verificadas por tu contador. La reserva se mantiene desde hoy. Excluye pagos futuros ya incluidos en el flujo de efectivo. No registra pagos ni presenta impuestos."
          : "Use accountant-reviewed figures for the same period. The reserve is held from today. Exclude future tax payments already in the forecast to avoid counting them twice. This estimate creates no postings or filings."}
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        {fields.map((f) => (
          <label key={f.name}>
            {f.name}
            <input
              inputMode="decimal"
              className={getInputClassName()}
              value={f.value}
              onChange={(e) => f.set(e.target.value.replace(",", "."))}
            />
          </label>
        ))}
      </div>
      <div aria-live="polite" className="mt-3 space-y-2 text-sm">
        {plan ? (
          <>
            <p>
              {es ? "Impuesto estimado" : "Estimated tax"} ·{" "}
              {money.format(plan.estimatedTax)} · {es ? "Reserva" : "Reserve"}{" "}
              {money.format(plan.reserve)}
            </p>
            <p>
              {es
                ? "Saldo final después de la reserva"
                : "Ending cash after reserve"}{" "}
              · {money.format(plan.endingCash)}
            </p>
            {plan.firstShortfall && (
              <p role="status">
                {es
                  ? "Primer saldo negativo"
                  : "First projected negative balance"}{" "}
                · {plan.firstShortfall}
              </p>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(
                  new Blob([forecastCsv(plan)], {
                    type: "text/csv;charset=utf-8",
                  }),
                );
                a.download = "estimated-cash-" + forecast[0].date + ".csv";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 30000);
              }}
            >
              {es ? "Exportar estimación CSV" : "Export estimate CSV"}
            </Button>
          </>
        ) : (
          <p>
            {es
              ? "Ingresa montos no negativos y una tasa entre 0 y 100."
              : "Enter nonnegative amounts and a rate between 0 and 100."}
          </p>
        )}
      </div>
    </details>
  );
}
