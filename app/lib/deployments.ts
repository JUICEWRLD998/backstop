// Mirrors ../deployments/base-sepolia.json and lasna.json (the Vercel root is app/, so the JSON cannot be imported).
export const BASE_SEPOLIA = {
  chainId: 84532,
  rpc: "https://sepolia.base.org",
  explorer: "https://sepolia.basescan.org",
  morpho: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
  callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
  loanToken: "0x3da65E30d8D04230773Bc66A0275578d7b047EC7",
  collateralToken: "0x88F7409Ce3109736200fE30B910eB0a89Beb8c19",
  oracle: "0xF56bF17003859C13AF4004CbDbD210759EfAe9FF",
  backstop: "0x14Bd9228F5f3D0A7845fED399470b20B7f64F882",
  lltv: BigInt("770000000000000000"),
  marketId:
    "0x0f8389cb63ee366355cb9a70dbb842d628ce0d431456bee3ae5a394e1769eafd",
  borrower: "0x514BC58748dC54a0D6e1089900d6F27C0E6CC866",
} as const

export const LASNA = {
  chainId: 5318007,
  explorer: "https://lasna.reactscan.net",
  backstopReactive: "0xCC5934c45d2a12Ce6076e3dE641C747310835660",
} as const

export const P0_TXS = {
  price: "0xe9d0da137870954854d636356e5ad844c25b8cd3f12b0b21d93671edca50c6c5",
  reactive:
    "0x432e514ebb94fa516b13757a62c6c8cec12c90dd76e8d5a0b5a150550060c871",
  liquidation:
    "0x0f242182d83a4be9440b06766e43ebfb4b7dbed3c73fd5fa5073ef86f8c3cfd4",
} as const
