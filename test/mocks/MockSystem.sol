// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";

/// @notice Stand-in for the Reactive system contract (0x8888...8888) in tests: records subscriptions and callbacks.
contract MockSystem {
    struct Callback {
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
    }

    Callback[] internal _callbacks;
    uint256 public subscriptions;

    function subscribe(uint256, address, uint256, uint256, uint256, uint256) external {
        ++subscriptions;
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external { }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory config) external {
        _callbacks.push(Callback(config.chainId, config.recipient, config.gasLimit, config.payload));
    }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function count() external view returns (uint256) {
        return _callbacks.length;
    }

    function at(uint256 i) external view returns (Callback memory) {
        return _callbacks[i];
    }
}
