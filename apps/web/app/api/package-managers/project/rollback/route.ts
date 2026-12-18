import { executePmRollback } from "@/lib/api/package-managers/package-managers"
import { readJsonBody, respondWithEnvelope } from "@/lib/api/route-response"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, async () => {
    const body = await readJsonBody<{ previewId: string; confirm: true }>(request)
    return executePmRollback({ previewId: body.previewId, confirm: body.confirm })
  })
}
