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
        emit DecisionLog.DecisionAnchored(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        decisionLog.anchor(h, owner, grantee, "/cosmos.bank.v1beta1.MsgSend", 1);
        assertTrue(decisionLog.anchored(h));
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
}
