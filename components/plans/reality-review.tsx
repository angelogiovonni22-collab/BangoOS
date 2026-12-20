"use client";
import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useI18n } from "@/lib/i18n/provider";
import { compareScans, type ReadyScan } from "@/lib/reality/capture";
import { Button } from "@/components/ui/button";

type Review = {
  id: string;
  baseline_id: string;
  capture_id: string;
  progress: number;
  reason: string;
  reviewed_at: string;
  reviewed_by: string;
};
const field =
  "block w-full rounded-md border border-[var(--color-border-subtle)] bg-white p-2";

export function RealityReview({
  companyId,
  projectId,
}: {
  companyId: string;
  projectId: string;
}) {
  const db = useMemo(() => createClient() as SupabaseClient | null, []);
  const es = useI18n().locale === "es";
  const [scans, setScans] = useState<ReadyScan[]>([]);
  const [history, setHistory] = useState<Review[]>([]);
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [manage, setManage] = useState(false);
  const labels = es
    ? ["Muros", "Puertas", "Ventanas", "Aberturas"]
    : ["Walls", "Doors", "Windows", "Openings"];
  const locale = es ? "es-US" : "en-US";
  useEffect(() => {
    if (!db) return;
    let active = true;
    async function load(client: SupabaseClient) {
      const scans = await client
        .from("reality_capture_sessions")
        .select("id,captured_at,blueprint_version_id,spatial_summary")
        .eq("company_id", companyId)
        .eq("project_id", projectId)
        .eq("status", "ready")
        .eq("capture_type", "roomplan")
        .order("captured_at", { ascending: false })
        .limit(100);
      if (!active) return;
      if (scans.error) {
        setError(true);
        return;
      }
      if ((scans.data?.length ?? 0) < 2) return;
      const [reviews, permission] = await Promise.all([
        client
          .from("reality_progress_reviews")
          .select("*")
          .eq("company_id", companyId)
          .eq("project_id", projectId)
          .order("reviewed_at", { ascending: false })
          .limit(100),
        client.rpc("bos_role_has_permission", {
          p_company_id: companyId,
          p_permission: "projects.manage",
        }),
      ]);
      if (!active) return;
      if (reviews.error) {
        setError(true);
        return;
      }
      setHistory(reviews.data ?? []);
      setManage(permission.data === true);
      setScans(scans.data ?? []);
    }
    void load(db).catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
    };
  }, [db, companyId, projectId]);
  const baseline = scans.find((s) => s.id === first);
  const current = scans.find((s) => s.id === last);
  const changes = baseline && current && compareScans(baseline, current);
  const options = (rows: ReadyScan[]) =>
    rows.map((row) => (
      <option key={row.id} value={row.id}>
        {new Date(row.captured_at).toLocaleString(locale)} ·{" "}
        {row.id.slice(0, 8)}
      </option>
    ));
  if (!scans.length && !error) return null;
  const warning = (
    <p role="alert">
      {es
        ? "No se pudo cargar o guardar la revisión. Verifica el acceso."
        : "Review unavailable. Check access and try again."}
    </p>
  );
  if (!scans.length) return warning;
  return (
    <details className="rounded-xl border bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        {es ? "Comparar capturas de obra" : "Compare site captures"}
      </summary>
      <p className="my-3">
        {es
          ? "Últimas 100 capturas. Selecciona la misma zona y revisión. Los conteos no indican trabajo terminado."
          : "Latest 100 scans. Choose the same area and revision. Counts alone do not establish completion."}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          {es ? "Referencia" : "Baseline"}
          <select
            className={field}
            value={first}
            disabled={saving}
            onChange={(e) => {
              setFirst(e.target.value);
              setLast("");
            }}
          >
            <option value="">—</option>
            {options(scans)}
          </select>
        </label>
        <label>
          {es ? "Captura posterior" : "Later scan"}
          <select
            className={field}
            value={last}
            disabled={!baseline || saving}
            onChange={(e) => setLast(e.target.value)}
          >
            <option value="">—</option>
            {options(
              scans.filter((s) => baseline && compareScans(baseline, s)),
            )}
          </select>
        </label>
      </div>
      {baseline && !scans.some((s) => compareScans(baseline, s)) && (
        <p role="status">
          {es
            ? "No hay capturas posteriores compatibles."
            : "No compatible later scan."}
        </p>
      )}
      {changes && (
        <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {changes.map((row, i) => (
            <p
              key={row.key}
              className={row.delta ? "rounded bg-amber-50 p-2" : "p-2"}
            >
              {labels[i]} · {row.before} → {row.after} (
              {row.delta > 0 ? "+" : ""}
              {row.delta})
            </p>
          ))}
        </div>
      )}
      {changes && manage && (
        <form
          key={first + last}
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!db || saving) return;
            const form = e.currentTarget;
            const data = new FormData(form);
            const reason = String(data.get("reason") ?? "").trim();
            if (!reason) {
              setError(true);
              return;
            }
            setSaving(true);
            setError(false);
            try {
              const result = await db
                .from("reality_progress_reviews")
                .insert({
                  company_id: companyId,
                  project_id: projectId,
                  baseline_id: first,
                  capture_id: last,
                  progress: Number(data.get("progress")),
                  reason,
                })
                .select("*")
                .single();
              if (result.error || !result.data) throw new Error();
              setHistory((rows) => [result.data, ...rows].slice(0, 100));
              form.reset();
            } catch {
              setError(true);
            } finally {
              setSaving(false);
            }
          }}
        >
          <label>
            {es ? "Avance verificado (%)" : "Field-verified progress (%)"}
            <input
              required
              type="number"
              min={0}
              max={100}
              className={field}
              name="progress"
            />
          </label>
          <label>
            {es
              ? "Zona, evidencia y motivo del ajuste"
              : "Area, evidence and reason for adjustment"}
            <input required maxLength={500} className={field} name="reason" />
          </label>
          <Button isLoading={saving} type="submit">
            {es ? "Registrar revisión" : "Record review"}
          </Button>
        </form>
      )}
      {error && warning}
      <div aria-live="polite">
        <h3 className="mt-4 font-semibold">
          {es
            ? "Últimas 100 revisiones del proyecto"
            : "Latest 100 project reviews"}
        </h3>
        {history.map((r) => (
          <p key={r.id} className="break-words border-t py-2">
            {new Date(r.reviewed_at).toLocaleString(locale)} ·{" "}
            {r.reviewed_by.slice(0, 8)} · {r.baseline_id.slice(0, 8)} →{" "}
            {r.capture_id.slice(0, 8)} · <strong>{r.progress}%</strong>{" "}
            {r.reason}
          </p>
        ))}
      </div>
    </details>
  );
}
