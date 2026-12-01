import { adminRoute, HttpError } from '@/lib/api'
import { csvResponse } from '@/lib/csv'
import { exportProductsCsv, exportCustomersCsv, exportOrdersCsv, exportInventoryCsv } from '@/lib/services/import-export'

// GET ?type=products|customers|orders|inventory
export const GET = adminRoute(async (req) => {
  const type = new URL(req.url).searchParams.get('type')
  const day = new Date().toISOString().slice(0, 10)
  switch (type) {
    case 'products': return csvResponse(`products-${day}.csv`, await exportProductsCsv())
    case 'customers': return csvResponse(`customers-${day}.csv`, await exportCustomersCsv())
    case 'orders': return csvResponse(`orders-${day}.csv`, await exportOrdersCsv())
    case 'inventory': return csvResponse(`inventory-${day}.csv`, await exportInventoryCsv())
    default: throw new HttpError(422, 'type must be products, customers, orders or inventory')
  }
})
