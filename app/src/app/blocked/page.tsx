import { getTranslations } from "next-intl/server";
import { IconShield } from "@/components/Icons";

export default async function BlockedPage() {
  const t = await getTranslations("blocked");
  const tNav = await getTranslations("nav");

  return (
    <section className="surface-card p-6 text-center">
      <div
        className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/80"
        aria-hidden="true"
      >
        <IconShield className="h-6 w-6" />
      </div>
      <h1 className="text-xl font-bold tracking-tight text-slate-900">{t("title")}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{t("body", { brand: tNav("brand") })}</p>
      <p className="mt-4 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">{t("hint")}</p>
    </section>
  );
}
