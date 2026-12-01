"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { MetadataError } from "@/lib/metadata/types";
import { getChainCircleService } from "@/lib/services";

export function VerifyMemberName({
  vault, address, initialName, onVerified,
}: {
  vault: string;
  address: string;
  initialName: string;
  onVerified: () => void;
}) {
  const t = useTranslations("join");
  const id = useId();
  const [name, setName] = useState(initialName);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function verify() {
    if (working || !name.trim()) return;
    setWorking(true);
    setError(null);
    try {
      const result = await getChainCircleService().claimName(vault, name, address);
      if (result.verified) onVerified();
      else setError(t("verifyOwnNameFailed"));
    } catch (err) {
      setError(err instanceof MetadataError && err.code === "NAME_TAKEN"
        ? t("nameTaken")
        : t("verifyOwnNameFailed"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <form
      className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void verify();
      }}
    >
      <label htmlFor={id} className="block text-xs font-semibold text-slate-700">
        {t("verifyOwnNameLabel")}
      </label>
      <input
        id={id}
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={40}
        autoComplete="off"
        dir="auto"
        required
        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={working || !name.trim()}
        className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
      >
        {t("verifyOwnName")}
      </button>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </form>
  );
}
