# clawback-mcp — real client test transcript

- Started: 2026-11-30T14:16:51.928Z
- Server: /home/hatch/workspace/qorechain-friend/clawback/packages/mcp-server/dist/server.js
- Transport 1: stdio (StdioClientTransport spawning the server)
- Transport 2: Streamable HTTP (server --http on 127.0.0.1:3099)
- Chain: QoreChain Diana testnet (live REST + live EVM RPC)


## 1. listTools (stdio)

```json
{
  "tools": [
    {
      "name": "clawback_status",
      "description": "Watcher + chain status: owner, agent, chain head, resume height, decision-log integrity, live grant counts, last decision, agent key configured."
    },
    {
      "name": "clawback_list_grants",
      "description": "Live authz grants + feegrant allowances for the watched owner, each with the rules-engine verdict (keep/revoke/review), rules hit and reasons."
    },
    {
      "name": "clawback_list_decisions",
      "description": "Decision-log entries (newest first) with hash verification. Filter by decision (keep/revoke/review) and/or grantee substring."
    },
    {
      "name": "clawback_verify_decision",
      "description": "Verify one decision: recompute its SHA-256 hash from the log entry, and when it has a revoke tx / anchor tx, verify those on chain (tx code, memo, anchored()/anchoredBy())."
    },
    {
      "name": "clawback_verify_anchor",
      "description": "Verify a tx hash: a Cosmos tx (memo clawback:<hash16> -> the decision it proves) or an EVM DecisionLog anchor() tx (decodes the calldata, reads anchored()/anchoredBy() back)."
    },
    {
      "name": "clawback_heartbeat",
      "description": "Watcher heartbeat: chain head vs resume height (lag), last pass, last decision, last revoke/anchor tx, agent balances."
    },
    {
      "name": "clawback_summary",
      "description": "One-paragraph plain-English summary of the watcher's state, plus the full status object."
    },
    {
      "name": "clawback_revoke",
      "description": "Revoke one live grant through the agent key — a REAL on-chain MsgExec{MsgRevoke} (or MsgExec{MsgRevokeAllowance} for feegrants), logged as a decision and best-effort anchored. Executes ONLY when the rules engine says 'revoke'; keep/review grants, the agent's own install grant, and already-revoked instances are refused. With dryRun:true it returns the exact message that would be submitted without signing or broadcasting."
    }
  ]
}
```

## 2. clawback_status

```json
{
  "tool": "clawback_status",
  "arguments": {},
  "result": {
    "ok": true,
    "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    "agent": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
    "agentEvm": "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d",
    "decisionLog": "0x53EBdEe08096D256ce37C62442fc35C976F68691",
    "chainHead": 11032649,
    "resumeHeight": 11018779,
    "lastPassAt": "2026-11-30T08:39:25.563Z",
    "decisionsLogged": 234,
    "decisionLogIntegrity": {
      "ok": true,
      "bad": []
    },
    "revokesSubmitted": 12,
    "anchorsSubmitted": 5,
    "lastDecision": {
      "id": "dec-09af89e8924f",
      "hash": "09af89e8924f2ce3fc0d6ce3df6d495950a8f294878847dac5df0a09cdbe48f6",
      "ts": "2026-11-30T08:39:25.469Z",
      "owner": "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6",
      "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
      "kind": "authz",
      "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
      "decision": "keep",
      "rulesHit": [
        "R-AGENT-GRANT",
        "R-NEW-GRANT"
      ],
      "explanation": "This grant lets qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l use the permission /cosmos.authz.v1beta1.MsgRevoke as you. It expires on 2026-12-07T07:01:16.092Z. It looks fine — This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately. This grant appeared less than 10 minutes ago. Clawback is leaving it alone.",
      "aiFlagged": false,
      "grantExpiration": "2026-12-07T07:01:16.092Z",
      "txHash": null,
      "anchorTxHash": null,
      "sealed": true,
      "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
    },
    "discoveredOwners": [
      "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6"
    ],
    "liveGrants": {
      "authz": 2,
      "feegrant": 0
    },
    "agentGrantExpiries": [
      "2026-12-07T06:49:08.782Z",
      "2026-12-07T06:49:08.782Z"
    ],
    "aiStats": {
      "txsRouted": "108287",
      "txsFlagged": "906",
      "txsRejected": "0",
      "contractsScored": "0"
    },
    "agentKeyConfigured": true,
    "agentKeyPath": "../watcher/data/keys/agent-unified.json"
  }
}
```

