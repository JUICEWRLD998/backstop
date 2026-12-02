// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IMorpho, Id, MarketParams } from "@morpho-blue/interfaces/IMorpho.sol";
import { MarketParamsLib } from "@morpho-blue/libraries/MarketParamsLib.sol";
import { DemoOracle } from "../src/DemoOracle.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";

/// @notice Shared fixture: a fresh market on the real Morpho Blue deployment on Base Sepolia (forked).
abstract contract BaseFork is Test {
    using MarketParamsLib for MarketParams;

    IMorpho internal constant MORPHO = IMorpho(0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb);
    address internal constant IRM = 0x46415998764C29aB2a25CbeA6254146D50D22687;
    uint256 internal constant LLTV = 0.77e18;
    uint256 internal constant START_PRICE = 2000e36;

    MockERC20 internal loan;
    MockERC20 internal coll;
    DemoOracle internal oracle;
    MarketParams internal params;
    Id internal id;

    function _setUpMarket() internal {
        vm.createSelectFork("base_sepolia");
        loan = new MockERC20("Loan", "LOAN");
        coll = new MockERC20("Coll", "COLL");
        oracle = new DemoOracle(START_PRICE);
        params = MarketParams(address(loan), address(coll), address(oracle), IRM, LLTV);
        id = params.id();
        MORPHO.createMarket(params);

        loan.mint(address(this), 1_000_000e18);
        loan.approve(address(MORPHO), type(uint256).max);
        MORPHO.supply(params, 1_000_000e18, 0, address(this), "");
    }

    /// @dev Opens a position for `who`: supplies `collAmount` collateral and borrows `borrowAmount` loan tokens.
    function _openPosition(address who, uint256 collAmount, uint256 borrowAmount) internal {
        coll.mint(who, collAmount);
        vm.startPrank(who);
        coll.approve(address(MORPHO), type(uint256).max);
        MORPHO.supplyCollateral(params, collAmount, who, "");
        MORPHO.borrow(params, borrowAmount, 0, who, who);
        vm.stopPrank();
    }
}
