import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { HomeDashboard } from "@/components/HomeDashboard";

export default async function HomePage() {
  const tCommon = await getTranslations("common");

  return (
    <Suspense
      fallback={
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
          {tCommon("loading")}
        </div>
      }
    >
      <HomeDashboard />
    </Suspense>
  );
}