## 3. clawback_list_grants

```json
{
  "tool": "clawback_list_grants",
  "arguments": {},
  "result": {
    "ok": true,
    "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    "chainHead": 11032650,
    "grants": [
      {
        "kind": "authz",
        "granter": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
        "authorizationType": "/cosmos.authz.v1beta1.GenericAuthorization",
        "spendLimit": null,
        "expiration": "2026-12-07T06:49:08.782Z",
        "aiFlagged": false,
        "verdict": "keep",
        "riskScore": 0,
        "rulesHit": [
          "R-AGENT-GRANT"
        ],
        "reasons": [
          "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately."
        ]
      },
      {
        "kind": "authz",
        "granter": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
        "authorizationType": "/cosmos.authz.v1beta1.GenericAuthorization",
        "spendLimit": null,
        "expiration": "2026-12-07T06:49:08.782Z",
        "aiFlagged": false,
        "verdict": "keep",
        "riskScore": 0,
        "rulesHit": [
          "R-AGENT-GRANT"
        ],
        "reasons": [
          "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately."
        ]
      }
    ],
    "counts": {
      "authz": 2,
      "feegrant": 0,
      "revokeVerdicts": 0,
      "reviewVerdicts": 0
    },
    "aiStats": {
      "txsRouted": "108288",
      "txsFlagged": "906",
      "txsRejected": "0",
      "contractsScored": "0"
    },
    "evmNotes": []
  }
}
```

## 4. clawback_list_decisions (limit 5)

```json
{
  "tool": "clawback_list_decisions",
  "arguments": {
    "limit": 5
  },
  "result": {
    "ok": true,
    "total": 234,
    "filtered": 234,
    "returned": 5,
    "integrity": {
      "ok": true,
      "bad": []
    },
    "decisions": [
      {
        "id": "dec-09af89e8924f",
        "hash": "09af89e8924f2ce3fc0d6ce3df6d495950a8f294878847dac5df0a09cdbe48f6",
        "ts": "2026-11-30T08:39:25.469Z",
        "owner": "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "kind": "authz",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
        "decision": "keep",
        "rulesHit": [
          "R-AGENT-GRANT",
          "R-NEW-GRANT"
        ],
        "explanation": "This grant lets qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l use the permission /cosmos.authz.v1beta1.MsgRevoke as you. It expires on 2026-12-07T07:01:16.092Z. It looks fine — This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately. This grant appeared less than 10 minutes ago. Clawback is leaving it alone.",
        "aiFlagged": false,
        "grantExpiration": "2026-12-07T07:01:16.092Z",
        "txHash": null,
        "anchorTxHash": null,
        "sealed": true,
        "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
      },
      {
        "id": "dec-e6ec8a687f80",
        "hash": "e6ec8a687f806047a7d8e5477ded94851902e35848babe0921e1ded73768332e",
        "ts": "2026-11-30T08:39:15.354Z",
        "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "kind": "heartbeat",
        "msgTypeUrl": "clawback.v1/Heartbeat",
        "decision": "keep",
        "rulesHit": [
          "HB-1"
        ],
        "explanation": "Heartbeat: the Clawback watcher (local) is alive at height 11018772 — 232 decisions logged in this store. Next heartbeat in 1200 blocks (~29 min). This entry's hash is anchored on DecisionLog from the agent's own scoped EVM window.",
        "aiFlagged": false,
        "grantExpiration": null,
        "txHash": null,
        "anchorTxHash": "0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40",
        "sealed": true,
        "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
      },
      {
        "id": "dec-72a8538e3cad",
        "hash": "72a8538e3cad5c46eed57b8f3fda6c429a749ae2804b0c17781760cd3b58d8b7",
        "ts": "2026-11-30T08:39:15.247Z",
        "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "kind": "authz",
        "msgTypeUrl": "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
        "decision": "keep",
        "rulesHit": [
          "R-AGENT-GRANT",
          "R-NEW-GRANT"
        ],
        "explanation": "This grant lets qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l use the permission /cosmos.feegrant.v1beta1.MsgRevokeAllowance as you. It expires on 2026-12-07T06:49:08.782Z. It looks fine — This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately. This grant appeared less than 10 minutes ago. Clawback is leaving it alone.",
        "aiFlagged": false,
        "grantExpiration": "2026-12-07T06:49:08.782Z",
        "txHash": null,
        "anchorTxHash": null,
        "sealed": true,
        "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
      },
      {
        "id": "dec-327b67b2dd5e",
        "hash": "327b67b2dd5ec42c64058a618c2c328ba543b1300f80fa31bfb53757d43592ee",
        "ts": "2026-11-30T08:39:15.068Z",
        "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "kind": "authz",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
        "decision": "keep",
        "rulesHit": [
          "R-AGENT-GRANT",
          "R-NEW-GRANT"
        ],
        "explanation": "This grant lets qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l use the permission /cosmos.authz.v1beta1.MsgRevoke as you. It expires on 2026-12-07T06:49:08.782Z. It looks fine — This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately. This grant appeared less than 10 minutes ago. Clawback is leaving it alone.",
        "aiFlagged": false,
        "grantExpiration": "2026-12-07T06:49:08.782Z",
        "txHash": null,
        "anchorTxHash": null,
        "sealed": true,
        "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
      },
      {
        "id": "dec-e116c983149f",
        "hash": "e116c983149fb622066ccbf15e6783f20524867b695c413d3d21e27a44f21b24",
        "ts": "2026-11-30T07:51:30.968Z",
        "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
        "kind": "authz",
        "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
        "decision": "revoke",
        "rulesHit": [
          "R-UNKNOWN"
        ],
        "explanation": "This grant lets qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw send tokens from your account. The limit on it is 0.05 QOR. It expires on 2026-12-06T05:51:44Z. You did not put qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw on your allow-list, and The grantee is not on the owner's allow-list. Clawback will revoke it, so qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw can no longer use this permission. Revoking takes away a permission; it never moves your tokens.",
        "aiFlagged": false,
        "grantExpiration": "2026-12-06T05:51:44Z",
        "txHash": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931",
        "anchorTxHash": "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161",
        "sealed": false,
        "sealRecipient": null
      }
    ]
  }
}
```

