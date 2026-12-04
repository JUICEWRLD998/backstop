// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { IMorpho, Id, MarketParams, Position, Market } from "@morpho-blue/interfaces/IMorpho.sol";
import { IMorphoLiquidateCallback } from "@morpho-blue/interfaces/IMorphoCallbacks.sol";
import { IOracle } from "@morpho-blue/interfaces/IOracle.sol";
import { MarketParamsLib } from "@morpho-blue/libraries/MarketParamsLib.sol";
import { HealthMath } from "./lib/HealthMath.sol";
import { ISwapRouter } from "./interfaces/ISwapRouter.sol";

interface IERC20Minimal {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title Backstop
/// @notice Destination-chain liquidator for Morpho Blue markets, triggered by a reactive contract on Reactive Network.
/// @dev Trust model: only the Reactive callback proxy can call `liquidateBatch`, and only for the configured reactive
/// contract (the `rvmId` the network injects as the first argument). Even then nothing in the request is trusted:
/// every position is re-read from Morpho and liquidated only if Morpho itself reports it unhealthy, so a stale,
/// duplicated or forged-by-mirror-error callback is a harmless `Skipped`.
///
/// Funding of the repayment, in order: (1) swap the seized collateral through Uniswap v3 inside Morpho's liquidation
/// callback, which needs no capital; (2) if the swap is unavailable or too small, repay from the loan-token reserve
/// held here (reserve mode) and keep the collateral. Any loan token left over after a swap is the liquidation
/// bonus and is supplied to Morpho on behalf of `bonusBeneficiary`, which earns it as a supply position (it is not split across lenders).
contract Backstop is AbstractPayer, IMorphoLiquidateCallback {
    using MarketParamsLib for MarketParams;

    enum Reason {
        NoDebt,
        Healthy
    }

    enum Mode {
        Swap,
        Reserve
    }

    IMorpho public immutable MORPHO;
    address public immutable OWNER;

    address public reactiveSender;
    ISwapRouter public swapRouter;
    uint24 public swapFee;
    address public bonusBeneficiary;

    uint256 private _expectedSeized;
    bool private _inLiquidation;
    bool private _swapped;

    event ReactiveSenderSet(address indexed reactiveSender);
    event SwapConfigSet(address indexed router, uint24 fee);
    event BonusBeneficiarySet(address indexed beneficiary);
    event Filled(
        Id indexed id,
        address indexed borrower,
        uint256 seizedAssets,
        uint256 repaidAssets,
        uint256 bonusSupplied,
        Mode mode,
        uint256 timestamp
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

    /* OWNER CONFIGURATION */

    /// @notice Sets the reactive contract (on Reactive Network) allowed to trigger liquidations.
    function setReactiveSender(address reactiveSender_) external onlyOwner {
        reactiveSender = reactiveSender_;
        emit ReactiveSenderSet(reactiveSender_);
    }

    /// @notice Enables the swap leg for a market's collateral. A zero `router_` disables it (reserve mode only).
    function setSwap(address router_, uint24 fee_, address collateralToken) external onlyOwner {
        swapRouter = ISwapRouter(router_);
        swapFee = fee_;
        if (router_ != address(0)) IERC20Minimal(collateralToken).approve(router_, type(uint256).max);
        emit SwapConfigSet(router_, fee_);
    }

    /// @notice Sets who receives the liquidation bonus as a Morpho supply position. Zero keeps it in this contract.
    function setBonusBeneficiary(address beneficiary) external onlyOwner {
        bonusBeneficiary = beneficiary;
        emit BonusBeneficiarySet(beneficiary);
    }

    /// @notice Lets Morpho pull the loan token (repayments and bonus supply) from this contract.
    function approveLoanToken(address loanToken) external onlyOwner {
        IERC20Minimal(loanToken).approve(address(MORPHO), type(uint256).max);
    }

    /// @notice Recovers tokens held by this contract (reserve and retained collateral).
    function rescue(address token, address to, uint256 amount) external onlyOwner {
        IERC20Minimal(token).transfer(to, amount);
    }

    /// @notice Settles any debt to the callback proxy, so that callbacks are delivered again.
    function coverDebt() external {
        _coverDebt();
    }

    /* CALLBACK ENTRY POINT */

    /// @notice Liquidates each borrower that Morpho reports unhealthy. One failing borrower never blocks the others.
    /// @param rvmId Address of the reactive contract, injected by the Reactive Network in place of the first argument.
    function liquidateBatch(address rvmId, MarketParams memory params, address[] calldata borrowers)
        external
        onlyServiceProvider
    {
        if (rvmId != reactiveSender) revert Unauthorized();

        Id id = params.id();
        MORPHO.accrueInterest(params);
        uint256 price = IOracle(params.oracle).price();

        for (uint256 i; i < borrowers.length; ++i) {
            _liquidateOne(params, id, borrowers[i], price);
        }
    }

    function _liquidateOne(MarketParams memory params, Id id, address borrower, uint256 price) internal {
        Position memory position = MORPHO.position(id, borrower);
        if (position.borrowShares == 0) {
            emit Skipped(id, borrower, Reason.NoDebt, block.timestamp);
            return;
        }

        Market memory market = MORPHO.market(id);
        if (!HealthMath.isUnhealthy(
                position.borrowShares,
                position.collateral,
                market.totalBorrowAssets,
                market.totalBorrowShares,
                price,
                params.lltv
            )) {
            emit Skipped(id, borrower, Reason.Healthy, block.timestamp);
            return;
        }

        (uint256 seizedAssets, uint256 repaidShares, uint256 expectedSeized) = HealthMath.liquidationArgs(
            position.borrowShares,
            position.collateral,
            market.totalBorrowAssets,
            market.totalBorrowShares,
            price,
            params.lltv
        );

        uint256 loanBefore = IERC20Minimal(params.loanToken).balanceOf(address(this));
        _expectedSeized = expectedSeized;
        _swapped = false;
        _inLiquidation = true;

        try MORPHO.liquidate(params, borrower, seizedAssets, repaidShares, abi.encode(params)) returns (
            uint256 seized, uint256 repaid
        ) {
            _inLiquidation = false;
            uint256 bonus;
            Mode mode = Mode.Reserve;
            if (_swapped) {
                mode = Mode.Swap;
                uint256 loanAfter = IERC20Minimal(params.loanToken).balanceOf(address(this));
                if (loanAfter > loanBefore) bonus = _supplyBonus(params, loanAfter - loanBefore);
            }
            emit Filled(id, borrower, seized, repaid, bonus, mode, block.timestamp);
        } catch (bytes memory reason) {
            _inLiquidation = false;
            emit Failed(id, borrower, reason, block.timestamp);
        }
    }

    /// @dev Supplies the bonus to Morpho for the beneficiary. Returns the amount supplied (zero if not configured).
    function _supplyBonus(MarketParams memory params, uint256 amount) internal returns (uint256) {
        address beneficiary = bonusBeneficiary;
        if (beneficiary == address(0)) return 0;
        try MORPHO.supply(params, amount, 0, beneficiary, "") returns (uint256 supplied, uint256) {
            return supplied;
        } catch {
            return 0;
        }
    }

    /// @inheritdoc IMorphoLiquidateCallback
    /// @dev Morpho has already sent the seized collateral here. Convert it to the loan token so Morpho can pull the
    /// repayment. If the swap fails or returns too little, do nothing: Morpho then pulls from the reserve.
    function onMorphoLiquidate(uint256 repaidAssets, bytes calldata data) external {
        if (msg.sender != address(MORPHO) || !_inLiquidation) revert Unauthorized();
        if (address(swapRouter) == address(0)) return;

        MarketParams memory params = abi.decode(data, (MarketParams));
        try swapRouter.exactInputSingle(
            ISwapRouter.ExactInputSingleParams({
                tokenIn: params.collateralToken,
                tokenOut: params.loanToken,
                fee: swapFee,
                recipient: address(this),
                amountIn: _expectedSeized,
                amountOutMinimum: repaidAssets,
                sqrtPriceLimitX96: 0
            })
        ) returns (
            uint256
        ) {
            _swapped = true;
        } catch { }
    }
}
