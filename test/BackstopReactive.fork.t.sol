// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm } from "forge-std/Vm.sol";
import { Id, Market, MarketParams, Position } from "@morpho-blue/interfaces/IMorpho.sol";
import { MorphoBalancesLib } from "@morpho-blue/libraries/periphery/MorphoBalancesLib.sol";
import { SharesMathLib } from "@morpho-blue/libraries/SharesMathLib.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { Backstop } from "../src/Backstop.sol";
import { BackstopReactive } from "../src/BackstopReactive.sol";
import { HealthMath } from "../src/lib/HealthMath.sol";
import { BaseFork } from "./Base.t.sol";
import { MockSystem } from "./mocks/MockSystem.sol";

/// @notice Feeds the real logs of the real Morpho Blue (Base Sepolia fork) into BackstopReactive and checks that the
/// mirror equals Morpho's own state, that duplicates are idempotent, and that batches and cooldowns behave.
contract BackstopReactiveForkTest is BaseFork {
    using SharesMathLib for uint256;

    address internal constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address internal constant BACKSTOP = address(0xBAC5);
    uint64 internal constant GAS_BASE = 400_000;
    uint64 internal constant GAS_PER = 450_000;

    BackstopReactive internal reactive;
    MockSystem internal system;
    uint256 internal txCounter;

    address internal b1 = makeAddr("b1");
    address internal b2 = makeAddr("b2");
    address internal b3 = makeAddr("b3");

    function setUp() public {
        _setUpMarket();
        vm.etch(SYSTEM, address(new MockSystem()).code);
        system = MockSystem(SYSTEM);
        reactive = new BackstopReactive(block.chainid, address(MORPHO), BACKSTOP, params, GAS_BASE, GAS_PER);
        // The market already exists: give the mirror its starting price (no positions yet).
        reactive.seed(0, 0, START_PRICE, new address[](0), new uint128[](0), new uint128[](0));
        vm.recordLogs();
    }

    /* HELPERS */

    /// @dev Converts the logs recorded since the last call into the records the network would deliver.
    function _collect() internal returns (IReactive.LogRecord[] memory records) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(MORPHO) || logs[i].emitter == address(oracle)) ++n;
        }
        records = new IReactive.LogRecord[](n);
        uint256 k;
        ++txCounter;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(MORPHO) && logs[i].emitter != address(oracle)) continue;
            records[k] = _record(logs[i], txCounter, i);
            ++k;
        }
    }

    function _record(Vm.Log memory l, uint256 txId, uint256 idx) internal view returns (IReactive.LogRecord memory r) {
        uint256[4] memory t;
        for (uint256 i; i < l.topics.length; ++i) {
            t[i] = uint256(l.topics[i]);
        }
        r = IReactive.LogRecord({
            chainId: block.chainid,
            contractAddress: l.emitter,
            topic0: t[0],
            topic1: t[1],
            topic2: t[2],
            topic3: t[3],
            data: l.data,
            blockNumber: block.number,
            opCode: 0,
            blockHash: 0,
            txHash: txId,
            logIndex: idx
        });
    }

    function _deliver(IReactive.LogRecord[] memory records) internal {
        for (uint256 i; i < records.length; ++i) {
            vm.prank(SYSTEM);
            reactive.react(records[i]);
        }
    }

    function _sync() internal {
        _deliver(_collect());
    }

    function _assertMirrorMatches(address b) internal view {
        (uint128 c, uint128 s) = reactive.positionOf(b);
        Position memory p = MORPHO.position(id, b);
        assertEq(c, p.collateral, "mirror collateral");
        assertEq(s, p.borrowShares, "mirror borrowShares");
    }

    function decodeBatch(bytes calldata payload)
        external
        pure
        returns (address rvm, MarketParams memory mp, address[] memory borrowers)
    {
        (rvm, mp, borrowers) = abi.decode(payload[4:], (address, MarketParams, address[]));
    }

    /* MIRROR */

    function test_mirrorMatchesMorphoAfterMixedActivity() public {
        _openPosition(b1, 1e18, 1500e18);
        _openPosition(b2, 2e18, 2000e18);
        _openPosition(b3, 3e18, 1000e18);

        // partial repay, extra collateral, collateral withdrawal
        loan.mint(b2, 500e18);
        vm.startPrank(b2);
        loan.approve(address(MORPHO), type(uint256).max);
        MORPHO.repay(params, 500e18, 0, b2, "");
        vm.stopPrank();

        coll.mint(b1, 0.5e18);
        vm.startPrank(b1);
        MORPHO.supplyCollateral(params, 0.5e18, b1, "");
        vm.stopPrank();

        vm.prank(b3);
        MORPHO.withdrawCollateral(params, 0.5e18, b3, b3);

        // a day of interest
        vm.warp(block.timestamp + 1 days);
        MORPHO.accrueInterest(params);

        _sync();

        _assertMirrorMatches(b1);
        _assertMirrorMatches(b2);
        _assertMirrorMatches(b3);
        Market memory m = MORPHO.market(id);
        assertEq(reactive.totalBorrowAssets(), m.totalBorrowAssets, "total borrow assets");
        assertEq(reactive.totalBorrowShares(), m.totalBorrowShares, "total borrow shares");

        // mirror borrow assets equal Morpho's own expectedBorrowAssets
        (, uint128 s2) = reactive.positionOf(b2);
        assertEq(
            uint256(s2).toAssetsUp(reactive.totalBorrowAssets(), reactive.totalBorrowShares()),
            MorphoBalancesLib.expectedBorrowAssets(MORPHO, params, b2)
        );
    }

    function test_mirrorFollowsLiquidationAndRemovesEmptyBorrower() public {
        _openPosition(b1, 1e18, 1500e18);
        oracle.setPrice(1900e36);
        loan.mint(address(this), 2_000e18);
        MORPHO.liquidate(params, b1, 0, MORPHO.position(id, b1).borrowShares, "");
        _sync();

        _assertMirrorMatches(b1);
        Market memory m = MORPHO.market(id);
        assertEq(reactive.totalBorrowAssets(), m.totalBorrowAssets);
        assertEq(reactive.totalBorrowShares(), m.totalBorrowShares);
        assertEq(reactive.borrowerCount(), 1, "borrower with leftover collateral stays tracked");

        // withdraw the rest: now neither debt nor collateral, so the borrower is dropped
        Position memory left = MORPHO.position(id, b1);
        vm.prank(b1);
        MORPHO.withdrawCollateral(params, left.collateral, b1, b1);
        _sync();
        assertEq(reactive.borrowerCount(), 0, "empty borrower removed");
    }

    function test_duplicateLogsAreIdempotent() public {
        _openPosition(b1, 1e18, 1500e18);
        _openPosition(b2, 2e18, 2000e18);
        IReactive.LogRecord[] memory records = _collect();

        _deliver(records);
        (uint128 c1, uint128 s1) = reactive.positionOf(b1);
        uint256 ta = reactive.totalBorrowAssets();
        uint256 ts = reactive.totalBorrowShares();
        uint256 count = reactive.borrowerCount();

        _deliver(records); // the network delivers the same logs again
        (uint128 c2, uint128 s2) = reactive.positionOf(b1);
        assertEq(c1, c2);
        assertEq(s1, s2);
        assertEq(reactive.totalBorrowAssets(), ta);
        assertEq(reactive.totalBorrowShares(), ts);
        assertEq(reactive.borrowerCount(), count);
        _assertMirrorMatches(b1);
        _assertMirrorMatches(b2);
    }

    function test_ignoresOtherMarketsAndOtherChains() public {
        _openPosition(b1, 1e18, 1500e18);
        IReactive.LogRecord[] memory records = _collect();

        // same logs but for another market id
        for (uint256 i; i < records.length; ++i) {
            if (records[i].contractAddress == address(MORPHO)) records[i].topic1 = uint256(keccak256("other market"));
        }
        _deliver(records);
        assertEq(reactive.borrowerCount(), 0, "other market ignored");
        assertEq(reactive.totalBorrowShares(), 0);

        // right market, wrong chain
        _openPosition(b2, 1e18, 1500e18);
        records = _collect();
        for (uint256 i; i < records.length; ++i) {
            records[i].chainId = 1;
        }
        _deliver(records);
        assertEq(reactive.borrowerCount(), 0, "other chain ignored");
    }

    /* REACTION */

    function test_priceMoveRequestsOneBatchForUnhealthyBorrowers() public {
        _openPosition(b1, 1e18, 1500e18); // unhealthy at 1900
        _openPosition(b2, 1e18, 1000e18); // healthy at 1900
        _openPosition(b3, 1e18, 1500e18); // unhealthy at 1900
        _sync();
        assertEq(system.count(), 0, "nothing unhealthy yet");

        oracle.setPrice(1900e36);
        _sync();

        assertEq(system.count(), 1, "one callback for the whole batch");
        MockSystem.Callback memory cb = system.at(0);
        assertEq(cb.chainId, block.chainid);
        assertEq(cb.recipient, BACKSTOP);
        assertEq(cb.gasLimit, GAS_BASE + 2 * GAS_PER, "gas scales with batch size");
        assertEq(bytes4(cb.payload), Backstop.liquidateBatch.selector);

        (address rvm,, address[] memory borrowers) = this.decodeBatch(cb.payload);
        assertEq(rvm, address(0), "network injects the rvm id here");
        assertEq(borrowers.length, 2);
        assertEq(borrowers[0], b1);
        assertEq(borrowers[1], b3);
    }

    function test_cooldownPreventsDuplicateRequests() public {
        _openPosition(b1, 1e18, 1500e18);
        _sync();

        oracle.setPrice(1900e36);
        _sync();
        assertEq(system.count(), 1);

        oracle.setPrice(1890e36); // one more tick, same moment
        _sync();
        assertEq(system.count(), 1, "borrower already requested, still cooling down");

        vm.roll(block.number + 11);
        oracle.setPrice(1880e36);
        _sync();
        assertEq(system.count(), 2, "requested again after the cooldown");
    }

    function test_batchIsCappedAndRemainderFollows() public {
        uint256 total = 12;
        for (uint256 i; i < total; ++i) {
            _openPosition(makeAddr(string.concat("whale", vm.toString(i))), 1e18, 1500e18);
        }
        _sync();
        oracle.setPrice(1900e36);
        _sync();

        assertEq(system.count(), 1);
        (,, address[] memory first) = this.decodeBatch(system.at(0).payload);
        assertEq(first.length, reactive.MAX_BATCH(), "capped at MAX_BATCH");

        oracle.setPrice(1899e36); // next event: the 2 left over are not in cooldown
        _sync();
        assertEq(system.count(), 2);
        (,, address[] memory second) = this.decodeBatch(system.at(1).payload);
        assertEq(second.length, total - reactive.MAX_BATCH(), "remainder requested next");
    }

    function test_interestAccrualCanTriggerALiquidation() public {
        // Open right at the limit, price flat, then let interest push it over.
        _openPosition(b1, 1e18, 1539.9e18); // limit is 2000 * 0.77 = 1540
        _sync();
        assertEq(system.count(), 0);

        vm.warp(block.timestamp + 30 days);
        MORPHO.accrueInterest(params);
        _sync();

        assertEq(system.count(), 1, "interest alone made the position liquidatable");
    }

    /* STALE ORACLE */

    bytes32 internal constant STALE_SIG = keccak256("StalePrice(uint256,uint256,uint256)");

    /// @dev Delivers `records` and returns how many StalePrice events the reactive contract emitted.
    function _deliverCountingStale(IReactive.LogRecord[] memory records) internal returns (uint256 stale) {
        vm.recordLogs();
        _deliver(records);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(reactive) && logs[i].topics[0] == STALE_SIG) ++stale;
        }
        vm.recordLogs();
    }

    function test_stalePriceSkipsTheScanLogsItAndResumesOnAFreshPrice() public {
        reactive.setMaxPriceAge(1 hours);
        _openPosition(b1, 1e18, 1500e18);
        _sync();
        oracle.setPrice(1900e36); // fresh push: b1 is unhealthy and is requested
        _sync();
        assertEq(system.count(), 1, "fresh price liquidates");

        // The oracle goes quiet. Two hours later interest accrues: b1 is still unhealthy and out of cooldown, but the
        // only price known is two hours old.
        vm.roll(block.number + 11);
        vm.warp(block.timestamp + 2 hours);
        MORPHO.accrueInterest(params);
        uint256 stale = _deliverCountingStale(_collect());
        assertEq(stale, 1, "StalePrice logged");
        assertEq(system.count(), 1, "no callback on a stale price");

        oracle.setPrice(1899e36); // a fresh price carries a fresh timestamp
        assertEq(_deliverCountingStale(_collect()), 0, "fresh again");
        assertEq(system.count(), 2, "liquidations resume");
    }

    function test_priceCheckIsOffByDefault() public {
        assertEq(reactive.maxPriceAge(), 0);
        _openPosition(b1, 1e18, 1500e18);
        _sync();
        vm.warp(block.timestamp + 30 days);
        oracle.setPrice(1900e36);
        _sync();
        assertEq(system.count(), 1, "without a limit nothing is treated as stale");
    }

    function test_onlyOwnerSetsMaxPriceAge() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(BackstopReactive.NotOwner.selector);
        reactive.setMaxPriceAge(1);
    }

    /* EVENT STORM */

    /// @dev 35 borrowers go underwater at once. Each price event must produce at most one callback of at most
    /// MAX_BATCH borrowers, every borrower must be covered within ceil(35 / MAX_BATCH) events, and the gas of the
    /// reaction (which sets the REACT cost) must stay bounded. The measured gas feeds docs/float-sizing.md.
    function test_eventStormStaysBoundedAndEveryBorrowerIsCovered() public {
        uint256 total = 35;
        for (uint256 i; i < total; ++i) {
            _openPosition(makeAddr(string.concat("storm", vm.toString(i))), 1e18, 1500e18);
        }
        _sync();

        uint256 covered;
        uint256 worstGas;
        uint256 rounds;
        while (covered < total && rounds < 8) {
            ++rounds;
            vm.roll(block.number + 1); // stays inside the cooldown, so requested borrowers are not re-requested
            oracle.setPrice(1900e36 - rounds * 1e36);
            IReactive.LogRecord[] memory recs = _collect();
            uint256 before = system.count();
            uint256 g = gasleft();
            _deliver(recs);
            uint256 used = g - gasleft();
            if (used > worstGas) worstGas = used;
            assertEq(system.count(), before + 1, "exactly one callback per event");
            (,, address[] memory batch) = this.decodeBatch(system.at(before).payload);
            assertLe(batch.length, reactive.MAX_BATCH(), "batch cap holds");
            covered += batch.length;
        }
        assertEq(covered, total, "every unhealthy borrower requested");
        assertEq(rounds, (total + reactive.MAX_BATCH() - 1) / reactive.MAX_BATCH(), "ceil(total / MAX_BATCH) events");
        emit log_named_uint("worst gas of one reaction in the storm", worstGas);
        assertLt(worstGas, 3_000_000, "a reaction stays far below the block gas limit");
    }

    /* ACCESS */

    function test_onlySystemMayReact() public {
        IReactive.LogRecord memory r;
        vm.expectRevert();
        reactive.react(r);
    }

    function test_onlyOwnerMaySeed() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(BackstopReactive.NotOwner.selector);
        reactive.seed(0, 0, 1, new address[](0), new uint128[](0), new uint128[](0));
    }

    function test_constructorSubscribesToMarketAndOracle() public view {
        assertEq(system.subscriptions(), 7, "six Morpho events plus the oracle");
    }

    /* FUZZ: the mirror's verdict equals Morpho's */

    /// forge-config: default.fuzz.runs = 48
    function testFuzz_verdictMatchesMorphoLiquidation(uint256 collRaw, uint256 borrowRaw, uint256 priceRaw) public {
        uint256 c = bound(collRaw, 1e15, 5e20); // borrow stays under the 1M market liquidity
        uint256 maxAtOpen = (c * 2000 * 77) / 100;
        uint256 b = bound(borrowRaw, 1e15, maxAtOpen - 1e15);
        _openPosition(b1, c, b);

        uint256 p = bound(priceRaw, 100e36, 4000e36);
        oracle.setPrice(p);
        _sync();
        _assertMirrorMatches(b1);

        (uint128 cm, uint128 sm) = reactive.positionOf(b1);
        bool mirrorSaysUnhealthy =
            HealthMath.isUnhealthy(sm, cm, reactive.totalBorrowAssets(), reactive.totalBorrowShares(), p, LLTV);

        (uint256 seized, uint256 repaidShares,) = HealthMath.liquidationArgs(
            sm, cm, reactive.totalBorrowAssets(), reactive.totalBorrowShares(), p, LLTV
        );
        loan.mint(address(this), 1e30);
        bool morphoAllowedIt;
        try MORPHO.liquidate(params, b1, seized, repaidShares, "") {
            morphoAllowedIt = true;
        } catch { }

        assertEq(mirrorSaysUnhealthy, morphoAllowedIt, "mirror verdict equals Morpho's");
        assertEq(system.count() == 1, mirrorSaysUnhealthy, "a callback is requested exactly when unhealthy");
    }
}
