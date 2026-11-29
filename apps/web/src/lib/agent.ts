/**
 * Clawback agent identity — the ONE agent account the install flow
 * grants revoke-only authority to.
 *
 * Verified live 29 Nov 2026 (Part B, from the chain, not from a config
 * file):
 * - Account `qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug` exists on
 *   qorechain-diana (account_number 20747), balance 2,752,950 uqor.
 * - Its PQC key is registered and verified (probe run 29 Nov 00:44 UTC:
 *   agent-pqc-register alreadyRegistered=true, keyVerified=true), so it
 *   can submit hybrid-signed MsgExec{MsgRevoke} itself — no browser,
 *   no QoreX.
 * - It proved the core action on chain: P0.1 MsgExec{MsgRevoke}, tx
 *   59AAD1D21A3EBE977E1B2A04577C18C648F56A3A29BA68A43F2BC2FC26038941,
 *   block 10952700, code 0 (redeploy probe run 29 Nov 2026; fresh
 *   throwaway agent — same mechanism this agent uses).
 * - The probe owner (qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz) still
 *   grants it GenericAuthorization(MsgRevoke), expiry 2026-12-06T09:21:16.476Z
 *   (read live from /cosmos/authz/v1beta1/grants/granter/<owner> —
 *   re-verified live 29 Nov 2026; the agent's MsgRevokeAllowance grant
 *   from the same owner expires 2026-12-06T03:03:36Z).
 *
 * Key custody: the agent's key file is held by the operator and is
 * NEVER in this repo (no data/keys/agent.json exists). The watcher
 * therefore runs READ-ONLY until the operator provisions it:
 * `clawback watch --owner <owner>` with CLAWBACK_AGENT_KEY pointing
 * at the agent key file. Until then the install flow grants authority
 * to this address, but nothing watches yet — the dashboard says so.
 *
 * The install flow grants this address exactly one authorization —
 * GenericAuthorization(/cosmos.authz.v1beta1.MsgRevoke), 7-day expiry.
 * It NEVER grants MsgRevokeAllowance (feegrant): feegrant grant/revoke
 * is UNKNOWN until probe D passes (probes/day1-probe.html) and is
 * suspended — see docs/AGENT.md.
 */

/** The agent account. Public address — never a key. */
export const AGENT_ADDRESS = 'qor1rs0tn0y04uhv559rt6m8dt69a2vp8d9fpqfeug';

/** Owner used in the probe run that installed this agent (public). */
export const PROBE_OWNER_ADDRESS = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';

/** The one message type the agent is authorised for. */
export const AGENT_GRANT_MSG = '/cosmos.authz.v1beta1.MsgRevoke';

/** Install expiry, days from the grant (same 7 days as the probe run). */
export const INSTALL_EXPIRY_DAYS = 7;

/** P0.1: the agent's MsgExec{MsgRevoke} on chain (redeploy probe run, 29 Nov 2026). */
export const AGENT_PROOF_TX = '59AAD1D21A3EBE977E1B2A04577C18C648F56A3A29BA68A43F2BC2FC26038941';
export const AGENT_PROOF_HEIGHT = 10952700;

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
