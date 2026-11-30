// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Script.sol";
import "../DecisionLogV2.sol";

/// @notice Deploy DecisionLogV2 to Diana testnet (EVM chain 9800).
/// @dev The deployer is the human owner (0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48).
///  Deploy from the deployer's own wallet — in this project that means
///  the VM Chrome MetaMask (:9227) via scripts/v2-browser-deploy.html,
///  NOT a local private key: the env seed is never used for local
///  signing. This forge script exists so the deployment is reproducible
///  from source (byte-identical check) and for CI dry-runs:
///    forge script contracts/script/DeployV2.s.sol --rpc-url https://evm-testnet.qore.host \
///      --chain-id 9800
///  (no --broadcast without the deployer's own signing step).
///  The agent is the CURRENT production agent (unified, coin-60):
///  qor10f54qguz5q5gqs0pc9vylthmfn32rnpau7je5l
///  (EVM 0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D).
contract DeployV2 is Script {
    address internal constant AGENT =
        0x7a69502382A0288041e1C1584fAefb4CE2a1Cc3D;
    address internal constant OWNER =
        0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48;

    function run() external returns (DecisionLogV2) {
        vm.startBroadcast();
        DecisionLogV2 log = new DecisionLogV2(AGENT, OWNER);
        vm.stopBroadcast();
        return log;
    }
}
