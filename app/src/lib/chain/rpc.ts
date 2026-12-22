import { hash, RpcProvider } from "starknet";
import { assertChainIdAllowed, type SupportedNetwork } from "../contract/network";
import type { Address } from "../types";
import { normalizeFelt } from "./config";

export interface ReadCall {
  contractAddress: Address;
  entrypoint: string;
  calldata?: string[];
  blockHash?: string;
}

export interface ChainEvent {
  fromAddress: Address;
  keys: string[];
  data: string[];
  blockNumber?: number;
  transactionHash?: string;
}

export interface ChainReceipt {
  transactionHash: string;
  /** "SUCCEEDED" | "REVERTED" */
  executionStatus: string;
  /**
   * "ACCEPTED_ON_L2" | "ACCEPTED_ON_L1" once final; "PRE_CONFIRMED" (or another value) while the
   * node only holds a pre-confirmed block. Absent when the node did not say.
   */
  finalityStatus?: string;
  revertReason?: string;
  events: ChainEvent[];
}

export interface ChainBlock {
  number: number;
  hash: string;
  /** UNIX seconds. */
  timestamp: number;
}

/** Page bound for ChainRpc.getEvents: at most EVENT_SCAN_MAX_PAGES × EVENT_SCAN_CHUNK_SIZE events. */
export const EVENT_SCAN_MAX_PAGES = 50;
export const EVENT_SCAN_CHUNK_SIZE = 500;

/**
 * Result of a bounded event scan (audit R7 D-6). `truncated` is true when the scan
 * stopped at EVENT_SCAN_MAX_PAGES while the node still returned a continuation
 * token, i.e. later events exist that were not read. Callers must never treat a
 * truncated scan as complete history.
 */
export interface EventScan {
  events: ChainEvent[];
  truncated: boolean;
}

/**
 * The narrow read surface the app needs. The production implementation wraps a
 * starknet.js RpcProvider; unit tests pass a fake that returns canned felts.
 */
export interface ChainRpc {
  callContract(call: ReadCall): Promise<string[]>;
  getClassHashAt(address: Address): Promise<string>;
  waitForTransaction(transactionHash: string): Promise<ChainReceipt>;
  /**
   * The receipt of an already submitted transaction without waiting, or null when the node
   * does not know the hash (TXN_HASH_NOT_FOUND). Any other failure throws.
   */
  getTransactionReceipt(transactionHash: string): Promise<ChainReceipt | null>;
  /** Timestamp (UNIX seconds) of the latest block: the clock the contract uses. */
  getBlockTimestamp(): Promise<number>;
  getLatestBlockHash?(): Promise<string>;
  /** Number, hash and timestamp of one block, or null when the node does not have it (BLOCK_NOT_FOUND). */
  getBlock?(block: "latest" | number): Promise<ChainBlock | null>;
  getEvents(filter: {
    address: Address;
    keys: string[][];
    fromBlock?: number;
    toBlock?: number;
  }): Promise<EventScan>;
  getChainId(): Promise<string>;
}

/** Starknet JSON-RPC error code CONTRACT_NOT_FOUND (starknet.js `RpcError.isType("CONTRACT_NOT_FOUND")`). */
export const RPC_CONTRACT_NOT_FOUND = 20;

/**
 * True only when the node answered with JSON-RPC error 20 (CONTRACT_NOT_FOUND), i.e. no
 * contract is deployed at the address. starknet.js throws `RpcError` whose `code` getter
 * returns `baseError.code`; withChainGuard passes errors through unchanged. Network
 * failures, timeouts, chain-id mismatches and any other RPC error return false.
 */
export function isContractNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; baseError?: { code?: unknown } };
  return e.code === RPC_CONTRACT_NOT_FOUND || e.baseError?.code === RPC_CONTRACT_NOT_FOUND;
}

/** Starknet JSON-RPC error code TXN_HASH_NOT_FOUND. */
export const RPC_TXN_HASH_NOT_FOUND = 29;

/** True only when the node answered TXN_HASH_NOT_FOUND (29); see isContractNotFoundError. */
export function isTxNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; baseError?: { code?: unknown } };
  return e.code === RPC_TXN_HASH_NOT_FOUND || e.baseError?.code === RPC_TXN_HASH_NOT_FOUND;
}

