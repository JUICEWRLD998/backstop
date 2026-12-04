// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractReactive } from "@reactive/src/base/AbstractReactive.sol";
import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { Id, MarketParams } from "@morpho-blue/interfaces/IMorpho.sol";
import { MarketParamsLib } from "@morpho-blue/libraries/MarketParamsLib.sol";
import { Backstop } from "./Backstop.sol";
import { HealthMath } from "./lib/HealthMath.sol";

/// @title BackstopReactive
/// @notice Reactive contract on Reactive Network. It mirrors every borrower of one Morpho Blue market from Morpho's
/// own events, tracks the oracle price, and when the price or the accrued interest makes a borrower unhealthy it asks
/// the `Backstop` contract on the origin chain to liquidate them, in batches.
///
/// @dev Mirror: per borrower `collateral` and `borrowShares`, plus the market's `totalBorrowAssets` and
/// `totalBorrowShares`, updated by Borrow, Repay, SupplyCollateral, WithdrawCollateral, Liquidate and AccrueInterest.
/// It assumes logs arrive in origin-chain order and is exact only if every event since the market's creation was seen;
/// for a market with earlier positions the owner calls `seed` once. The mirror only decides *whom to ask*: the
/// destination re-checks every position on Morpho, so a mirror error costs a wasted callback, never a wrong
/// liquidation.
///
/// Duplicate delivery is idempotent: each log is applied once, keyed by (txHash, logIndex). A borrower that was just
/// requested is not requested again for `COOLDOWN_BLOCKS` origin blocks, so one price move yields one callback.
contract BackstopReactive is AbstractReactive {
    using MarketParamsLib for MarketParams;

    /* EVENT TOPICS (Morpho Blue EventsLib) */
    uint256 internal constant TOPIC_BORROW = uint256(keccak256("Borrow(bytes32,address,address,address,uint256,uint256)"));
    uint256 internal constant TOPIC_REPAY = uint256(keccak256("Repay(bytes32,address,address,uint256,uint256)"));
    uint256 internal constant TOPIC_SUPPLY_COLLATERAL =
        uint256(keccak256("SupplyCollateral(bytes32,address,address,uint256)"));
    uint256 internal constant TOPIC_WITHDRAW_COLLATERAL =
        uint256(keccak256("WithdrawCollateral(bytes32,address,address,address,uint256)"));
    uint256 internal constant TOPIC_LIQUIDATE =
        uint256(keccak256("Liquidate(bytes32,address,address,uint256,uint256,uint256,uint256,uint256)"));
    uint256 internal constant TOPIC_ACCRUE_INTEREST = uint256(keccak256("AccrueInterest(bytes32,uint256,uint256,uint256)"));
    uint256 internal constant TOPIC_PRICE_UPDATED = uint256(keccak256("PriceUpdated(uint256,uint256)"));

    /* LIMITS */
    uint256 public constant MAX_BATCH = 10; // borrowers per callback
    uint256 public constant MAX_SCAN = 100; // borrowers examined per scan
    uint64 public constant COOLDOWN_BLOCKS = 10; // origin blocks before the same borrower is requested again

    struct Pos {
        uint128 collateral;
        uint128 borrowShares;
        uint64 lastRequestBlock;
        uint64 index; // 1-based index into `borrowers`; zero when not tracked
    }

    uint256 public immutable ORIGIN_CHAIN_ID;
    address public immutable MORPHO;
    address public immutable ORACLE;
    address public immutable BACKSTOP;
    address public immutable OWNER;
    bytes32 public immutable MARKET_ID;
    uint256 public immutable LLTV;
    uint64 public immutable CALLBACK_GAS_BASE;
    uint64 public immutable CALLBACK_GAS_PER_BORROWER;

    MarketParams internal _params;

    uint256 public totalBorrowAssets;
    uint256 public totalBorrowShares;
    uint256 public price;
    /// @notice Origin-chain timestamp of the price above (from the oracle's own PriceUpdated event).
    uint256 public priceTimestamp;
    /// @notice Longest age, in seconds, of a price this contract will liquidate on. Zero disables the check.
    uint256 public maxPriceAge;
    uint256 public cursor;
    uint256 public callbacksRequested;

    address[] internal _borrowers;
    mapping(address => Pos) internal _pos;
    mapping(bytes32 => bool) public seen;

    event Mirrored(uint256 indexed topic0, address indexed borrower, uint256 totalBorrowAssets, uint256 totalBorrowShares);
    event PriceSeen(uint256 price);
    event Requested(uint256 indexed originBlock, uint256 borrowers, uint64 gasLimit);
    /// @notice A scan was skipped because the last known price is older than `maxPriceAge`. Nothing was liquidated.
    event StalePrice(uint256 price, uint256 priceTimestamp, uint256 ageSeconds);
    event MaxPriceAgeSet(uint256 maxPriceAge);

    error NotOwner();

    constructor(
        uint256 originChainId,
        address morpho,
        address backstop,
        MarketParams memory params,
        uint64 callbackGasBase,
        uint64 callbackGasPerBorrower
    ) payable {
        ORIGIN_CHAIN_ID = originChainId;
        MORPHO = morpho;
        ORACLE = params.oracle;
        BACKSTOP = backstop;
        OWNER = msg.sender;
        MARKET_ID = Id.unwrap(params.id());
        LLTV = params.lltv;
        CALLBACK_GAS_BASE = callbackGasBase;
        CALLBACK_GAS_PER_BORROWER = callbackGasPerBorrower;
        _params = params;

        uint256 marketTopic = uint256(MARKET_ID);
        SYSTEM.subscribe(originChainId, morpho, TOPIC_BORROW, marketTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, morpho, TOPIC_REPAY, marketTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, morpho, TOPIC_SUPPLY_COLLATERAL, marketTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, morpho, TOPIC_WITHDRAW_COLLATERAL, marketTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, morpho, TOPIC_LIQUIDATE, marketTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(originChainId, morpho, TOPIC_ACCRUE_INTEREST, marketTopic, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(
            originChainId, params.oracle, TOPIC_PRICE_UPDATED, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
        );
    }

    /* VIEWS */

    function borrowerCount() external view returns (uint256) {
        return _borrowers.length;
    }

    function borrowerAt(uint256 i) external view returns (address) {
        return _borrowers[i];
    }

    function positionOf(address borrower) external view returns (uint128 collateral, uint128 borrowShares) {
        Pos storage p = _pos[borrower];
        return (p.collateral, p.borrowShares);
    }

    /* OWNER: bootstrap a market that already has positions */

    /// @notice Loads a snapshot of existing positions. Call once, right after deployment, with Morpho's state at a
    /// block, before events after that block arrive. Anything wrong here only wastes callbacks.
    function seed(
        uint256 totalBorrowAssets_,
        uint256 totalBorrowShares_,
        uint256 price_,
        address[] calldata borrowers,
        uint128[] calldata collaterals,
        uint128[] calldata shares
    ) external {
        if (msg.sender != OWNER) revert NotOwner();
        totalBorrowAssets = totalBorrowAssets_;
        totalBorrowShares = totalBorrowShares_;
        price = price_;
        priceTimestamp = block.timestamp; // the snapshot is taken now, so the seeded price counts as fresh now
        for (uint256 i; i < borrowers.length; ++i) {
            Pos storage p = _pos[borrowers[i]];
            p.collateral = collaterals[i];
            p.borrowShares = shares[i];
            _track(borrowers[i], p);
        }
    }

    /// @notice Sets the longest price age (seconds) this contract will liquidate on. Zero turns the check off. Set it
    /// above the oracle's heartbeat (a Chainlink feed with a one hour heartbeat wants about two hours).
    function setMaxPriceAge(uint256 maxPriceAge_) external {
        if (msg.sender != OWNER) revert NotOwner();
        maxPriceAge = maxPriceAge_;
        emit MaxPriceAgeSet(maxPriceAge_);
    }

    /// @notice Pays outstanding fees to the system contract once the contract has REACT again.
    function coverDebt() external {
        _coverDebt();
    }

    /* REACTION */

    /// @notice Called by the Reactive Network system contract for each matching origin-chain log.
    function react(LogRecord calldata log) external override onlySystem {
        if (log.chainId != ORIGIN_CHAIN_ID) return;

        bytes32 key = keccak256(abi.encode(log.txHash, log.logIndex));
        if (seen[key]) return;
        seen[key] = true;

        if (log.contractAddress == ORACLE) {
            if (log.topic0 != TOPIC_PRICE_UPDATED) return;
            (uint256 newPrice, uint256 newTimestamp) = abi.decode(log.data, (uint256, uint256));
            price = newPrice;
            priceTimestamp = newTimestamp;
            emit PriceSeen(newPrice);
            _scan(log.blockNumber);
            return;
        }

        if (log.contractAddress != MORPHO || log.topic1 != uint256(MARKET_ID)) return;

        uint256 t = log.topic0;
        if (t == TOPIC_BORROW) {
            address onBehalf = address(uint160(log.topic2));
            (, uint256 assets, uint256 shares) = abi.decode(log.data, (address, uint256, uint256));
            Pos storage p = _pos[onBehalf];
            p.borrowShares += uint128(shares);
            totalBorrowAssets += assets;
            totalBorrowShares += shares;
            _track(onBehalf, p);
            emit Mirrored(t, onBehalf, totalBorrowAssets, totalBorrowShares);
        } else if (t == TOPIC_REPAY) {
            address onBehalf = address(uint160(log.topic3));
            (uint256 assets, uint256 shares) = abi.decode(log.data, (uint256, uint256));
            Pos storage p = _pos[onBehalf];
            p.borrowShares = uint128(_sub(p.borrowShares, shares));
            totalBorrowAssets = _sub(totalBorrowAssets, assets);
            totalBorrowShares = _sub(totalBorrowShares, shares);
            _untrackIfEmpty(onBehalf, p);
            emit Mirrored(t, onBehalf, totalBorrowAssets, totalBorrowShares);
        } else if (t == TOPIC_SUPPLY_COLLATERAL) {
            address onBehalf = address(uint160(log.topic3));
            uint256 assets = abi.decode(log.data, (uint256));
            Pos storage p = _pos[onBehalf];
            p.collateral += uint128(assets);
            _track(onBehalf, p);
            emit Mirrored(t, onBehalf, totalBorrowAssets, totalBorrowShares);
        } else if (t == TOPIC_WITHDRAW_COLLATERAL) {
            address onBehalf = address(uint160(log.topic2));
            (, uint256 assets) = abi.decode(log.data, (address, uint256));
            Pos storage p = _pos[onBehalf];
            p.collateral = uint128(_sub(p.collateral, assets));
            _untrackIfEmpty(onBehalf, p);
            emit Mirrored(t, onBehalf, totalBorrowAssets, totalBorrowShares);
        } else if (t == TOPIC_LIQUIDATE) {
            address borrower = address(uint160(log.topic3));
            (uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares)
            = abi.decode(log.data, (uint256, uint256, uint256, uint256, uint256));
            Pos storage p = _pos[borrower];
            p.borrowShares = uint128(_sub(p.borrowShares, repaidShares + badDebtShares));
            p.collateral = uint128(_sub(p.collateral, seizedAssets));
            totalBorrowAssets = _sub(_sub(totalBorrowAssets, repaidAssets), badDebtAssets);
            totalBorrowShares = _sub(totalBorrowShares, repaidShares + badDebtShares);
            _untrackIfEmpty(borrower, p);
            emit Mirrored(t, borrower, totalBorrowAssets, totalBorrowShares);
        } else if (t == TOPIC_ACCRUE_INTEREST) {
            (, uint256 interest,) = abi.decode(log.data, (uint256, uint256, uint256));
            totalBorrowAssets += interest;
            emit Mirrored(t, address(0), totalBorrowAssets, totalBorrowShares);
            if (interest > 0) _scan(log.blockNumber);
        }
    }

    /* INTERNALS */

    /// @dev Finds up to MAX_BATCH unhealthy borrowers (examining at most MAX_SCAN, rotating the start so a long list
    /// is covered over successive events) and requests one callback for them.
    function _scan(uint256 originBlock) internal {
        uint256 len = _borrowers.length;
        if (len == 0 || price == 0) return;
        // Stale price: an oracle that stopped updating (or an old log replayed) must not drive a liquidation. This also
        // guards the interest-triggered path, which reuses the stored price.
        uint256 maxAge = maxPriceAge;
        if (maxAge != 0 && block.timestamp > priceTimestamp + maxAge) {
            emit StalePrice(price, priceTimestamp, block.timestamp - priceTimestamp);
            return;
        }
        uint256 n = len < MAX_SCAN ? len : MAX_SCAN;
        uint256 start = cursor % len;

        address[] memory batch = new address[](MAX_BATCH);
        uint256 k;
        uint256 scanned;
        for (uint256 i; i < n && k < MAX_BATCH; ++i) {
            ++scanned;
            address b = _borrowers[(start + i) % len];
            Pos storage p = _pos[b];
            if (p.lastRequestBlock != 0 && originBlock < uint256(p.lastRequestBlock) + COOLDOWN_BLOCKS) continue;
            if (!HealthMath.isUnhealthy(p.borrowShares, p.collateral, totalBorrowAssets, totalBorrowShares, price, LLTV))
            {
                continue;
            }
            p.lastRequestBlock = uint64(originBlock);
            batch[k++] = b;
        }
        cursor = start + scanned;
        if (k == 0) return;

        assembly ("memory-safe") {
            mstore(batch, k)
        }
        uint64 gasLimit = CALLBACK_GAS_BASE + uint64(k) * CALLBACK_GAS_PER_BORROWER;
        // The network overwrites the first argument with this contract's address (the rvmId the destination checks).
        bytes memory payload = abi.encodeCall(Backstop.liquidateBatch, (address(0), _params, batch));
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: ORIGIN_CHAIN_ID, recipient: BACKSTOP, gasLimit: gasLimit, payload: payload
            })
        );
        ++callbacksRequested;
        emit Requested(originBlock, k, gasLimit);
    }

    function _track(address borrower, Pos storage p) internal {
        if (p.index == 0) {
            _borrowers.push(borrower);
            p.index = uint64(_borrowers.length);
        }
    }

    /// @dev Swap-and-pop removal once a borrower has neither debt nor collateral.
    function _untrackIfEmpty(address borrower, Pos storage p) internal {
        if (p.borrowShares != 0 || p.collateral != 0 || p.index == 0) return;
        uint256 i = p.index - 1;
        uint256 last = _borrowers.length - 1;
        if (i != last) {
            address moved = _borrowers[last];
            _borrowers[i] = moved;
            _pos[moved].index = uint64(i + 1);
        }
        _borrowers.pop();
        p.index = 0;
        borrower; // silence unused warning on purpose: removal is keyed by `p`
    }

    function _sub(uint256 a, uint256 b) internal pure returns (uint256) {
        return a > b ? a - b : 0;
    }
}
