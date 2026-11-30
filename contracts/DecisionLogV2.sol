// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title DecisionLogV2 — the immune-system log for Clawback.
/// @notice Clawback is not a revoke button. It is an immune system for
///  AI agents: a watcher that detects a dangerous grant, decides
///  (keep / revoke / review), and anchors that decision where anyone can
///  audit it. v2 makes the anchor itself trustworthy:
///
///  1. PQ-VERIFIED ANCHORS. An anchor lands on chain ONLY with a valid
///     ML-DSA-87 signature from the agent's own post-quantum key,
///     verified on chain through the pqcVerify precompile (0x0A01) over
///     the QoreX signArbitrary bytes (PREFIX + canonical decision
///     message). The v1 log was permissionless and first-write-wins, so
///     a front-runner could anchor a hash first with wrong metadata and
///     the real anchor then reverted; the only defence was attribution.
///     v2 closes that hole by construction: without the agent's PQ
///     signature there is no anchor at all, and `anchoredBy` is the
///     SIGNER (the agent), never the relayer that submitted the tx.
///     Anyone may submit the transaction (relayer model, like the
///     Tillmark checkout): a relayer can censor, never forge.
///
///  2. CHALLENGES + REPUTATION. Every anchor lives in a challenge
///     window of 1000 blocks (~25 min). Inside it, anyone can hold the
///     agent to account:
///       - self-contradiction: a challenger presents a LATER agent-signed
///         decision for the SAME grant (owner, grantee, msgTypeUrl) with
///         a DIFFERENT verdict and a HIGHER nonce — the agent's own key
///         proving it flipped its verdict;
///       - owner veto: the grant's owner (the body the immune system
///         protects) attests the decision was wrong.
///     An upheld challenge marks the anchor CHALLENGED and docks the
///     agent's on-chain reputation by 10 (floor 0). A failed challenge
///     just reverts — the challenger pays gas and nothing else. No bond
///     is needed because the evidence is cryptographic: you cannot even
///     open a challenge without a real agent signature or the owner's
///     own address, so griefing cannot touch reputation.
///     An anchor that survives its window unchallenged can be settled by
///     anyone; settling banks +1 reputation (cap 200, start 100). A
///     healthy agent's reputation therefore ACCUMULATES, one point per
///     survived decision — and a wrong one costs ten.
///
///  The contract holds no funds and grants no permissions. It is the
///  audit trail, not the authority: the authority stays in the owner's
///  authz grants, which the agent can only revoke, never spend.
contract DecisionLogV2 {
    // Precompile addresses MUST be lowercase literals (mixed case breaks
    // the byte match / is rejected).
    address internal constant PQC_VERIFY =
        0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS =
        0x0000000000000000000000000000000000000a02;

    uint8 internal constant ALGORITHM_ML_DSA_87 = 1;
    uint256 internal constant ML_DSA_87_PUBLIC_KEY_LENGTH = 2592;
    uint256 internal constant ML_DSA_87_SIGNATURE_LENGTH = 4627;

    /// @notice Prefix QoreX signArbitrary applies to every signed message:
    ///  "qorechain-msg-v1|<chainId>|" for qorechain-diana. The contract
    ///  verifies pqcVerify(pubkey, sig, PREFIX + canonical message) —
    ///  never the raw message (same rule as the Tillmark checkout).
    bytes internal constant SIGN_ARBITRARY_PREFIX =
        "qorechain-msg-v1|qorechain-diana|";

    /// @notice Challenge window: 1000 blocks (~25 min at Diana's pace).
    ///  Long enough for the owner or any watcher to notice a bad revoke,
    ///  short enough that an anchor becomes settled history the same day.
    uint256 public constant CHALLENGE_WINDOW_BLOCKS = 1000;

    /// @notice Reputation: every agent starts at 100, gains +1 per
    ///  anchor settled unchallenged (cap 200), loses 10 per upheld
    ///  challenge (floor 0). Ten good decisions repay one bad one.
    uint256 public constant REPUTATION_START = 100;
    uint256 public constant REPUTATION_MAX = 200;
    uint256 public constant SETTLE_BONUS = 1;
    uint256 public constant CHALLENGE_PENALTY = 10;

    /// @notice Anchor lifecycle: 0 = never anchored, 1 = live inside
    ///  the challenge window, 2 = challenged (upheld), 3 = settled.
    uint8 public constant STATUS_NONE = 0;
    uint8 public constant STATUS_LIVE = 1;
    uint8 public constant STATUS_CHALLENGED = 2;
    uint8 public constant STATUS_SETTLED = 3;

    /// @notice Challenge grounds (ReputationChanged reason codes):
    ///  1 = self-contradiction, 2 = owner veto, 3 = settle bonus.
    uint8 internal constant REASON_CONTRADICTION = 1;
    uint8 internal constant REASON_OWNER_VETO = 2;
    uint8 internal constant REASON_SETTLE = 3;

    error BadDecision();
    error AlreadyAnchored();
    error BadSignatureLength();
    error BadAgentSignature();
    error AgentKeyNotRegistered();
    error AgentKeyNotMlDsa87();
    error AgentKeyBadLength();
    error AgentKeyNoPossessionProof();
    error PqcPrecompileNotActive();
    error WrongAgent();
    error BadNonce();
    error NotAnchored();
    error NotLive();
    error ChallengeWindowClosed();
    error ChallengeWindowOpen();
    error NotContradiction();
    error ContradictionAlreadyUsed();
    error NotOwner();
    error NotAnchorOwner();
    error ZeroAddress();

    /// @notice Emitted on every PQ-verified anchor. `agent` is the
    ///  SIGNER, not msg.sender (the relayer): attribution is
    ///  cryptographic now, not circumstantial.
    event DecisionAnchored(
        bytes32 indexed decisionHash,
        address indexed agent,
        address indexed owner,
        address grantee,
        string msgTypeUrl,
        uint8 decision,
        uint256 nonce,
        uint256 anchoredBlock
    );

    /// @notice Emitted when a challenge is upheld. `reason` 1 =
    ///  self-contradiction (the agent's own later signature), 2 =
    ///  owner veto.
    event DecisionChallenged(
        bytes32 indexed decisionHash,
        address indexed challenger,
        uint8 reason,
        uint256 reputationAfter
    );

    /// @notice Emitted when an unchallenged anchor settles after its
    ///  window closes. Settling banks +1 reputation (cap 200).
    event DecisionSettled(
        bytes32 indexed decisionHash,
        uint256 reputationAfter
    );

    event ReputationChanged(
        address indexed agent,
        uint256 oldScore,
        uint256 newScore,
        uint8 reason
    );

    event AgentRotated(address indexed oldAgent, address indexed newAgent);

    /// @notice The human owner (the deployer). Only the owner rotates
    ///  the agent. The owner never signs decisions — only the agent's
    ///  PQ key does that.
    address public immutable owner;

    /// @notice The agent whose PQ key gates anchors. Rotatable by the
    ///  owner (agents rotate; reputation is per-agent and survives).
    address public agent;

    /// @notice On-chain reputation per agent address.
    mapping(address => uint256) public reputation;

    /// @notice True once an agent has ever been configured (so a
    ///  reputation of 0 after penalties is not mistaken for "unseen").
    mapping(address => bool) public knownAgent;

    /// @notice Next nonce the agent must sign with (replay protection).
    ///  Anchors must land in nonce order; a contradiction must carry a
    ///  HIGHER nonce than the anchor it challenges.
    mapping(address => uint256) public agentNonce;

    /// @notice v1-compatible reads: whether a hash is anchored, and by
    ///  which agent (the signer). Kept so the watcher migration is a
    ///  one-line address change plus the new calldata.
    mapping(bytes32 => bool) public anchored;
    mapping(bytes32 => address) public anchoredBy;

    /// @notice Anchor lifecycle status (STATUS_*).
    mapping(bytes32 => uint8) public anchorStatus;

    /// @notice Contradiction records already spent as challenge
    ///  evidence (one later signature = one penalty, never two).
    mapping(bytes32 => bool) public contradictionUsed;

    struct Anchor {
        address agent;
        address owner;
        address grantee;
        string msgTypeUrl;
        uint8 decision;
        uint256 nonce;
        uint256 anchoredBlock;
    }

    mapping(bytes32 => Anchor) public anchors;

    /// @dev One decision, packed so the signature helpers take a single
    ///  struct argument (avoids stack-too-deep with 8+ parameters).
    struct Decision {
        address agent;
        bytes32 hash;
        address owner;
        address grantee;
        string msgTypeUrl;
        uint8 decision;
        uint256 nonce;
    }

    constructor(address _agent, address _owner) {
        if (_agent == address(0) || _owner == address(0)) {
            revert ZeroAddress();
        }
        agent = _agent;
        owner = _owner;
        reputation[_agent] = REPUTATION_START;
        knownAgent[_agent] = true;
    }

    // ------------------------------------------------------------------
    // Canonical decision message (the bytes the agent signs).
    // ------------------------------------------------------------------

    /// @notice The canonical decision message, byte-exact:
    ///  "clawback:decision-v2|<chainId>|<contract>|<agent>|
    ///   <decisionHash>|<owner>|<grantee>|<msgTypeUrl>|<decision>|<nonce>"
    ///  (addresses + hash lowercase hex, chainId/decision/nonce decimal).
    ///  The contract binds chain + its own address + agent + every
    ///  decision field + nonce, so a signature cannot be replayed on
    ///  another chain, another deployment, another agent, another
    ///  decision, or a second time.
    function decisionMessage(
        address contractAddr,
        address _agent,
        bytes32 decisionHash,
        address _owner,
        address grantee,
        string memory msgTypeUrl,
        uint8 decision,
        uint256 nonce
    ) public view returns (bytes memory) {
        return
            abi.encodePacked(
                "clawback:decision-v2|",
                _toString(block.chainid),
                "|",
                _addressToHex(contractAddr),
                "|",
                _addressToHex(_agent),
                "|",
                _bytes32ToHex(decisionHash),
                "|",
                _addressToHex(_owner),
                "|",
                _addressToHex(grantee),
                "|",
                msgTypeUrl,
                "|",
                _toString(decision),
                "|",
                _toString(nonce)
            );
    }

    /// @notice QoreX signArbitrary signed bytes: PREFIX + canonical.
    function signedMessage(
        address _agent,
        bytes32 decisionHash,
        address _owner,
        address grantee,
        string memory msgTypeUrl,
        uint8 decision,
        uint256 nonce
    ) public view returns (bytes memory) {
        return
            abi.encodePacked(
                SIGN_ARBITRARY_PREFIX,
                decisionMessage(
                    address(this),
                    _agent,
                    decisionHash,
                    _owner,
                    grantee,
                    msgTypeUrl,
                    decision,
                    nonce
                )
            );
    }

    // ------------------------------------------------------------------
    // PQ key + signature checks (same fail-closed pattern as the
    // Tillmark checkout: pqcKeyStatus + pqcVerify precompiles).
    // ------------------------------------------------------------------

    function _readAgentKey(
        address _agent
    ) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(
            abi.encodeWithSignature("pqcKeyStatus(address)", _agent)
        );
        // An inactive precompile returns success with empty data; never
        // decode without a length check (minimum valid 4-tuple is 160).
        if (!ok || ret.length < 160) revert PqcPrecompileNotActive();
        (
            bool registered,
            uint8 algorithmId,
            bytes memory key,
            bool possessionProven
        ) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered) revert AgentKeyNotRegistered();
        if (algorithmId != ALGORITHM_ML_DSA_87) revert AgentKeyNotMlDsa87();
        if (key.length != ML_DSA_87_PUBLIC_KEY_LENGTH)
            revert AgentKeyBadLength();
        if (!possessionProven) revert AgentKeyNoPossessionProof();
        return key;
    }

    function _readAgentKeySoft(
        address _agent
    )
        internal
        view
        returns (bool registered, bool possessionProven, bytes memory pubkey)
    {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(
            abi.encodeWithSignature("pqcKeyStatus(address)", _agent)
        );
        if (!ok || ret.length < 160) return (false, false, bytes(""));
        (
            bool reg,
            uint8 algorithmId,
            bytes memory key,
            bool pop
        ) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (
            !reg ||
            algorithmId != ALGORITHM_ML_DSA_87 ||
            key.length != ML_DSA_87_PUBLIC_KEY_LENGTH
        ) return (false, false, bytes(""));
        return (true, pop, key);
    }

    function _verifySignature(
        bytes memory pubkey,
        bytes memory signature,
        bytes memory message
    ) internal view returns (bool) {
        (bool ok, bytes memory ret) = PQC_VERIFY.staticcall(
            abi.encodeWithSignature(
                "pqcVerify(bytes,bytes,bytes)",
                pubkey,
                signature,
                message
            )
        );
        if (!ok || ret.length < 32) revert PqcPrecompileNotActive();
        return abi.decode(ret, (bool));
    }

    /// @notice Signed bytes for one packed decision (PREFIX + canonical).
    function _signedMessageFor(
        Decision memory d
    ) internal view returns (bytes memory) {
        return
            signedMessage(
                d.agent,
                d.hash,
                d.owner,
                d.grantee,
                d.msgTypeUrl,
                d.decision,
                d.nonce
            );
    }

    /// @notice Verify one decision's PQ signature end to end (length +
    ///  registered ML-DSA-87 PoP-proven key + pqcVerify over the
    ///  prefixed canonical message). Reverts on any failure.
    function _verifyDecisionSignature(
        Decision memory d,
        bytes calldata signature
    ) internal view {
        if (signature.length != ML_DSA_87_SIGNATURE_LENGTH) {
            revert BadSignatureLength();
        }
        bytes memory pubkey = _readAgentKey(d.agent);
        if (!_verifySignature(pubkey, signature, _signedMessageFor(d))) {
            revert BadAgentSignature();
        }
    }

    /// @notice Live signature check, callable with eth_call (no gas):
    ///  would this (agent, decision, signature) triple anchor?
    function verifyAnchor(
        address _agent,
        bytes32 decisionHash,
        address _owner,
        address grantee,
        string calldata msgTypeUrl,
        uint8 decision,
        uint256 nonce,
        bytes calldata signature
    )
        external
        view
        returns (bool, bool, bool)
    {
        // Pack the fields first (while only the parameters are live),
        // then delegate: the inner check only ever holds the struct +
        // the signature, so the stack stays shallow. (Legacy codegen
        // without the optimizer keeps all parameters live otherwise.)
        Decision memory d = Decision({
            agent: _agent,
            hash: decisionHash,
            owner: _owner,
            grantee: grantee,
            msgTypeUrl: msgTypeUrl,
            decision: decision,
            nonce: nonce
        });
        return _verifyAnchorInner(d, signature);
    }

    function _verifyAnchorInner(
        Decision memory d,
        bytes calldata signature
    ) internal view returns (bool, bool, bool) {
        if (
            signature.length != ML_DSA_87_SIGNATURE_LENGTH ||
            d.agent != agent ||
            d.decision > 2 ||
            d.nonce != agentNonce[d.agent] ||
            anchored[d.hash]
        ) return (false, false, false);
        (bool registered, bool possessionProven, bytes memory pubkey) = _readAgentKeySoft(d.agent);
        if (!registered || !possessionProven) return (registered, possessionProven, false);
        bool valid = _verifySignature(pubkey, signature, _signedMessageFor(d));
        return (registered, possessionProven, valid);
    }

    /// @notice Live key read for a dashboard: the agent's registered
    ///  PQ key status, never reverting on agent data.
    function agentKeyStatus(
        address _agent
    )
        external
        view
        returns (
            bool registered,
            uint8 algorithmId,
            bytes memory pubkey,
            bool possessionProven
        )
    {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(
            abi.encodeWithSignature("pqcKeyStatus(address)", _agent)
        );
        if (!ok || ret.length < 160)
            return (false, 0, bytes(""), false);
        return abi.decode(ret, (bool, uint8, bytes, bool));
    }

    /// @notice Last block in which an anchor can still be challenged
    ///  (0 when the hash was never anchored).
    function challengeDeadline(
        bytes32 decisionHash
    ) public view returns (uint256) {
        if (!anchored[decisionHash]) return 0;
        return anchors[decisionHash].anchoredBlock + CHALLENGE_WINDOW_BLOCKS;
    }

    // ------------------------------------------------------------------
    // Anchoring (PQ-gated).
    // ------------------------------------------------------------------

    /// @notice Anchor a decision hash. Only the configured agent's
    ///  ML-DSA-87 signature validates, so only the agent can anchor —
    ///  but ANYONE may submit the transaction (relayer model): the
    ///  submitter pays gas, the agent's signature does the trusting.
    ///  Nonces must be sequential per agent (replay protection).
    function anchor(
        address _agent,
        bytes32 decisionHash,
        address _owner,
        address grantee,
        string calldata msgTypeUrl,
        uint8 decision,
        uint256 nonce,
        bytes calldata signature
    ) external {
        if (_agent != agent) revert WrongAgent();
        if (decision > 2) revert BadDecision();
        if (anchored[decisionHash]) revert AlreadyAnchored();
        if (nonce != agentNonce[_agent]) revert BadNonce();

        Decision memory d = Decision({
            agent: _agent,
            hash: decisionHash,
            owner: _owner,
            grantee: grantee,
            msgTypeUrl: msgTypeUrl,
            decision: decision,
            nonce: nonce
        });
        _verifyDecisionSignature(d, signature);

        anchored[decisionHash] = true;
        anchoredBy[decisionHash] = _agent;
        anchorStatus[decisionHash] = STATUS_LIVE;
        anchors[decisionHash] = Anchor({
            agent: _agent,
            owner: _owner,
            grantee: grantee,
            msgTypeUrl: msgTypeUrl,
            decision: decision,
            nonce: nonce,
            anchoredBlock: block.number
        });
        agentNonce[_agent] = nonce + 1;
        emit DecisionAnchored(
            decisionHash,
            _agent,
            _owner,
            grantee,
            msgTypeUrl,
            decision,
            nonce,
            block.number
        );
    }

    // ------------------------------------------------------------------
    // Challenges (the immune system's self-accountability).
    // ------------------------------------------------------------------

    function _applyPenalty(address _agent, uint8 reason) internal {
        uint256 oldScore = reputation[_agent];
        uint256 newScore = oldScore >= CHALLENGE_PENALTY
            ? oldScore - CHALLENGE_PENALTY
            : 0;
        reputation[_agent] = newScore;
        emit ReputationChanged(_agent, oldScore, newScore, reason);
    }

    function _requireChallengeable(
        bytes32 decisionHash
    ) internal view returns (Anchor storage a) {
        if (!anchored[decisionHash]) revert NotAnchored();
        a = anchors[decisionHash];
        if (anchorStatus[decisionHash] != STATUS_LIVE) revert NotLive();
        if (block.number > a.anchoredBlock + CHALLENGE_WINDOW_BLOCKS) {
            revert ChallengeWindowClosed();
        }
    }

    /// @notice Challenge an anchor with the agent's own later verdict:
    ///  a valid agent PQ signature over a decision for the SAME grant
    ///  (owner, grantee, msgTypeUrl) with a DIFFERENT decision and a
    ///  HIGHER nonce. The agent's key testifies against its earlier
    ///  anchor — the strongest evidence there is, and fully checkable
    ///  on chain. Upheld: anchor CHALLENGED, reputation −10.
    /// @dev A contradiction record can only be spent once
    ///  (contradictionUsed): one flipped verdict = one penalty.
    function challengeContradiction(
        bytes32 decisionHash,
        bytes32 contraHash,
        address _owner,
        address grantee,
        string calldata msgTypeUrl,
        uint8 contraDecision,
        uint256 contraNonce,
        bytes calldata signature
    ) external {
        Anchor storage a = _requireChallengeable(decisionHash);
        if (contraDecision == a.decision) revert NotContradiction();
        if (contraNonce <= a.nonce) revert NotContradiction();
        if (contraHash == decisionHash) revert NotContradiction();
        if (contradictionUsed[contraHash]) {
            revert ContradictionAlreadyUsed();
        }
        if (_owner != a.owner) revert NotContradiction();
        if (grantee != a.grantee) revert NotContradiction();
        if (
            keccak256(bytes(msgTypeUrl)) != keccak256(bytes(a.msgTypeUrl))
        ) revert NotContradiction();

        Decision memory d = Decision({
            agent: a.agent,
            hash: contraHash,
            owner: _owner,
            grantee: grantee,
            msgTypeUrl: msgTypeUrl,
            decision: contraDecision,
            nonce: contraNonce
        });
        _verifyDecisionSignature(d, signature);

        contradictionUsed[contraHash] = true;
        anchorStatus[decisionHash] = STATUS_CHALLENGED;
        _applyPenalty(a.agent, REASON_CONTRADICTION);
        emit DecisionChallenged(
            decisionHash,
            msg.sender,
            REASON_CONTRADICTION,
            reputation[a.agent]
        );
    }

    /// @notice Challenge an anchor by the grant's owner: the body the
    ///  immune system protects can overrule it. Only the anchor's owner
    ///  address may call, inside the window. Upheld: anchor CHALLENGED,
    ///  reputation −10.
    function challengeByOwner(bytes32 decisionHash) external {
        Anchor storage a = _requireChallengeable(decisionHash);
        if (msg.sender != a.owner) revert NotAnchorOwner();
        anchorStatus[decisionHash] = STATUS_CHALLENGED;
        _applyPenalty(a.agent, REASON_OWNER_VETO);
        emit DecisionChallenged(
            decisionHash,
            msg.sender,
            REASON_OWNER_VETO,
            reputation[a.agent]
        );
    }

    /// @notice Settle an anchor that survived its challenge window
    ///  unchallenged. Anyone may call (a keeper, the watcher, the
    ///  frontend). Banks +1 reputation (cap 200): survival is the
    ///  agent's track record, written on chain.
    function settle(bytes32 decisionHash) external {
        if (!anchored[decisionHash]) revert NotAnchored();
        Anchor storage a = anchors[decisionHash];
        if (anchorStatus[decisionHash] != STATUS_LIVE) revert NotLive();
        if (block.number <= a.anchoredBlock + CHALLENGE_WINDOW_BLOCKS) {
            revert ChallengeWindowOpen();
        }
        anchorStatus[decisionHash] = STATUS_SETTLED;
        uint256 oldScore = reputation[a.agent];
        uint256 newScore = oldScore + SETTLE_BONUS;
        if (newScore > REPUTATION_MAX) newScore = REPUTATION_MAX;
        reputation[a.agent] = newScore;
        emit ReputationChanged(
            a.agent,
            oldScore,
            newScore,
            REASON_SETTLE
        );
        emit DecisionSettled(decisionHash, newScore);
    }

    // ------------------------------------------------------------------
    // Agent rotation (owner only).
    // ------------------------------------------------------------------

    /// @notice Rotate the agent (agents rotate; reputation is
    ///  per-agent and survives rotation). A never-seen agent starts at
    ///  REPUTATION_START; a returning agent keeps its record.
    function setAgent(address newAgent) external {
        if (msg.sender != owner) revert NotOwner();
        if (newAgent == address(0)) revert ZeroAddress();
        address oldAgent = agent;
        agent = newAgent;
        if (!knownAgent[newAgent]) {
            reputation[newAgent] = REPUTATION_START;
            knownAgent[newAgent] = true;
        }
        emit AgentRotated(oldAgent, newAgent);
    }

    // ------------------------------------------------------------------
    // Formatting helpers (lowercase hex, decimal) — same canonical
    // form as the Tillmark checkout's message builder.
    // ------------------------------------------------------------------

    function _toString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 digits;
        uint256 v = value;
        while (v != 0) {
            digits++;
            v /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + (value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    function _hexChar(uint256 nibble) internal pure returns (bytes1) {
        return bytes1(uint8(nibble < 10 ? nibble + 48 : nibble + 87));
    }

    function _addressToHex(
        address a
    ) internal pure returns (string memory) {
        bytes memory buffer = new bytes(42);
        buffer[0] = 0x30; // 0
        buffer[1] = 0x78; // x
        uint256 value = uint160(a);
        for (uint256 i = 0; i < 40; i++) {
            buffer[41 - i] = _hexChar(value & 0xf);
            value >>= 4;
        }
        return string(buffer);
    }

    function _bytes32ToHex(
        bytes32 h
    ) internal pure returns (string memory) {
        bytes memory buffer = new bytes(66);
        buffer[0] = 0x30;
        buffer[1] = 0x78;
        uint256 hi = uint128(bytes16(h));
        uint256 lo = uint128(bytes16(h << 128));
        for (uint256 i = 0; i < 32; i++) {
            buffer[33 - i] = _hexChar(hi & 0xf);
            hi >>= 4;
        }
        for (uint256 i = 0; i < 32; i++) {
            buffer[65 - i] = _hexChar(lo & 0xf);
            lo >>= 4;
        }
        return string(buffer);
    }
}
