import { readState } from "@/lib/chain"

export const dynamic = "force-dynamic"

export async function GET() {
  try {
    const state = await readState()
    return Response.json(state, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "read failed" },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    )
  }
}
