// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IMorpho, MarketParams } from "@morpho-blue/interfaces/IMorpho.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";

/// @notice Opens three borrower positions on the market in deployments/base-sepolia.json, each from its own derived
/// key (funded with a little ETH for gas). Borrowers 0 and 2 borrow 1500 against 1 collateral (liquidatable once the
/// price falls to 1900); borrower 1 borrows 1000 (stays healthy). Run it AFTER the reactive contract is deployed, so
/// its mirror sees every Borrow and SupplyCollateral event.
contract OpenPositions is Script {
    IMorpho constant MORPHO = IMorpho(0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb);

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        string memory json = vm.readFile("deployments/base-sepolia.json");
        MarketParams memory params = MarketParams(
            vm.parseJsonAddress(json, ".loanToken"),
            vm.parseJsonAddress(json, ".collateralToken"),
            vm.parseJsonAddress(json, ".oracle"),
            vm.parseJsonAddress(json, ".irm"),
            vm.parseJsonUint(json, ".lltv")
        );
        uint256[3] memory debts = [uint256(1500e18), 1000e18, 1500e18];

        uint256[3] memory keys;
        vm.startBroadcast(pk);
        for (uint256 i; i < 3; ++i) {
            keys[i] = uint256(keccak256(abi.encode(pk, "backstop-borrower", i)));
            payable(vm.addr(keys[i])).transfer(0.0002 ether);
        }
        vm.stopBroadcast();

        for (uint256 i; i < 3; ++i) {
            address who = vm.addr(keys[i]);
            vm.startBroadcast(keys[i]);
            MockERC20(params.collateralToken).mint(who, 1e18);
            MockERC20(params.collateralToken).approve(address(MORPHO), type(uint256).max);
            MORPHO.supplyCollateral(params, 1e18, who, "");
            MORPHO.borrow(params, debts[i], 0, who, who);
            vm.stopBroadcast();
            console.log("borrower", i, who);
        }
    }
}
