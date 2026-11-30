/**
 * Regression test for the live-unblock failure (29 Nov 2026):
 * `agentRevokeGrant` nested the SDK composer's plain-object value inside
 * MsgExec, which encodes as EMPTY bytes on chain — the chain refused the
 * revoke with "empty address string is not allowed" even though the
 * watcher had correctly decided "revoke". The nested MsgRevoke must be
 * protobuf-encoded bytes. This test captures what the agent would
 * broadcast and decodes the nested message back, so the bug can never
 * silently return.
 */
import { describe, expect, it } from "vitest";
import { MsgRevoke } from "cosmjs-types/cosmos/authz/v1beta1/tx";
import { MsgRevokeAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/tx";
import { agentRevokeFeegrant, agentRevokeGrant, resolveGrantHalves, type AgentConnection } from "../src/signer.js";

const OWNER = "qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp";
const AGENT = "qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9";
const STRANGER = "qor1j8qgkj0zjnrshgy7qt927vqwelseg69rzrqj29";
const MSG_SEND = "/cosmos.bank.v1beta1.MsgSend";

function fakeAgent(): { agent: AgentConnection; seen: Array<Record<string, unknown>> } {
  const seen: Array<Record<string, unknown>> = [];
  const agent = {
    client: {},
    tx: {
      signAndBroadcast: async (msgs: Array<Record<string, unknown>>, fee: unknown, memo: string) => {
        seen.push({ msgs, fee, memo });
        return {
          transactionHash: "FAKEHASH",
          code: 0,
          height: 1,
          gasUsed: "0",
        };
      },
    },
    agentAddress: AGENT,
  } as unknown as AgentConnection;
  return { agent, seen };
}

describe("agentRevokeGrant nested encoding", () => {
  it("nests a protobuf-encoded MsgRevoke (bytes, not a plain object)", async () => {
    const { agent, seen } = fakeAgent();
    await agentRevokeGrant(agent, OWNER, STRANGER, MSG_SEND, "abcdef0123456789deadbeef");
    expect(seen).toHaveLength(1);
    const [exec] = seen[0].msgs as Array<Record<string, unknown>>;
    expect(exec.typeUrl).toBe("/cosmos.authz.v1beta1.MsgExec");
    const execValue = exec.value as { grantee: string; msgs: Array<{ typeUrl: string; value: unknown }> };
    expect(execValue.grantee).toBe(AGENT);
    expect(execValue.msgs).toHaveLength(1);
    const [inner] = execValue.msgs;
    expect(inner.typeUrl).toBe("/cosmos.authz.v1beta1.MsgRevoke");
    // The regression: a plain object here encodes as empty bytes on chain.
    expect(inner.value).toBeInstanceOf(Uint8Array);
    expect((inner.value as Uint8Array).length).toBeGreaterThan(0);
    const decoded = MsgRevoke.decode(inner.value as Uint8Array);
    expect(decoded.granter).toBe(OWNER);
    expect(decoded.grantee).toBe(STRANGER);
    expect(decoded.msgTypeUrl).toBe(MSG_SEND);
    expect(seen[0].memo).toBe("clawback:abcdef0123456789");
  });
});

describe("agentRevokeFeegrant nested encoding (W-1, 29 Nov 2026)", () => {
  it("nests a protobuf-encoded MsgRevokeAllowance (bytes, not a plain object)", async () => {
    const { agent, seen } = fakeAgent();
    await agentRevokeFeegrant(agent, OWNER, STRANGER, "abcdef0123456789deadbeef");
    expect(seen).toHaveLength(1);
    const [exec] = seen[0].msgs as Array<Record<string, unknown>>;
    expect(exec.typeUrl).toBe("/cosmos.authz.v1beta1.MsgExec");
    const execValue = exec.value as { grantee: string; msgs: Array<{ typeUrl: string; value: unknown }> };
    expect(execValue.grantee).toBe(AGENT);
    expect(execValue.msgs).toHaveLength(1);
    const [inner] = execValue.msgs;
    expect(inner.typeUrl).toBe("/cosmos.feegrant.v1beta1.MsgRevokeAllowance");
    // Same regression as MsgRevoke: a plain object here encodes as empty
    // bytes on chain and the chain refuses it.
    expect(inner.value).toBeInstanceOf(Uint8Array);
    expect((inner.value as Uint8Array).length).toBeGreaterThan(0);
    const decoded = MsgRevokeAllowance.decode(inner.value as Uint8Array);
    expect(decoded.granter).toBe(OWNER);
    expect(decoded.grantee).toBe(STRANGER);
    expect(seen[0].memo).toBe("clawback:abcdef0123456789");
  });
});

describe("resolveGrantHalves — grant-agent grants both halves by default", () => {
  it("defaults to both halves (the 8DB574C8… half-grant must not recur)", () => {
    expect(resolveGrantHalves(["node", "cli.ts", "grant-agent"])).toBe("both");
    expect(resolveGrantHalves([])).toBe("both");
  });

  it("honours the single-half flags", () => {
    expect(resolveGrantHalves(["grant-agent", "--revoke-only"])).toBe("revoke-only");
    expect(resolveGrantHalves(["grant-agent", "--allowance-only"])).toBe("allowance-only");
  });
});
