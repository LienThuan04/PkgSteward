import { readJsonBody, respondWithEnvelope } from "@/lib/api/route-response"
import { executePluginRollback } from "@/lib/api/settings/settings"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, async () => {
    const body = await readJsonBody<{ previewId: string; confirm: boolean }>(request)
    return executePluginRollback({ previewId: body.previewId, confirm: body.confirm })
  })
}
