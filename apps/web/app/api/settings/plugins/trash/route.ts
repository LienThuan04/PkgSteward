import { respondWithEnvelope } from "@/lib/api/route-response"
import { listPluginTrash } from "@/lib/api/settings/settings"

export const dynamic = "force-dynamic"

export async function GET(request: Request): Promise<Response> {
  return respondWithEnvelope(request, () => listPluginTrash(request.signal))
}
