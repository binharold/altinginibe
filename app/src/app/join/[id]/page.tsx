"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { CircleTxError } from "@/lib/chain/errors";
import type { InviteLookupResult } from "@/lib/circleService";
import { formatLocalDateWithZone, formatUsdcAmount } from "@/lib/dates";
import { sameAddress } from "@/lib/homeActions";
import { MetadataError } from "@/lib/metadata/types";
import { extractInviteCodeFromHash } from "@/lib/circleRules";
import { getCircleService } from "@/lib/services";
import { signInWithEmail, signInWithPasskey } from "@/lib/wallet";
import {
  connectCartridge,
  ensureSessionCovers,
  getActiveSigner,
  SessionRefreshError,
} from "@/lib/wallets/session";
import { useWallet } from "@/lib/wallets/useWallet";
import { LazyPrivateModePanel } from "@/components/private/LazyPrivateModePanel";

export default function JoinCirclePage() {
  const params = useParams<{ id: string }>();
  const vault = params?.id ?? "";
  return <JoinCircle key={vault} vaultParam={vault} />;
}

function JoinCircle({ vaultParam }: { vaultParam: string }) {
  const router = useRouter();
  const t = useTranslations("join");
  const locale = useLocale();
  const tCommon = useTranslations("common");
  const tNav = useTranslations("nav");
  const tWallet = useTranslations("wallet");
  const tErr = useTranslations("txErrors");
  const wallet = useWallet();
  const chainMode = wallet.mode !== "mock";
  const [joinName, setJoinName] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const [lookup, setLookup] = useState<InviteLookupResult | "unavailable" | null>(null);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [email, setEmail] = useState("");
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let active = true;
    async function verifyAndLoad() {
      // Off-chain invite token is read from URL fragment (#t=...) so it is never sent to servers (A-05).
      const inviteCode = extractInviteCodeFromHash(window.location.hash);
      // Verify factory.is_circle(vaultAddress) and invite token before rendering circle details.
      let result: InviteLookupResult | "unavailable";
      try {
        result = await getCircleService().getCircleByInvite(vaultParam, inviteCode);
      } catch {
        result = "unavailable";
      }
      if (active) {
        setLookup(result);
      }
    }
    verifyAndLoad();
    return () => {
      active = false;
    };
  }, [vaultParam, lookupAttempt]);

  if (!lookup) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        {tCommon("loading")}
      </div>
    );
  }

  if (lookup === "unavailable") {
    return (
      <section role="alert" className="rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm">
        <p className="text-sm text-amber-900">{t("lookupUnavailable")}</p>
        <button
          type="button"
          className="mt-4 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
          onClick={() => {
            setLookup(null);
            setLookupAttempt((attempt) => attempt + 1);
          }}
        >
          {tCommon("retry")}
        </button>
      </section>
    );
  }

  if (!lookup.verifiedVault) {
    return (
      <section className="rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-rose-800">
          {t("unverifiedVaultTitle")}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {t("unverifiedVaultBody", { brand: tNav("brand") })}
        </p>
        <Link
          href="/"
          className="mt-4 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          {t("backHome")}
        </Link>
      </section>
    );
  }

  if (!lookup.validInviteCode || !lookup.details) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">
          {t("invalidCodeTitle")}
        </h1>
        <p className="mt-2 text-sm text-slate-600">{t("invalidCodeBody")}</p>
        <Link
          href="/"
          className="mt-4 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          {t("backHome")}
        </Link>
      </section>
    );
  }

  const { circle, members } = lookup.details;
  const approvedCount = members.filter((m) => m.status === "approved").length;
  const amountUsdc = formatUsdcAmount(circle.contribution);
  const periodLabel =
    circle.periodKind === "Weekly" ? tCommon("week") : tCommon("month");
  const startOrFirstDeadline =
    circle.startedAt > 0
      ? circle.startedAt
      : (circle.deadlines[0] ?? circle.plannedStartAt ?? 0);
  const startDateFormatted =
    startOrFirstDeadline > 0
      ? formatLocalDateWithZone(startOrFirstDeadline, locale)
      : null;

  async function handleJoin(method: "email" | "passkey") {
    if (joining) return;
    setJoining(true);
    try {
      const session =
        method === "email"
          ? await signInWithEmail(email)
          : await signInWithPasskey();

      if (circle.phase === "Forming") {
        await getCircleService().requestJoin(circle.id, {
          address: session.address,
          displayName: session.displayName,
        });
      }

      router.push(`/?circle=${encodeURIComponent(circle.id)}`);
    } finally {
      setJoining(false);
    }
  }

  /** Chain modes: sign in (passkey) if needed, refresh session policies for this vault, claim name, then request_join on-chain. */
  async function handleChainJoin() {
    if (joining) return;
    setJoining(true);
    setJoinError(null);
    try {
      if (!getActiveSigner()) {
        await connectCartridge([circle.id]);
      } else {
        await ensureSessionCovers(circle.id);
      }
      const signer = getActiveSigner();
      if (!signer) {
        setJoinError(t("signInFirst"));
        return;
      }
      const alreadyIn = members.some(
        (m) =>
          (m.status === "approved" || m.status === "pending") &&
          sameAddress(m.address, signer.address)
      );
      if (!alreadyIn && circle.phase === "Forming") {
        await getCircleService().requestJoin(circle.id, {
          address: signer.address,
          displayName: joinName,
        });
      }
      router.push(`/?circle=${encodeURIComponent(circle.id)}`);
    } catch (err) {
      if (err instanceof MetadataError && err.code === "NAME_TAKEN") {
        setJoinError(t("nameTaken"));
      } else if (err instanceof SessionRefreshError) {
        setJoinError(t("sessionApprovalRequired"));
      } else {
        setJoinError(
          err instanceof CircleTxError ? tErr(err.key as "UNKNOWN") : t("requestFailed")
        );
      }
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h1 className="text-xl font-semibold text-slate-900">
          {t("invitedTitle", { circleName: circle.name })}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{t("invitedSubtitle")}</p>

        {/* Pre-sign-in view intentionally shows ONLY circle name, member count, amount, period, and start date (A-05).
            No member names, no payout order, and no vault deposit address. */}
        <dl className="mt-4 grid grid-cols-1 gap-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
          <div className="flex justify-between">
            <dt className="text-slate-500">
              {t("summaryMembers", {
                approved: approvedCount,
                capacity: circle.memberCapacity,
              })}
            </dt>
            <dd className="font-semibold text-slate-900">
              {t("summaryContribution", {
                amount: amountUsdc,
                token: circle.tokenSymbol,
                period: periodLabel,
              })}
            </dd>
          </div>
          <div className="flex justify-between text-xs text-slate-500">
            <dt>
              {startDateFormatted
                ? t("summaryStart", { date: startDateFormatted })
                : t("summaryStartPending")}
            </dt>
            <dd className="font-medium text-teal-700">{tCommon("feeValue")}</dd>
          </div>
        </dl>

        <p className="mt-3 text-xs text-slate-500">{t("privacyNote")}</p>
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          {t("noDirectTransferWarning")}
        </p>

        {chainMode ? (
        <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
          <div>
            <label htmlFor="join-name" className="block text-xs font-semibold text-slate-700">
              {t("nameLabel")}
            </label>
            <input
              id="join-name"
              type="text"
              maxLength={40}
              value={joinName}
              onChange={(e) => setJoinName(e.target.value)}
              placeholder={t("namePlaceholder")}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>
          {wallet.kind === "private" ? (
            // Private mode (beta) is active: joining goes through the panel below, as this
            // circle's shadow account. Sign out of private mode to use the passkey instead.
            <p className="rounded-xl bg-violet-50 px-3 py-2 text-xs text-violet-900">
              {t("privateModeActiveNote")}
            </p>
          ) : (
            <>
              <button
                type="button"
                disabled={joining || joinName.trim().length === 0}
                onClick={handleChainJoin}
                className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
              >
                {joining
                  ? t("joining")
                  : wallet.kind === "devnet"
                    ? t("continueDevnet")
                    : t("continuePasskey")}
              </button>
              <button
                type="button"
                disabled
                title={tWallet("emailComingSoonHint")}
                className="w-full cursor-not-allowed rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-400"
              >
                {tWallet("emailComingSoon")}
              </button>
            </>
          )}
          {joinError && (
            <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {joinError}
            </p>
          )}
          <p className="text-center text-xs text-slate-500">{t("passkeyNote")}</p>
          <LazyPrivateModePanel
            vault={circle.id}
            mode="join"
            details={lookup.details}
            joinName={joinName}
            onSuggestName={setJoinName}
            onJoined={() => router.push(`/?circle=${encodeURIComponent(circle.id)}`)}
          />
        </div>
        ) : (
        <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
          <div>
            <label
              htmlFor="join-email"
              className="block text-xs font-semibold text-slate-700"
            >
              {t("emailLabel")}
            </label>
            <input
              id="join-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("emailPlaceholder")}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={joining}
            onClick={() => handleJoin("email")}
            className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
          >
            {joining ? t("joining") : t("continueEmail")}
          </button>

          <button
            type="button"
            disabled={joining}
            onClick={() => handleJoin("passkey")}
            className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {joining ? t("joining") : t("continuePasskey")}
          </button>

          <p className="text-center text-xs text-slate-500">
            {t("noSeedNote")}
          </p>
        </div>
        )}
      </section>

      <p className="px-2 text-center text-xs text-slate-500">
        {tCommon("organizerCustodyNote")}
      </p>
    </div>
  );
}
