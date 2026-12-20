"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { BOS_INTELLIGENCE_PRODUCTS } from "@/lib/billing/intelligence-usage";
import { formatUsd } from "@/lib/estimates/calculations";
import { suggestRate, type LaborRate } from "@/lib/orion/photo-rates";
import type {
  EstimateSupplierPriceOption,
  EstimateLineItemDraft,
} from "@/lib/estimates/types";
import {
  maxPhotoBytes,
  photoScope,
  reviewedLines,
  photoPricing,
  type Review,
  type Scope,
} from "@/lib/orion/photo-scope";

const credits = BOS_INTELLIGENCE_PRODUCTS.orion_document.creditsPerUnit;
const endpoint = "/api/orion/photo-scope";
const field =
  "block w-full rounded-md border border-slate-300 bg-white p-2 text-sm";
const units = {
  each: ["each", "unidad"],
  hour: ["hour", "hora"],
  square_foot: ["ft²", "pie²"],
  linear_foot: ["linear ft", "pie lineal"],
  lump_sum: ["lump sum", "suma global"],
};

export function PhotoScope({
  companyId,
  prices = [],
  loadLabor,
  es,
  saving,
  apply,
}: {
  prices?: EstimateSupplierPriceOption[];
  loadLabor?: () => Promise<LaborRate[]>;
  companyId: string;
  es: boolean;
  saving: boolean;
  apply: (lines: EstimateLineItemDraft[]) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [scope, setScope] = useState<Scope>();
  const [labor, setLabor] = useState<LaborRate[]>([]);
  const [rows, setRows] = useState<Review[]>([]);
  const [margin, setMargin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(false);
  const t = (en: string, spanish: string) => (es ? spanish : en);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, {
      headers: { "x-bos-company": companyId },
      signal: controller.signal,
    })
      .then((r) => r.ok && r.json())
      .then((body) => setEnabled(body?.enabled === true))
      .catch(() => {});
    return () => controller.abort();
  }, [companyId]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  if (!enabled) return null;
  const lines = reviewedLines(rows, margin);
  const pricing = photoPricing(lines);
  const money = (amount: number) => formatUsd(amount, es ? "es-US" : "en-US");
  const update = (i: number, patch: Partial<Review>) =>
    setRows((current) =>
      current.map((row, index) => (i === index ? { ...row, ...patch } : row)),
    );

  async function analyze() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        body: file,
        headers: {
          "x-bos-company": companyId,
          "x-bos-locale": es ? "es" : "en",
        },
      });
      if (!response.ok) {
        setError(
          response.status === 403
            ? t("Access unavailable.", "Acceso no disponible.")
            : [413, 415].includes(response.status)
              ? t(
                  "Choose a smaller JPEG, PNG or WebP.",
                  "Elige un JPEG, PNG o WebP más pequeño.",
                )
              : t(
                  "Analysis unavailable. Try again later.",
                  "Análisis no disponible. Inténtalo más tarde.",
                ),
        );
        return;
      }
      const draft = photoScope.parse(await response.json());
      setLabor(
        draft.items.some((item) => item.category === "labor") && loadLabor
          ? await loadLabor().catch(() => [])
          : [],
      );
      setScope(draft);
      setRows(
        draft.items.map((item) => ({
          ...item,
          selected: false,
          cost: "",
          quantity:
            item.unit === "each" && item.visibleCount
              ? String(item.visibleCount)
              : "",
        })),
      );
    } catch {
      setError(
        t(
          "Could not read the analysis. Try again.",
          "No se pudo leer el análisis. Reintenta.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
      <summary className="cursor-pointer font-semibold text-slate-900">
        Orion · {t("Draft from a photo", "Borrador desde una foto")}
      </summary>
      <fieldset disabled={saving || busy} className="mt-4 space-y-4">
        <p>
          {t(
            "Choose one site photo (up to 4 MB). Analysis sends the image to OpenAI. Avoid people and private details. The photo won’t be attached to the estimate.",
            "Elige una foto de la obra (hasta 4 MB). El análisis envía la imagen a OpenAI. Evita personas y datos privados. La foto no se adjuntará al presupuesto.",
          )}
        </p>
        <input
          className={field}
          aria-label={t("Site photo", "Foto de obra")}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const next = e.target.files?.[0];
            setScope(undefined);
            setRows([]);
            setMargin("");
            setAdded(false);
            const invalid =
              next &&
              (!next.size ||
                next.size > maxPhotoBytes ||
                !["image/jpeg", "image/png", "image/webp"].includes(next.type));
            setError(
              invalid
                ? t(
                    "Use a JPEG, PNG or WebP up to 4 MB.",
                    "Usa JPEG, PNG o WebP de hasta 4 MB.",
                  )
                : "",
            );
            setPreview(next && !invalid ? URL.createObjectURL(next) : "");
            setFile(invalid ? undefined : next);
            e.target.value = "";
          }}
        />
        {file && (
          <div className="flex flex-wrap items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={preview}
              className="h-36 max-w-full rounded-lg object-contain"
              alt={file.name}
            />
            <span className="break-all">{file.name}</span>
            {!scope && (
              <Button type="button" isLoading={busy} onClick={analyze}>
                {t("Analyze photo", "Analizar foto")} · {credits}{" "}
                {t("credits", "créditos")}
              </Button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        {added && (
          <p role="status">
            {t(
              "Added to unsaved lines. Review before saving.",
              "Partidas agregadas sin guardar. Revísalas antes de guardar.",
            )}
          </p>
        )}
        {scope && (
          <>
            <div role="status" className="space-y-1 rounded-lg bg-blue-50 p-3">
              <p>
                <strong>{t("Verify on site", "Verifica en obra")} · </strong>
                {scope.verify}
              </p>
              <p>
                <strong>{t("Timing", "Plazos")} · </strong>
                {scope.timeline}
              </p>
              <p>
                <strong>
                  {t("Permit checks", "Permisos por verificar")} ·{" "}
                </strong>
                {scope.permits}
              </p>
            </div>
            {!rows.length ? (
              <p>
                {t(
                  "No work identified. Choose another photo.",
                  "No se identificó trabajo. Elige otra foto.",
                )}
              </p>
            ) : (
              <>
                <p>
                  {t(
                    "Select verified work only. Check visible counts, enter field quantities and your own unit costs.",
                    "Selecciona solo trabajo verificado. Comprueba los conteos e introduce cantidades y costos unitarios.",
                  )}
                </p>
                {rows.map((row, i) => {
                  const rate = suggestRate(row, prices, labor);
                  return (
                    <div
                      key={i}
                      className="space-y-2 rounded-lg border border-slate-200 p-3"
                    >
                      <label className="flex items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) =>
                            update(i, { selected: e.target.checked })
                          }
                        />
                        {i + 1} ·{" "}
                        {row.category === "labor"
                          ? t("Labor", "Mano de obra")
                          : t("Materials", "Materiales")}{" "}
                        · {t("Confidence", "Confianza")}{" "}
                        {es
                          ? { low: "baja", medium: "media", high: "alta" }[
                              row.confidence
                            ]
                          : row.confidence}
                      </label>
                      <p>{row.evidence}</p>
                      <label className="block">
                        {t("Work", "Trabajo")}
                        <input
                          className={field}
                          maxLength={350}
                          value={row.description}
                          onChange={(e) =>
                            update(i, {
                              description: e.target.value,
                              supplier: undefined,
                              suggested: false,
                              cost: row.suggested ? "" : row.cost,
                            })
                          }
                        />
                      </label>
                      {rate ? (
                        <div className="space-y-1 rounded-md bg-slate-50 p-2 text-sm">
                          <p className="font-semibold">
                            {rate.description} · {money(rate.cost)} /{" "}
                            {units[row.unit][es ? 1 : 0]}
                          </p>
                          <p>
                            {rate.supplier
                              ? rate.supplier.vendorName +
                                " · " +
                                rate.supplier.supplierSku
                              : t(
                                  "Approved estimate",
                                  "Presupuesto aprobado",
                                )}{" "}
                            · {rate.date}
                          </p>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={row.suggested}
                            onClick={() =>
                              update(i, {
                                cost: rate.cost.toFixed(2),
                                supplier: rate.supplier,
                                suggested: true,
                              })
                            }
                          >
                            {row.suggested
                              ? t("Rate applied", "Tarifa aplicada")
                              : t("Use suggested cost", "Usar costo sugerido")}
                          </Button>
                        </div>
                      ) : (
                        <p className="text-sm">
                          {t(
                            "No unique recent match. Enter a verified cost.",
                            "No hay una coincidencia reciente única. Ingresa un costo verificado.",
                          )}
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-3">
                        <label>
                          {t("Quantity", "Cantidad")} (
                          {units[row.unit][es ? 1 : 0]})
                          <input
                            inputMode="decimal"
                            className={field}
                            value={row.quantity}
                            onChange={(e) =>
                              update(i, {
                                quantity: e.target.value.replace(",", "."),
                              })
                            }
                          />
                        </label>
                        <label>
                          {t("Unit cost ($)", "Costo unitario ($)")}
                          <input
                            inputMode="decimal"
                            className={field}
                            value={row.cost}
                            onChange={(e) =>
                              update(i, {
                                suggested: false,
                                cost: e.target.value.replace(",", "."),
                              })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
                <label className="block max-w-xs">
                  {t("Target gross margin (%)", "Margen bruto deseado (%)")}
                  <input
                    inputMode="decimal"
                    className={field}
                    value={margin}
                    onChange={(e) =>
                      setMargin(e.target.value.replace(",", "."))
                    }
                  />
                </label>
                <div aria-live="polite">
                  {lines.length ? (
                    <>
                      <dl className="grid gap-2 sm:grid-cols-2">
                        {[
                          [
                            t("Labor cost", "Costo de mano de obra"),
                            money(pricing.labor),
                          ],
                          [
                            t("Material cost", "Costo de materiales"),
                            money(pricing.materials),
                          ],
                          [
                            t("Direct cost", "Costo directo"),
                            money(pricing.directCost),
                          ],
                          [
                            t("Selected subtotal", "Subtotal seleccionado"),
                            money(pricing.subtotal),
                          ],
                          [
                            t("Gross profit", "Utilidad bruta"),
                            money(pricing.profit),
                          ],
                          [
                            t("Gross margin", "Margen bruto"),
                            pricing.margin === null
                              ? "—"
                              : pricing.margin.toLocaleString(
                                  es ? "es-US" : "en-US",
                                  {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  },
                                ) + "%",
                          ],
                        ].map(([label, value]) => (
                          <div
                            key={label}
                            className="min-w-0 rounded-md bg-slate-50 p-2"
                          >
                            <dt className="text-sm text-slate-600">{label}</dt>
                            <dd className="break-words font-semibold tabular-nums">
                              {value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <p className="mt-2 text-sm">
                        {t(
                          "Selected lines only, before discounts, tax and fees.",
                          "Solo partidas seleccionadas, antes de descuentos, impuestos y cargos.",
                        )}
                      </p>
                    </>
                  ) : (
                    <p>
                      {t(
                        "Select a line, enter positive quantities and costs, and set a margin from 0 to 99.99%.",
                        "Selecciona una partida, ingresa cantidades y costos positivos y un margen de 0 a 99,99 %.",
                      )}
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  disabled={!lines.length}
                  onClick={() => {
                    apply(lines);
                    setPreview("");
                    setAdded(true);
                    setFile(undefined);
                    setScope(undefined);
                    setRows([]);
                  }}
                >
                  {t(
                    "Add reviewed lines to draft",
                    "Agregar partidas revisadas al borrador",
                  )}
                </Button>
              </>
            )}
          </>
        )}
      </fieldset>
    </details>
  );
}
