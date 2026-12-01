import { adminRoute, HttpError } from '@/lib/api'
import {
  descriptionInput, generateDescription, categoriesInput, suggestCategories, campaignInput, draftCampaign,
  analysisInput, analyzeStore, workflowInput, buildWorkflow
} from '@/lib/ai-tasks'
import { clientIp, isRateLimited, tooMany } from '@/lib/rate-limit'

export const maxDuration = 90

// POST { task: 'product_description' | 'product_categories' | 'campaign' | 'store_analysis' | 'workflow', input: {...} }
export const POST = adminRoute(async (req, { admin }) => {
  if (isRateLimited(`ai-task:${admin.id}:${clientIp(req)}`, 30, 60_000)) return tooMany()
  const { task, input = {} } = await req.json().catch(() => ({}))
  switch (task) {
    case 'product_description': return generateDescription(descriptionInput.parse(input))
    case 'product_categories': return suggestCategories(categoriesInput.parse(input))
    case 'campaign': return draftCampaign(campaignInput.parse(input))
    case 'store_analysis': return analyzeStore(analysisInput.parse(input))
    case 'workflow': return buildWorkflow(workflowInput.parse(input))
    default: throw new HttpError(422, 'Unknown AI task')
  }
})
