// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { IMorpho, Id, MarketParams, Position, Market } from "@morpho-blue/interfaces/IMorpho.sol";
import { IOracle } from "@morpho-blue/interfaces/IOracle.sol";
import { MarketParamsLib } from "@morpho-blue/libraries/MarketParamsLib.sol";
import { SharesMathLib } from "@morpho-blue/libraries/SharesMathLib.sol";
import { MathLib, WAD } from "@morpho-blue/libraries/MathLib.sol";
import {
    ORACLE_PRICE_SCALE,
    LIQUIDATION_CURSOR,
    MAX_LIQUIDATION_INCENTIVE_FACTOR
} from "@morpho-blue/libraries/ConstantsLib.sol";

interface IERC20Minimal {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @title Backstop
/// @notice Destination-chain liquidator for Morpho Blue markets, triggered by a reactive contract on Reactive Network.
/// @dev Trust model: only the Reactive callback proxy can call `liquidateIfUnhealthy`, and only for the configured
/// reactive contract (the `rvmId` the network injects as the first argument). Even then the contract never trusts the
/// request: it re-reads the position and the oracle from Morpho and liquidates only a position that Morpho itself
/// considers unhealthy, so a stale or duplicated callback is a harmless no-op.
contract Backstop is AbstractPayer {
    using MarketParamsLib for MarketParams;
    using SharesMathLib for uint256;
    using MathLib for uint256;

    enum Reason {
        NoDebt,
        Healthy
    }

    IMorpho public immutable MORPHO;
    address public immutable OWNER;
    address public reactiveSender;

    event ReactiveSenderSet(address indexed reactiveSender);
    event Liquidated(
        Id indexed id, address indexed borrower, uint256 seizedAssets, uint256 repaidAssets, uint256 timestamp
    );
    event Skipped(Id indexed id, address indexed borrower, Reason reason, uint256 timestamp);
    event Failed(Id indexed id, address indexed borrower, bytes reason, uint256 timestamp);

    error Unauthorized();

    modifier onlyOwner() {
        if (msg.sender != OWNER) revert Unauthorized();
        _;
    }

    /// @param callbackProxy_ The Reactive callback proxy on this chain.
    /// @param morpho_ The Morpho Blue instance.
    /// @param owner_ Account that configures the contract.
    constructor(IPayable callbackProxy_, IMorpho morpho_, address owner_) payable AbstractPayer(callbackProxy_) {
        MORPHO = morpho_;
        OWNER = owner_;
    }

    /// @notice Sets the reactive contract (on Reactive Network) allowed to trigger liquidations.
    function setReactiveSender(address reactiveSender_) external onlyOwner {
        reactiveSender = reactiveSender_;
        emit ReactiveSenderSet(reactiveSender_);
    }

    /// @notice Lets Morpho pull the loan token for repayments from this contract's reserve.
    function approveLoanToken(address loanToken) external onlyOwner {
        IERC20Minimal(loanToken).approve(address(MORPHO), type(uint256).max);
    }

    /// @notice Recovers tokens held by this contract (reserve and seized collateral).
    function rescue(address token, address to, uint256 amount) external onlyOwner {
        IERC20Minimal(token).transfer(to, amount);
    }

    /// @notice Settles any debt to the callback proxy, so that callbacks are delivered again.
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Callback entry point. Liquidates `borrower` if, and only if, Morpho reports the position unhealthy.
    /// @param rvmId Address of the reactive contract, injected by the Reactive Network in place of the first argument.
    function liquidateIfUnhealthy(address rvmId, MarketParams memory params, address borrower)
        external
        onlyServiceProvider
    {
        if (rvmId != reactiveSender) revert Unauthorized();

        Id id = params.id();
        MORPHO.accrueInterest(params);

        Position memory position = MORPHO.position(id, borrower);
        if (position.borrowShares == 0) {
            emit Skipped(id, borrower, Reason.NoDebt, block.timestamp);
            return;
        }

        Market memory market = MORPHO.market(id);
        uint256 price = IOracle(params.oracle).price();
        uint256 borrowed =
            uint256(position.borrowShares).toAssetsUp(market.totalBorrowAssets, market.totalBorrowShares);
        uint256 maxBorrow = uint256(position.collateral).mulDivDown(price, ORACLE_PRICE_SCALE).wMulDown(params.lltv);

        // Same test as Morpho's own `_isHealthy`: a position at or under its limit is never liquidated.
        if (maxBorrow >= borrowed) {
            emit Skipped(id, borrower, Reason.Healthy, block.timestamp);
            return;
        }

        // Repay the whole debt when the collateral covers the incentive; otherwise seize all collateral (bad debt).
        uint256 lif = _liquidationIncentiveFactor(params.lltv);
        uint256 debtAssetsDown =
            uint256(position.borrowShares).toAssetsDown(market.totalBorrowAssets, market.totalBorrowShares);
        uint256 seizeForFullRepay = debtAssetsDown.wMulDown(lif).mulDivDown(ORACLE_PRICE_SCALE, price);

        uint256 seizedAssets;
        uint256 repaidShares;
        if (seizeForFullRepay <= position.collateral) {
            repaidShares = position.borrowShares;
        } else {
            seizedAssets = position.collateral;
        }

        try MORPHO.liquidate(params, borrower, seizedAssets, repaidShares, "") returns (
            uint256 seized, uint256 repaid
        ) {
            emit Liquidated(id, borrower, seized, repaid, block.timestamp);
        } catch (bytes memory reason) {
            emit Failed(id, borrower, reason, block.timestamp);
        }
    }

    /// @dev Morpho's liquidation incentive factor: min(1.15, 1 / (1 - 0.3 * (1 - lltv))).
    function _liquidationIncentiveFactor(uint256 lltv) internal pure returns (uint256) {
        uint256 uncapped = WAD.wDivDown(WAD - LIQUIDATION_CURSOR.wMulDown(WAD - lltv));
        return uncapped < MAX_LIQUIDATION_INCENTIVE_FACTOR ? uncapped : MAX_LIQUIDATION_INCENTIVE_FACTOR;
    }
}
