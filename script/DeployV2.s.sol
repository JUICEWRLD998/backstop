// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IMorpho, Id, MarketParams } from "@morpho-blue/interfaces/IMorpho.sol";
import { MarketParamsLib } from "@morpho-blue/libraries/MarketParamsLib.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { Backstop } from "../src/Backstop.sol";
import { DemoOracle } from "../src/DemoOracle.sol";
import { MockERC20 } from "../src/mocks/MockERC20.sol";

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

/// @notice P2 deployment on Base Sepolia: a fresh market, the v2 Backstop wired to a real Uniswap v3 pool priced at
/// 1900, and no borrowers yet (the reactive contract must see their Borrow events, so they open after it is deployed).
contract DeployV2 is Script {
    using MarketParamsLib for MarketParams;

    IMorpho constant MORPHO = IMorpho(0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb);
    address constant IRM = 0x46415998764C29aB2a25CbeA6254146D50D22687;
    address payable constant CALLBACK_PROXY = payable(0x476F44b11F5C942c58f4c8E3d0300E5710743585);
    address constant SWAP_ROUTER = 0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4;
    address constant POSITION_MANAGER = 0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2;
    uint24 constant POOL_FEE = 3000;

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address me = vm.addr(pk);
        vm.startBroadcast(pk);

        MockERC20 loan = new MockERC20("Backstop Loan", "bLOAN");
        MockERC20 coll = new MockERC20("Backstop Collateral", "bCOLL");
        DemoOracle oracle = new DemoOracle(2000e36);
        MarketParams memory params = MarketParams(address(loan), address(coll), address(oracle), IRM, 0.77e18);
        MORPHO.createMarket(params);

        loan.mint(me, 3_000_000e18);
        loan.approve(address(MORPHO), type(uint256).max);
        MORPHO.supply(params, 1_000_000e18, 0, me, "");

        Backstop backstop = new Backstop(IPayable(CALLBACK_PROXY), MORPHO, me);
        backstop.setSwap(SWAP_ROUTER, POOL_FEE, address(coll));
        backstop.setBonusBeneficiary(me);
        backstop.approveLoanToken(address(loan));

        _createPool(loan, coll, me);
        vm.stopBroadcast();

        vm.writeFile(
            "deployments/base-sepolia.json",
            string.concat(
                "{\n",
                '  "chainId": 84532,\n',
                '  "rpc": "https://sepolia.base.org",\n',
                '  "morpho": "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",\n',
                '  "irm": "0x46415998764C29aB2a25CbeA6254146D50D22687",\n',
                '  "callbackProxy": "0x476F44b11F5C942c58f4c8E3d0300E5710743585",\n',
                '  "swapRouter": "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4",\n',
                '  "loanToken": "',
                vm.toString(address(loan)),
                '",\n',
                '  "collateralToken": "',
                vm.toString(address(coll)),
                '",\n',
                '  "oracle": "',
                vm.toString(address(oracle)),
                '",\n',
                '  "backstop": "',
                vm.toString(address(backstop)),
                '",\n',
                '  "lltv": "770000000000000000",\n',
                '  "marketId": "',
                vm.toString(Id.unwrap(params.id())),
                '",\n',
                '  "bonusBeneficiary": "',
                vm.toString(me),
                '",\n',
                '  "note": "P2 deployment (v2 contracts, Uniswap pool at 1900)."\n',
                "}\n"
            )
        );

        console.log("loan", address(loan));
        console.log("coll", address(coll));
        console.log("oracle", address(oracle));
        console.log("backstop", address(backstop));
        console.logBytes32(Id.unwrap(params.id()));
    }

    function _createPool(MockERC20 loan, MockERC20 coll, address me) internal {
        bool collIsToken0 = address(coll) < address(loan);
        (address t0, address t1) = collIsToken0 ? (address(coll), address(loan)) : (address(loan), address(coll));
        // price of token1 in token0 is 1900 when coll is token0, else 1/1900
        uint160 sqrtP = collIsToken0 ? uint160(_sqrt(1900 << 192)) : uint160(_sqrt((uint256(1) << 192) / 1900));
        IPositionManager(POSITION_MANAGER).createAndInitializePoolIfNecessary(t0, t1, POOL_FEE, sqrtP);

        uint256 collAmt = 1_000e18;
        uint256 loanAmt = 1_900_000e18;
        coll.mint(me, collAmt);
        coll.approve(POSITION_MANAGER, type(uint256).max);
        loan.approve(POSITION_MANAGER, type(uint256).max);
        (uint256 a0, uint256 a1) = collIsToken0 ? (collAmt, loanAmt) : (loanAmt, collAmt);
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
                recipient: me,
                deadline: block.timestamp + 1 hours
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
}
