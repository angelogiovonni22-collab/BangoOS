import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { resolveWorkspaceContext } from "@/lib/supabase/workspace";
import {
  getLowesAdapterConfig,
  getLowesRuntimeSecrets,
} from "@/lib/materials/lowes-server-config";
import { evaluateLowesIntegration } from "@/lib/materials/lowes-adapter";
import { createLowesCommerceProvider } from "@/lib/materials/lowes-commerce-provider";
import { reviewQuote } from "@/lib/materials/quote-review";

const params = z.strictObject({
  sku: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  store: z.string().regex(/^\d{1,10}$/),
  unit: z.string().trim().min(1).max(30),
  quantity: z.number().positive().max(1000000),
});

export async function POST(req: Request) {
  const config = getLowesAdapterConfig();
  const secrets = getLowesRuntimeSecrets();
  const ready = evaluateLowesIntegration(config);
  const fallback = () =>
    Response.json(
      { status: "manual_review", reason: "supplier_unavailable" },
      { status: 503 },
    );
  if (
    process.env.LOWES_SANDBOX_QUOTES !== "1" ||
    config.environment !== "sandbox" ||
    process.env.LOWES_ENVIRONMENT !== "sandbox" ||
    !secrets ||
    !ready.catalogReady ||
    !ready.pricingReady ||
    !ready.inventoryReady ||
    !secrets.apiBaseUrl.startsWith("https://")
  )
    return fallback();
  const db = await createClient();
  if (!db) return fallback();
  const { context } = await resolveWorkspaceContext(db);
  if (!context) return new Response(null, { status: 401 });
  if (
    context.companyId !== req.headers.get("x-bos-company") ||
    process.env.LOWES_SANDBOX_COMPANY_ID !== context.companyId
  )
    return new Response(null, { status: 403 });
  const { data, error } = await (db as SupabaseClient).rpc(
    "bos_role_has_permission",
    { p_company_id: context.companyId, p_permission: "materials.manage" },
  );
  if (error || data !== true) return new Response(null, { status: 403 });
  const parsed = params.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const provider = createLowesCommerceProvider({
    adapterConfig: config,
    secrets,
  });
  try {
    const quotes = await provider.searchProducts({
      supplierSkus: [parsed.data.sku],
      storeId: parsed.data.store,
    });
    return Response.json(
      {
        supplier: "lowes",
        environment: "sandbox",
        ...reviewQuote(parsed.data, quotes),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return fallback();
  }
}
