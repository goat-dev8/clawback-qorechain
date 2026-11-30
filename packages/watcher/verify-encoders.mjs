// Verify qorex-proto.js encoders byte-for-byte against the @qorechain/sdk
// composers + registry. Run from packages/watcher (SDK resolvable there):
//   node verify-encoders.mjs
// Prints MATCH/MISMATCH per message. No network, no secrets.
import { msg, qorechainRegistry } from "@qorechain/sdk";
import { GenericAuthorization } from "cosmjs-types/cosmos/authz/v1beta1/authz";
import { encodeMsgGrant } from "../../../p0-closeout-qorex/qorex-proto.js";

const registry = qorechainRegistry();
const granter = "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz";
const grantee = "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l";
// Fixed expiry: 2026-12-07T07:00:00Z (7 days after the rotation morning).
const expiry = { seconds: 1796626800, nanos: 0 };

for (const msgTypeUrl of [
  "/cosmos.authz.v1beta1.MsgRevoke",
  "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
]) {
  const authValue = GenericAuthorization.encode({ msg: msgTypeUrl }).finish();
  const composed = msg.authz.grant({
    granter,
    grantee,
    grant: {
      authorization: { typeUrl: "/cosmos.authz.v1beta1.GenericAuthorization", value: authValue },
      expiration: expiry,
    },
  });
  const sdkBytes = registry.encodeAsAny(composed).value;
  const myBytes = encodeMsgGrant(granter, grantee, msgTypeUrl, expiry);
  const match = Buffer.from(sdkBytes).equals(Buffer.from(myBytes));
  console.log(msgTypeUrl, match ? "MATCH" : "MISMATCH",
    `sdk=${sdkBytes.length}B mine=${myBytes.length}B`);
  if (!match) {
    console.log("sdk :", Buffer.from(sdkBytes).toString("hex"));
    console.log("mine:", Buffer.from(myBytes).toString("hex"));
    process.exitCode = 1;
  }
}