/** Starknet JSON-RPC error code BLOCK_NOT_FOUND. */
export const RPC_BLOCK_NOT_FOUND = 24;

/** True only when the node answered BLOCK_NOT_FOUND (24); see isContractNotFoundError. */
export function isBlockNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; baseError?: { code?: unknown } };
  return e.code === RPC_BLOCK_NOT_FOUND || e.baseError?.code === RPC_BLOCK_NOT_FOUND;
}

/** Starknet JSON-RPC error codes for a call the contract itself rejected (starknet.js 10.x `RPCSPEC09.errorCodes`). */
export const RPC_ENTRYPOINT_NOT_FOUND = 21;
export const RPC_CONTRACT_ERROR = 40;

/**
 * True only when the node answered a starknet_call with the contract's own verdict:
 * CONTRACT_ERROR (40, the call reverted) or ENTRYPOINT_NOT_FOUND (21, the contract has no
 * such function). Same shape check as isContractNotFoundError (`code` / `baseError.code`).
 * Transport failures, timeouts, HTTP 5xx and every other RPC error return false: they say
 * nothing about the contract (R8 A-4).
 */
export function isContractRejectionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; baseError?: { code?: unknown } };
  const code = e.baseError?.code ?? e.code;
  return code === RPC_CONTRACT_ERROR || code === RPC_ENTRYPOINT_NOT_FOUND;
}

export function selectorOf(name: string): string {
  return normalizeFelt(hash.getSelectorFromName(name));
}

type RawEvent = {
  from_address: string;
  keys: string[];
  data: string[];
  block_number?: number;
  transaction_hash?: string;
};

function toChainEvent(e: RawEvent): ChainEvent {
  return {
    fromAddress: normalizeFelt(e.from_address),
    keys: e.keys,
    data: e.data,
    blockNumber: e.block_number,
    transactionHash: e.transaction_hash,
  };
}

/**
 * A node that omits execution_status has not proved the transaction succeeded.
 */
function toChainReceipt(transactionHash: string, raw: unknown): ChainReceipt {
  const receipt = raw as { value?: Record<string, unknown> } & Record<string, unknown>;
  const value = (receipt.value ?? receipt) as Record<string, unknown>;
  const events = ((value.events as RawEvent[] | undefined) ?? []).map(toChainEvent);
  return {
    transactionHash,
    executionStatus: String(value.execution_status ?? "UNKNOWN"),
    ...(typeof value.finality_status === "string" ? { finalityStatus: value.finality_status } : {}),
    revertReason: typeof value.revert_reason === "string" ? value.revert_reason : undefined,
    events,
  };
}

/** Upper bound on a single Starknet JSON-RPC HTTP request so stalled nodes fail closed. */
export const RPC_REQUEST_TIMEOUT_MS = 15_000;

export function createRpcProvider(rpcUrl: string, scanSignal?: AbortSignal): RpcProvider {
  // batch: 0 merges concurrent reads into one JSON-RPC batch request.
  return new RpcProvider({
    nodeUrl: rpcUrl,
    batch: 0,
    baseFetch(input, init) {
      const signals = [AbortSignal.timeout(RPC_REQUEST_TIMEOUT_MS)];
      if (init?.signal) signals.push(init.signal);
      if (scanSignal) signals.push(scanSignal);
      return fetch(input, { ...init, signal: AbortSignal.any(signals) });
    },
  });
}

