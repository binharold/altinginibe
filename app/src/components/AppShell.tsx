"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { getWalletConfig } from "@/lib/wallet";
import {
  BrandMark,
  IconBarChart,
  IconCircleNav,
  IconPlusCircle,
  IconShare,
} from "./Icons";
import { LanguageSwitcher } from "./LanguageSwitcher";

// The wallet bar, the transaction toast and the invite tab pull in starknet.js and the wallet
// SDKs. Loaded as separate chunks, they stay out of the minimal /blocked shell, which a blocked
// visitor gets and which never renders them. Other pages still render them on the server.
const WalletBar = dynamic(() => import("./shellWallet").then((m) => m.WalletBar));
const TxStatusToast = dynamic(() => import("./shellWallet").then((m) => m.TxStatusToast));
const NavInvite = dynamic(() => import("./shellWallet").then((m) => m.NavInvite));

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const t = useTranslations("nav");
  const walletConfig = getWalletConfig();

  const [main, setMain] = useState<HTMLElement | null>(null);

  const isMinimalRoute = pathname === "/blocked";

  if (isMinimalRoute) {
    return (
      <div className="safe-x mx-auto flex min-h-screen max-w-md flex-col justify-center pt-[calc(2rem+var(--safe-top))] pb-[calc(2rem+var(--safe-bottom))]">
        {children}
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-[var(--background)]">
      <header className="safe-top sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="safe-x flex items-center justify-between gap-2 py-2.5">
          <Link
            href="/"
            className="group flex min-w-0 items-center gap-2.5 text-[15px] font-bold tracking-tight text-slate-900"
          >
            <span
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-600 to-teal-800 text-white shadow-sm ring-1 ring-teal-900/10 transition-transform group-active:scale-95"
              aria-hidden="true"
            >
              <BrandMark className="h-[18px] w-[18px]" />
            </span>
            <span className="truncate">{t("brand")}</span>
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            {walletConfig.isMockMode && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200/80">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                {t("mockWalletBadge")}
              </span>
            )}
            <LanguageSwitcher />
          </div>
        </div>
        {walletConfig.isMockMode && (
          <div
            role="status"
            className="safe-x border-t border-amber-200/70 bg-amber-50/90 py-1 text-center text-[11px] font-medium text-amber-900"
          >
            {t("simulatedBanner")}
          </div>
        )}
        <div className="pl-[var(--safe-left)] pr-[var(--safe-right)]">
          <WalletBar />
        </div>
      </header>

      <main ref={setMain} className="pb-bottom-nav safe-x flex-1 pt-4">
        {children}
      </main>
      <TxStatusToast />

      <nav
        aria-label={t("brand")}
        className="bottom-nav fixed bottom-0 left-1/2 z-20 w-full max-w-md -translate-x-1/2 border-t border-slate-200/80 bg-white/95 shadow-[0_-4px_20px_-8px_rgba(15,23,42,0.08)] backdrop-blur-md"
      >
        <div className="bottom-nav-row grid grid-flow-col auto-cols-fr px-2">
          <NavLink
            href="/"
            active={pathname === "/"}
            icon={<IconCircleNav className="h-[19px] w-[19px]" />}
          >
            {t("home")}
          </NavLink>
          <NavLink
            href="/create"
            active={pathname === "/create"}
            icon={<IconPlusCircle className="h-[19px] w-[19px]" />}
          >
            {t("create")}
          </NavLink>
          <NavInvite main={main} pathname={pathname}>
            {(href) => (
              <NavLink
                href={href}
                active={pathname.startsWith("/invite")}
                icon={<IconShare className="h-[19px] w-[19px]" />}
              >
                {t("invite")}
              </NavLink>
            )}
          </NavInvite>
          <NavLink
            href="/stats"
            active={pathname === "/stats"}
            icon={<IconBarChart className="h-[19px] w-[19px]" />}
          >
            {t("stats")}
          </NavLink>
        </div>
      </nav>
    </div>
  );
}

function NavLink({
  href,
  active,
  icon,
  children,
}: {
  href: string;
  active: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`group flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
        active ? "text-teal-700" : "text-slate-500 hover:text-slate-800"
      }`}
    >
      <span
        className={`inline-flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
          active ? "bg-teal-50 text-teal-700" : "bg-transparent group-hover:bg-slate-100/80"
        }`}
        aria-hidden="true"
      >
        {icon}
      </span>
      <span className="leading-none">{children}</span>
    </Link>
  );
}
