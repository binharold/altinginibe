"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  autoConnectWallet,
  getServerWalletSnapshot,
  getWalletSnapshot,
  subscribeWallet,
  type WalletSnapshot,
} from "./session";

/** React view of the wallet session; triggers devnet auto-connect once. */
export function useWallet(): WalletSnapshot {
  const snap = useSyncExternalStore(subscribeWallet, getWalletSnapshot, getServerWalletSnapshot);
  useEffect(() => {
    void autoConnectWallet();
  }, []);
  return snap;
}
