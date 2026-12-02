/**
 * Order detail widget — shows GLS shipment status and label actions.
 *
 * Inject into the order detail page by adding to medusa-config.ts:
 *   extensions: [{ widget: "order.details.after", ... }]
 * or use the automatic injection from the plugin (admin/widgets discovery).
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { defineWidgetConfig } from "@medusajs/admin-sdk"
import { Button, StatusBadge, Text, toast, usePrompt } from "@medusajs/ui"

type FulfillmentSummary = {
  id: string
  provider_id?: string | null
  created_at?: string | null
  metadata?: Record<string, unknown> | null
  labels?: Array<{ tracking_number?: string | null } | null> | null
}

type OrderSummary = {
  id: string
  display_id?: number | string | null
  fulfillments?: FulfillmentSummary[] | null
}

type ParcelStatus = {
  code?: string
  description?: string
  date?: string
  info?: string
  depot_city?: string
}

type GlsLogEntry = {
  timestamp: string | null
  action: string
  status: "success" | "warning" | "error" | "info"
  message?: string | null
  errors?: string[]
}

const isGlsProvider = (value?: string | null): boolean =>
  typeof value === "string" && value.toLowerCase().includes("gls")

const readGlsShipment = (
  metadata?: Record<string, unknown> | null
): Record<string, unknown> | null => {
  if (!metadata || typeof metadata !== "object") return null
  const s = metadata.gls_shipment
  if (!s || typeof s !== "object") return null
  return s as Record<string, unknown>
}

const resolveOrderId = (): string | null => {
  if (typeof window === "undefined") return null
  const parts = window.location.pathname.split("/orders/")
  if (parts.length < 2) return null
  return parts[1]?.split("/")[0] || null
}

const resolveStatusColor = (value?: string): "green" | "orange" | "red" | "grey" => {
  if (!value) return "grey"
  const s = value.toLowerCase()
  if (s.includes("delivered") || s.includes("success")) return "green"
  if (s.includes("transit") || s.includes("out for")) return "orange"
  if (s.includes("fail") || s.includes("return") || s.includes("cancel")) return "red"
  return "grey"
}

const GlsWidget = ({ data }: { data: OrderSummary }) => {
  const prompt = usePrompt()
  const [statuses, setStatuses] = useState<Record<string, ParcelStatus>>({})
  const [creating, setCreating] = useState<Record<string, boolean>>({})
  const [deleting, setDeleting] = useState<Record<string, boolean>>({})

  const glsFulfillments = useMemo(
    () =>
      (data?.fulfillments ?? []).filter(
        (f) => f && isGlsProvider(f.provider_id)
      ) as FulfillmentSummary[],
    [data?.fulfillments]
  )

  // Auto-load statuses for each fulfillment that has tracking numbers.
  useEffect(() => {
    for (const f of glsFulfillments) {
      const labels = f.labels ?? []
      const trackingNumbers = labels
        .map((l) => l?.tracking_number)
        .filter((n): n is string => Boolean(n))
      if (!trackingNumbers.length) continue

      fetch(`/admin/gls/fulfillments/${f.id}/statuses`)
        .then((r) => r.json())
        .then((body) => {
          const statusList = Array.isArray(body.statuses) ? body.statuses : []
          const updated: Record<string, ParcelStatus> = {}
          for (const s of statusList) {
            if (s.parcel_number) updated[s.parcel_number] = s
          }
          setStatuses((prev) => ({ ...prev, ...updated }))
        })
        .catch(() => {
          // best-effort — no toasts for background status loads
        })
    }
  }, [glsFulfillments])

  const handleCreateLabel = useCallback(
    async (fulfillmentId: string) => {
      setCreating((prev) => ({ ...prev, [fulfillmentId]: true }))
      try {
        const response = await fetch(`/admin/gls/fulfillments/${fulfillmentId}`, {
          method: "POST",
        })
        const body = await response.json()
        if (response.ok) {
          toast.success(
            body.label_filename
              ? `GLS label created: ${body.label_filename}`
              : "GLS label created."
          )
        } else {
          toast.error(body.error ?? "Failed to create GLS label.")
        }
      } catch (err) {
        toast.error((err as Error).message)
      } finally {
        setCreating((prev) => ({ ...prev, [fulfillmentId]: false }))
      }
    },
    []
  )

  const handleDeleteLabel = useCallback(
    async (fulfillmentId: string) => {
      const confirmed = await prompt({
        title: "Cancel GLS label",
        description: "Are you sure you want to cancel this GLS label? This cannot be undone.",
        confirmText: "Cancel label",
        cancelText: "Keep",
      })
      if (!confirmed) return

      setDeleting((prev) => ({ ...prev, [fulfillmentId]: true }))
      try {
        const response = await fetch(`/admin/gls/fulfillments/${fulfillmentId}`, {
          method: "DELETE",
        })
        const body = await response.json()
        if (response.ok) {
          toast.success("GLS label cancelled.")
        } else {
          toast.error(body.error ?? "Failed to cancel GLS label.")
        }
      } catch (err) {
        toast.error((err as Error).message)
      } finally {
        setDeleting((prev) => ({ ...prev, [fulfillmentId]: false }))
      }
    },
    [prompt]
  )

  if (!glsFulfillments.length) return null

  return (
    <div className="rounded-lg border border-ui-border-base p-4 mb-4">
      <Text weight="plus" className="mb-3">
        GLS Shipment
      </Text>

      {glsFulfillments.map((fulfillment) => {
        const shipment = readGlsShipment(fulfillment.metadata)
        const parcelIds = Array.isArray(shipment?.parcel_ids) ? shipment!.parcel_ids : []
        const labelFilename =
          typeof shipment?.label_filename === "string"
            ? shipment.label_filename
            : null
        const reference =
          typeof shipment?.reference === "string" ? shipment.reference : null
        const hasLabel = Boolean(shipment?.label_base64)
        const labels = fulfillment.labels ?? []
        const trackingNumbers = labels
          .map((l) => l?.tracking_number)
          .filter((n): n is string => Boolean(n))

        const log = Array.isArray(shipment?.log)
          ? (shipment!.log as GlsLogEntry[])
          : []
        const lastEntry = log.at(-1)

        return (
          <div key={fulfillment.id} className="mb-4 last:mb-0">
            <div className="flex items-start justify-between gap-2">
              <div>
                {reference && (
                  <Text size="small" className="text-ui-fg-subtle">
                    Ref: {reference}
                  </Text>
                )}
                {trackingNumbers.map((n) => (
                  <div key={n} className="flex items-center gap-2 mt-1">
                    <Text size="small">{n}</Text>
                    {statuses[n] && (
                      <StatusBadge color={resolveStatusColor(statuses[n]?.description)}>
                        {statuses[n]?.description ?? statuses[n]?.code}
                      </StatusBadge>
                    )}
                  </div>
                ))}
                {lastEntry && (
                  <Text size="xsmall" className="text-ui-fg-muted mt-1">
                    {lastEntry.action}: {lastEntry.message}
                  </Text>
                )}
              </div>

              <div className="flex gap-2 flex-shrink-0">
                {hasLabel ? (
                  <Button
                    size="small"
                    variant="danger"
                    isLoading={deleting[fulfillment.id]}
                    onClick={() => handleDeleteLabel(fulfillment.id)}
                  >
                    Cancel label
                  </Button>
                ) : (
                  <Button
                    size="small"
                    isLoading={creating[fulfillment.id]}
                    onClick={() => handleCreateLabel(fulfillment.id)}
                  >
                    Create label
                  </Button>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export const config = defineWidgetConfig({
  zone: "order.details.side.after",
})

export default GlsWidget
