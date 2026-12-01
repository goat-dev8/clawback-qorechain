/**
 * Clawback agent identity — the ONE agent account the install flow
 * grants revoke-only authority to.
 *
 * ROTATED 30 Nov 2026 (EVIDENCE.md §13): the account below is the
 * unified (coin-60) agent qor10f54…, re-granted by the deployer
 * (MsgRevoke tx BD109362…, MsgRevokeAllowance tx 8CB63E40…, both
 * code 0, expiry 2026-12-07T06:49:08Z). The 29 Nov verification
 * record that follows describes the PREVIOUS agent qor12gcm3…
 * (legacy coin-118 — it could never anchor through its own scoped
 * EVM window, which is why the rotation happened).
 *
 * Verified live 29 Nov 2026 (live-unblock run, from the chain, not from
 * a config file):
 * - Account `qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9` exists on
 *   qorechain-diana. Native-only account (no EVM twin in use).
 * - Its PQC key is registered and verified: `pqcKeyStatus`
 *   registered=true, algorithmId=1 (ML-DSA-87), possessionProven=true,
 *   public key 2592 bytes; registration tx
 *   711B6BABF18F52D9C2E06E61715FEB481BF619CDEE11B7944D83CF16E896C317,
 *   height 10977934.
 * - It proved the core action on chain WITH THE WATCHER ITSELF (not a
 *   throwaway probe): the watcher detected a dangerous 10-QOR
 *   SendAuthorization to an unknown grantee and revoked it —
 *   MsgExec{MsgRevoke}, tx
 *   8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B,
 *   height 10978102, code 0. The grant is gone (grants list 3 → 2) and
 *   a spend under it afterwards is refused ("authorization not found").
 *   Decision anchored in the revoke tx memo
 *   (`clawback:03fc6f728e1f59fa`) and in DecisionLog
 *   (anchor tx 0x4d5c66f00d87a92bd9ec67f4102088db65431380b845d41664861245dd5a92a0,
 *   block 10978331).
 * - The live-unblock owner (qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp)
 *   grants it GenericAuthorization(MsgRevoke), expiry
 *   2026-12-06T16:05:28Z, and GenericAuthorization(MsgRevokeAllowance),
 *   expiry 2026-12-06T16:05:32Z (read live from
 *   /cosmos/authz/v1beta1/grants/granter/<owner>).
 * - Supersedes qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug (29 Nov 2026):
 *   that agent's key file was never on disk or on Render, so this fresh
 *   identity was created instead of waiting for the lost key. Its old
 *   grants (from qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz, exp
 *   2026-12-06) lapse on their own; nothing in the repo points the
 *   install flow at it anymore.
 *
 * Key custody: the agent's key file lives on the operator machine at
 * `packages/watcher/data/keys/agent.json` (chmod 600, gitignored) and
 * is NEVER in this repo. The watcher connects it and signs its own
 * MsgExec{MsgRevoke} with its hybrid ML-DSA-87 key; the chain verifies
 * the signature on every action. It can only revoke — never spend,
 * never grant, never move tokens.
 *
 * The install flow grants this address exactly one authorization —
 * GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke), 7-day expiry.
 * It NEVER grants MsgRevokeAllowance (feegrant): probe D PASSED
 * 29 Nov 2026 (feegrant grant tx
 * 084B728BD31A86C6E4185F75C4BD3E1A986BBA5252D8AF22FC5D4E5D332B66C8,
 * height 10957482, code 0, set_feegrant; revoke tx
 * A65CFF0AD6F2483370663C98DE1D3F0A54C7E4EE0B1DBFEEDEB3A3202FEADEA6,
 * height 10957486, code 0, revoke_feegrant — both read live from the
 * chain), so the feegrant grant/revoke path itself works from QoreX,
 * and since W-1 (29 Nov 2026 evening) the watcher submits feegrant
 * revokes itself: it revoked a stranger's 10-QOR allowance live
 * (C184A33E… height 10986637, code 0; post-revoke spend refused
 * code 38) — see docs/AGENT.md. (The live-unblock owner ALSO
 * granted MsgRevokeAllowance so the agent holds the authority; the
 * watcher uses it to revoke rule-breaking allowances. That second
 * grant was granted by the owner directly, OUTSIDE the install flow
 * — the install flow itself grants MsgRevoke only. The live agent
 * therefore holds TWO grants; the dashboard install card discloses
 * both, with expiries.)
 */

