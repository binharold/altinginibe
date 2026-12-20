#!/usr/bin/env node
/**
 * Test-only local JSON-RPC front for the private-mode browser suite (never for real use).
 *
 * starknet-devnet (chain id SN_SEPOLIA, scripts/verify.sh) runs the real CircleVault and
 * MockUSDC, but it cannot hold the pinned Sepolia STRK20 contracts or a shadow account at
 * its derived address. This front lets the app run its own unchanged checks against them:
 *
 * - Reads of the pinned anonymizer and pool (class hashes, get_privacy_contract, the fixed
 *   get_shadow_accounts probe, get_shadow_account) are answered from the values the test
 *   posts to /__control. The app's pins are not changed.
 * - One devnet account (the stand-in) plays the shadow account: every read is rewritten
 *   stand-in -> shadow address in answers and shadow address -> stand-in in requests, so
 *   the app sees the address it derived. Signed transactions never pass through here.
 * - The vault's order_hash is the hash of proposed_schedule. Since that schedule is shown
 *   with the shadow address, order_hash is answered for the schedule as shown, but only
 *   when devnet's stored hash matches devnet's own schedule (see orderHashAsShown).
 * - Every request is recorded for the privacy assertions (GET /__control/log).
 *
 * Listens on 127.0.0.1 only. Usage: DEVNET_RPC_URL=http://127.0.0.1:PORT/rpc node strk20Proxy.mjs
 * Prints "strk20 proxy listening on 127.0.0.1:<port>".
 */
import http from "node:http";
import { hash } from "starknet";

const DEVNET_RPC_URL = process.env.DEVNET_RPC_URL;
if (!DEVNET_RPC_URL || new URL(DEVNET_RPC_URL).hostname !== "127.0.0.1") {
  console.error("DEVNET_RPC_URL must be a local devnet (http://127.0.0.1:PORT/rpc).");
  process.exit(2);
}

const SELECTOR = Object.fromEntries(
  ["get_privacy_contract", "get_shadow_accounts", "get_shadow_account"].map((n) => [
    BigInt(hash.getSelectorFromName(n)).toString(),
    n,
  ])
);
const ORDER_HASH = BigInt(hash.getSelectorFromName("order_hash"));
const PROPOSED_SCHEDULE = hash.getSelectorFromName("proposed_schedule");
const MAX_BODY = 1_000_000;
const MAX_LOG = 5_000;

/** Set by the test through POST /__control. */
let state = null;
const log = [];

const isFelt = (v) => typeof v === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(v);
const same = (a, b) => {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
};
const hex = (v) => `0x${BigInt(v).toString(16)}`;

/** Replaces every felt string equal to `from` with `to`, anywhere in a JSON value. */
function rewrite(value, from, to) {
  if (isFelt(value)) return same(value, from) ? to : value;
  if (Array.isArray(value)) return value.map((v) => rewrite(v, from, to));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, from, to)]));
  }
  return value;
}

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** Answers for the pinned STRK20 infrastructure, or undefined to forward the request. */
function answerInfra(req) {
  if (!state) return undefined;
  const { infra, shadow } = state;
  const params = req.params ?? {};
  if (req.method === "starknet_getClassHashAt") {
    const address = params.contract_address ?? (Array.isArray(params) ? params[1] : undefined);
    if (same(address, infra.anonymizer)) return rpcResult(req.id, infra.anonymizerClassHash);
    if (same(address, infra.pool)) return rpcResult(req.id, infra.poolClassHash);
    if (shadow && same(address, shadow.address)) {
      return shadow.deployed
        ? rpcResult(req.id, infra.shadowAccountClassHash)
        : rpcError(req.id, 20, "Contract not found");
    }
    return undefined;
  }
  if (req.method === "starknet_call") {
    const call = params.request ?? (Array.isArray(params) ? params[0] : undefined);
    if (!call || !same(call.contract_address, infra.anonymizer)) return undefined;
    const name = SELECTOR[BigInt(call.entry_point_selector).toString()];
    const calldata = call.calldata ?? [];
    if (name === "get_privacy_contract") return rpcResult(req.id, [infra.pool]);
    if (name === "get_shadow_accounts") {
      const probe = state.probe;
      const isProbe =
        calldata.length === probe.calldata.length && calldata.every((v, i) => same(v, probe.calldata[i]));
      return isProbe
        ? rpcResult(req.id, probe.answer)
        : rpcError(req.id, 40, "Test front: only the fixed address-formula probe is answered");
    }
    if (name === "get_shadow_account") {
      const known = shadow && shadow.deployed && calldata.length === 1 && same(calldata[0], shadow.commitment);
      return rpcResult(req.id, [known ? shadow.address : "0x0"]);
    }
    return rpcError(req.id, 21, "Test front: unknown anonymizer entry point");
  }
  return undefined;
}

