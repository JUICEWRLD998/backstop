# Backstop dashboard

Next.js app that shows the Backstop demo market and the recorded loops.

- `/` reads the live Morpho market, the oracle price and the Backstop fills from Base Sepolia through `/api/state`
  (polled every 2 s), and the reactive contract's borrower mirror from Lasna.
- `/loops` shows every recorded loop with its three transaction links, the latency figures and the polling comparison.

```shell
npm install
npm run dev      # http://localhost:3000
npm run build
```

The recorded loops come from `data/loops.json`, produced from `../data/loops.csv` by
`node --env-file=../.env ../script/export-ui.ts`. Contract addresses are copied by hand into `lib/deployments.ts`
(the app cannot import `../deployments/*.json`); update both when a contract is redeployed.
