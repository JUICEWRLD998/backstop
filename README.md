# Backstop

Morpho Blue markets that liquidate their own underwater loans about a second after the price moves, with no keeper
server and no keeper key. Built for the Reactive Omni Buildathon, track Every Second Counts.

Author: Mustapha Fadhlullah, independent security researcher.

## What it does

A reactive contract on Reactive Lasna watches a Morpho Blue market on Base Sepolia. When the oracle price changes,
it asks the `Backstop` contract on Base Sepolia, through the Reactive callback, to liquidate each watched borrower.
`Backstop` does not trust the request: it re-reads the position and the oracle from Morpho and liquidates only when
Morpho itself would call the loan unhealthy. A stale or duplicated callback is a harmless no-op.

```
Base Sepolia                                   Reactive Lasna
 DemoOracle.setPrice() ── PriceUpdated log ──▶ BackstopReactive.react()
                                                  │ requestCallbackV_1_0
 Backstop.liquidateIfUnhealthy() ◀── callback proxy ┘
   └─ re-check health on Morpho ─▶ Morpho.liquidate()
```

## Proof of the loop (P0, 2026-12-02)

| Step | Chain | Transaction |
|---|---|---|
| Price push 2000 to 1900 | Base Sepolia | `0xe9d0da137870954854d636356e5ad844c25b8cd3f12b0b21d93671edca50c6c5` |
| Reactive transaction | Lasna | `0x432e514ebb94fa516b13757a62c6c8cec12c90dd76e8d5a0b5a150550060c871` |
| Callback and liquidation | Base Sepolia | `0x0f242182d83a4be9440b06766e43ebfb4b7dbed3c73fd5fa5073ef86f8c3cfd4` |

The borrower's debt went from 1500 to 0 and the seized collateral matches Morpho's incentive formula. The price
transaction and the liquidation are 1.4 s apart (block timestamps). Details and addresses: [`P0.md`](P0.md).

## Repository layout

- `src/Backstop.sol`: destination liquidator (callback proxy only, re-checks health on Morpho).
- `src/BackstopReactive.sol`: reactive contract on Lasna (subscribes to the oracle, requests callbacks).
- `src/DemoOracle.sol`, `src/mocks/MockERC20.sol`: demo market inputs on testnet.
- `script/DeployBase.s.sol`, `script/DeployLasna.s.sol`: deployment.
- `test/Backstop.fork.t.sol`: runs `Backstop` against the real Morpho on a Base Sepolia fork.
- `deployments/*.json`: deployed addresses, read by the scripts and the dashboard.
- `app/`: Next.js dashboard.

## Run it

```shell
forge build
forge test                 # forks Base Sepolia
cp .env.example .env       # set DEPLOYER_PRIVATE_KEY (testnet only)
forge script script/DeployBase.s.sol --rpc-url base_sepolia --broadcast
forge script script/DeployLasna.s.sol --rpc-url lasna --broadcast
```

## Status

P0 (risk spike) passed. P1 (skeleton) done except the Vercel deploy. Next: position mirror from Morpho events, swap leg, bonus to
lenders, 30-run latency benchmark against a polling keeper.
