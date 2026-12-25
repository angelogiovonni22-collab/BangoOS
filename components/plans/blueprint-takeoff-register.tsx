"use client";

import { createContext, useEffect, useMemo, useState } from "react";
import { Calculator, Ruler, SquareDashed } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import { createClient } from "@/lib/supabase/client";
import {
  loadBlueprintTakeoffSummary,
  type BlueprintTakeoffSummary,
} from "@/lib/blueprints/takeoff-register";

// The inline viewer and its full-screen portal share the same plan room.
export const RefreshTakeoffs = createContext<(() => void) | null>(null);

export function BlueprintTakeoffRegister({
  companyId,
  projectId,
}: {
  companyId: string;
  projectId: string;
}) {
  const es = useI18n().locale === "es";
  const supabase = useMemo(() => createClient(), []);
  const [summary, setSummary] = useState<BlueprintTakeoffSummary | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void loadBlueprintTakeoffSummary(supabase, { companyId, projectId })
      .then((next) => {
        if (active) setSummary(next);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [companyId, projectId, supabase]);

  if (error || !supabase) {
    return (
      <p
        role="alert"
        className="rounded-[var(--radius-lg)] border border-[var(--color-danger-200)] bg-[var(--color-danger-50)] px-3 py-2 text-xs font-semibold text-[var(--color-danger-700)]"
      >
        {es
          ? "No se pudieron cargar las mediciones."
          : "Could not load blueprint takeoffs."}
      </p>
    );
  }

  if (!summary)
    return (
      <p role="status">{es ? "Cargando mediciones…" : "Loading takeoffs…"}</p>
    );
  const coverage = summary.unlinked
    ? es
      ? `${summary.unlinked} sin vincular`
      : `${summary.unlinked} awaiting estimate linkage`
    : summary.linked
      ? es
        ? "Mediciones verificadas vinculadas"
        : "All verified takeoffs linked"
      : es
        ? "Sin mediciones verificadas"
        : "No verified takeoffs";
  const cards = [
    {
      label: es ? "Distancias" : "Distance takeoffs",
      value: summary.distances,
      detail:
        summary.linearFeet.toFixed(2) + (es ? " pies lineales" : " linear ft"),
      icon: Ruler,
    },
    {
      label: es ? "Áreas" : "Area takeoffs",
      value: summary.areas,
      detail: summary.squareFeet.toFixed(2) + (es ? " pies²" : " sq ft"),
      icon: SquareDashed,
    },
    {
      label: es ? "Vínculos al presupuesto" : "Estimate coverage",
      value: summary.linked,
      detail: coverage,
      icon: Calculator,
    },
  ];

  return (
    <section
      aria-label={es ? "Registro de mediciones" : "Blueprint takeoff register"}
      data-orion-region="blueprint-takeoff-register"
      className="grid gap-3 sm:grid-cols-3"
    >
      <p className="col-span-full text-xs text-[var(--color-text-secondary)]">
        {es
          ? "Última revisión de cada plano, incluidos los borradores."
          : "Latest revision of each sheet, including drafts."}
      </p>
      {summary.previousLinks > 0 ? (
        <p
          role="status"
          className="col-span-full rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
        >
          {es
            ? `Vínculos a revisiones anteriores excluidos del cálculo · ${summary.previousLinks}. Revisa los presupuestos antes de agregar nuevas mediciones.`
            : `Estimate links to earlier revisions excluded from totals · ${summary.previousLinks}. Review existing estimates before adding new takeoffs.`}
        </p>
      ) : null}
      {summary.unverified > 0 ? (
        <p
          role="status"
          className="col-span-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"
        >
          {es
            ? `Mediciones sin verificar excluidas · ${summary.unverified}. Vuelve a calibrarlas y dibujarlas.`
            : `Unverified takeoffs excluded · ${summary.unverified}. Recalibrate and redraw them before use.`}
        </p>
      ) : null}
      {cards.map((card) => (
        <article
          key={card.label}
          className="rounded-[var(--radius-xl)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] p-3.5 shadow-[var(--shadow-small)]"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--color-brand-500)]/35 bg-[var(--color-brand-500)]/10 text-[var(--orion-cyan)]">
              <card.icon size={16} aria-hidden="true" />
            </span>
            <strong className="text-lg text-[var(--color-text-primary)]">
              {card.value}
            </strong>
          </div>
          <p className="mt-2 text-xs font-bold text-[var(--color-text-primary)]">
            {card.label}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--color-text-secondary)]">
            {card.detail}
          </p>
        </article>
      ))}
    </section>
  );
}
