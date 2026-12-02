/**
 * GET /admin/gls/fulfillments/:fulfillment_id/statuses
 *
 * Returns GLS parcel tracking statuses for each label attached to the
 * fulfillment.  Uses the parcel numbers stored in fulfillment.labels[].
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import type { FulfillmentDTO, Logger, OrderDTO, Query } from "@medusajs/types"

import { getGlsParcelStatuses, resolveGlsConfig } from "../../../../../../lib/gls-client.js"

const GLS_FULFILLMENT_METADATA_KEY = "gls_shipment"

const resolveLogger = (req: MedusaRequest): Logger | undefined => {
  try {
    return req.scope.resolve<Logger>(ContainerRegistrationKeys.LOGGER)
  } catch {
    return undefined
  }
}

const normalizeParcelNumber = (value: unknown): string | null => {
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value === "string") {
    const trimmed = value.trim()
    return trimmed ? trimmed : null
  }
  return null
}

export const GET = async (req: MedusaRequest, res: MedusaResponse): Promise<void> => {
  const { fulfillment_id } = req.params as { fulfillment_id: string }

  const { config, missing } = resolveGlsConfig()
  if (missing.length || !config) {
    res.status(503).json({ error: "GLS is not configured.", missing_env: missing })
    return
  }

  let fulfillment: FulfillmentDTO | null = null
  try {
    const query = req.scope.resolve<Query>(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "fulfillment",
      filters: { id: fulfillment_id },
      fields: ["id", "metadata", "labels.*"],
    })
    fulfillment = (data?.[0] as FulfillmentDTO) ?? null
  } catch {
    // fall through
  }

  if (!fulfillment) {
    res.status(404).json({ error: "Fulfillment not found." })
    return
  }

  // Collect parcel numbers from labels + stored metadata.
  const labels = Array.isArray(fulfillment.labels) ? fulfillment.labels : []
  const parcelNumbersFromLabels = labels
    .map((l) => normalizeParcelNumber((l as { tracking_number?: unknown }).tracking_number))
    .filter((n): n is string => n !== null)

  const metadata = (fulfillment.metadata as Record<string, unknown>) ?? {}
  const shipment = metadata[GLS_FULFILLMENT_METADATA_KEY] as Record<string, unknown> | undefined
  const storedIds = Array.isArray(shipment?.parcel_ids)
    ? (shipment!.parcel_ids as unknown[]).map(normalizeParcelNumber).filter((n): n is string => n !== null)
    : []

  const allNumbers = Array.from(new Set([...parcelNumbersFromLabels, ...storedIds]))

  if (!allNumbers.length) {
    res.json({ fulfillment_id, statuses: [] })
    return
  }

  const logger = resolveLogger(req)
  const language = typeof req.query.language === "string" ? req.query.language : "EN"

  const statuses = await Promise.all(
    allNumbers.map(async (parcelNumber) => {
      try {
        const result = await getGlsParcelStatuses(config, {
          parcelNumber,
          languageIsoCode: language,
        })
        return { parcel_number: parcelNumber, ...(result.response as object) }
      } catch (err) {
        logger?.warn(`[medusa-mygls] getGlsParcelStatuses(${parcelNumber}) failed: ${(err as Error).message}`)
        return { parcel_number: parcelNumber, error: (err as Error).message }
      }
    })
  )

  res.json({ fulfillment_id, statuses })
}
