import { respondWithEnvelope } from "@/lib/api/route-response"
import { refreshUpdateStatus } from "@/lib/api/settings/settings"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, () => refreshUpdateStatus(request.signal))
}
