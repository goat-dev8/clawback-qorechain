/**
 * Clawback agent identity — the ONE agent account the install flow
 * grants revoke-only authority to.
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
 * It NEVER grants MsgRevokeAllowance (feegrant): feegrant grant/revoke
 * is UNKNOWN until probe D passes (probes/day1-probe.html) and is
 * suspended — see docs/AGENT.md. (The live-unblock owner ALSO granted
 * MsgRevokeAllowance so the agent holds the authority for the day the
 * suspension lifts; the watcher still never submits a feegrant revoke.)
 */

/** The agent account. Public address — never a key. */
export const AGENT_ADDRESS = 'qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9';

/** Owner used in the live-unblock run that installed this agent (public). */
export const PROBE_OWNER_ADDRESS = 'qor1xcex7lr7vmcretdvyh588009qmlqer7shdydfp';

/** The one message type the agent is authorised for. */
export const AGENT_GRANT_MSG = '/cosmos.authz.v1beta1.MsgRevoke';

/** Install expiry, days from the grant (same 7 days as the probe run). */
export const INSTALL_EXPIRY_DAYS = 7;

/** The watcher's own live MsgExec{MsgRevoke} on chain (live-unblock run, 29 Nov 2026). */
export const AGENT_PROOF_TX = '8EB60B6545EDD62BB38A5CC99F4EB878F5679247420205F9401DDD1AF83CCE2B';
export const AGENT_PROOF_HEIGHT = 10978102;

/**
 * The live lab's stranger: the probe run's unknown grantee, funded and
 * held by the TEAM (throwaway key, operator-held). The lab grants THIS
 * address a risky SendAuthorization so the watcher can revoke it in
 * front of the owner. It is labelled TEAM everywhere it appears — the
 * stranger is played by the team, never presented as a real attacker.
 */
export const LAB_STRANGER_ADDRESS = 'qor1lwde06upms3923ldzcurtt5ex2xujg6kcpl55l';

/** The lab grant's spend limit: 0.05 QOR — small, real, and revocable. */
export const LAB_GRANT_LIMIT_UQOR = 50_000;
