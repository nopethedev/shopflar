import { EVENTS } from '@/lib/events-catalog'

// GET /api/v1/events — public catalog of webhook / Flow event names and payload fields
export async function GET() {
  return Response.json({ data: EVENTS })
}
