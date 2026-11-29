// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title DecisionLog — optional on-chain anchor for Clawback decision hashes.
/// @notice The watcher is the source of truth (JSONL log, SHA-256 hashed).
/// This contract only anchors a decision hash on the Diana EVM (chain 9800)
/// so anyone can check that a logged decision existed at a given time.
/// It holds no funds and grants no permissions.
contract DecisionLog {
    event DecisionAnchored(
        bytes32 indexed decisionHash,
        address indexed owner,
        address indexed grantee,
        string msgTypeUrl,
        uint8 decision // 0 = keep, 1 = revoke, 2 = review
    );

    mapping(bytes32 => bool) public anchored;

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
        emit DecisionAnchored(decisionHash, owner, grantee, msgTypeUrl, decision);
    }
}
