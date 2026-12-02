/**
 * GET /admin/gls/pickup-points
 *
 * Proxies the public GLS ParcelShop/locker feed so the admin UI can display
 * a list of available pickup points without exposing the external URL.
 *
 * Query params:
 *   country  — ISO 3166-1 alpha-2 country code (default: HU)
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { fetchGlsPickupPoints } from "../../../../lib/gls-client.js"

export const GET = async (req: MedusaRequest, res: MedusaResponse): Promise<void> => {
  const country =
    typeof req.query.country === "string" ? req.query.country.toUpperCase() : "HU"

  try {
    const data = await fetchGlsPickupPoints(country)
    res.json({ country, pickup_points: data })
  } catch (err) {
    res.status(502).json({ error: (err as Error).message })
  }
}
