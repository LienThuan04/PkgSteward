import { readJsonBody, respondWithEnvelope } from "@/lib/api/route-response"
import { executeUpdateApply } from "@/lib/api/settings/settings"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, async () =>
    executeUpdateApply(
      await readJsonBody<{ previewId: string; confirm: boolean }>(request),
      request.signal
    )
  )
}
