import { readJsonBody, respondWithEnvelope } from "@/lib/api/route-response"
import { previewPluginRollback } from "@/lib/api/settings/settings"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, async () => {
    const body = await readJsonBody<{ opId: string }>(request)
    return previewPluginRollback({ opId: body.opId })
  })
}
