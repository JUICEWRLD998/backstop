// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractReactive } from "@reactive/src/base/AbstractReactive.sol";
import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { MarketParams } from "@morpho-blue/interfaces/IMorpho.sol";
import { Backstop } from "./Backstop.sol";

/// @title BackstopReactive
/// @notice Reactive contract on Reactive Network. Watches a price oracle on the origin chain and, on every price
/// update, asks the `Backstop` contract on that chain to liquidate each watched borrower if Morpho says unhealthy.
/// @dev P0 version: one market, a fixed borrower list set at deployment. The destination re-checks health, so a
/// callback for a healthy borrower costs gas but moves no funds.
contract BackstopReactive is AbstractReactive {
    uint256 public immutable ORIGIN_CHAIN_ID;
    address public immutable ORACLE;
    address public immutable BACKSTOP;
    uint64 public immutable CALLBACK_GAS_LIMIT;

    MarketParams internal _params;
    address[] internal _borrowers;

    uint256 public reactions;

    event Reacted(uint256 indexed price, uint256 borrowers, uint256 reactions);

    /// @dev keccak256("PriceUpdated(uint256,uint256)")
    uint256 internal constant PRICE_UPDATED_TOPIC = uint256(keccak256("PriceUpdated(uint256,uint256)"));

    constructor(
        uint256 originChainId,
        address oracle,
        address backstop,
        MarketParams memory params,
        address[] memory borrowers,
        uint64 callbackGasLimit
    ) payable {
        ORIGIN_CHAIN_ID = originChainId;
        ORACLE = oracle;
        BACKSTOP = backstop;
        CALLBACK_GAS_LIMIT = callbackGasLimit;
        _params = params;
        _borrowers = borrowers;

        SYSTEM.subscribe(
            originChainId, oracle, PRICE_UPDATED_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
        );
    }

    /// @notice Called by the Reactive Network system contract for each matching origin-chain log.
    function react(LogRecord calldata log) external override onlySystem {
        if (log.chainId != ORIGIN_CHAIN_ID || log.contractAddress != ORACLE || log.topic0 != PRICE_UPDATED_TOPIC) {
            return;
        }
        (uint256 price,) = abi.decode(log.data, (uint256, uint256));
        uint256 count = _borrowers.length;
        ++reactions;

        for (uint256 i; i < count; ++i) {
            // The first argument is overwritten with this contract's address by the network.
            bytes memory payload = abi.encodeCall(Backstop.liquidateIfUnhealthy, (address(0), _params, _borrowers[i]));
            SYSTEM.requestCallbackV_1_0(
                ISystemContract.CallbackConfiguration_V_1_0({
                    chainId: ORIGIN_CHAIN_ID, recipient: BACKSTOP, gasLimit: CALLBACK_GAS_LIMIT, payload: payload
                })
            );
        }
        emit Reacted(price, count, reactions);
    }

    /// @notice Pays outstanding fees to the system contract once the contract has REACT again.
    function coverDebt() external {
        _coverDebt();
    }
}
