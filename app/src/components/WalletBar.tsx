"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { ChainConfig } from "@/lib/chain/config";
import {
  checkRampAvailability,
  configuredRampProvider,
  TARGET_CORRIDOR_COUNTRIES,
  type RampDirection,
  type RampNetwork,
  type RampProvider,
  type RampUnavailableReason,
} from "@/lib/ramps";
import { getChainCircleService } from "@/lib/services";
import {
  connectCartridge,
  disconnectWallet,
  getChainConfigOrNull,
  switchPersona,
  type WalletSnapshot,
} from "@/lib/wallets/session";
import { canMintTestUsdc } from "@/lib/wallets/starkzapWallet";
import { useWallet } from "@/lib/wallets/useWallet";
import { CheckCode } from "./forming/CheckCode";
import { IconCoins, IconSpinner, IconWallet } from "./Icons";

export function shouldShowRampRail(
  wallet: Pick<WalletSnapshot, "mode" | "status" | "kind" | "address">
): boolean {
  return (
    wallet.mode !== "mock" &&
    wallet.status === "connected" &&
    Boolean(wallet.address) &&
    (wallet.kind === "cartridge" || wallet.kind === "devnet")
  );
}

export interface RampRailState {
  status: "ready" | "unavailable";
  unavailableReason?: RampUnavailableReason;
  showCountrySelector: boolean;
  canBuy: boolean;
  canSell: boolean;
  buyOnly: boolean;
}

/**
 * Pure UI availability state for the ramp strip. Keeps broken buttons out of the DOM when a
 * partner is unconfigured, does not support the active network, or does not cover the selected
 * country. Client-selected country is display-only (never sent anywhere or trusted for security).
 */
export function resolveRampRailState(
  ramp: RampProvider,
  network: RampNetwork | null | undefined,
  country?: string | null
): RampRailState {
  if (!ramp.isConfigured) {
    return {
      status: "unavailable",
      unavailableReason: "notConfigured",
      showCountrySelector: false,
      canBuy: false,
      canSell: false,
      buyOnly: false,
    };
  }
  if (!network || !ramp.supportedNetworks.includes(network)) {
    return {
      status: "unavailable",
      unavailableReason: "networkNotSupported",
      showCountrySelector: false,
      canBuy: false,
      canSell: false,
      buyOnly: false,
    };
  }
  const showCountrySelector = ramp.countryCoverage !== "all";
  const buyCheck = checkRampAvailability(ramp, { direction: "buy", network, country });
  const sellCheck = checkRampAvailability(ramp, { direction: "sell", network, country });
  const buyOnly = ramp.directions.includes("buy") && !ramp.directions.includes("sell");
  if (!buyCheck.available && !sellCheck.available) {
    return {
      status: "unavailable",
      unavailableReason: buyCheck.reasonKey,
      showCountrySelector,
      canBuy: false,
      canSell: false,
      buyOnly,
    };
  }
  return {
    status: "ready",
    showCountrySelector,
    canBuy: buyCheck.available,
    canSell: sellCheck.available,
    buyOnly,
  };
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port;
  } catch {
    return false;
  }
}

export function shouldShowTestUsdcButton(
  wallet: Pick<WalletSnapshot, "mode" | "status" | "kind" | "address">,
  config:
    | (Pick<ChainConfig, "network" | "tokenAddress"> & { chainId?: string | null })
    | { network?: string | null; tokenAddress?: string | null; chainId?: string | null }
    | null,
  targetTokenAddress?: string | null
): boolean {
  return (
    wallet.mode !== "mock" &&
    wallet.status === "connected" &&
    Boolean(wallet.address) &&
    (wallet.kind === "cartridge" || wallet.kind === "devnet") &&
    canMintTestUsdc(config, targetTokenAddress)
  );
}

function short(address: string): string {
  const hex = address.toLowerCase();
  return `${hex.slice(0, 6)}…${hex.slice(-4)}`;
}

/**
 * Header strip for chain modes: the devnet persona switcher, the passkey sign-in
 * button (Starkzap + Cartridge Controller) or the read-only explanation.
 * Mock mode keeps the existing "Simulated" badge in AppShell instead.
 */