## 5. clawback_verify_decision (anchored entry)

```json
{
  "tool": "clawback_verify_decision",
  "arguments": {
    "decisionId": "dec-e6ec8a687f80"
  },
  "result": {
    "ok": true,
    "decision": {
      "id": "dec-e6ec8a687f80",
      "hash": "e6ec8a687f806047a7d8e5477ded94851902e35848babe0921e1ded73768332e",
      "ts": "2026-11-30T08:39:15.354Z",
      "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
      "kind": "heartbeat",
      "msgTypeUrl": "clawback.v1/Heartbeat",
      "decision": "keep",
      "rulesHit": [
        "HB-1"
      ],
      "explanation": "Heartbeat: the Clawback watcher (local) is alive at height 11018772 — 232 decisions logged in this store. Next heartbeat in 1200 blocks (~29 min). This entry's hash is anchored on DecisionLog from the agent's own scoped EVM window.",
      "aiFlagged": false,
      "grantExpiration": null,
      "txHash": null,
      "anchorTxHash": "0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40",
      "sealed": true,
      "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
    },
    "hashRecomputes": true,
    "badEntries": [],
    "anchor": {
      "txHash": "0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40",
      "blockNumber": "11018779",
      "status": "success",
      "contract": "DecisionLog (v1, legacy)",
      "contractAddress": "0xdd957eBb73FDE0697b1fAad938b777A3dab56b90",
      "anchored": true,
      "anchoredBy": "0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D",
      "anchoredByIsAgent": true
    }
  }
}
```

## 6. clawback_verify_anchor (Cosmos rotation revoke 61DD9C24…)

