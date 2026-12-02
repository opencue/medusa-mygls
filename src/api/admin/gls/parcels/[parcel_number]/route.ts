/**
 * GET /admin/gls/parcels/:parcel_number
 *
 * Returns the current tracking status for a single GLS parcel number.
 * Useful for the standalone GLS admin page.
 *
 * Query params:
 *   language  — ISO language code for the status description (default: EN)
 *   pod       — "true" to request proof of delivery
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getGlsParcelStatuses, resolveGlsConfig } from "../../../../../lib/gls-client.js"

export const GET = async (req: MedusaRequest, res: MedusaResponse): Promise<void> => {
  const { parcel_number } = req.params as { parcel_number: string }

  const { config, missing } = resolveGlsConfig()
  if (missing.length || !config) {
    res.status(503).json({ error: "GLS is not configured.", missing_env: missing })
    return
  }

  const language = typeof req.query.language === "string" ? req.query.language : "EN"
  const returnPOD = req.query.pod === "true"

  try {
    const result = await getGlsParcelStatuses(config, {
      parcelNumber: parcel_number,
      languageIsoCode: language,
      returnPOD,
    })
    res.json({ parcel_number, ...(result.response as object) })
  } catch (err) {
    res.status(502).json({ error: (err as Error).message, parcel_number })
  }
}

/** Cancel a specific parcel by number (requires a parcel list lookup first). */
export const DELETE = async (req: MedusaRequest, res: MedusaResponse): Promise<void> => {
  const { parcel_number } = req.params as { parcel_number: string }

  const { config, missing } = resolveGlsConfig()
  if (missing.length || !config) {
    res.status(503).json({ error: "GLS is not configured.", missing_env: missing })
    return
  }

  // Resolve the numeric parcel ID from the parcel list.
  const { getGlsParcelList, findParcelIdsByNumbers, deleteGlsLabels } = await import(
    "../../../../../lib/gls-client.js"
  )

  let parcelIds: number[] = []
  try {
    const listResult = await getGlsParcelList(config, {})
    parcelIds = findParcelIdsByNumbers(listResult.response, [parcel_number])
  } catch (err) {
    res.status(502).json({
      error: `Could not fetch parcel list to resolve parcel ID: ${(err as Error).message}`,
    })
    return
  }

  if (!parcelIds.length) {
    res.status(404).json({ error: "Parcel not found in today's parcel list.", parcel_number })
    return
  }

  try {
    await deleteGlsLabels(parcelIds, config)
    res.json({ deleted: true, parcel_number, parcel_ids: parcelIds })
  } catch (err) {
    res.status(502).json({ error: (err as Error).message, parcel_number })
  }
}