/** The agent account. Public address — never a key.
 * Rotated 30 Nov 2026 from qor12gcm3… to the unified (coin-60) agent
 * (EVIDENCE.md §13): re-granted by the deployer, both authorities. */
export const AGENT_ADDRESS = 'qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l';

/** Owner used in the live-unblock run that installed this agent (public). */
export const PROBE_OWNER_ADDRESS = 'qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp';

/** The one message type the agent is authorised for. */
export const AGENT_GRANT_MSG = '/cosmos.authz.v1beta1.MsgRevoke';

/** Install expiry, days from the grant (same 7 days as the probe run). */
export const INSTALL_EXPIRY_DAYS = 7;

/** The watcher's own live MsgExec{MsgRevoke} on chain (live-unblock run 1, 29 Nov 2026). */
export const AGENT_PROOF_TX = '8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B';
export const AGENT_PROOF_HEIGHT = 10978102;

/** Live-unblock run 2, same agent, 29 Nov 2026 (docs/EVIDENCE.md §8b):
 * the watcher revoked a second stranger's 10-QOR grant itself. */
export const AGENT_PROOF_TX_2 = 'A153118C9F291B86348E8C2283EE3A99D0DCD076781A2EA9A69FD1F3D66630F5';
export const AGENT_PROOF_HEIGHT_2 = 10982398;

/** Rotation revoke by the NEW agent, 30 Nov 2026 (docs/EVIDENCE.md §13):
 * the first live revoke after the agent rotation — plant, spend-before,
 * revoke, anchor from the agent itself, spend-after refused (code 2). */
export const AGENT_PROOF_TX_ROTATION = '61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907';
export const AGENT_PROOF_HEIGHT_ROTATION = 11014795;

/**
 * Probe D — feegrant grant + revoke from QoreX in the browser, PASSED
 * 29 Nov 2026 morning. Both txs code 0, read live from the chain:
 * grant of a 1-QOR BasicAllowance (set_feegrant event), then revoke
 * (revoke_feegrant event; the allowance query afterwards returns
 * "fee-grant not found"). The path works; since W-1 (29 Nov 2026
 * evening) the watcher submits feegrant revokes itself — proven live
 * by C184A33E… (height 10986637, code 0).
 */
export const PROBE_D_GRANT_TX = '084B728BD31A86C6E4185F75C4BD3E1A986BBA5252D8AF22FC5D4E5D332B66C8';
export const PROBE_D_GRANT_HEIGHT = 10957482;
export const PROBE_D_REVOKE_TX = 'A65CFF0AD6F2483370663C98DE1D3F0A54C7E4EE0B1DBFEEDEB3A3202FEADEA6';
export const PROBE_D_REVOKE_HEIGHT = 10957486;

/**
 * The current agent's live grants from the DEPLOYER owner, read live
 * from /cosmos/authz/v1beta1/grants/granter/qor1h8zf7… 30 Nov 2026
 * (re-granted in the rotation, commit 0834262; both expire
 * 2026-12-07T06:49:08Z — verified live 1 Dec 2026). These constants are
 * the RECORDED fallback: the dashboard re-reads the live grants on
 * every visit and shows the live values when the chain API answers
 * (D4). The old 2026-12-06T16:05:28Z / 2026-12-06T16:05:32Z expiries
 * belonged to the RETIRED agent qor12gcm3… (grants from the
 * live-unblock owner qor1xcex7…); they must never be cited as this
 * agent's proof again.
 */
export const AGENT_GRANT_GRANTER = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';
export const AGENT_GRANT_EXPIRY = '2026-12-07T06:49:08Z';
export const AGENT_ALLOWANCE_GRANT_EXPIRY = '2026-12-07T06:49:08Z';

/**
 * The live lab's stranger: a TEAM-held throwaway address (NOT the
 * probe run's unknown grantee qor1xstz3… — that grant was already
 * revoked in the probe run). Funded and held by the TEAM (throwaway
 * key, operator-held). The lab grants THIS address a risky
 * SendAuthorization so the watcher can revoke it in front of the
 * owner. It is labelled TEAM everywhere it appears — the stranger is
 * played by the team, never presented as a real attacker.
 */
export const LAB_STRANGER_ADDRESS = 'qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l';

/** The lab grant's spend limit: 0.05 QOR — small, real, and revocable. */
export const LAB_GRANT_LIMIT_UQOR = 50_000;
