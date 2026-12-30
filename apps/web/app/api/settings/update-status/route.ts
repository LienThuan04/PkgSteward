import { respondWithEnvelope } from "@/lib/api/route-response"
import { getUpdateStatus } from "@/lib/api/settings/settings"

export const dynamic = "force-dynamic"

export async function GET(request: Request): Promise<Response> {
  return respondWithEnvelope(request, () => getUpdateStatus(request.signal))
}
