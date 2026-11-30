// Shared building blocks for MCP tool files (kept separate so tool files
// don't import each other).
import { z } from 'zod'
import { logEvent } from '@/lib/logs'
import type { VerifiedKey } from './keys'

export type ToolCtx = { key: VerifiedKey }
export type Tool = {
  name: string
  description: string
  write: boolean
  schema: z.ZodObject<any>
  handler: (args: any, ctx: ToolCtx) => Promise<unknown>
}

export class ToolError extends Error {}
export const fail = (msg: string): never => { throw new ToolError(msg) }

export const audit = (ctx: ToolCtx, action: string, entity: string, entityId: string | null, metadata: Record<string, unknown>) =>
  (logEvent as any)(action, { actorEmail: `mcp:${ctx.key.name}`, entity, entityId, metadata, notify: false })

export const money = z.number().min(0).max(10_000_000)
