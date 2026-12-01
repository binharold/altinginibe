import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { HomeDashboard } from "@/components/HomeDashboard";
import { HomeSkeleton } from "@/components/Skeletons";

export default async function HomePage() {
  const tCommon = await getTranslations("common");

  return (
    <Suspense fallback={<HomeSkeleton label={tCommon("loading")} />}>
      <HomeDashboard />
    </Suspense>
  );
}