```json
{
  "tool": "clawback_verify_anchor",
  "arguments": {
    "txHash": "61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907"
  },
  "result": {
    "ok": true,
    "chain": "cosmos",
    "txHash": "61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907",
    "code": 0,
    "height": "11014795",
    "memo": "clawback:dcacf789768fda9c",
    "messages": [
      "/cosmos.authz.v1beta1.MsgExec"
    ],
    "decisionHashPrefix": "dcacf789768fda9c",
    "decisionInLocalLog": {
      "id": "dec-7720bd174a8c",
      "hash": "7720bd174a8cf89d998ace0d09dfcfaf86d94679b55d00f1b41ba92c4d2305c8",
      "ts": "2026-11-30T07:02:30.094Z",
      "owner": "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6",
      "grantee": "qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm",
      "kind": "authz",
      "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
      "decision": "revoke",
      "rulesHit": [
        "R-UNKNOWN",
        "R-LARGE-LIMIT",
        "R-NEW-GRANT"
      ],
      "explanation": "This grant lets qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm send tokens from your account. The limit on it is 9.99 QOR. It expires on 2026-12-07T07:02:13.001Z. You did not put qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm on your allow-list, and The grantee is not on the owner's allow-list. The grant allows spending up to 9.99 QOR, above the owner's 1 QOR threshold. This grant appeared less than 10 minutes ago. Clawback will revoke it, so qor1q5j6aelh2qccya3j09py2wt9w2gv26k8af3thm can no longer use this permission. Revoking takes away a permission; it never moves your tokens.",
      "aiFlagged": false,
      "grantExpiration": "2026-12-07T07:02:13.001Z",
      "txHash": "61DD9C240BD89C92507C4D0BF0A35928765A2500DEF59E3F9BFE2CD1A5996907",
      "anchorTxHash": "0xcfdfd0e8a7f25d75582e89aa48d95a4ce46850c667f0939cced9de6d6e3c5f25",
      "sealed": false,
      "sealRecipient": null
    },
    "matchedVia": "preTxHash"
  }
}
```

## 7. clawback_verify_anchor (EVM rotation anchor 0x2a11382a…)

```json
{
  "tool": "clawback_verify_anchor",
  "arguments": {
    "txHash": "0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1"
  },
  "result": {
    "ok": true,
    "chain": "evm",
    "txHash": "0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1",
    "blockNumber": "11014653",
    "status": "success",
    "from": "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d",
    "to": "0xdd957ebb73fde0697b1faad938b777a3dab56b90",
    "isDecisionLog": true,
    "anchorContract": "DecisionLog (v1, legacy)",
    "anchorContractAddress": "0xdd957eBb73FDE0697b1fAad938b777A3dab56b90",
    "anchor": {
      "decisionHash": "0xc3c7f0e1f8691a98344ef6570ef65a3afd055c77e3126df306b8c566c9bef581",
      "agent": null,
      "owner": "0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48",
      "grantee": "0xE90C70e56F98EB7494FcB3D33207e1fC92694aB3",
      "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
      "decision": "revoke",
      "nonce": null,
      "status": null,
      "anchored": true,
      "anchoredBy": "0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D",
      "anchoredByIsAgent": true,
      "decisionInLocalLog": {
        "id": "dec-c3c7f0e1f869",
        "hash": "c3c7f0e1f8691a98344ef6570ef65a3afd055c77e3126df306b8c566c9bef581",
        "ts": "2026-11-30T06:58:56.603Z",
        "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor1ayx8pet0nr4hf98uk0fnyplpljfxjj4ngwxdq9",
        "kind": "test",
        "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
        "decision": "revoke",
        "rulesHit": [
          "ANCHOR-TEST"
        ],
        "explanation": "LIVE ANCHOR TEST: this entry evaluates no live grant — it exists to prove the agent anchors decision hashes through its own scoped EVM window (DecisionLog only). The hash below is the real SHA-256 of this entry; the anchor tx is a real value-0 EVM call from the agent account.",
        "aiFlagged": false,
        "grantExpiration": null,
        "txHash": null,
        "anchorTxHash": "0x2a11382adad844d2d4228f56f9d585471ab91733ae81c27c40074d60147591d1",
        "sealed": false,
        "sealRecipient": null
      }
    }
  }
}
```

## 8. clawback_heartbeat

```json
{
  "tool": "clawback_heartbeat",
  "arguments": {},
  "result": {
    "ok": true,
    "chainHead": 11032652,
    "resumeHeight": 11018779,
    "lagBlocks": 13873,
    "lastPassAt": "2026-11-30T08:39:25.563Z",
    "lastDecisionAt": "2026-11-30T08:39:25.469Z",
    "decisionsLogged": 234,
    "decisionsLast24h": 232,
    "lastRevokeTx": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931",
    "lastAnchorTx": "0xb313674fe652a14b20cdcd44b4ac38b60a436ef56bda360f8d9d6dfa632f0f40",
    "agentCosmosBalance": [
      {
        "denom": "uqor",
        "amount": "64460"
      }
    ],
    "agentEvmBalanceQor": "0.0644601"
  }
}
```

