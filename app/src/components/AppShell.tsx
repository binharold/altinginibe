"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { getWalletConfig } from "@/lib/wallet";
import { NavInvite } from "./navInvite";
import { TxStatusToast } from "./TxStatusToast";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { WalletBar } from "./WalletBar";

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
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-slate-50">
      <header className="safe-top sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="safe-x flex items-center justify-between py-3">
          <Link
            href="/"
            className="flex items-center gap-2 text-base font-semibold tracking-tight text-slate-900"
          >
            <span
              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white"
              aria-hidden="true"
            >
              ◎
            </span>
            <span>{t("brand")}</span>
          </Link>
          <div className="flex items-center gap-2">
            {walletConfig.isMockMode && (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                {t("mockWalletBadge")}
              </span>
            )}
            <LanguageSwitcher />
          </div>
        </div>
        {walletConfig.isMockMode && (
          <div
            role="status"
            className="safe-x border-t border-amber-200 bg-amber-50 py-1.5 text-center text-[11px] font-medium text-amber-900"
          >
            {t("simulatedBanner")}
          </div>
        )}
        <div className="pl-[var(--safe-left)] pr-[var(--safe-right)]">
          <WalletBar />
        </div>
      </header>

      <main ref={setMain} className="pb-bottom-nav safe-x flex-1 pt-5">{children}</main>
      <TxStatusToast />

      <nav
        aria-label={t("brand")}
        className="bottom-nav fixed bottom-0 left-1/2 z-20 w-full max-w-md -translate-x-1/2 border-t border-slate-200 bg-white/95 backdrop-blur"
      >
        <div className="bottom-nav-row grid grid-flow-col auto-cols-fr">
          <NavLink href="/" active={pathname === "/"}>{t("home")}</NavLink>
          <NavLink href="/create" active={pathname === "/create"}>{t("create")}</NavLink>
          <NavInvite main={main} pathname={pathname}>
            {href => <NavLink href={href} active={pathname.startsWith("/invite")}>{t("invite")}</NavLink>}
          </NavInvite>
          <NavLink href="/stats" active={pathname === "/stats"}>{t("stats")}</NavLink>
        </div>
      </nav>
    </div>
  );
}

function NavLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={`flex h-full flex-col items-center justify-center text-xs font-semibold transition-colors ${active ? "text-teal-700" : "text-slate-500 hover:text-slate-800"}`}
    >
      <span>{children}</span>
      <span className={`mt-1 h-1 w-6 rounded-full ${active ? "bg-teal-700" : "bg-transparent"}`} />
    </Link>
  );
}
