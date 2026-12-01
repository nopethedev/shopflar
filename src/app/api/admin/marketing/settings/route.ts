import { z } from 'zod'
import { adminRoute, parseBody } from '@/lib/api'
import { getMarketingSettings, saveMarketingSettings } from '@/lib/services/customers'

export const GET = adminRoute(async () => ({ settings: await getMarketingSettings() }))

const schema = z.object({
  loyaltyEnabled: z.boolean().optional(),
  pointsPerUnit: z.number().min(0).max(1000).optional(),
  redeemPoints: z.number().int().min(1).max(1_000_000).optional(),
  redeemValue: z.number().min(0.01).max(100_000).optional(),
  referralEnabled: z.boolean().optional(),
  refereePercent: z.number().min(0).max(90).optional(),
  referrerPoints: z.number().int().min(0).max(1_000_000).optional(),
  abandonedDelayMinutes: z.number().int().min(5).max(7 * 24 * 60).optional()
})

export const PUT = adminRoute(async (req) => ({ settings: await saveMarketingSettings(await parseBody(req, schema)) }))