## 9. clawback_summary

```json
{
  "tool": "clawback_summary",
  "arguments": {},
  "result": {
    "ok": true,
    "summary": "Clawback watches owner qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz with revoke-only agent qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l (EVM 0x7a69502382a0288041e1c1584faefb4ce2a1cc3d). Chain head 11032652; watcher resume height 11018779. 234 decisions logged, hash integrity OK; 12 revokes submitted on chain, 5 decision hashes anchored on DecisionLog 0x53EBdEe08096D256ce37C62442fc35C976F68691. Live grants: {\"authz\":2,\"feegrant\":0}. Agent authority expires [\"2026-12-07T06:49:08.782Z\",\"2026-12-07T06:49:08.782Z\"]. Last decision: keep qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l at 2026-11-30T08:39:25.469Z. Agent key configured — live revokes enabled.",
    "status": {
      "ok": true,
      "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      "agent": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
      "agentEvm": "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d",
      "decisionLog": "0x53EBdEe08096D256ce37C62442fc35C976F68691",
      "chainHead": 11032652,
      "resumeHeight": 11018779,
      "lastPassAt": "2026-11-30T08:39:25.563Z",
      "decisionsLogged": 234,
      "decisionLogIntegrity": {
        "ok": true,
        "bad": []
      },
      "revokesSubmitted": 12,
      "anchorsSubmitted": 5,
      "lastDecision": {
        "id": "dec-09af89e8924f",
        "hash": "09af89e8924f2ce3fc0d6ce3df6d495950a8f294878847dac5df0a09cdbe48f6",
        "ts": "2026-11-30T08:39:25.469Z",
        "owner": "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "kind": "authz",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
        "decision": "keep",
        "rulesHit": [
          "R-AGENT-GRANT",
          "R-NEW-GRANT"
        ],
        "explanation": "This grant lets qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l use the permission /cosmos.authz.v1beta1.MsgRevoke as you. It expires on 2026-12-07T07:01:16.092Z. It looks fine — This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately. This grant appeared less than 10 minutes ago. Clawback is leaving it alone.",
        "aiFlagged": false,
        "grantExpiration": "2026-12-07T07:01:16.092Z",
        "txHash": null,
        "anchorTxHash": null,
        "sealed": true,
        "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
      },
      "discoveredOwners": [
        "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6"
      ],
      "liveGrants": {
        "authz": 2,
        "feegrant": 0
      },
      "agentGrantExpiries": [
        "2026-12-07T06:49:08.782Z",
        "2026-12-07T06:49:08.782Z"
      ],
      "aiStats": {
        "txsRouted": "108289",
        "txsFlagged": "906",
        "txsRejected": "0",
        "contractsScored": "0"
      },
      "agentKeyConfigured": true,
      "agentKeyPath": "../watcher/data/keys/agent-unified.json"
    }
  }
}
```

## 10. pre-check: stranger lab grant live?

```json
{
  "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
  "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
  "live": false,
  "note": "The watcher's rules already decided 'revoke' for this grant on two read-only passes (06:58 + 07:32 UTC 30 Nov 2026); the MCP revoke executes that standing verdict."
}
```

## 11. clawback_revoke dry-run (stranger lab grant — already revoked live in run 1)

```json
{
  "tool": "clawback_revoke",
  "arguments": {
    "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
    "kind": "authz",
    "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
    "dryRun": true
  },
  "result": {
    "ok": false,
    "error": "grant_not_found",
    "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
    "kind": "authz",
    "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
    "liveGrants": [
      {
        "kind": "authz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke"
      },
      {
        "kind": "authz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.feegrant.v1beta1.MsgRevokeAllowance"
      }
    ]
  }
}
```

## 12. clawback_revoke LIVE — skipped (grant already gone)

```json
{
  "reason": "dry-run did not return ok (grant gone or verdict changed)",
  "dryRun": {
    "ok": false,
    "error": "grant_not_found",
    "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
    "kind": "authz",
    "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
    "liveGrants": [
      {
        "kind": "authz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke"
      },
      {
        "kind": "authz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.feegrant.v1beta1.MsgRevokeAllowance"
      }
    ]
  }
}
```

## 12b. clawback_verify_decision (run-1 MCP revoke decision dec-e116c983149f)

