import { readJsonBody, respondWithEnvelope } from "@/lib/api/route-response"
import { undoSettings } from "@/lib/api/settings/settings"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, async () => {
    const body = await readJsonBody<{ expectedCurrentHash: string }>(request)
    return undoSettings({ expectedCurrentHash: body.expectedCurrentHash })
  })
}
