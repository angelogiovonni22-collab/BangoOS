"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n/provider";
import { translateLiteral } from "@/lib/i18n/literal";

type PageHeaderProps = { eyebrow?: string; title: string; description: string; primaryAction?: ReactNode; secondaryActions?: ReactNode; compact?: boolean; titleIsUserContent?: boolean };

export function PageHeader({ eyebrow, title, description, primaryAction, secondaryActions, compact = false, titleIsUserContent = false }: PageHeaderProps) {
  const { locale } = useI18n();
  const localizedEyebrow = eyebrow ? translateLiteral(locale, eyebrow) : null;
  const localizedTitle = translateLiteral(locale, title, titleIsUserContent);
  const localizedDescription = translateLiteral(locale, description);

  return (
    <section data-bos-page-header="true" data-bos-surface="light" className="bos-workspace-heading relative flex min-w-0 flex-col gap-4 overflow-hidden border border-[var(--bos-border-light)] lg:flex-row lg:items-end lg:justify-between">
      <div className="relative z-[1] min-w-0 max-w-3xl">
        {localizedEyebrow ? <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-[var(--bos-text-medium-on-light)]">{localizedEyebrow}</p> : null}
        <h1 data-user-content={titleIsUserContent || undefined} className="bos-workspace-title text-[var(--bos-text-strong-on-light)]">{localizedTitle}</h1>
        <p className="bos-workspace-description max-w-2xl text-[var(--bos-text-medium-on-light)]">{localizedDescription}</p>
      </div>
      {(primaryAction || secondaryActions) ? <div className={`relative z-[1] flex w-full min-w-0 flex-wrap gap-2.5 sm:flex-row sm:items-center lg:w-auto lg:justify-end ${compact ? "flex-row" : "flex-col sm:flex-row"}`}>{secondaryActions}{primaryAction}</div> : null}
    </section>
  );
}
