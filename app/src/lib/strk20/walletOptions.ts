/**
 * Private mode (beta): how discovered privacy wallets are offered (PR1 review A3).
 * Wallet names are not unique: a malicious extension can register as "Ready" or
 * "Xverse" before the real one. Every wallet object gets its own id for this page, all
 * of them are listed, and same-name wallets are flagged so the UI can warn and show the
 * Wallet API id and version each one reports.
 */
import { displayNameKey } from "../metadata/displayNameKey";
import type { StarknetStandardWallet } from "./discovery";
import { walletApiIdentity } from "./discovery";
import { safeWalletIcon } from "./privateWallet";

export interface PrivateWalletOption {
  /** Stable id for this page load; never derived from the wallet's own name. */
  id: string;
  name: string;
  icon: string | null;
  /** `starknet:walletApi` id and wallet version the extension reports, for telling wallets apart. */
  walletApiId: string | null;
  walletVersion: string | null;
  /** Another discovered wallet uses the same name: show both and warn. */
  duplicateName: boolean;
}

const walletIds = new WeakMap<object, string>();
let nextWalletId = 1;

function walletIdOf(wallet: StarknetStandardWallet): string {
  let id = walletIds.get(wallet);
  if (!id) {
    id = `w${nextWalletId}`;
    nextWalletId += 1;
    walletIds.set(wallet, id);
  }
  return id;
}

const MAX_WALLET_NAME_LENGTH = 80;

function cleanWalletName(raw: string): string {
  const cleaned = raw
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, "")
    .replace(/[\r\n\t\x00-\x1f\x7f-\x9f]+/g, " ")
    .trim()
    .slice(0, MAX_WALLET_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : "Wallet";
}

function nameKey(name: string): string {
  return displayNameKey(cleanWalletName(name));
}

export function walletOptions(wallets: readonly StarknetStandardWallet[]): PrivateWalletOption[] {
  const counts = new Map<string, number>();
  for (const w of wallets) {
    const key = nameKey(w.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return wallets.map((wallet) => {
    const identity = walletApiIdentity(wallet);
    const key = nameKey(wallet.name);
    return {
      id: walletIdOf(wallet),
      name: cleanWalletName(wallet.name),
      icon: safeWalletIcon(wallet.icon),
      walletApiId: identity.id,
      walletVersion: identity.version,
      duplicateName: (counts.get(key) ?? 0) > 1,
    };
  });
}

/** The discovered wallet object behind an option id, or undefined. */
export function findWalletById(
  wallets: readonly StarknetStandardWallet[],
  id: string
): StarknetStandardWallet | undefined {
  return wallets.find((w) => walletIds.get(w) === id);
}