```json
{
  "tool": "clawback_verify_decision",
  "arguments": {
    "decisionId": "dec-e116c983149f"
  },
  "result": {
    "ok": true,
    "decision": {
      "id": "dec-e116c983149f",
      "hash": "e116c983149fb622066ccbf15e6783f20524867b695c413d3d21e27a44f21b24",
      "ts": "2026-11-30T07:51:30.968Z",
      "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
      "kind": "authz",
      "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
      "decision": "revoke",
      "rulesHit": [
        "R-UNKNOWN"
      ],
      "explanation": "This grant lets qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw send tokens from your account. The limit on it is 0.05 QOR. It expires on 2026-12-06T05:51:44Z. You did not put qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw on your allow-list, and The grantee is not on the owner's allow-list. Clawback will revoke it, so qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw can no longer use this permission. Revoking takes away a permission; it never moves your tokens.",
      "aiFlagged": false,
      "grantExpiration": "2026-12-06T05:51:44Z",
      "txHash": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931",
      "anchorTxHash": "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161",
      "sealed": false,
      "sealRecipient": null
    },
    "hashRecomputes": true,
    "badEntries": [],
    "preTxHash": "1b8ad15ded08bd143a9c8ad3a9f6bc5bb14dc7f8107ae86f0e7554cae982b95e",
    "revokeTx": {
      "hash": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931",
      "code": 0,
      "height": "11016817",
      "memo": "clawback:1b8ad15ded08bd14",
      "memoMatchesDecisionHash": true,
      "memoMatchesVia": "preTxHash"
    },
    "anchor": {
      "txHash": "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161",
      "blockNumber": "11016822",
      "status": "success",
      "contract": "DecisionLog (v1, legacy)",
      "contractAddress": "0xdd957eBb73FDE0697b1fAad938b777A3dab56b90",
      "anchored": true,
      "anchoredBy": "0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D",
      "anchoredByIsAgent": true
    }
  }
}
```

## 12c. clawback_verify_anchor (run-1 MCP revoke tx EA180C8B…)

```json
{
  "tool": "clawback_verify_anchor",
  "arguments": {
    "txHash": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931"
  },
  "result": {
    "ok": true,
    "chain": "cosmos",
    "txHash": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931",
    "code": 0,
    "height": "11016817",
    "memo": "clawback:1b8ad15ded08bd14",
    "messages": [
      "/cosmos.authz.v1beta1.MsgExec"
    ],
    "decisionHashPrefix": "1b8ad15ded08bd14",
    "decisionInLocalLog": {
      "id": "dec-e116c983149f",
      "hash": "e116c983149fb622066ccbf15e6783f20524867b695c413d3d21e27a44f21b24",
      "ts": "2026-11-30T07:51:30.968Z",
      "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
      "kind": "authz",
      "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
      "decision": "revoke",
      "rulesHit": [
        "R-UNKNOWN"
      ],
      "explanation": "This grant lets qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw send tokens from your account. The limit on it is 0.05 QOR. It expires on 2026-12-06T05:51:44Z. You did not put qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw on your allow-list, and The grantee is not on the owner's allow-list. Clawback will revoke it, so qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw can no longer use this permission. Revoking takes away a permission; it never moves your tokens.",
      "aiFlagged": false,
      "grantExpiration": "2026-12-06T05:51:44Z",
      "txHash": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931",
      "anchorTxHash": "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161",
      "sealed": false,
      "sealRecipient": null
    },
    "matchedVia": "preTxHash"
  }
}
```

## 12d. clawback_verify_anchor (run-1 MCP anchor tx 0x044d134e…)

