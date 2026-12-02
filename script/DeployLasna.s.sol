// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { MarketParams } from "@morpho-blue/interfaces/IMorpho.sol";
import { BackstopReactive } from "../src/BackstopReactive.sol";

/// @notice Deploys BackstopReactive on Lasna for the market recorded in deployments/base-sepolia.json.
/// Run: forge script script/DeployLasna.s.sol --rpc-url lasna --broadcast
/// Then on Base Sepolia: Backstop.setReactiveSender(<printed address>).
contract DeployLasna is Script {
    function run() external {
        string memory json = vm.readFile("deployments/base-sepolia.json");
        MarketParams memory params = MarketParams(
            vm.parseJsonAddress(json, ".loanToken"),
            vm.parseJsonAddress(json, ".collateralToken"),
            vm.parseJsonAddress(json, ".oracle"),
            vm.parseJsonAddress(json, ".irm"),
            vm.parseJsonUint(json, ".lltv")
        );
        address[] memory borrowers = new address[](1);
        borrowers[0] = vm.parseJsonAddress(json, ".borrower");

        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        BackstopReactive reactive = new BackstopReactive{ value: 1 ether }(
            vm.parseJsonUint(json, ".chainId"),
            params.oracle,
            vm.parseJsonAddress(json, ".backstop"),
            params,
            borrowers,
            1_000_000
        );
        vm.stopBroadcast();

        console.log("BackstopReactive", address(reactive));
    }
}
