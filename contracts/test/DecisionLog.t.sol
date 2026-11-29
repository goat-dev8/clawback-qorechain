// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../DecisionLog.sol";

contract DecisionLogTest is Test {
    DecisionLog decisionLog;
    address owner = address(0x1111);
    address grantee = address(0x2222);

    function setUp() public {
        decisionLog = new DecisionLog();
    }

    function testAnchorEmitsEventAndMarksAnchored() public {
        bytes32 h = keccak256("decision-1");
        vm.expectEmit(true, true, true, true);
        emit DecisionLog.DecisionAnchored(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1, address(this));
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        assertTrue(decisionLog.anchored(h));
    }

    function testAnchorRecordsAnchoredBy() public {
        bytes32 h = keccak256("decision-1");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        assertEq(decisionLog.anchoredBy(h), address(this));
    }

    function testFrontRunAnchorIsAttributable() public {
        // A front-runner anchors the hash first with WRONG metadata. The
        // anchor is attributable on chain (anchoredBy == attacker), but
        // the legitimate anchor can no longer land under this hash — the
        // permissionless design cannot prevent this, only expose it.
        // Auditors must check anchoredBy against the known watcher address.
        bytes32 h = keccak256("decision-1");
        address attacker = address(0x9999);
        vm.prank(attacker);
        decisionLog.anchor(h, owner, address(0xdead), "/cosmos.bank.v1beta1.MsgSend", 1);
        assertEq(decisionLog.anchoredBy(h), attacker);
        assertTrue(decisionLog.anchored(h));
        vm.expectRevert("DecisionLog: already anchored");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
    }

    function testDoubleAnchorReverts() public {
        bytes32 h = keccak256("decision-1");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        vm.expectRevert("DecisionLog: already anchored");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
    }

    function testBadDecisionReverts() public {
        vm.expectRevert("DecisionLog: bad decision");
        decisionLog.anchor(keccak256("x"), owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 3);
    }

    // --- decision values 0 (keep) and 2 (review) -------------------------
    function testAnchorKeepDecisionZero() public {
        bytes32 h = keccak256("decision-keep");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 0);
        assertTrue(decisionLog.anchored(h));
    }

    function testAnchorReviewDecisionTwo() public {
        bytes32 h = keccak256("decision-review");
        vm.expectEmit(true, true, true, true);
        emit DecisionLog.DecisionAnchored(h, owner, grantee, "/cosmos.feegrant.v1beta1.MsgRevokeAllowance", 2, address(this));
        decisionLog.anchor(h, owner, grantee, "/cosmos.feegrant.v1beta1.MsgRevokeAllowance", 2);
        assertTrue(decisionLog.anchored(h));
    }

    function testDecisionValue255Reverts() public {
        vm.expectRevert("DecisionLog: bad decision");
        decisionLog.anchor(keccak256("x"), owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 255);
    }

    // --- dedup is by hash only --------------------------------------------
    function testSameHashDifferentGranteeStillReverts() public {
        bytes32 h = keccak256("decision-1");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        vm.expectRevert("DecisionLog: already anchored");
        decisionLog.anchor(h, owner, address(0x3333), "/cosmos.bank.v1beta1.MsgSend", 1);
    }

    function testSameHashDifferentDecisionStillReverts() public {
        bytes32 h = keccak256("decision-1");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 0);
        vm.expectRevert("DecisionLog: already anchored");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
    }

    function testDifferentHashesBothAnchor() public {
        bytes32 h1 = keccak256("decision-a");
        bytes32 h2 = keccak256("decision-b");
        decisionLog.anchor(h1, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        decisionLog.anchor(h2, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        assertTrue(decisionLog.anchored(h1));
        assertTrue(decisionLog.anchored(h2));
    }

    function testNotAnchoredBeforeAnchor() public {
        assertFalse(decisionLog.anchored(keccak256("never-anchored")));
    }

    // --- permissionless anchor is by design --------------------------------
    // The hash is the commitment; anyone may anchor a hash. The watcher only
    // trusts hashes it computed itself from its own decision log entries.
    function testAnyoneCanAnchor() public {
        bytes32 h = keccak256("decision-stranger");
        vm.prank(address(0x9999));
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        assertTrue(decisionLog.anchored(h));
    }

    function testZeroAddressesAnchor() public {
        bytes32 h = keccak256("decision-zero");
        decisionLog.anchor(h, address(0), address(0), "/cosmos.bank.v1beta1.MsgSend", 1);
        assertTrue(decisionLog.anchored(h));
    }

    function testEmptyMsgTypeUrlAnchors() public {
        bytes32 h = keccak256("decision-empty-url");
        decisionLog.anchor(h, owner, grantee, "", 1);
        assertTrue(decisionLog.anchored(h));
    }

    function testLongMsgTypeUrlAnchors() public {
        bytes32 h = keccak256("decision-long-url");
        string memory longUrl = "/cosmos.authz.v1beta1.MsgRevoke";
        decisionLog.anchor(h, owner, grantee, longUrl, 1);
        assertTrue(decisionLog.anchored(h));
    }

    // --- fuzz: any hash + any valid decision anchors exactly once ---------
    function testFuzzAnchorAnyHashAndDecision(bytes32 h, uint8 decision) public {
        decision = uint8(bound(decision, 0, 2));
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", decision);
        assertTrue(decisionLog.anchored(h));
        vm.expectRevert("DecisionLog: already anchored");
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", decision);
    }
}
