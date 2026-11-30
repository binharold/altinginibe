import { getTranslations } from "next-intl/server";

export default async function BlockedPage() {
  const t = await getTranslations("blocked");
  const tNav = await getTranslations("nav");

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-lg text-amber-800">
        !
      </div>
      <h1 className="text-xl font-semibold text-slate-900">{t("title")}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{t("body", { brand: tNav("brand") })}</p>
      <p className="mt-4 text-xs text-slate-500">{t("hint")}</p>
    </section>
  );
}
