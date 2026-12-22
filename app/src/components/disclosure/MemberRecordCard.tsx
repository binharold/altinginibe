"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { sameAddress } from "@/lib/homeActions";
import type { MemberRecord } from "@/lib/disclosure/record";
import type { CircleDetails } from "@/lib/types";
import type { WalletSnapshot } from "@/lib/wallets/session";
import { MemberRecordPreview } from "./MemberRecordPreview";

const PRIMARY =
  "inline-flex min-h-[44px] items-center justify-center rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60";
const SECONDARY =
  "inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60";

/** Stable, so the title is focused once when the panel opens (the button that opened it is gone). */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

/** Only for a member's own, started, on-chain circle: demo circles have no record to give. */
export function canOfferMemberRecord(
  details: CircleDetails,
  wallet: Pick<WalletSnapshot, "mode" | "status" | "address">
): boolean {
  const { circle, members } = details;
  if (wallet.mode === "mock" || wallet.status !== "connected" || !wallet.address) return false;
  if (circle.phase !== "Active" && circle.phase !== "Completed") return false;
  return members.some(
    (m) => sameAddress(m.address, wallet.address!) && (m.status === "approved" || m.status === "left")
  );
}

/**
 * "Download my record": opens a plain-language preview first; the file is saved only on a second,
 * separate tap. The record code loads on the first tap, not with the page.
 */
export function MemberRecordCard({ details, wallet }: { details: CircleDetails; wallet: WalletSnapshot }) {
  const t = useTranslations("memberRecord");
  const tCommon = useTranslations("common");
  const consentId = useId();
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<"idle" | "reading" | "failed" | "saved">("idle");
  const [record, setRecord] = useState<MemberRecord | null>(null);
  /** A reading that finishes after the panel closed or changed is dropped. */
  const request = useRef(0);
  const restoreFocus = useRef(false);
  useEffect(() => () => void (request.current += 1), []);

  if (!canOfferMemberRecord(details, wallet)) return null;
  const isPrivate = wallet.kind === "private";

  function close() {
    request.current += 1;
    restoreFocus.current = true;
    setOpen(false);
    setConfirmed(false);
    setRecord(null);
    setState("idle");
  }

  async function prepare() {
    const current = ++request.current;
    setRecord(null);
    setState("reading");
    try {
      const { prepareOwnRecord } = await import("@/lib/disclosure/ownRecord");
      const next = await prepareOwnRecord({
        vault: details.circle.vaultAddress,
        wallet,
        privateLinkConfirmed: confirmed,
      });
      if (current !== request.current) return;
      setRecord(next);
      setState("idle");
    } catch {
      if (current === request.current) setState("failed");
    }
  }

  async function save() {
    if (!record) return;
    try {
      const { downloadMemberRecord } = await import("@/lib/disclosure/ownRecord");
      downloadMemberRecord(record);
      setState("saved");
    } catch {
      setState("failed");
    }
  }

  if (!open) {
    return (
      <div className="text-center">
        <button
          type="button"
          data-testid="member-record-open"
          ref={(el) => {
            if (el && restoreFocus.current) {
              restoreFocus.current = false;
              el.focus();
            }
          }}
          onClick={() => setOpen(true)}
          className="inline-flex min-h-[44px] items-center px-3 text-xs font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
        >
          {t("open")}
        </button>
      </div>
    );
  }

  return (
    <section data-testid="member-record" className="surface-card space-y-3 p-4 text-xs leading-relaxed text-slate-700">
      <h2 tabIndex={-1} ref={focusOnMount} className="text-sm font-semibold text-slate-900 focus:outline-none">
        {t("title")}
      </h2>
      <p>{t("intro")}</p>
      <p>{t("choice")}</p>

      {!record && (
        <>
          <div>
            <p className="font-semibold text-slate-900">{t("includedTitle")}</p>
            <ul className="mt-1 list-disc space-y-1 ps-4">
              <li>{t("includedCircle")}</li>
              <li>{t("includedAddress")}</li>
              <li>{t("includedRounds")}</li>
              <li>{t("includedMoney")}</li>
              <li>{t("includedWhen")}</li>
            </ul>
          </div>
          <p>{t("excluded")}</p>
          {isPrivate && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              <p className="font-semibold">{t("privateTitle")}</p>
              <p>{t("privateBody")}</p>
              <label htmlFor={consentId} className="flex items-start gap-2 font-medium">
                <input
                  id={consentId}
                  type="checkbox"
                  data-testid="member-record-private-consent"
                  checked={confirmed}
                  disabled={state === "reading"}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>{t("privateConfirm")}</span>
              </label>
            </div>
          )}
        </>
      )}

      {record && <MemberRecordPreview record={record} />}

      {state === "failed" && (
        <p role="alert" className="font-medium text-rose-800">
          {t("failed")}
        </p>
      )}
      {state === "saved" && (
        <p role="status" className="font-medium text-emerald-800">
          {t("saved")}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {record ? (
          <button type="button" data-testid="member-record-save" onClick={() => void save()} className={PRIMARY}>
            {t("save")}
          </button>
        ) : (
          <button
            type="button"
            data-testid="member-record-prepare"
            disabled={state === "reading" || (isPrivate && !confirmed)}
            onClick={() => void prepare()}
            className={PRIMARY}
          >
            {state === "reading" ? t("reading") : state === "failed" ? tCommon("retry") : t("prepare")}
          </button>
        )}
        <button type="button" onClick={close} className={SECONDARY}>
          {t("close")}
        </button>
      </div>
    </section>
  );
}
