# Owner-side spending rules (proposal B)

**Status: code + docs ONLY — ready, but UNEXECUTED (30 Nov 2026).**
Submitting these rules changes the owner's account limits, so nothing
here is executed by the ops agent. The owner runs the install step
themselves, on their own machine, when they decide to.

## Why owner-side

The agent cannot set spending rules itself. `MsgUpdateSpendingRules`
is in `REFUSED_VIA_AUTHZ` (`packages/watcher/src/config.ts`): the
chain refuses it inside an authz `MsgExec`, so the agent cannot set
rules on the owner's behalf. The honest shape is an owner-set control
the agent operates under: the owner signs the rules for their own
abstract account, and the agent keeps enforcing limits by revocation
under them. This addresses the category requirement "smart-account
spending rules" without pretending the agent sets them.

## Prerequisite — the owner needs an abstract account first

Verified live 30 Nov 2026:

```
GET /qorechain/abstractaccount/v1/accounts/qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz
→ {"code":5,"message":"account ... not found"}

GET /qorechain/abstractaccount/v1/accounts/qor12gcm3w8dj0cz8xkped9w4qhjgmalrqurcv9rc9
→ {"code":5,"message":"account ... not found"}
```

Neither the deployer nor the agent has an abstract account. The
owner must first submit `MsgCreateAbstractAccount` (SDK
`msg.abstractaccount.createAbstractAccount`). Until then the chain
would refuse `MsgUpdateSpendingRules` — the CLI checks this first
and refuses without attempting a transaction.

## Proposed defaults

One rule, `clawback-default` (`packages/watcher/src/spending-rules.ts`):

| Field | Value | Meaning |
|---|---|---|
| `perTxLimit` | `1000000` (1 QOR) | Max outflow of one denom per authorised execution |
| `dailyLimit` | `5000000` (5 QOR) | Max outflow of one denom per UTC calendar day |
| `allowedDenoms` | `["uqor"]` | Only native QOR may move under this rule |
| `allowedEvmCalls` | `[DecisionLog 0xdd957eBb…]` | The only EVM call a rule-bound key may make is `anchor()` |
| `enabled` | `true` | The rule is live |
| `denomLimits` | `[]` | No per-denom overrides |

`MsgUpdateSpendingRules` REPLACES the account's rules wholesale, so
the message always carries the FULL intended rule set. The owner
edits the values before submitting; these are defaults, not the
agent's choice. The SDK composer runs `validateSpendingRules` first —
an enabled rule that bounds nothing is refused before anything is
signed.

## Install steps (owner)

```bash
cd packages/watcher
npm install

# 1. Dry run — prints the exact message, signs nothing, broadcasts nothing.
npx tsx src/cli.ts spending-rules --print --owner <qor1...>

# 2. After creating the abstract account (see prerequisite above),
#    submit with the owner's own key file:
npx tsx src/cli.ts spending-rules --owner <qor1...> --owner-key <owner key file>

# 3. Verify on chain:
#    GET /qorechain/abstractaccount/v1/accounts/<account>/spending_rules
```

## Verification so far (30 Nov 2026)

- `spending-rules --print` runs clean: the message builds with
  typeUrl `/qorechain.abstractaccount.v1.MsgUpdateSpendingRules`,
  owner + account + the rule above, and the SDK validation passes.
  Nothing was signed or broadcast.
- Unit tests: `packages/watcher/test/spending-rules.test.ts` (4 tests)
  — defaults bound something, the message shape is right, and an
  enabled rule that bounds nothing is refused by the composer.
- Live submission: NOT done, deliberately. It needs the owner to
  (a) have an abstract account (they do not, yet) and (b) decide the
  limits are the ones they want.
