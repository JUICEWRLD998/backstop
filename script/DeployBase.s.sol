// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IMorpho, Id, MarketParams } from "@morpho-blue/interfaces/IMorpho.sol";
import { MarketParamsLib } from "@morpho-blue/libraries/MarketParamsLib.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { Backstop } from "../src/Backstop.sol";
import { DemoOracle } from "../src/DemoOracle.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";

/// @notice Deploys the demo market and the Backstop on Base Sepolia and opens one healthy position
/// (collateral 1, debt 1500 at price 2000, LLTV 77%), which a price push to 1900 makes liquidatable.
contract DeployBase is Script {
    using MarketParamsLib for MarketParams;

    IMorpho constant MORPHO = IMorpho(0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb);
    address constant IRM = 0x46415998764C29aB2a25CbeA6254146D50D22687;
    address payable constant CALLBACK_PROXY = payable(0x476F44b11F5C942c58f4c8E3d0300E5710743585);

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address me = vm.addr(pk);
        vm.startBroadcast(pk);

        MockERC20 loan = new MockERC20("Backstop Loan", "bLOAN");
        MockERC20 coll = new MockERC20("Backstop Collateral", "bCOLL");
        DemoOracle oracle = new DemoOracle(2000e36);
        MarketParams memory params = MarketParams(address(loan), address(coll), address(oracle), IRM, 0.77e18);
        MORPHO.createMarket(params);

        loan.mint(me, 2_000_000e18);
        loan.approve(address(MORPHO), type(uint256).max);
        MORPHO.supply(params, 1_000_000e18, 0, me, "");

        coll.mint(me, 1e18);
        coll.approve(address(MORPHO), type(uint256).max);
        MORPHO.supplyCollateral(params, 1e18, me, "");
        MORPHO.borrow(params, 1500e18, 0, me, me);

        Backstop backstop = new Backstop(IPayable(CALLBACK_PROXY), MORPHO, me);
        loan.transfer(address(backstop), 10_000e18);
        backstop.approveLoanToken(address(loan));

        vm.stopBroadcast();

        console.log("loan", address(loan));
        console.log("coll", address(coll));
        console.log("oracle", address(oracle));
        console.log("backstop", address(backstop));
        console.log("borrower", me);
        console.logBytes32(Id.unwrap(params.id()));
    }
}
