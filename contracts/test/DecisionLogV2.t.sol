// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../DecisionLogV2.sol";
import "./mocks/MockPQC.sol";

/// @notice DecisionLogV2 tests. PQ signatures are REAL ML-DSA-87:
///  each test signs the contract's own signedMessage() bytes via the
///  --ffi helper (packages/watcher/test/helpers/pqc.mjs, fresh random
///  keypair per signature) and registers the exact (pk, sig, msg) triple
///  in the etched MockPQC — the same pattern as the Tillmark checkout
///  suite. The mock never accepts an unregistered triple, so a test
///  that passes here proves the contract's verification logic, not the
///  mock's generosity.
contract DecisionLogV2Test is Test {
    using stdStorage for StdStorage;

    DecisionLogV2 public decisionLog;
    MockPQC public mock;

    address public constant PQC_VERIFY =
        0x0000000000000000000000000000000000000a01;
    address public constant PQC_KEY_STATUS =
        0x0000000000000000000000000000000000000a02;

    // The real production agent / owner (key status is mocked, so the
    // addresses are realism, not trust — the trust is the signature).
    address public constant AGENT =
        0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D;
    address public constant OWNER =
        0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48;
    address public constant GRANTEE =
        0x1111111111111111111111111111111111111111;
    address public constant STRANGER =
        0x9999999999999999999999999999999999999999;

    string public constant MSG_TYPE = "/cosmos.authz.v1beta1.MsgRevoke";

    struct Sig {
        bytes pk;
        bytes sig;
    }

    function setUp() public {
        vm.chainId(9800);
        mock = new MockPQC();
        vm.etch(PQC_VERIFY, address(mock).code);
        vm.etch(PQC_KEY_STATUS, address(mock).code);
        decisionLog = new DecisionLogV2(AGENT, OWNER);
    }

    // ---------- FFI signing ----------

    function _sign(bytes memory message) internal returns (Sig memory s) {
        string[] memory args = new string[](4);
        args[0] = "node";
        args[1] = "packages/watcher/test/helpers/pqc.mjs";
        args[2] = "sign";
        args[3] = vm.toString(message);
        bytes memory out = vm.ffi(args);
        string memory json = string(out);
        s.pk = vm.parseBytes(vm.parseJsonString(json, ".pk"));
        s.sig = vm.parseBytes(vm.parseJsonString(json, ".sig"));
    }

    /// @dev Register a fresh key for `who` and allow this one triple.
    function _trust(address who, Sig memory s, bytes memory message) internal {
        MockPQC(PQC_KEY_STATUS).setKeyStatus(who, true, 1, s.pk, true);
        MockPQC(PQC_VERIFY).allow(s.pk, s.sig, message);
    }

    /// @dev Sign + register + allow for an anchor of `hash` at `nonce`.
    function _signedAnchor(
        address who,
        bytes32 hash,
        address _owner,
        address grantee,
        string memory msgType,
        uint8 decision,
        uint256 nonce
    ) internal returns (Sig memory s) {
        bytes memory message = decisionLog.signedMessage(
            who,
            hash,
            _owner,
            grantee,
            msgType,
            decision,
            nonce
        );
        s = _sign(message);
        _trust(who, s, message);
    }

    function _anchor(
        address who,
        bytes32 hash,
        address _owner,
        address grantee,
        string memory msgType,
        uint8 decision,
        uint256 nonce,
        bytes memory sig
    ) internal {
        decisionLog.anchor(who, hash, _owner, grantee, msgType, decision, nonce, sig);
    }

    /// @dev Anchor `hash` (revoke, nonce = current) as the real agent.
    function _anchorGenuine(
        bytes32 hash,
        address _owner,
        address grantee,
        uint8 decision
    ) internal returns (Sig memory s) {
        uint256 nonce = decisionLog.agentNonce(AGENT);
        s = _signedAnchor(
            AGENT,
            hash,
            _owner,
            grantee,
            MSG_TYPE,
            decision,
            nonce
        );
        _anchor(AGENT, hash, _owner, grantee, MSG_TYPE, decision, nonce, s.sig);
    }

    function _anchorGenuine(bytes32 hash) internal returns (Sig memory s) {
        return _anchorGenuine(hash, OWNER, GRANTEE, 1);
    }

    // ---------- formatting helpers ----------

    function _addrHex(address a) internal pure returns (string memory) {
        bytes memory buffer = new bytes(42);
        buffer[0] = 0x30;
        buffer[1] = 0x78;
        uint256 value = uint160(a);
        for (uint256 i = 0; i < 40; i++) {
            uint256 nibble = value & 0xf;
            buffer[41 - i] = bytes1(
                uint8(nibble < 10 ? nibble + 48 : nibble + 87)
            );
            value >>= 4;
        }
        return string(buffer);
    }

    function _hashHex(bytes32 h) internal pure returns (string memory) {
        bytes memory buffer = new bytes(66);
        buffer[0] = 0x30;
        buffer[1] = 0x78;
        uint256 hi = uint128(bytes16(h));
        uint256 lo = uint128(bytes16(h << 128));
        for (uint256 i = 0; i < 32; i++) {
            uint256 nibble = hi & 0xf;
            buffer[33 - i] = bytes1(
                uint8(nibble < 10 ? nibble + 48 : nibble + 87)
            );
            hi >>= 4;
        }
        for (uint256 i = 0; i < 32; i++) {
            uint256 nibble = lo & 0xf;
            buffer[65 - i] = bytes1(
                uint8(nibble < 10 ? nibble + 48 : nibble + 87)
            );
            lo >>= 4;
        }
        return string(buffer);
    }

    // ---------- constructor / reputation start ----------

    function testConstructorSetsAgentOwnerReputation() public view {
        assertEq(decisionLog.agent(), AGENT);
        assertEq(decisionLog.owner(), OWNER);
        assertEq(decisionLog.reputation(AGENT), 100);
        assertTrue(decisionLog.knownAgent(AGENT));
        assertEq(decisionLog.agentNonce(AGENT), 0);
    }

    function testConstructorZeroAgentReverts() public {
        vm.expectRevert(DecisionLogV2.ZeroAddress.selector);
        new DecisionLogV2(address(0), OWNER);
    }

    function testConstructorZeroOwnerReverts() public {
        vm.expectRevert(DecisionLogV2.ZeroAddress.selector);
        new DecisionLogV2(AGENT, address(0));
    }

    // ---------- canonical message format ----------

    function testDecisionMessageExactFormat() public view {
        bytes32 h = keccak256("decision-1");
        string memory expected = string.concat(
            "clawback:decision-v2|9800|",
            _addrHex(address(decisionLog)),
            "|",
            _addrHex(AGENT),
            "|",
            _hashHex(h),
            "|",
            _addrHex(OWNER),
            "|",
            _addrHex(GRANTEE),
            "|/cosmos.authz.v1beta1.MsgRevoke|1|0"
        );
        assertEq(
            string(
                decisionLog.decisionMessage(
                    address(decisionLog),
                    AGENT,
                    h,
                    OWNER,
                    GRANTEE,
                    MSG_TYPE,
                    1,
                    0
                )
            ),
            expected
        );
    }

    /// @notice Cross-check: the JS builder in scripts/v2-sign.mjs
    ///  (and the browser deploy page) must produce byte-identical
    ///  messages. The literal below was generated by that JS builder
    ///  for the placeholder contract — if the Solidity format ever
    ///  drifts, this test fails first, before any live signature.
    function testDecisionMessageMatchesJsBuilder() public view {
        bytes32 h = 0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24; // keccak256("clawback-v2-live-1")
        string memory expected = "clawback:decision-v2|9800|0x1111111111111111111111111111111111111111|0x7a69502382a0288041e1c1584faefb4ce2a1cc3d|0x758bb2b00125f8f6919cc704ebd0320ed53135c2e3585e8b0258b11c55d72f24|0xb9c49f02fbcfad4390a255f5647410e2e38d0d48|0x1111111111111111111111111111111111111111|/cosmos.authz.v1beta1.MsgRevoke|1|0";
        assertEq(
            string(
                decisionLog.decisionMessage(
                    address(0x1111111111111111111111111111111111111111),
                    AGENT,
                    h,
                    OWNER,
                    GRANTEE,
                    MSG_TYPE,
                    1,
                    0
                )
            ),
            expected
        );
    }

    function testFuzzDecisionMessageDiffers(bytes32 h1, bytes32 h2) public view {
        vm.assume(h1 != h2);
        assertTrue(
            keccak256(
                decisionLog.decisionMessage(
                    address(decisionLog),
                    AGENT,
                    h1,
                    OWNER,
                    GRANTEE,
                    MSG_TYPE,
                    1,
                    0
                )
            ) !=
                keccak256(
                    decisionLog.decisionMessage(
                        address(decisionLog),
                        AGENT,
                        h2,
                        OWNER,
                        GRANTEE,
                        MSG_TYPE,
                        1,
                        0
                    )
                )
        );
    }

    // ---------- anchor happy path ----------

    function testAnchorHappyPath() public {
        bytes32 h = keccak256("decision-1");
        // Sign FIRST: the FFI/mock calls between expectEmit and the
        // anchor must not intervene (forge matches the next log after
        // the template emit, and the signing path must be settled).
        uint256 nonce = decisionLog.agentNonce(AGENT);
        Sig memory s = _signedAnchor(
            AGENT,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce
        );
        vm.expectEmit(true, true, true, true);
        emit DecisionLogV2.DecisionAnchored(
            h,
            AGENT,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            block.number
        );
        _anchor(AGENT, h, OWNER, GRANTEE, MSG_TYPE, 1, nonce, s.sig);
        assertTrue(decisionLog.anchored(h));
        assertEq(decisionLog.anchoredBy(h), AGENT);
        assertEq(decisionLog.anchorStatus(h), decisionLog.STATUS_LIVE());
        assertEq(decisionLog.agentNonce(AGENT), 1);
        assertEq(decisionLog.challengeDeadline(h), block.number + 1000);
        (
            address aAgent,
            address aOwner,
            address aGrantee,
            string memory aMsg,
            uint8 aDecision,
            uint256 aNonce,
            uint256 aBlock
        ) = decisionLog.anchors(h);
        assertEq(aAgent, AGENT);
        assertEq(aOwner, OWNER);
        assertEq(aGrantee, GRANTEE);
        assertEq(aMsg, MSG_TYPE);
        assertEq(aDecision, 1);
        assertEq(aNonce, 0);
        assertEq(aBlock, block.number);
    }

    function testAnchorKeepAndReviewDecisions() public {
        _anchorGenuine(keccak256("keep"), OWNER, GRANTEE, 0);
        _anchorGenuine(keccak256("review"), OWNER, GRANTEE, 2);
        assertTrue(decisionLog.anchored(keccak256("keep")));
        assertTrue(decisionLog.anchored(keccak256("review")));
        assertEq(decisionLog.agentNonce(AGENT), 2);
    }

    function testAnchorFromRelayerStillAttributesAgent() public {
        // Anyone may SUBMIT the tx (relayer model) — attribution is the
        // signer, not msg.sender. This is the v1 front-run hole, closed.
        bytes32 h = keccak256("decision-1");
        uint256 nonce = decisionLog.agentNonce(AGENT);
        Sig memory s = _signedAnchor(
            AGENT,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce
        );
        vm.prank(STRANGER);
        _anchor(AGENT, h, OWNER, GRANTEE, MSG_TYPE, 1, nonce, s.sig);
        assertEq(decisionLog.anchoredBy(h), AGENT);
    }

    // ---------- anchor rejections ----------

    function testAnchorBadSignatureReverts() public {
        // A real signature over a DIFFERENT message does not verify.
        bytes32 h = keccak256("decision-1");
        bytes memory wrongMessage = decisionLog.signedMessage(
            AGENT,
            keccak256("other-decision"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0
        );
        Sig memory s = _sign(wrongMessage);
        _trust(AGENT, s, wrongMessage);
        vm.expectRevert(DecisionLogV2.BadAgentSignature.selector);
        _anchor(AGENT, h, OWNER, GRANTEE, MSG_TYPE, 1, 0, s.sig);
        assertFalse(decisionLog.anchored(h));
    }

    function testAnchorShortSignatureReverts() public {
        vm.expectRevert(DecisionLogV2.BadSignatureLength.selector);
        _anchor(
            AGENT,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            bytes("too-short")
        );
    }

    function testAnchorWrongAgentReverts() public {
        vm.expectRevert(DecisionLogV2.WrongAgent.selector);
        _anchor(
            STRANGER,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            new bytes(4627)
        );
    }

    function testAnchorBadDecisionReverts() public {
        vm.expectRevert(DecisionLogV2.BadDecision.selector);
        _anchor(
            AGENT,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            3,
            0,
            new bytes(4627)
        );
    }

    function testAnchorDoubleAnchorReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        // Second attempt with the next nonce still hits AlreadyAnchored.
        Sig memory s = _signedAnchor(
            AGENT,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            1
        );
        vm.expectRevert(DecisionLogV2.AlreadyAnchored.selector);
        _anchor(AGENT, h, OWNER, GRANTEE, MSG_TYPE, 1, 1, s.sig);
    }

    function testAnchorReplayedNonceReverts() public {
        _anchorGenuine(keccak256("first"));
        // A fresh hash with the STALE nonce 0 must not anchor.
        Sig memory s = _signedAnchor(
            AGENT,
            keccak256("second"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0
        );
        vm.expectRevert(DecisionLogV2.BadNonce.selector);
        _anchor(
            AGENT,
            keccak256("second"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            s.sig
        );
    }

    function testFrontRunnerCannotAnchorWithoutAgentSignature() public {
        // The v1 hole: an attacker anchoring first with wrong metadata.
        // v2: without the agent's PQ signature the anchor reverts, the
        // hash stays free, and the genuine anchor lands afterwards.
        bytes32 h = keccak256("decision-1");
        vm.prank(STRANGER);
        vm.expectRevert(DecisionLogV2.BadSignatureLength.selector);
        _anchor(
            AGENT,
            h,
            OWNER,
            address(0xdead),
            MSG_TYPE,
            1,
            0,
            bytes("forged")
        );
        assertFalse(decisionLog.anchored(h));
        _anchorGenuine(h);
        assertEq(decisionLog.anchoredBy(h), AGENT);
    }

    // ---------- key-status failures (fail closed) ----------

    function testAnchorUnregisteredKeyReverts() public {
        // No setKeyStatus at all: the agent has no PQ key on record.
        vm.expectRevert(DecisionLogV2.AgentKeyNotRegistered.selector);
        _anchor(
            AGENT,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            new bytes(4627)
        );
    }

    function testAnchorWrongAlgorithmReverts() public {
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            AGENT,
            true,
            2,
            new bytes(2592),
            true
        );
        vm.expectRevert(DecisionLogV2.AgentKeyNotMlDsa87.selector);
        _anchor(
            AGENT,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            new bytes(4627)
        );
    }

    function testAnchorShortKeyReverts() public {
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            AGENT,
            true,
            1,
            new bytes(100),
            true
        );
        vm.expectRevert(DecisionLogV2.AgentKeyBadLength.selector);
        _anchor(
            AGENT,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            new bytes(4627)
        );
    }

    function testAnchorNoPossessionProofReverts() public {
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            AGENT,
            true,
            1,
            new bytes(2592),
            false
        );
        vm.expectRevert(DecisionLogV2.AgentKeyNoPossessionProof.selector);
        _anchor(
            AGENT,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            new bytes(4627)
        );
    }

    function testAnchorInactivePrecompileReverts() public {
        // Empty return = precompile not active: fail closed, never decode.
        MockPQC(PQC_KEY_STATUS).setRawKeyStatusReturn(bytes(""));
        vm.expectRevert(DecisionLogV2.PqcPrecompileNotActive.selector);
        _anchor(
            AGENT,
            keccak256("x"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            0,
            new bytes(4627)
        );
    }

    // ---------- verifyAnchor view ----------

    function testVerifyAnchorTrueAndFalse() public {
        bytes32 h = keccak256("decision-1");
        uint256 nonce = decisionLog.agentNonce(AGENT);
        Sig memory s = _signedAnchor(
            AGENT,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce
        );
        (bool reg, bool pop, bool valid) = decisionLog.verifyAnchor(
            AGENT,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce,
            s.sig
        );
        assertTrue(reg);
        assertTrue(pop);
        assertTrue(valid);
        // Wrong signature length: valid=false, no revert (UI-safe).
        (reg, pop, valid) = decisionLog.verifyAnchor(
            AGENT,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce,
            bytes("nope")
        );
        assertFalse(valid);
        // After anchoring, the same triple is spent: valid=false.
        _anchor(AGENT, h, OWNER, GRANTEE, MSG_TYPE, 1, nonce, s.sig);
        (, , valid) = decisionLog.verifyAnchor(
            AGENT,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce,
            s.sig
        );
        assertFalse(valid);
    }

    function testAgentKeyStatusView() public {
        Sig memory s = _sign(bytes("probe"));
        MockPQC(PQC_KEY_STATUS).setKeyStatus(AGENT, true, 1, s.pk, true);
        (
            bool reg,
            uint8 algo,
            bytes memory pk,
            bool pop
        ) = decisionLog.agentKeyStatus(AGENT);
        assertTrue(reg);
        assertEq(algo, 1);
        assertEq(keccak256(pk), keccak256(s.pk));
        assertTrue(pop);
    }

    // ---------- contradiction challenges ----------

    /// @dev Build a valid contradiction record for anchor `hash`:
    ///  same grant, different decision, higher nonce.
    function _contradiction(
        uint8 anchorDecision,
        uint256 anchorNonce
    ) internal returns (bytes32 contraHash, uint8 contraDecision, uint256 contraNonce, bytes memory sig) {
        contraHash = keccak256("contradiction");
        contraDecision = anchorDecision == 1 ? 0 : 1;
        contraNonce = anchorNonce + 1;
        bytes memory message = decisionLog.signedMessage(
            AGENT,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            contraDecision,
            contraNonce
        );
        Sig memory s = _sign(message);
        _trust(AGENT, s, message);
        sig = s.sig;
    }

    function testChallengeContradictionUpheld() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        (
            bytes32 contraHash,
            uint8 contraDecision,
            uint256 contraNonce,
            bytes memory sig
        ) = _contradiction(1, 0);
        vm.expectEmit(true, true, false, true);
        emit DecisionLogV2.DecisionChallenged(h, STRANGER, 1, 90);
        vm.prank(STRANGER); // anyone may challenge
        decisionLog.challengeContradiction(
            h,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            contraDecision,
            contraNonce,
            sig
        );
        assertEq(decisionLog.anchorStatus(h), decisionLog.STATUS_CHALLENGED());
        assertEq(decisionLog.reputation(AGENT), 90);
        assertTrue(decisionLog.contradictionUsed(contraHash));
    }

    function testChallengeContradictionSameDecisionReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        bytes32 contraHash = keccak256("contra-same");
        bytes memory message = decisionLog.signedMessage(
            AGENT,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            1
        );
        Sig memory s = _sign(message);
        _trust(AGENT, s, message);
        vm.expectRevert(DecisionLogV2.NotContradiction.selector);
        decisionLog.challengeContradiction(
            h,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            1,
            s.sig
        );
    }

    function testChallengeContradictionStaleNonceReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        // Contra nonce 0 is NOT higher than the anchor's nonce 0.
        bytes memory message = decisionLog.signedMessage(
            AGENT,
            keccak256("contra-stale"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            0,
            0
        );
        Sig memory s = _sign(message);
        _trust(AGENT, s, message);
        vm.expectRevert(DecisionLogV2.NotContradiction.selector);
        decisionLog.challengeContradiction(
            h,
            keccak256("contra-stale"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            0,
            0,
            s.sig
        );
    }

    function testChallengeContradictionBadSignatureReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        // Signature over a different contra hash than the one submitted.
        bytes memory message = decisionLog.signedMessage(
            AGENT,
            keccak256("contra-other"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            0,
            1
        );
        Sig memory s = _sign(message);
        _trust(AGENT, s, message);
        vm.expectRevert(DecisionLogV2.BadAgentSignature.selector);
        decisionLog.challengeContradiction(
            h,
            keccak256("contra-submitted"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            0,
            1,
            s.sig
        );
    }

    function testChallengeContradictionReuseReverts() public {
        // One flipped verdict = one penalty. The same contradiction
        // record cannot dock reputation twice.
        bytes32 h1 = keccak256("decision-1");
        bytes32 h2 = keccak256("decision-2");
        _anchorGenuine(h1); // nonce 0
        _anchorGenuine(h2); // nonce 1, same grant
        (
            bytes32 contraHash,
            uint8 contraDecision,
            uint256 contraNonce,
            bytes memory sig
        ) = _contradiction(1, 1); // nonce 2: higher than both anchors
        decisionLog.challengeContradiction(
            h1,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            contraDecision,
            contraNonce,
            sig
        );
        assertEq(decisionLog.reputation(AGENT), 90);
        vm.expectRevert(
            DecisionLogV2.ContradictionAlreadyUsed.selector
        );
        decisionLog.challengeContradiction(
            h2,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            contraDecision,
            contraNonce,
            sig
        );
        assertEq(decisionLog.reputation(AGENT), 90);
    }

    function testChallengeAfterWindowReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        (
            bytes32 contraHash,
            uint8 contraDecision,
            uint256 contraNonce,
            bytes memory sig
        ) = _contradiction(1, 0);
        vm.roll(block.number + 1001); // past the 1000-block window
        vm.expectRevert(DecisionLogV2.ChallengeWindowClosed.selector);
        decisionLog.challengeContradiction(
            h,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            contraDecision,
            contraNonce,
            sig
        );
    }

    function testChallengeAtWindowEdgeStillWorks() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        (
            bytes32 contraHash,
            uint8 contraDecision,
            uint256 contraNonce,
            bytes memory sig
        ) = _contradiction(1, 0);
        vm.roll(block.number + 1000); // exactly the deadline: still open
        decisionLog.challengeContradiction(
            h,
            contraHash,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            contraDecision,
            contraNonce,
            sig
        );
        assertEq(decisionLog.anchorStatus(h), decisionLog.STATUS_CHALLENGED());
    }

    function testChallengeUnanchoredReverts() public {
        vm.expectRevert(DecisionLogV2.NotAnchored.selector);
        decisionLog.challengeByOwner(keccak256("never-anchored"));
    }

    function testChallengeAlreadyChallengedReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.prank(OWNER);
        decisionLog.challengeByOwner(h);
        vm.expectRevert(DecisionLogV2.NotLive.selector);
        vm.prank(OWNER);
        decisionLog.challengeByOwner(h);
    }

    // ---------- owner veto ----------

    function testChallengeByOwnerUpheld() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.expectEmit(true, true, false, true);
        emit DecisionLogV2.DecisionChallenged(h, OWNER, 2, 90);
        vm.prank(OWNER);
        decisionLog.challengeByOwner(h);
        assertEq(decisionLog.anchorStatus(h), decisionLog.STATUS_CHALLENGED());
        assertEq(decisionLog.reputation(AGENT), 90);
    }

    function testChallengeByOwnerStrangerReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.expectRevert(DecisionLogV2.NotAnchorOwner.selector);
        vm.prank(STRANGER);
        decisionLog.challengeByOwner(h);
    }

    function testChallengeByOwnerAfterWindowReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.roll(block.number + 1001);
        vm.expectRevert(DecisionLogV2.ChallengeWindowClosed.selector);
        vm.prank(OWNER);
        decisionLog.challengeByOwner(h);
    }

    // ---------- reputation floor ----------

    function testReputationFloorAtZero() public {
        // Reputation 5, one upheld challenge (−10) floors at 0, not underflow.
        stdstore
            .target(address(decisionLog))
            .sig("reputation(address)")
            .with_key(AGENT)
            .checked_write(5);
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.prank(OWNER);
        decisionLog.challengeByOwner(h);
        assertEq(decisionLog.reputation(AGENT), 0);
    }

    // ---------- settle ----------

    function testSettleTooEarlyReverts() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.expectRevert(DecisionLogV2.ChallengeWindowOpen.selector);
        decisionLog.settle(h);
    }

    function testSettleAfterWindowBanksReputation() public {
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.roll(block.number + 1001);
        vm.expectEmit(true, false, false, true);
        emit DecisionLogV2.DecisionSettled(h, 101);
        decisionLog.settle(h);
        assertEq(decisionLog.anchorStatus(h), decisionLog.STATUS_SETTLED());
        assertEq(decisionLog.reputation(AGENT), 101);
        // Settled anchors cannot be challenged or settled again.
        vm.expectRevert(DecisionLogV2.NotLive.selector);
        decisionLog.settle(h);
        vm.expectRevert(DecisionLogV2.NotLive.selector);
        vm.prank(OWNER);
        decisionLog.challengeByOwner(h);
    }

    function testReputationCapAtMax() public {
        // Reputation 200, one settle stays at 200 (no overflow past max).
        stdstore
            .target(address(decisionLog))
            .sig("reputation(address)")
            .with_key(AGENT)
            .checked_write(200);
        bytes32 h = keccak256("decision-1");
        _anchorGenuine(h);
        vm.roll(block.number + 1001);
        decisionLog.settle(h);
        assertEq(decisionLog.reputation(AGENT), 200);
    }

    function testSettleUnanchoredReverts() public {
        vm.expectRevert(DecisionLogV2.NotAnchored.selector);
        decisionLog.settle(keccak256("never-anchored"));
    }

    // ---------- agent rotation ----------

    function testSetAgentRotatesAndNewAgentAnchors() public {
        address newAgent = address(0x7777);
        vm.prank(OWNER);
        decisionLog.setAgent(newAgent);
        assertEq(decisionLog.agent(), newAgent);
        assertEq(decisionLog.reputation(newAgent), 100);
        assertTrue(decisionLog.knownAgent(newAgent));
        // The new agent anchors with its own key.
        bytes32 h = keccak256("decision-new-agent");
        uint256 nonce = decisionLog.agentNonce(newAgent);
        Sig memory s = _signedAnchor(
            newAgent,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce
        );
        _anchor(newAgent, h, OWNER, GRANTEE, MSG_TYPE, 1, nonce, s.sig);
        assertTrue(decisionLog.anchored(h));
        assertEq(decisionLog.anchoredBy(h), newAgent);
        // The old agent can no longer anchor.
        vm.expectRevert(DecisionLogV2.WrongAgent.selector);
        _anchor(
            AGENT,
            keccak256("decision-old-agent"),
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            1,
            new bytes(4627)
        );
    }

    function testSetAgentKeepsReturningAgentReputation() public {
        address newAgent = address(0x7777);
        vm.prank(OWNER);
        decisionLog.setAgent(newAgent);
        // New agent earns a penalty, then rotates away and back: its
        // record (90) survives — rotation does not wash reputation.
        bytes32 h = keccak256("decision-new-agent");
        uint256 nonce = decisionLog.agentNonce(newAgent);
        Sig memory s = _signedAnchor(
            newAgent,
            h,
            OWNER,
            GRANTEE,
            MSG_TYPE,
            1,
            nonce
        );
        _anchor(newAgent, h, OWNER, GRANTEE, MSG_TYPE, 1, nonce, s.sig);
        vm.prank(OWNER);
        decisionLog.challengeByOwner(h);
        assertEq(decisionLog.reputation(newAgent), 90);
        vm.prank(OWNER);
        decisionLog.setAgent(AGENT);
        vm.prank(OWNER);
        decisionLog.setAgent(newAgent);
        assertEq(decisionLog.reputation(newAgent), 90);
    }

    function testSetAgentNonOwnerReverts() public {
        vm.expectRevert(DecisionLogV2.NotOwner.selector);
        vm.prank(STRANGER);
        decisionLog.setAgent(address(0x7777));
    }

    function testSetAgentZeroReverts() public {
        vm.expectRevert(DecisionLogV2.ZeroAddress.selector);
        vm.prank(OWNER);
        decisionLog.setAgent(address(0));
    }
}
