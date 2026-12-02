// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title DemoOracle
/// @notice Morpho-compatible oracle whose price the owner can push, used for the demo price shock.
/// @dev `price()` follows Morpho's IOracle: the price of 1 unit of collateral in loan-token units, scaled by 1e36
/// (both demo tokens use 18 decimals). Every update emits `PriceUpdated`, which the reactive contract subscribes to.
contract DemoOracle {
    address public immutable owner;
    uint256 public price;

    event PriceUpdated(uint256 price, uint256 timestamp);

    error NotOwner();

    constructor(uint256 initialPrice) {
        owner = msg.sender;
        price = initialPrice;
        emit PriceUpdated(initialPrice, block.timestamp);
    }

    function setPrice(uint256 newPrice) external {
        if (msg.sender != owner) revert NotOwner();
        price = newPrice;
        emit PriceUpdated(newPrice, block.timestamp);
    }
}
