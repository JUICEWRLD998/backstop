// Mirrors ../deployments/base-sepolia.json and lasna.json (the Vercel root is app/, so the JSON cannot be imported).
export const BASE_SEPOLIA = {
  chainId: 84532,
  rpc: "https://sepolia.base.org",
  explorer: "https://sepolia.basescan.org",
  morpho: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
  callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
  loanToken: "0xF380c5a98eF9E62bC55c3f69713f227572004279",
  collateralToken: "0xA59422726C11db5dd8FE0A478AD41Bbe47e743C9",
  oracle: "0xCC5934c45d2a12Ce6076e3dE641C747310835660",
  backstop: "0xcF1a7aA921f40F9Df0492Dc2Ba34b3E8EA5492c8",
  lltv: BigInt("770000000000000000"),
  marketId:
    "0x63c511f86b34557767c7275d565a1ae4a060225712d12df9d9355d700aff6ea1",
  borrower: "0x77053d4bC65B2B5ab3343aa7F97192223e8Fc6A9",
} as const

export const LASNA = {
  chainId: 5318007,
  explorer: "https://lasna.reactscan.net",
  backstopReactive: "0xF380c5a98eF9E62bC55c3f69713f227572004279",
} as const

export const P0_TXS = {
  price: "0xe9d0da137870954854d636356e5ad844c25b8cd3f12b0b21d93671edca50c6c5",
  reactive:
    "0x432e514ebb94fa516b13757a62c6c8cec12c90dd76e8d5a0b5a150550060c871",
  liquidation:
    "0x0f242182d83a4be9440b06766e43ebfb4b7dbed3c73fd5fa5073ef86f8c3cfd4",
} as const
