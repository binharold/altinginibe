"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { normalizeFelt } from "@/lib/chain/config";
import { sameAddress } from "@/lib/homeActions";
import { listKnownCirclesOnDevice } from "@/lib/services";

interface SwitcherItem {
  id: string;
  label: string;
  isActive: boolean;
}

function shortVault(vault: string): string {
  const lower = vault.toLowerCase();
  if (lower.length <= 12) return lower;
  return `${lower.slice(0, 6)}…${lower.slice(-4)}`;
}

/**
 * Strictly device-local circle switcher (Red Line 4 compliant):
 * reads only circles already stored locally on this browser via services.ts.
 * Never queries any server listing or public directory. Hidden when fewer than 2 circles exist.
 */
export function CircleSwitcher({
  activeCircleId,
  activeCircleName,
}: {
  activeCircleId: string;
  activeCircleName: string;
}) {
  const tHome = useTranslations("home");

  const items = useMemo<SwitcherItem[]>(() => {
    const known = listKnownCirclesOnDevice(10);
    if (known.length < 2) return [];

    let normalizedActive = activeCircleId;
    try {
      normalizedActive = normalizeFelt(activeCircleId);
    } catch {
      // Keep raw id when non-hex (e.g. mock circle id).
    }

    return known.map((entry) => {
      const isActive =
        entry.id === activeCircleId || sameAddress(entry.id, normalizedActive);
      return {
        id: entry.id,
        label: entry.label ?? (isActive ? activeCircleName : shortVault(entry.id)),
        isActive,
      };
    });
  }, [activeCircleId, activeCircleName]);

  if (items.length < 2) return null;

  return (
    <div className="space-y-1.5" aria-label={tHome("yourCircles")}>
      <p className="px-0.5 text-[11px] font-semibold tracking-wide text-slate-500">
        {tHome("yourCircles")}
      </p>
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
        {items.map((item) => (
          <Link
            key={item.id}
            href={`/?circle=${encodeURIComponent(item.id)}`}
            aria-current={item.isActive ? "page" : undefined}
            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
              item.isActive
                ? "bg-teal-700 text-white shadow-sm"
                : "border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                item.isActive ? "bg-teal-200" : "bg-slate-300"
              }`}
              aria-hidden="true"
            />
            <span className="max-w-[160px] truncate">
              <bdi>{item.label}</bdi>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
