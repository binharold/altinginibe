"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  getPrivateSessionSnapshot,
  getServerPrivateSessionSnapshot,
  initPrivateSession,
  subscribePrivateSession,
  type PrivateSessionSnapshot,
} from "./privateSession";

/** React view of the private-mode (beta) session; starts wallet discovery once. */
export function usePrivateSession(): PrivateSessionSnapshot {
  const snap = useSyncExternalStore(
    subscribePrivateSession,
    getPrivateSessionSnapshot,
    getServerPrivateSessionSnapshot
  );
  useEffect(() => {
    initPrivateSession();
  }, []);
  return snap;
}
