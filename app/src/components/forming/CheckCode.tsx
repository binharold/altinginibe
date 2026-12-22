"use client";

import { useTranslations } from "next-intl";
import { formatCheckCode } from "./formingModel";

/**
 * "Check code: 57D2-DFA1-4045-3DBB". The code is isolated left to right: inside Urdu text its
 * groups would otherwise be shown in another order than on the other person's screen.
 */
export function CheckCode({ address }: { address: string }) {
  const t = useTranslations("forming");
  return t.rich("checkCodeLabel", {
    code: formatCheckCode(address),
    ltr: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
  });
}
