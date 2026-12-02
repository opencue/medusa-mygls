/**
 * POST /admin/gls/fulfillments/:fulfillment_id
 *   Create a GLS label for the fulfillment and persist the result in
 *   fulfillment.metadata.gls_shipment.
 *
 * DELETE /admin/gls/fulfillments/:fulfillment_id
 *   Cancel (delete) the GLS label and clear the metadata.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import type {
  FulfillmentDTO,
  IFulfillmentModuleService,
  IOrderModuleService,
  Logger,
  OrderDTO,
  OrderShippingMethodDTO,
  Query,
} from "@medusajs/types"

import {
  appendGlsShipmentLog,
  createGlsShipment,
  deleteGlsLabels,
  deriveGlsParcelMetadata,
  findParcelIdsByNumbers,
  getGlsParcelList,
  isGlsShippingMethod,
  isGlsShippingOption,
  readGlsPickupFromMetadata,
  readGlsPickupFromShippingMethodData,
  resolveGlsConfig,
  resolveOrderReference,
} from "../../../../../lib/gls-client.js"

const GLS_FULFILLMENT_METADATA_KEY = "gls_shipment"
const GLS_LABEL_FILENAME_PREFIX = "gls-label"

const resolveLogger = (req: MedusaRequest): Logger | undefined => {
  try {
    return req.scope.resolve<Logger>(ContainerRegistrationKeys.LOGGER)
  } catch {
    return undefined
  }
}

const resolveShippingMethod = (
  order: OrderDTO,
  fulfillment: FulfillmentDTO
): OrderShippingMethodDTO | null => {
  const methods = order.shipping_methods ?? []
  if (!methods.length) return null
  if (fulfillment.shipping_option_id) {
    const match = methods.find((m) => m.shipping_option_id === fulfillment.shipping_option_id)
    if (match) return match
  }
  return methods.length === 1 ? methods[0] : (methods.at(-1) ?? null)
}

const extractMetadata = (fulfillment: FulfillmentDTO): Record<string, unknown> =>
  (fulfillment.metadata as Record<string, unknown>) ?? {}

/** Load the full fulfillment + order from Medusa query. */
async function loadFulfillmentWithOrder(
  req: MedusaRequest,
  fulfillmentId: string
): Promise<{ fulfillment: FulfillmentDTO & { order?: OrderDTO }; orderId: string | null } | null> {
  try {
    const query = req.scope.resolve<Query>(ContainerRegistrationKeys.QUERY)
    const { data: fulfillments } = await query.graph({
      entity: "fulfillment",
      filters: { id: fulfillmentId },
      fields: [
        "id",
        "shipping_option_id",
        "metadata",
        "data",
        "labels.*",
        "order.id",
        "order.display_id",
        "order.email",
        "order.currency_code",
        "order.metadata",
        "order.items.*",
        "order.items.variant.*",
        "order.items.variant.product.*",
        "order.shipping_address.*",
        "order.shipping_methods.*",
        "order.shipping_methods.shipping_option.*",
      ],
    })
    const fulfillment = fulfillments?.[0] as (FulfillmentDTO & { order?: OrderDTO }) | undefined
    if (!fulfillment) return null
    const orderId =
      typeof (fulfillment.order as { id?: unknown })?.id === "string"
        ? (fulfillment.order as { id: string }).id
        : null
    return { fulfillment, orderId }
  } catch {
    return null
  }
}

// ─── POST: create label ───────────────────────────────────────────────────────

