// Discount validation shared by the admin, REST API and MCP.
import { z } from 'zod'

const optNum = z.preprocess(v => (v === '' || v == null ? null : Number(v)), z.number().min(0).nullable())
const optInt = z.preprocess(v => (v === '' || v == null ? null : Number(v)), z.number().int().min(1).nullable())
const optDate = z.preprocess(v => (v === '' || v == null ? null : v), z.string().nullable().refine(v => v == null || !isNaN(new Date(v).getTime()), 'Invalid date'))

export const discountInputSchema = z.object({
  code: z.string().trim().min(2, 'Code must be at least 2 characters').max(40).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, - and _ only').transform(s => s.toUpperCase()),
  type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING']),
  value: z.coerce.number().min(0).max(1_000_000).default(0),
  minOrderAmount: optNum.optional(),
  maxDiscount: optNum.optional(),
  startDate: optDate.optional(),
  endDate: optDate.optional(),
  usageLimit: optInt.optional(),
  perCustomerLimit: optInt.optional(),
  isActive: z.boolean().default(true),
  appliesTo: z.enum(['all', 'products', 'categories']).default('all'),
  productIds: z.array(z.string()).max(500).optional(),
  categoryIds: z.array(z.string()).max(200).optional(),
  customerEmail: z.string().email().nullable().optional()
}).superRefine((d, ctx) => {
  if (d.type === 'PERCENTAGE' && (d.value <= 0 || d.value > 100)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Percentage must be between 1 and 100' })
  if (d.type === 'FIXED_AMOUNT' && d.value <= 0) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Enter an amount greater than zero' })
  if (d.startDate && d.endDate && new Date(d.endDate) < new Date(d.startDate)) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date is before the start date' })
  if (d.appliesTo === 'products' && !d.productIds?.length) ctx.addIssue({ code: 'custom', path: ['productIds'], message: 'Pick at least one product' })
  if (d.appliesTo === 'categories' && !d.categoryIds?.length) ctx.addIssue({ code: 'custom', path: ['categoryIds'], message: 'Pick at least one category' })
})

export type DiscountInput = z.infer<typeof discountInputSchema>

export function discountData(d: DiscountInput) {
  return {
    code: d.code, type: d.type, value: d.type === 'FREE_SHIPPING' ? 0 : d.value,
    minOrderAmount: d.minOrderAmount ?? null, maxDiscount: d.maxDiscount ?? null,
    startDate: d.startDate ? new Date(d.startDate) : null, endDate: d.endDate ? new Date(d.endDate) : null,
    usageLimit: d.usageLimit ?? null, perCustomerLimit: d.perCustomerLimit ?? null, isActive: d.isActive,
    appliesTo: d.appliesTo, productIds: d.appliesTo === 'products' ? JSON.stringify(d.productIds) : null,
    categoryIds: d.appliesTo === 'categories' ? JSON.stringify(d.categoryIds) : null,
    customerEmail: d.customerEmail?.toLowerCase() || null
  }
}
