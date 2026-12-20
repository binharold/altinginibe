"use client";

import { useTranslations } from "next-intl";

/** StarkWare's guide: what a viewing key is and the Ready / Xverse account-specific export steps. */
export const VIEWING_KEY_GUIDE_URL = "https://strk20.starknet.io/docs/viewing-keys";

/**
 * Viewing-key backup reminder that stays reachable after the one-time warning (STRK20 docs:
 * "Make backup guidance discoverable"). The app never asks for the key: it only shows the
 * wallet's own export path and links to StarkWare's guide.
 */
export function PrivateViewingKeyBackup() {
  const t = useTranslations("privateMode");
  return (
    <details
      data-testid="viewing-key-backup"
      className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
    >
      <summary className="cursor-pointer font-semibold">{t("warningViewingKeyTitle")}</summary>
      <p className="mt-1 leading-relaxed">{t("warningViewingKeyBody")}</p>
      <a
        href={VIEWING_KEY_GUIDE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-block font-semibold underline underline-offset-2"
      >
        {t("viewingKeyGuideLink")}
      </a>
    </details>
  );
}