export const POST = async (
  req: MedusaRequest,
  res: MedusaResponse
): Promise<void> => {
  const { fulfillment_id } = req.params as { fulfillment_id: string }
  const logger = resolveLogger(req)

  const { config, missing } = resolveGlsConfig()
  if (missing.length || !config) {
    res.status(503).json({
      error: "GLS is not configured.",
      missing_env: missing,
    })
    return
  }

  const loaded = await loadFulfillmentWithOrder(req, fulfillment_id)
  if (!loaded) {
    res.status(404).json({ error: "Fulfillment not found." })
    return
  }
  const { fulfillment, orderId } = loaded
  const order = fulfillment.order

  if (!order || !orderId) {
    res.status(422).json({ error: "Fulfillment has no associated order." })
    return
  }

  const shippingMethod = resolveShippingMethod(order, fulfillment)
  if (shippingMethod) {
    const isGls =
      isGlsShippingMethod(shippingMethod) ||
      isGlsShippingOption({
        id: shippingMethod.shipping_option_id,
        name: shippingMethod.name,
      })
    if (!isGls) {
      res.status(422).json({ error: "Fulfillment shipping method is not a GLS method." })
      return
    }
  }

  const existingMetadata = extractMetadata(fulfillment)
  const existingShipment = existingMetadata[GLS_FULFILLMENT_METADATA_KEY] as
    | Record<string, unknown>
    | undefined

  if (existingShipment?.label_base64 || existingShipment?.parcel_ids) {
    res.status(409).json({
      error: "A GLS label already exists for this fulfillment. Delete it first.",
      shipment: {
        parcel_ids: existingShipment.parcel_ids,
        label_filename: existingShipment.label_filename,
      },
    })
    return
  }

  const pickup =
    readGlsPickupFromMetadata(order.metadata as Record<string, unknown> | null) ??
    readGlsPickupFromShippingMethodData(
      shippingMethod?.data as Record<string, unknown> | null
    )

  const { metadata: updatedOrderMetadata } = deriveGlsParcelMetadata(
    order,
    config.parcelDefaults,
    config.dimensionUnit
  )
  const orderWithMetadata = { ...order, metadata: updatedOrderMetadata }

  let shipmentResult: Awaited<ReturnType<typeof createGlsShipment>>
  try {
    shipmentResult = await createGlsShipment(
      { order: orderWithMetadata, fulfillment, pickup },
      config
    )
  } catch (err) {
    logger?.error(`[medusa-mygls] createGlsShipment failed: ${(err as Error).message}`)
    const updatedMeta = appendGlsShipmentLog(existingShipment ?? null, {
      action: "create_label",
      status: "error",
      message: (err as Error).message,
      source: "admin-api",
    })
    try {
      const fulfillmentModule = req.scope.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT)
      await fulfillmentModule.updateFulfillment(fulfillment_id, {
        metadata: { ...existingMetadata, [GLS_FULFILLMENT_METADATA_KEY]: updatedMeta },
      })
    } catch {
      // best-effort
    }
    res.status(502).json({ error: "GLS API call failed.", details: (err as Error).message })
    return
  }

  const reference = resolveOrderReference(order, config)
  const labelFilename = shipmentResult.labelBase64
    ? `${GLS_LABEL_FILENAME_PREFIX}-${reference}.pdf`
    : undefined

  const shipmentRecord = appendGlsShipmentLog(
    {
      parcel_ids: shipmentResult.parcelIds,
      label_base64: shipmentResult.labelBase64,
      label_filename: labelFilename,
      reference,
    },
    {
      action: "create_label",
      status: "success",
      message: "GLS label created.",
      response: shipmentResult.response,
      source: "admin-api",
    }
  )

  try {
    const fulfillmentModule = req.scope.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT)
    await fulfillmentModule.updateFulfillment(fulfillment_id, {
      metadata: { ...existingMetadata, [GLS_FULFILLMENT_METADATA_KEY]: shipmentRecord },
    })
  } catch (err) {
    logger?.warn(`[medusa-mygls] Failed to persist shipment metadata: ${(err as Error).message}`)
  }

  res.json({
    fulfillment_id,
    parcel_ids: shipmentResult.parcelIds,
    label_filename: labelFilename,
    label_base64: shipmentResult.labelBase64,
    reference,
  })
}

