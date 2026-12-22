import type { RpcProvider } from "starknet";
import type { CircleSigner } from "../../src/lib/chain/signer";

/**
 * The account that stands in for the shadow account must start without public money: the suites
 * read its balance as the member's private identity. In the full e2e run scripts/demo-seed.sh has
 * already given test dollars to the same devnet account, so they are moved to `sink` first.
 */
export async function emptyStandIn(
  provider: RpcProvider,
  standIn: CircleSigner,
  contractAddress: string,
  sink: string
): Promise<void> {
  const [low, high] = await provider.callContract(
    { contractAddress, entrypoint: "balance_of", calldata: [standIn.address] },
    "latest"
  );
  if (BigInt(low) === BigInt(0) && BigInt(high) === BigInt(0)) return;
  const { transactionHash } = await standIn.execute([
    { contractAddress, entrypoint: "transfer", calldata: [sink, low, high] },
  ]);
  await provider.waitForTransaction(transactionHash);
}
