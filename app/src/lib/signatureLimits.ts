/**
 * Longest account signature, in felts, that any server path accepts: metadata writes
 * (handlers.ts), the account-signature check (metadata/verify.ts, also used by the paymaster
 * quota) and the paymaster policy. One constant, so a signature the paymaster accepts is never
 * refused by the quota check or the name claim (2026-12-01 audit, Bulgu 2).
 *
 * A Stark key signs with 2 felts. Multi-signer, session and WebAuthn (passkey) signatures also
 * carry signer data and client-data bytes (one felt per byte), so they can exceed 64.
 */
export const MAX_ACCOUNT_SIGNATURE_FELTS = 128;

/** "0x" plus at most 64 hex digits: one felt as JSON text, quotes and comma included. */
const MAX_FELT_JSON_BYTES = 2 + 64 + 3;

/** Bytes a maximal signature array takes in a JSON body (the two brackets included). */
export const MAX_SIGNATURE_JSON_BYTES = MAX_ACCOUNT_SIGNATURE_FELTS * MAX_FELT_JSON_BYTES + 2;