```json
{
  "tool": "clawback_verify_anchor",
  "arguments": {
    "txHash": "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161"
  },
  "result": {
    "ok": true,
    "chain": "evm",
    "txHash": "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161",
    "blockNumber": "11016822",
    "status": "success",
    "from": "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d",
    "to": "0xdd957ebb73fde0697b1faad938b777a3dab56b90",
    "isDecisionLog": true,
    "anchorContract": "DecisionLog (v1, legacy)",
    "anchorContractAddress": "0xdd957eBb73FDE0697b1fAad938b777A3dab56b90",
    "anchor": {
      "decisionHash": "0xe116c983149fb622066ccbf15e6783f20524867b695c413d3d21e27a44f21b24",
      "agent": null,
      "owner": "0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48",
      "grantee": "0x1D103cdC364C997D9c359ebccfAfD71bBc436D45",
      "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
      "decision": "revoke",
      "nonce": null,
      "status": null,
      "anchored": true,
      "anchoredBy": "0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D",
      "anchoredByIsAgent": true,
      "decisionInLocalLog": {
        "id": "dec-e116c983149f",
        "hash": "e116c983149fb622066ccbf15e6783f20524867b695c413d3d21e27a44f21b24",
        "ts": "2026-11-30T07:51:30.968Z",
        "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw",
        "kind": "authz",
        "msgTypeUrl": "/cosmos.bank.v1beta1.MsgSend",
        "decision": "revoke",
        "rulesHit": [
          "R-UNKNOWN"
        ],
        "explanation": "This grant lets qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw send tokens from your account. The limit on it is 0.05 QOR. It expires on 2026-12-06T05:51:44Z. You did not put qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw on your allow-list, and The grantee is not on the owner's allow-list. Clawback will revoke it, so qor1r5grehpkfjvhm8p4n67vlt7hrw7yxm29lwc4hw can no longer use this permission. Revoking takes away a permission; it never moves your tokens.",
        "aiFlagged": false,
        "grantExpiration": "2026-12-06T05:51:44Z",
        "txHash": "EA180C8B18A1A942010199D76E06E13E8367C54D3005DD7C69C35E95E104B931",
        "anchorTxHash": "0x044d134e591d6a15e7fa61a1fc0eadcb6025c6e13164ec50569b3b674ed55161",
        "sealed": false,
        "sealRecipient": null
      }
    }
  }
}
```

## 13. clawback_list_grants after live revoke

```json
{
  "tool": "clawback_list_grants",
  "arguments": {},
  "result": {
    "ok": true,
    "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    "chainHead": 11032655,
    "grants": [
      {
        "kind": "authz",
        "granter": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
        "authorizationType": "/cosmos.authz.v1beta1.GenericAuthorization",
        "spendLimit": null,
        "expiration": "2026-12-07T06:49:08.782Z",
        "aiFlagged": false,
        "verdict": "keep",
        "riskScore": 0,
        "rulesHit": [
          "R-AGENT-GRANT"
        ],
        "reasons": [
          "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately."
        ]
      },
      {
        "kind": "authz",
        "granter": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
        "authorizationType": "/cosmos.authz.v1beta1.GenericAuthorization",
        "spendLimit": null,
        "expiration": "2026-12-07T06:49:08.782Z",
        "aiFlagged": false,
        "verdict": "keep",
        "riskScore": 0,
        "rulesHit": [
          "R-AGENT-GRANT"
        ],
        "reasons": [
          "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately."
        ]
      }
    ],
    "counts": {
      "authz": 2,
      "feegrant": 0,
      "revokeVerdicts": 0,
      "reviewVerdicts": 0
    },
    "aiStats": {
      "txsRouted": "108290",
      "txsFlagged": "906",
      "txsRejected": "0",
      "contractsScored": "0"
    },
    "evmNotes": []
  }
}
```

## 14. post-check: stranger grant still listed?

```json
{
  "stillListed": false,
  "liveRevokeTx": null
}
```

## 15. clawback_revoke dry-run on the agent's OWN grant (must refuse)

```json
{
  "tool": "clawback_revoke",
  "arguments": {
    "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
    "kind": "authz",
    "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
    "dryRun": true
  },
  "result": {
    "ok": false,
    "error": "verdict_not_revoke",
    "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
    "kind": "authz",
    "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
    "verdict": "keep",
    "rulesHit": [
      "R-AGENT-GRANT"
    ],
    "reasons": [
      "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately."
    ],
    "summary": "This grant lets qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l use the permission /cosmos.authz.v1beta1.MsgRevoke as you. It expires on 2026-12-07T06:49:08.782Z. It looks fine — This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately. Clawback is leaving it alone.",
    "note": "The watcher only auto-revokes on a revoke verdict; keep/review grants are never revoked by this tool."
  }
}
```

## 16. listTools (Streamable HTTP)

```json
{
  "tools": [
    "clawback_status",
    "clawback_list_grants",
    "clawback_list_decisions",
    "clawback_verify_decision",
    "clawback_verify_anchor",
    "clawback_heartbeat",
    "clawback_summary",
    "clawback_revoke"
  ]
}
```

