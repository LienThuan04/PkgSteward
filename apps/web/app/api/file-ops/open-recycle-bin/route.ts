import { openRecycleBin } from "@/lib/api/file-ops/file-ops"
import { respondWithEnvelope } from "@/lib/api/route-response"

export async function POST(request: Request): Promise<Response> {
  return respondWithEnvelope(request, () => openRecycleBin())
}
