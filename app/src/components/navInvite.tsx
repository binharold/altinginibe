"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { canShowNavInvite, readInviteCircle, type NavInviteCircle } from "@/lib/navInvite";
import { useWallet } from "@/lib/wallets/useWallet";

const emptySnapshot = () => null;
type RenderLink = (href: string) => React.ReactNode;

/**
 * Both screens own their loaded circle. The home invite action already applies
 * getHomeActions().canInvite. The invite screen's dashboard link identifies the
 * successfully loaded vault even on /invite, which resolves a device-local default.
 */
export function NavInvite({ main, pathname, children }: {
  main: HTMLElement | null;
  pathname: string;
  children: RenderLink;
}) {
  const wallet = useWallet();
  const address = wallet.status === "connected" ? wallet.address : null;
  const home = pathname === "/";
  const invite = pathname === "/invite" || pathname.startsWith("/invite/");
  const selector = home ? 'a[href^="/invite/"]' : 'a[href^="/?circle="]';
  const href = useSyncExternalStore(
    useCallback((notify: () => void) => {
      if (!main || !address || !(home || invite)) return () => {};
      const observer = new MutationObserver(notify);
      observer.observe(main, {
        childList: true, subtree: true, attributes: true, attributeFilter: ["href"],
      });
      return () => observer.disconnect();
    }, [main, address, home, invite]),
    () => address && (home || invite)
      ? main?.querySelector(selector)?.getAttribute("href") ?? null : null,
    emptySnapshot
  );
  const id = invite && href ? new URLSearchParams(href.slice(2)).get("circle") : null;
  if (home && href) return children(href);
  if (!id || !address) return null;
  return <InvitePermission key={JSON.stringify([id, address])} id={id} address={address}>{children}</InvitePermission>;
}

function InvitePermission({ id, address, children }: { id: string; address: string; children: RenderLink }) {
  const [circle, setCircle] = useState<NavInviteCircle | null>(null);
  useEffect(() => {
    let current = true;
    void readInviteCircle(id).then(snapshot => {
      if (current) setCircle(snapshot);
    });
    return () => { current = false; };
  }, [address, id]);
  return canShowNavInvite(address, circle) ? children(`/invite/${encodeURIComponent(id)}`) : null;
}