export function createChainRpc(provider: RpcProvider): ChainRpc {
  return {
    async callContract(call) {
      return provider.callContract(
        {
          contractAddress: call.contractAddress,
          entrypoint: call.entrypoint,
          calldata: call.calldata ?? [],
        },
        call.blockHash ?? "latest"
      );
    },
    async getClassHashAt(address) {
      return normalizeFelt(await provider.getClassHashAt(address, "latest"));
    },
    async waitForTransaction(transactionHash) {
      const receipt = await provider.waitForTransaction(transactionHash, {
        retryInterval: 500,
      });
      return toChainReceipt(transactionHash, receipt);
    },
    async getTransactionReceipt(transactionHash) {
      try {
        return toChainReceipt(transactionHash, await provider.getTransactionReceipt(transactionHash));
      } catch (err) {
        if (isTxNotFoundError(err)) return null;
        throw err;
      }
    },
    async getLatestBlockHash() {
      const block = await provider.getBlock("latest");
      if (!("block_hash" in block) || !block.block_hash) throw new Error("Latest block has no hash.");
      return block.block_hash;
    },
    async getBlock(id) {
      let block;
      try {
        block = await provider.getBlock(id);
      } catch (err) {
        if (isBlockNotFoundError(err)) return null;
        throw err;
      }
      if (!("block_hash" in block) || !block.block_hash || typeof block.block_number !== "number") {
        throw new Error("The block has no hash or number.");
      }
      return { number: block.block_number, hash: normalizeFelt(block.block_hash), timestamp: Number(block.timestamp) };
    },
    async getBlockTimestamp() {
      const block = await provider.getBlock("latest");
      return Number(block.timestamp);
    },
    async getEvents({ address, keys, fromBlock, toBlock }) {
      const events: ChainEvent[] = [];
      let continuationToken: string | undefined;
      const seenTokens = new Set<string>();
      // Bounded pagination (D-6): stop after EVENT_SCAN_MAX_PAGES and report, never hide,
      // a still-pending continuation token as `truncated`.
      for (let page = 0; page < EVENT_SCAN_MAX_PAGES; page += 1) {
        const res = await provider.getEvents({
          address,
          keys,
          from_block: { block_number: fromBlock ?? 0 },
          to_block: toBlock === undefined ? "latest" : { block_number: toBlock },
          chunk_size: EVENT_SCAN_CHUNK_SIZE,
          continuation_token: continuationToken,
        });
        const nextToken = res.continuation_token || undefined;
        // XR4-2 + cycle guard: a node that hands back any previously seen token (self-loop
        // or multi-page cycle A -> B -> A) would replay pages into callers/stats.
        if (nextToken && (nextToken === continuationToken || seenTokens.has(nextToken))) {
          return { events, truncated: true };
        }
        for (const e of res.events as RawEvent[]) events.push(toChainEvent(e));
        if (continuationToken) seenTokens.add(continuationToken);
        continuationToken = nextToken;
        if (!continuationToken) return { events, truncated: false };
      }
      return { events, truncated: true };
    },
    async getChainId() {
      return normalizeFelt(await provider.getChainId());
    },
  };
}

/**
 * Wraps a ChainRpc so that no read or receipt wait happens before the RPC's
 * starknet_chainId has been checked against the configured network
 * (assertChainIdAllowed: never SN_MAIN; "sepolia" must be SN_SEPOLIA).
 * The check runs once; a failed check is retried on the next call and keeps
 * failing closed while the RPC serves the wrong chain.
 */
export function withChainGuard(rpc: ChainRpc, network: SupportedNetwork): ChainRpc {
  let verified: Promise<string> | null = null;
  const ensure = (): Promise<string> => {
    if (!verified) {
      verified = rpc.getChainId().then((id) => {
        assertChainIdAllowed(network, id);
        return id;
      });
      verified.catch(() => {
        verified = null;
      });
    }
    return verified;
  };
  return {
    async callContract(call) {
      await ensure();
      return rpc.callContract(call);
    },
    async getClassHashAt(address) {
      await ensure();
      return rpc.getClassHashAt(address);
    },
    async waitForTransaction(transactionHash) {
      await ensure();
      return rpc.waitForTransaction(transactionHash);
    },
    async getTransactionReceipt(transactionHash) {
      await ensure();
      return rpc.getTransactionReceipt(transactionHash);
    },
    ...(rpc.getLatestBlockHash ? {
      async getLatestBlockHash() {
        await ensure();
        return rpc.getLatestBlockHash!();
      },
    } : {}),
    ...(rpc.getBlock ? {
      async getBlock(block: "latest" | number) {
        await ensure();
        return rpc.getBlock!(block);
      },
    } : {}),
    async getBlockTimestamp() {
      await ensure();
      return rpc.getBlockTimestamp();
    },
    async getEvents(filter) {
      await ensure();
      return rpc.getEvents(filter);
    },
    getChainId: ensure,
  };
}

/** Production RPC for a validated config: starknet.js provider behind the chain-id guard. */
export function createGuardedChainRpc(config: { rpcUrl: string; network: SupportedNetwork }): ChainRpc {
  return withChainGuard(createChainRpc(createRpcProvider(config.rpcUrl)), config.network);
}