export function WalletBar({ initialCountry }: { initialCountry?: string | null } = {}) {
  const t = useTranslations("wallet");
  const tRamps = useTranslations("ramps");
  const [rampNote, setRampNote] = useState<string | null>(null);
  // Display-only country check for ramp corridor availability; never sent anywhere or trusted for security.
  const [selectedCountry, setSelectedCountry] = useState<string>(initialCountry?.trim().toUpperCase() ?? "");
  const wallet = useWallet();
  const [busy, setBusy] = useState(false);
  const [minting, setMinting] = useState(false);
  const [mintStatus, setMintStatus] = useState<"idle" | "done" | "error">("idle");
  const [showAccountDetails, setShowAccountDetails] = useState(false);

  if (wallet.mode === "mock") return null;

  const message = wallet.messageKey ? t(wallet.messageKey as "notConfigured") : null;
  const chainConfig = getChainConfigOrNull();
  // Never expose fiat ramps to STRK20 private shadow accounts: they have no keys for cash-out
  // and sending a shadow address to a KYC partner would break privacy.
  const ramp = shouldShowRampRail(wallet) ? configuredRampProvider() : null;
  const rampState = ramp
    ? resolveRampRailState(ramp, chainConfig?.network, selectedCountry || undefined)
    : null;
  // A ramp partner that works on this network replaces the testnet faucet button with "Add money".
  const showTestUsdcButton = rampState?.status !== "ready" && shouldShowTestUsdcButton(wallet, chainConfig);

  async function handleRamp(direction: RampDirection) {
    if (!ramp || !wallet.address || !shouldShowRampRail(wallet) || minting) return;
    setRampNote(null);
    const handoff = ramp.handoff({
      direction,
      walletAddress: wallet.address,
      network: chainConfig?.network,
      country: selectedCountry || undefined,
    });
    if (handoff.kind === "url") {
      if (!isSafeHttpsUrl(handoff.url)) {
        setRampNote(tRamps("directionNotSupported"));
        return;
      }
      // The partner's own page; noopener so it cannot reach back into this app.
      window.open(handoff.url, "_blank", "noopener,noreferrer");
    } else if (handoff.kind === "testFaucet") {
      // Only where the test token can be minted (testnet MockUSDC), like the faucet button.
      if (!shouldShowTestUsdcButton(wallet, chainConfig)) {
        setRampNote(tRamps("directionNotSupported"));
        return;
      }
      await mintTestUsdc();
    } else {
      setRampNote(tRamps(handoff.reasonKey, { partner: ramp.displayName }));
    }
  }

  async function handleMintTestUsdc() {
    if (minting || !showTestUsdcButton) return;
    await mintTestUsdc();
  }

  async function mintTestUsdc() {
    setMinting(true);
    setMintStatus("idle");
    try {
      await getChainCircleService().mintTestUsdc();
      setMintStatus("done");
    } catch {
      setMintStatus("error");
    } finally {
      setMinting(false);
    }
  }

  return (
    <div className="border-t border-slate-200/80 bg-slate-50/90 px-4 py-2 text-xs text-slate-700">
      {wallet.kind === "devnet" ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
              {t("devnetLabel")}
            </span>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200/80">
              {t("gaslessBadge")}
            </span>
          </div>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-600">{t("personaLabel")}</span>
            <select
              aria-label={t("personaLabel")}
              value={wallet.personaIndex ?? 0}
              disabled={busy}
              onChange={async (e) => {
                setBusy(true);
                try {
                  await switchPersona(Number(e.target.value));
                } finally {
                  setBusy(false);
                }
              }}
              className="min-h-[44px] max-w-[70%] rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 shadow-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            >
              {wallet.personas.map((p) => (
                <option key={p.index} value={p.index}>
                  {t("personaOption", { index: p.index, address: short(p.address) })}
                </option>
              ))}
            </select>
          </label>
          <p className="text-[11px] text-slate-500">{t("devnetHint")}</p>
        </div>
      ) : wallet.kind === "private" && wallet.address ? (
        // STRK20 private mode (beta): the address is this circle's shadow account.
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-violet-900">
            <span className="h-2 w-2 shrink-0 rounded-full bg-violet-500" aria-hidden="true" />
            <span className="truncate font-medium">
              {t("privateConnectedAs", { address: short(wallet.address) })}
            </span>
          </span>
          <button
            type="button"
            // Ends private mode through the session hook (no private-mode code in this bundle).
            onClick={() => void disconnectWallet()}
            className="min-h-[44px] shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
          >
            {t("signOut")}
          </button>
        </div>
      ) : wallet.kind === "cartridge" && wallet.address ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-slate-800">
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
              <span className="truncate font-medium">{t("connectedShort")}</span>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-expanded={showAccountDetails}
                onClick={() => setShowAccountDetails((prev) => !prev)}
                className="min-h-[44px] shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
              >
                {t("accountDetailsButton")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAccountDetails(false);
                  void disconnectWallet();
                }}
                className="min-h-[44px] shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
              >
                {t("signOut")}
              </button>
            </div>
          </div>
          {showAccountDetails && (
            <div className="space-y-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700">
              <p className="font-medium text-slate-900">
                <CheckCode address={wallet.address} />
              </p>
              <p className="text-[10px] font-medium text-slate-500">{t("accountFullId")}</p>
              <p dir="ltr" className="break-all font-mono text-[10px] text-slate-600">
                {wallet.address}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy || wallet.status === "connecting"}
              onClick={async () => {
                setBusy(true);
                try {
                  await connectCartridge();
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-800 active:scale-[0.985] disabled:opacity-60"
            >
              {wallet.status === "connecting" ? (
                <IconSpinner className="h-3.5 w-3.5" />
              ) : (
                <IconWallet className="h-3.5 w-3.5" />
              )}
              <span>{wallet.status === "connecting" ? t("signingIn") : t("signInPasskey")}</span>
            </button>
            <span className="rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-medium text-teal-800 ring-1 ring-teal-200/70">
              {t("gaslessBadge")}
            </span>
          </div>
          {wallet.status === "readOnly" && (
            <p role="status" className="text-[11px] text-amber-800">
              <span className="font-semibold">{t("readOnly")}: </span>
              {message}
            </p>
          )}
        </div>
      )}
      {wallet.kind === "devnet" && message && <p className="mt-1 text-[11px] text-amber-800">{message}</p>}
      {ramp && rampState && (
        <div className="mt-2 space-y-1.5 border-t border-slate-200/70 pt-2">
          {rampState.showCountrySelector && (
            <label className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-600">{tRamps("countryLabel")}</span>
              <select
                aria-label={tRamps("countryLabel")}
                value={selectedCountry}
                onChange={(e) => {
                  setRampNote(null);
                  setSelectedCountry(e.target.value);
                }}
                className="min-h-[44px] max-w-[65%] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 shadow-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
              >
                <option value="">{tRamps("countryAny")}</option>
                {TARGET_CORRIDOR_COUNTRIES.map((code) => (
                  <option key={code} value={code}>
                    {tRamps(`country_${code}`)}
                  </option>
                ))}
                <option value="ZZ">{tRamps("countryOther")}</option>
              </select>
            </label>
          )}
          {rampState.status === "ready" ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {rampState.canBuy && (
                  <button
                    type="button"
                    disabled={minting || busy}
                    onClick={() => handleRamp("buy")}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1 text-[11px] font-semibold text-teal-800 transition hover:bg-teal-100 disabled:opacity-60"
                  >
                    {minting ? <IconSpinner className="h-3.5 w-3.5" /> : <IconCoins className="h-3.5 w-3.5" />}
                    <span>{tRamps("addMoney")}</span>
                  </button>
                )}
                {rampState.canSell && (
                  <button
                    type="button"
                    disabled={minting || busy}
                    onClick={() => handleRamp("sell")}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-800 transition hover:bg-slate-100 disabled:opacity-60"
                  >
                    <span>{tRamps("cashOut")}</span>
                  </button>
                )}
                {mintStatus === "done" && (
                  <span role="status" className="text-[11px] font-medium text-emerald-700">{t("gotTestUsdc")}</span>
                )}
                {mintStatus === "error" && (
                  <span role="alert" className="text-[11px] font-medium text-rose-700">{t("testUsdcFailed")}</span>
                )}
              </div>
              {rampState.buyOnly && (
                <p className="text-[11px] text-slate-600">{tRamps("buyOnlyNote", { partner: ramp.displayName })}</p>
              )}
              <p className="text-[11px] text-slate-500">{tRamps("partnerNote", { partner: ramp.displayName })}</p>
            </>
          ) : (
            <p role="status" className="text-[11px] text-amber-800">
              {tRamps(rampState.unavailableReason ?? "directionNotSupported", { partner: ramp.displayName })}
            </p>
          )}
          {rampNote && (
            <p role="status" className="text-[11px] text-amber-800">{rampNote}</p>
          )}
        </div>
      )}
      {showTestUsdcButton && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-200/70 pt-2">
          <button
            type="button"
            disabled={minting || busy}
            onClick={handleMintTestUsdc}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 disabled:opacity-60"
          >
            {minting ? <IconSpinner className="h-3.5 w-3.5" /> : <IconCoins className="h-3.5 w-3.5" />}
            <span>{minting ? t("gettingTestUsdc") : t("getTestUsdc")}</span>
          </button>
          {mintStatus === "done" && (
            <span role="status" className="text-[11px] font-medium text-emerald-700">
              {t("gotTestUsdc")}
            </span>
          )}
          {mintStatus === "error" && (
            <span role="alert" className="text-[11px] font-medium text-rose-700">
              {t("testUsdcFailed")}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
