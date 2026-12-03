import raw from "../data/loops.json"

// Written by script/export-ui.ts from data/loops.csv and the Filled events at each liquidation block.
export type Loop = (typeof raw)["loops"][number]
export const loopsData = raw
