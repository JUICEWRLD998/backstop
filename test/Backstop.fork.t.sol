// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm } from "forge-std/Vm.sol";
import { Position } from "@morpho-blue/interfaces/IMorpho.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { Backstop } from "../src/Backstop.sol";
import { BaseFork } from "./Base.t.sol";

interface IUniswapV3Factory {
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

interface IPositionManager {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        returns (address pool);

    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
}

/// @notice Runs Backstop against the real Morpho Blue and the real Uniswap v3 on Base Sepolia (forked).
contract BackstopForkTest is BaseFork {
    address internal constant SWAP_ROUTER = 0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4;
    address internal constant POSITION_MANAGER = 0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2;
    uint24 internal constant POOL_FEE = 3000;

    address internal constant REACTIVE = address(0xBEEF);
    address payable internal proxy = payable(address(0xCA11));
    address internal lenderBeneficiary = address(0x1E4DE4);

    Backstop internal backstop;
    address internal b1 = makeAddr("b1");
    address internal b2 = makeAddr("b2");
    address internal b3 = makeAddr("b3");

    function setUp() public {
        _setUpMarket();
        backstop = new Backstop(IPayable(proxy), MORPHO, address(this));
        backstop.setReactiveSender(REACTIVE);
        backstop.approveLoanToken(address(loan));
    }

    function _fundReserve(uint256 amount) internal {
        loan.mint(address(backstop), amount);
    }

    function _liquidate(address[] memory borrowers) internal {
        vm.prank(proxy);
        backstop.liquidateBatch(REACTIVE, params, borrowers);
    }

    function _one(address a) internal pure returns (address[] memory arr) {
        arr = new address[](1);
        arr[0] = a;
    }

    function _debt(address b) internal view returns (uint128) {
        return MORPHO.position(id, b).borrowShares;
    }

    /// @dev Creates a COLL/LOAN pool priced at 1900 LOAN per COLL with deep liquidity.
    function _createPool() internal {
        (address t0, address t1) = address(coll) < address(loan) ? (address(coll), address(loan)) : (address(loan), address(coll));
        // sqrtPriceX96 = sqrt(token1/token0) * 2^96
        uint160 sqrtP = address(coll) == t0
            ? uint160(_sqrt(1900 << 192))
            : uint160(_sqrt((uint256(1) << 192) / 1900));
        IPositionManager(POSITION_MANAGER).createAndInitializePoolIfNecessary(t0, t1, POOL_FEE, sqrtP);

        coll.mint(address(this), 1_000e18);
        loan.mint(address(this), 1_900_000e18);
        coll.approve(POSITION_MANAGER, type(uint256).max);
        loan.approve(POSITION_MANAGER, type(uint256).max);
        uint256 collAmt = 1_000e18;
        uint256 loanAmt = 1_900_000e18;
        (uint256 a0, uint256 a1) = address(coll) == t0 ? (collAmt, loanAmt) : (loanAmt, collAmt);
        IPositionManager(POSITION_MANAGER).mint(
            IPositionManager.MintParams({
                token0: t0,
                token1: t1,
                fee: POOL_FEE,
                tickLower: -887220,
                tickUpper: 887220,
                amount0Desired: a0,
                amount1Desired: a1,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(this),
                deadline: block.timestamp
            })
        );
    }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        uint256 z = (x + 1) / 2;
        y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }

    /* RESERVE MODE */

    function test_healthyIsSkipped() public {
        _openPosition(b1, 1e18, 1500e18);
        _fundReserve(10_000e18);
        _liquidate(_one(b1));
        assertGt(_debt(b1), 0, "healthy loan untouched");
        assertEq(loan.balanceOf(address(backstop)), 10_000e18, "no funds moved");
    }

    function test_reserveMode_liquidatesAndKeepsCollateral() public {
        _openPosition(b1, 1e18, 1500e18);
        _fundReserve(10_000e18);
        oracle.setPrice(1900e36);

        vm.recordLogs();
        _liquidate(_one(b1));

        assertEq(_debt(b1), 0, "debt cleared");
        assertGt(coll.balanceOf(address(backstop)), 0.84e18, "collateral retained");
        assertLt(loan.balanceOf(address(backstop)), 10_000e18, "reserve paid the repayment");
        assertEq(_filledMode(), uint256(Backstop.Mode.Reserve));
    }

