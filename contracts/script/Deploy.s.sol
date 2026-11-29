// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Script.sol";
import "../DecisionLog.sol";

/// @notice Deploy DecisionLog to Diana testnet (EVM chain 9800).
/// @dev Run from the repo root:
///   forge script contracts/script/Deploy.s.sol --rpc-url https://evm-testnet.qore.host \
///     --chain-id 9800 --private-key $DEPLOYER_PK --broadcast
/// The deployer key is never committed; read it transiently from the
/// operator's env file into a shell variable only.
contract Deploy is Script {
    function run() external returns (DecisionLog) {
        vm.startBroadcast();
        DecisionLog log = new DecisionLog();
        vm.stopBroadcast();
        return log;
    }
}
