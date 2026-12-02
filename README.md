# Backstop

Morpho Blue markets that liquidate their own underwater loans about two seconds after the price moves, with the
liquidation bonus paid to the market's lenders. Built for the Reactive Omni Buildathon (Every Second Counts track).

Status: in progress. A reactive contract on Reactive Lasna watches a Morpho Blue market on Base Sepolia and, when a
borrower becomes unhealthy, triggers a callback that liquidates the position. No server and no keeper key.

See `P0.md` for the verified addresses and the first end-to-end loop.
