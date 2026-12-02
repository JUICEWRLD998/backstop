// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IMorpho, Id, MarketParams, Position } from "@morpho-blue/interfaces/IMorpho.sol";
import { MarketParamsLib } from "@morpho-blue/libraries/MarketParamsLib.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { Backstop } from "../src/Backstop.sol";
import { DemoOracle } from "../src/DemoOracle.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";

/// @notice Runs Backstop against the real Morpho Blue deployment on Base Sepolia (forked).
contract BackstopForkTest is Test {
    using MarketParamsLib for MarketParams;

    IMorpho constant MORPHO = IMorpho(0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb);
    address constant IRM = 0x46415998764C29aB2a25CbeA6254146D50D22687;
    address constant REACTIVE = address(0xBEEF);

    MockERC20 loan;
    MockERC20 coll;
    DemoOracle oracle;
    Backstop backstop;
    MarketParams params;
    Id id;
    address borrower = address(0xB0B);
    address payable proxy = payable(address(0xCA11));

    function setUp() public {
        vm.createSelectFork("base_sepolia");
        loan = new MockERC20("Loan", "LOAN");
        coll = new MockERC20("Coll", "COLL");
        oracle = new DemoOracle(2000e36);
        params = MarketParams(address(loan), address(coll), address(oracle), IRM, 0.77e18);
        id = params.id();
        MORPHO.createMarket(params);

        loan.mint(address(this), 1_000_000e18);
        loan.approve(address(MORPHO), type(uint256).max);
        MORPHO.supply(params, 1_000_000e18, 0, address(this), "");

        coll.mint(borrower, 1e18);
        vm.startPrank(borrower);
        coll.approve(address(MORPHO), type(uint256).max);
        MORPHO.supplyCollateral(params, 1e18, borrower, "");
        MORPHO.borrow(params, 1500e18, 0, borrower, borrower);
        vm.stopPrank();

        backstop = new Backstop(IPayable(proxy), MORPHO, address(this));
        backstop.setReactiveSender(REACTIVE);
        loan.mint(address(backstop), 10_000e18);
        backstop.approveLoanToken(address(loan));
    }

    function test_healthyIsSkipped() public {
        vm.prank(proxy);
        backstop.liquidateIfUnhealthy(REACTIVE, params, borrower);
        assertGt(MORPHO.position(id, borrower).borrowShares, 0);
    }

    function test_unhealthyIsLiquidated() public {
        oracle.setPrice(1900e36);
        vm.prank(proxy);
        backstop.liquidateIfUnhealthy(REACTIVE, params, borrower);
        Position memory p = MORPHO.position(id, borrower);
        assertEq(p.borrowShares, 0, "debt cleared");
        assertGt(coll.balanceOf(address(backstop)), 0, "collateral seized");
    }

    function test_onlyProxyAndOnlyReactive() public {
        oracle.setPrice(1900e36);
        vm.expectRevert();
        backstop.liquidateIfUnhealthy(REACTIVE, params, borrower);
        vm.prank(proxy);
        vm.expectRevert(Backstop.Unauthorized.selector);
        backstop.liquidateIfUnhealthy(address(0xDEAD), params, borrower);
    }
}