// ─── DELETE: cancel label ─────────────────────────────────────────────────────

export const DELETE = async (
  req: MedusaRequest,
  res: MedusaResponse
): Promise<void> => {
  const { fulfillment_id } = req.params as { fulfillment_id: string }
  const logger = resolveLogger(req)

  const { config, missing } = resolveGlsConfig()
  if (missing.length || !config) {
    res.status(503).json({ error: "GLS is not configured.", missing_env: missing })
    return
  }

  const loaded = await loadFulfillmentWithOrder(req, fulfillment_id)
  if (!loaded) {
    res.status(404).json({ error: "Fulfillment not found." })
    return
  }
  const { fulfillment, orderId } = loaded

  if (!orderId) {
    res.status(422).json({ error: "Fulfillment has no associated order." })
    return
  }

  const existingMetadata = extractMetadata(fulfillment)
  const shipment = existingMetadata[GLS_FULFILLMENT_METADATA_KEY] as
    | Record<string, unknown>
    | undefined

  if (!shipment) {
    res.status(404).json({ error: "No GLS shipment found for this fulfillment." })
    return
  }

  // Resolve parcel IDs to delete.
  let parcelIds: number[] = Array.isArray(shipment.parcel_ids)
    ? (shipment.parcel_ids as number[]).filter((id) => typeof id === "number")
    : []

  if (!parcelIds.length) {
    // Fall back: query parcel list from GLS and match by tracking numbers.
    const labels = Array.isArray(fulfillment.labels) ? fulfillment.labels : []
    const trackingNumbers = labels
      .map((l) => (l as { tracking_number?: unknown }).tracking_number)
      .filter((n): n is string => typeof n === "string" && n.length > 0)

    if (trackingNumbers.length) {
      try {
        const parcelListResult = await getGlsParcelList(config, {})
        parcelIds = findParcelIdsByNumbers(parcelListResult.response, trackingNumbers)
      } catch (err) {
        logger?.warn(`[medusa-mygls] getGlsParcelList failed: ${(err as Error).message}`)
      }
    }
  }

  let deleteResult: Awaited<ReturnType<typeof deleteGlsLabels>> | undefined
  if (parcelIds.length) {
    try {
      deleteResult = await deleteGlsLabels(parcelIds, config)
    } catch (err) {
      logger?.error(`[medusa-mygls] deleteGlsLabels failed: ${(err as Error).message}`)
      const updatedMeta = appendGlsShipmentLog(shipment, {
        action: "delete_label",
        status: "error",
        message: (err as Error).message,
        source: "admin-api",
      })
      try {
        const fulfillmentModule = req.scope.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT)
        await fulfillmentModule.updateFulfillment(fulfillment_id, {
          metadata: { ...existingMetadata, [GLS_FULFILLMENT_METADATA_KEY]: updatedMeta },
        })
      } catch {
        // best-effort
      }
      res.status(502).json({ error: "GLS API call failed.", details: (err as Error).message })
      return
    }
  }

  // Clear the shipment record.
  const clearedShipment = appendGlsShipmentLog(
    { ...shipment, label_base64: undefined, parcel_ids: undefined },
    {
      action: "delete_label",
      status: "success",
      message: parcelIds.length ? `Deleted ${parcelIds.length} parcel(s).` : "Cleared label (no parcel IDs to delete at GLS).",
      response: deleteResult?.response,
      source: "admin-api",
    }
  )

  try {
    const fulfillmentModule = req.scope.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT)
    await fulfillmentModule.updateFulfillment(fulfillment_id, {
      metadata: { ...existingMetadata, [GLS_FULFILLMENT_METADATA_KEY]: clearedShipment },
    })
  } catch (err) {
    logger?.warn(`[medusa-mygls] Failed to clear shipment metadata: ${(err as Error).message}`)
  }

  res.json({ fulfillment_id, deleted_parcel_ids: parcelIds })
}
