// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title DecisionLog — optional on-chain anchor for Clawback decision hashes.
/// @notice The watcher is the source of truth (JSONL log, SHA-256 hashed).
/// This contract only anchors a decision hash on the Diana EVM (chain 9800)
/// so anyone can check that a logged decision existed at a given time.
/// It holds no funds and grants no permissions.
///
/// @dev Audit note (29 Nov 2026): anchoring is permissionless and
/// first-write-wins, so the hash is NOT bound to the metadata by this
/// contract — a front-runner could anchor a hash first with different
/// metadata. The mitigation recorded here is attribution, not prevention:
/// `anchoredBy[decisionHash]` records who anchored first, and the event
/// carries it, so an auditor MUST check that the anchorer is the known
/// watcher/agent address before trusting an anchor. A hash that was
/// front-run is visible on chain (wrong anchorer + wrong metadata) and the
/// legitimate anchor then reverts. If the watcher address is ever fixed at
/// deploy time, restrict anchor() to it (owner-only anchor) instead.
contract DecisionLog {
    event DecisionAnchored(
        bytes32 indexed decisionHash,
        address indexed owner,
        address indexed grantee,
        string msgTypeUrl,
        uint8 decision,
        address anchoredBy
    );

    mapping(bytes32 => bool) public anchored;

    /// @notice Who first anchored each decision hash (the attribution
    /// record for the front-run case described above).
    mapping(bytes32 => address) public anchoredBy;

    function anchor(
        bytes32 decisionHash,
        address owner,
        address grantee,
        string calldata msgTypeUrl,
        uint8 decision
    ) external {
        require(decision <= 2, "DecisionLog: bad decision");
        require(!anchored[decisionHash], "DecisionLog: already anchored");
        anchored[decisionHash] = true;
        anchoredBy[decisionHash] = msg.sender;
        emit DecisionAnchored(decisionHash, owner, grantee, msgTypeUrl, decision, msg.sender);
    }
}
