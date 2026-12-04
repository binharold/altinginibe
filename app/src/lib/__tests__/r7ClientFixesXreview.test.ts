import { describe, expect, it } from "vitest";
import { getPaymasterClientKey, SHARED_RATE_LIMIT_KEY } from "../paymasterHandler";
import { clientBucketId } from "../rateLimit";
import { NETLIFY_ENV, netlifyEdgeHeaders } from "./fixtures/netlify";

function bucket(ip: string) {
  // The platform IP our Netlify edge function hands over (the only trusted source).
  const request = new Request("https://example.test/api/paymaster", {
    headers: netlifyEdgeHeaders({ ip }),
  });
  return clientBucketId(getPaymasterClientKey(request, NETLIFY_ENV));
}

describe("client buckets for platform IPs", () => {
  it.each([
    "198.51.100.7",
    "::ffff:198.51.100.7",
    "::FFFF:C633:6407",
    "0:0:0:0:0:ffff:198.51.100.7",
    "0000:0000:0000:0000:0000:FFFF:C633:6407",
  ])("counts %s against the same IPv4 quota", (ip) => {
    expect(bucket(ip)).toBe("198.51.100.7");
  });

  it("keeps distinct mapped IPv4 clients separate, including zero groups", () => {
    expect(bucket("::ffff:0:1")).toBe("0.0.0.1");
    expect(bucket("::ffff:c633:6408")).toBe("198.51.100.8");
  });

  it("keeps native IPv6 with an embedded IPv4 suffix in its IPv6 subnet", () => {
    expect(bucket("2001:db8:abcd::192.0.2.1")).toBe("2001:db8:abcd:0::/64");
  });

  it("rejects a link-scoped interface identifier in a platform header", () => {
    expect(bucket("fe80::1%eth0")).toBe(SHARED_RATE_LIMIT_KEY);
  });
});
