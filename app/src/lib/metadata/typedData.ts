import { hash, type TypedData } from "starknet";
import { hasHiddenFormatCharacters } from "../textSafety";
import { displayNameKey } from "./displayNameKey";

/**
 * SNIP-12 (revision 1) message that binds an off-chain metadata write to one vault,
 * one action and one exact payload. The payload is a starknet_keccak of canonical
 * JSON so the server can recompute it from the request body.
 */
export type CircleAction = "register" | "claim" | "add_code" | "rotate_code";

export const METADATA_DOMAIN_NAME = "SavingsCircle";
export const METADATA_DOMAIN_VERSION = "1";
/** Server rejects signatures issued more than this many seconds before now. */
export const SIGNATURE_MAX_AGE_SECONDS = 600;
/**
 * Server rejects signatures issued more than this many seconds after now (R8 A-3). A small
 * window only absorbs clock drift; a wide one would let a future-dated write block the
 * slot's replay guard for minutes.
 */
export const SIGNATURE_MAX_FUTURE_SKEW_SECONDS = 30;

function canonicalJson(value: Record<string, string>): string {
  const keys = Object.keys(value).sort();
  return JSON.stringify(keys.map((k) => [k, value[k]]));
}

export function payloadFelt(fields: Record<string, string>): string {
  return `0x${hash.starknetKeccak(canonicalJson(fields)).toString(16)}`;
}

export function buildCircleActionTypedData(input: {
  chainId: string;
  action: CircleAction;
  vault: string;
  fields: Record<string, string>;
  issuedAt: number;
}): TypedData {
  return {
    types: {
      StarknetDomain: [
        { name: "name", type: "shortstring" },
        { name: "version", type: "shortstring" },
        { name: "chainId", type: "shortstring" },
        { name: "revision", type: "shortstring" },
      ],
      CircleAction: [
        { name: "action", type: "shortstring" },
        { name: "vault", type: "ContractAddress" },
        { name: "payload", type: "felt" },
        { name: "issued_at", type: "u128" },
      ],
    },
    primaryType: "CircleAction",
    domain: {
      name: METADATA_DOMAIN_NAME,
      version: METADATA_DOMAIN_VERSION,
      chainId: input.chainId,
      revision: "1",
    },
    message: {
      action: input.action,
      vault: input.vault,
      payload: payloadFelt(input.fields),
      issued_at: String(input.issuedAt),
    },
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

const DISPLAY_NAME_MAX = 40;

/**
 * Same hygiene as circle names: no control chars, URLs, addresses or markup, and no direction
 * controls or invisible format characters (Bulgu 4, textSafety.ts).
 */
export function validateDisplayName(raw: string): string {
  // C0, C1 control characters and Unicode line/paragraph separators become a space.
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, " ").trim();
  if (cleaned.length === 0 || cleaned.length > DISPLAY_NAME_MAX) {
    throw new Error(`Display name must be 1-${DISPLAY_NAME_MAX} characters`);
  }
  const visible = displayNameKey(cleaned);
  if (visible.length === 0) {
    throw new Error(`Display name must be 1-${DISPLAY_NAME_MAX} characters`);
  }
  if (hasHiddenFormatCharacters(cleaned)) {
    throw new Error("Display name cannot contain invisible or text-direction characters");
  }
  if (/https?:\/\/|www\./i.test(cleaned) || /https?:\/\/|www\./i.test(visible) || /[<>]/.test(cleaned)) {
    throw new Error("Display name contains forbidden content");
  }
  if (/0x[0-9a-fA-F]{6,}/.test(cleaned) || /0x[0-9a-f]{6,}/.test(visible)) {
    throw new Error("Display name cannot contain addresses");
  }
  return cleaned;
}