    function test_batchMixedHealthyAndUnhealthy() public {
        _openPosition(b1, 1e18, 1500e18); // unhealthy at 1900
        _openPosition(b2, 1e18, 1000e18); // healthy at 1900
        _openPosition(b3, 1e18, 1500e18); // unhealthy at 1900
        _fundReserve(10_000e18);
        oracle.setPrice(1900e36);

        address[] memory batch = new address[](3);
        batch[0] = b1;
        batch[1] = b2;
        batch[2] = b3;
        _liquidate(batch);

        assertEq(_debt(b1), 0);
        assertGt(_debt(b2), 0, "healthy borrower untouched");
        assertEq(_debt(b3), 0);
    }

    function test_duplicateCallbackIsHarmless() public {
        _openPosition(b1, 1e18, 1500e18);
        _fundReserve(10_000e18);
        oracle.setPrice(1900e36);
        _liquidate(_one(b1));
        uint256 reserveAfterFirst = loan.balanceOf(address(backstop));
        _liquidate(_one(b1)); // second delivery of the same request
        assertEq(loan.balanceOf(address(backstop)), reserveAfterFirst, "second delivery moved nothing");
    }

    function test_insufficientReserveFailsOnlyThatBorrower() public {
        _openPosition(b1, 1e18, 1500e18);
        _openPosition(b3, 1e18, 1500e18);
        _fundReserve(1600e18); // enough for one repayment only
        oracle.setPrice(1900e36);

        address[] memory batch = new address[](2);
        batch[0] = b1;
        batch[1] = b3;
        _liquidate(batch);

        assertEq(_debt(b1), 0, "first borrower liquidated");
        assertGt(_debt(b3), 0, "second borrower left open, not reverted");
    }

    /* AUTH */

    function test_onlyCallbackProxy() public {
        oracle.setPrice(1900e36);
        vm.expectRevert();
        backstop.liquidateBatch(REACTIVE, params, _one(b1));
    }

    function test_onlyConfiguredReactive() public {
        vm.prank(proxy);
        vm.expectRevert(Backstop.Unauthorized.selector);
        backstop.liquidateBatch(address(0xDEAD), params, _one(b1));
    }

    function test_onlyMorphoMayCallTheLiquidationCallback() public {
        vm.expectRevert(Backstop.Unauthorized.selector);
        backstop.onMorphoLiquidate(1, abi.encode(params));
    }

    function test_onlyOwnerConfigures() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(Backstop.Unauthorized.selector);
        backstop.setReactiveSender(address(0xBAD));
        vm.prank(address(0xBAD));
        vm.expectRevert(Backstop.Unauthorized.selector);
        backstop.setSwap(SWAP_ROUTER, POOL_FEE, address(coll));
    }

    /* SWAP MODE: no capital, bonus to the lender beneficiary */

    function test_swapMode_needsNoReserveAndSuppliesBonus() public {
        _createPool();
        backstop.setSwap(SWAP_ROUTER, POOL_FEE, address(coll));
        backstop.setBonusBeneficiary(lenderBeneficiary);

        _openPosition(b1, 1e18, 1500e18);
        oracle.setPrice(1900e36);
        assertEq(loan.balanceOf(address(backstop)), 0, "no reserve at all");

        vm.recordLogs();
        _liquidate(_one(b1));

        assertEq(_debt(b1), 0, "debt cleared with zero capital");
        assertEq(coll.balanceOf(address(backstop)), 0, "collateral was swapped");
        assertEq(loan.balanceOf(address(backstop)), 0, "bonus left the contract");
        Position memory lenderPos = MORPHO.position(id, lenderBeneficiary);
        assertGt(lenderPos.supplyShares, 0, "bonus supplied for the lender");
        assertEq(_filledMode(), uint256(Backstop.Mode.Swap));
    }

    function test_swapFailureFallsBackToReserve() public {
        // Router configured, but no pool exists for this pair: the swap reverts, the reserve covers the repayment.
        backstop.setSwap(SWAP_ROUTER, POOL_FEE, address(coll));
        _openPosition(b1, 1e18, 1500e18);
        _fundReserve(10_000e18);
        oracle.setPrice(1900e36);

        vm.recordLogs();
        _liquidate(_one(b1));

        assertEq(_debt(b1), 0);
        assertGt(coll.balanceOf(address(backstop)), 0.84e18, "collateral retained after failed swap");
        assertEq(_filledMode(), uint256(Backstop.Mode.Reserve));
    }

    /// @dev Reads the `Mode` from the last `Filled` event recorded since `vm.recordLogs()`.
    function _filledMode() internal returns (uint256 mode) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = Backstop.Filled.selector;
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(backstop) && logs[i].topics[0] == sig) {
                (,,, uint256 m,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256));
                mode = m;
                found = true;
            }
        }
        assertTrue(found, "Filled event emitted");
    }
}