async function devnet(body) {
  const res = await fetch(DEVNET_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function forward(req) {
  const shadow = state?.shadow;
  const outgoing = shadow ? rewrite(req, shadow.address, shadow.standIn) : req;
  const json = await devnet(outgoing);
  return shadow ? rewrite(json, shadow.standIn, shadow.address) : json;
}

/**
 * The app checks order_hash against the Poseidon hash of proposed_schedule (both read at one
 * block). devnet stored the hash over the schedule with the stand-in, but the app is shown
 * the shadow address, which a real shadow member would have in both. So an order_hash answer
 * is replaced by the hash of the schedule as shown, read at the same block id, and only when
 * devnet's stored hash equals the hash of devnet's own schedule: any real mismatch still
 * reaches the app's check unchanged. Returns undefined to keep the forwarded answer.
 */
async function orderHashAsShown(req, answer) {
  const shadow = state?.shadow;
  if (!shadow || req.method !== "starknet_call") return undefined;
  if (!Array.isArray(answer?.result) || answer.result.length !== 1) return undefined;
  const byPosition = Array.isArray(req.params);
  const call = byPosition ? req.params[0] : req.params?.request;
  if (!call || !same(call.entry_point_selector, ORDER_HASH)) return undefined;
  const scheduleCall = { ...call, entry_point_selector: PROPOSED_SCHEDULE, calldata: [] };
  const scheduleReq = {
    ...req,
    params: byPosition ? [scheduleCall, ...req.params.slice(1)] : { ...req.params, request: scheduleCall },
  };
  const raw = (await devnet(rewrite(scheduleReq, shadow.address, shadow.standIn)))?.result;
  if (!Array.isArray(raw) || !raw.every(isFelt)) return undefined;
  const shown = rewrite(raw, shadow.standIn, shadow.address);
  if (shown.every((v, i) => same(v, raw[i]))) return undefined;
  if (!same(answer.result[0], hash.computePoseidonHashOnElements(raw))) return undefined;
  return rpcResult(req.id, [hash.computePoseidonHashOnElements(shown)]);
}

async function handleOne(req) {
  if (log.length < MAX_LOG) log.push({ method: req.method, params: req.params ?? null });
  const infra = answerInfra(req);
  if (infra) return infra;
  const answer = await forward(req);
  return (await orderHashAsShown(req, answer)) ?? answer;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function send(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json",
    // The app calls the RPC from the browser too (connect-src allows this origin).
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
  });
  response.end(JSON.stringify(body));
}

function validControl(body) {
  const felt = (v) => isFelt(v);
  const { infra, probe, shadow } = body ?? {};
  if (!infra || !["anonymizer", "anonymizerClassHash", "pool", "poolClassHash", "shadowAccountClassHash"].every((k) => felt(infra[k]))) {
    return false;
  }
  if (!probe || !Array.isArray(probe.calldata) || !Array.isArray(probe.answer)) return false;
  if (shadow != null) {
    if (!felt(shadow.address) || !felt(shadow.standIn) || !felt(shadow.commitment)) return false;
    if (typeof shadow.deployed !== "boolean") return false;
  }
  return true;
}

const server = http.createServer(async (request, response) => {
  try {
    if (request.method === "OPTIONS") return send(response, 204, {});
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/__control/log" && request.method === "GET") return send(response, 200, log);
    if (url.pathname === "/__control" && request.method === "POST") {
      const body = JSON.parse(await readBody(request));
      if (!validControl(body)) return send(response, 400, { error: "invalid control body" });
      state = {
        infra: Object.fromEntries(Object.entries(body.infra).map(([k, v]) => [k, hex(v)])),
        probe: body.probe,
        shadow: body.shadow
          ? {
              address: hex(body.shadow.address),
              standIn: hex(body.shadow.standIn),
              commitment: hex(body.shadow.commitment),
              deployed: body.shadow.deployed,
            }
          : null,
      };
      return send(response, 200, { ok: true });
    }
    if (request.method !== "POST" || (url.pathname !== "/rpc" && url.pathname !== "/")) {
      return send(response, 404, { error: "not found" });
    }
    const body = JSON.parse(await readBody(request));
    const answer = Array.isArray(body) ? await Promise.all(body.map(handleOne)) : await handleOne(body);
    return send(response, 200, answer);
  } catch (err) {
    return send(response, 500, rpcError(null, -32603, `Test front error: ${err?.message ?? err}`));
  }
});

server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  console.log(`strk20 proxy listening on 127.0.0.1:${port}`);
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