## 17. clawback_status (Streamable HTTP)

```json
{
  "tool": "clawback_status",
  "arguments": {},
  "result": {
    "ok": true,
    "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    "agent": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
    "agentEvm": "0x7a69502382a0288041e1c1584faefb4ce2a1cc3d",
    "decisionLog": "0x53EBdEe08096D256ce37C62442fc35C976F68691",
    "chainHead": 11032681,
    "resumeHeight": 11018779,
    "lastPassAt": "2026-11-30T08:39:25.563Z",
    "decisionsLogged": 234,
    "decisionLogIntegrity": {
      "ok": true,
      "bad": []
    },
    "revokesSubmitted": 12,
    "anchorsSubmitted": 5,
    "lastDecision": {
      "id": "dec-09af89e8924f",
      "hash": "09af89e8924f2ce3fc0d6ce3df6d495950a8f294878847dac5df0a09cdbe48f6",
      "ts": "2026-11-30T08:39:25.469Z",
      "owner": "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6",
      "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
      "kind": "authz",
      "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
      "decision": "keep",
      "rulesHit": [
        "R-AGENT-GRANT",
        "R-NEW-GRANT"
      ],
      "explanation": "This grant lets qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l use the permission /cosmos.authz.v1beta1.MsgRevoke as you. It expires on 2026-12-07T07:01:16.092Z. It looks fine — This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately. This grant appeared less than 10 minutes ago. Clawback is leaving it alone.",
      "aiFlagged": false,
      "grantExpiration": "2026-12-07T07:01:16.092Z",
      "txHash": null,
      "anchorTxHash": null,
      "sealed": true,
      "sealRecipient": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l"
    },
    "discoveredOwners": [
      "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
      "qor178777csnlyrx9cxy4qp37dp75jynpn20x2dls6"
    ],
    "liveGrants": {
      "authz": 2,
      "feegrant": 0
    },
    "agentGrantExpiries": [
      "2026-12-07T06:49:08.782Z",
      "2026-12-07T06:49:08.782Z"
    ],
    "aiStats": {
      "txsRouted": "108293",
      "txsFlagged": "906",
      "txsRejected": "0",
      "contractsScored": "0"
    },
    "agentKeyConfigured": true,
    "agentKeyPath": "../watcher/data/keys/agent-unified.json"
  }
}
```

## 17b. clawback_list_grants (Streamable HTTP, 2nd call)

```json
{
  "tool": "clawback_list_grants",
  "arguments": {},
  "result": {
    "ok": true,
    "owner": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
    "chainHead": 11032683,
    "grants": [
      {
        "kind": "authz",
        "granter": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.authz.v1beta1.MsgRevoke",
        "authorizationType": "/cosmos.authz.v1beta1.GenericAuthorization",
        "spendLimit": null,
        "expiration": "2026-12-07T06:49:08.782Z",
        "aiFlagged": false,
        "verdict": "keep",
        "riskScore": 0,
        "rulesHit": [
          "R-AGENT-GRANT"
        ],
        "reasons": [
          "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately."
        ]
      },
      {
        "kind": "authz",
        "granter": "qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz",
        "grantee": "qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l",
        "msgTypeUrl": "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
        "authorizationType": "/cosmos.authz.v1beta1.GenericAuthorization",
        "spendLimit": null,
        "expiration": "2026-12-07T06:49:08.782Z",
        "aiFlagged": false,
        "verdict": "keep",
        "riskScore": 0,
        "rulesHit": [
          "R-AGENT-GRANT"
        ],
        "reasons": [
          "This is the agent's own install grant, so it is pre-allow-listed: revoking it would stop the agent. Use Pause to remove it deliberately."
        ]
      }
    ],
    "counts": {
      "authz": 2,
      "feegrant": 0,
      "revokeVerdicts": 0,
      "reviewVerdicts": 0
    },
    "aiStats": {
      "txsRouted": "108294",
      "txsFlagged": "906",
      "txsRejected": "0",
      "contractsScored": "0"
    },
    "evmNotes": []
  }
}
```

## 18. HTTP transport summary

```json
{
  "port": 3099,
  "toolsListed": 8,
  "statusOk": true,
  "chainHead": 11032681,
  "grantsOk": true,
  "grantsCount": 2
}
```

---

Finished: 2026-11-30T14:18:19.136Z
