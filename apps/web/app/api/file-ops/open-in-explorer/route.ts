import { openInExplorer } from "@/lib/api/file-ops/file-ops"
import { ApiError } from "@/lib/api/response"
import { readJsonBody, respondWithEnvelope } from "@/lib/api/route-response"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, async () => {
    const body = await readJsonBody<{ path?: unknown }>(request)
    if (
      typeof body !== "object" ||
      body === null ||
      typeof body.path !== "string" ||
      body.path.trim() === ""
    ) {
      throw new ApiError(400, "The request body must include a string path.", "VALIDATION_ERROR")
    }
    return openInExplorer(body.path)
  })
}
