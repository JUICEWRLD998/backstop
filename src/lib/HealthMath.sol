// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { SharesMathLib } from "@morpho-blue/libraries/SharesMathLib.sol";
import { MathLib, WAD } from "@morpho-blue/libraries/MathLib.sol";
import {
    ORACLE_PRICE_SCALE,
    LIQUIDATION_CURSOR,
    MAX_LIQUIDATION_INCENTIVE_FACTOR
} from "@morpho-blue/libraries/ConstantsLib.sol";

/// @title HealthMath
/// @notice Morpho Blue's health and liquidation arithmetic, copied operation by operation from Morpho.sol so that
/// the reactive mirror and the destination contract reach the same verdict as Morpho itself.
library HealthMath {
    using SharesMathLib for uint256;
    using MathLib for uint256;

    /// @notice True when Morpho would reject the position as unhealthy (`_isHealthy` returns false).
    function isUnhealthy(
        uint256 borrowShares,
        uint256 collateral,
        uint256 totalBorrowAssets,
        uint256 totalBorrowShares,
        uint256 price,
        uint256 lltv
    ) internal pure returns (bool) {
        if (borrowShares == 0) return false;
        uint256 borrowed = borrowShares.toAssetsUp(totalBorrowAssets, totalBorrowShares);
        uint256 maxBorrow = collateral.mulDivDown(price, ORACLE_PRICE_SCALE).wMulDown(lltv);
        return maxBorrow < borrowed;
    }

    /// @notice Morpho's liquidation incentive factor: min(1.15, 1 / (1 - 0.3 * (1 - lltv))).
    function liquidationIncentiveFactor(uint256 lltv) internal pure returns (uint256) {
        uint256 uncapped = WAD.wDivDown(WAD - LIQUIDATION_CURSOR.wMulDown(WAD - lltv));
        return uncapped < MAX_LIQUIDATION_INCENTIVE_FACTOR ? uncapped : MAX_LIQUIDATION_INCENTIVE_FACTOR;
    }

    /// @notice Picks the liquidation call arguments: repay the whole debt when the collateral covers the incentive,
    /// otherwise seize all collateral (the remainder becomes bad debt).
    /// @return seizedAssets Argument for `liquidate` (zero when repaying by shares).
    /// @return repaidShares Argument for `liquidate` (zero when seizing by assets).
    /// @return expectedSeized Collateral Morpho will transfer to the liquidator.
    function liquidationArgs(
        uint256 borrowShares,
        uint256 collateral,
        uint256 totalBorrowAssets,
        uint256 totalBorrowShares,
        uint256 price,
        uint256 lltv
    ) internal pure returns (uint256 seizedAssets, uint256 repaidShares, uint256 expectedSeized) {
        uint256 seizeForFullRepay = borrowShares.toAssetsDown(totalBorrowAssets, totalBorrowShares)
            .wMulDown(liquidationIncentiveFactor(lltv)).mulDivDown(ORACLE_PRICE_SCALE, price);
        if (seizeForFullRepay <= collateral) return (0, borrowShares, seizeForFullRepay);
        return (collateral, 0, collateral);
    }
}
