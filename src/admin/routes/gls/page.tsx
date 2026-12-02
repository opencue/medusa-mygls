import { useCallback, useMemo, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Button, Input, StatusBadge, Text, toast, usePrompt } from "@medusajs/ui"

type StatusPayload = {
  code?: string
  description?: string
  date?: string
  info?: string
  depot_city?: string
  depot_number?: string
}

type ParcelStatusResponse = {
  parcel_number: string
  status?: StatusPayload
  status_list?: StatusPayload[]
  errors?: string[]
}

const resolveStatusColor = (value: string): "red" | "green" | "orange" | "grey" => {
  const s = value.toLowerCase()
  if (s.includes("return") || s.includes("cancel") || s.includes("fail") || s.includes("exception")) return "red"
  if (s.includes("delivered") || s.includes("success")) return "green"
  if (s.includes("transit") || s.includes("pickup") || s.includes("out for delivery")) return "orange"
  return "grey"
}

const GlsPage = () => {
  const [parcelInput, setParcelInput] = useState("")
  const [activeParcel, setActiveParcel] = useState<string | null>(null)
  const [status, setStatus] = useState<ParcelStatusResponse | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const prompt = usePrompt()

  const normalizedInput = useMemo(() => parcelInput.trim(), [parcelInput])

  const statusLabel = useMemo(
    () => (status?.status?.description ?? status?.status?.code)?.trim() || null,
    [status]
  )
  const statusColor = useMemo(
    () => (statusLabel ? resolveStatusColor(statusLabel) : "grey"),
    [statusLabel]
  )

  const loadStatus = useCallback(async (parcelNumber: string) => {
    setLoading(true)
    setStatusError(null)
    try {
      const response = await fetch(
        `/admin/gls/parcels/${encodeURIComponent(parcelNumber)}`
      )
      const data = (await response.json()) as ParcelStatusResponse
      if (!response.ok) {
        setStatusError((data as { error?: string }).error ?? "Unknown error")
        setStatus(null)
      } else {
        setStatus(data)
        setActiveParcel(parcelNumber)
      }
    } catch (err) {
      setStatusError((err as Error).message)
      setStatus(null)
    } finally {
      setLoading(false)
    }
  }, [])

  const handleSearch = useCallback(() => {
    if (!normalizedInput) return
    loadStatus(normalizedInput)
  }, [normalizedInput, loadStatus])

  const handleCancel = useCallback(async () => {
    if (!activeParcel) return
    const confirmed = await prompt({
      title: "Cancel GLS label",
      description: `Are you sure you want to cancel parcel ${activeParcel}? This cannot be undone.`,
      confirmText: "Cancel label",
      cancelText: "Keep",
    })
    if (!confirmed) return

    setCanceling(true)
    try {
      const response = await fetch(
        `/admin/gls/parcels/${encodeURIComponent(activeParcel)}`,
        { method: "DELETE" }
      )
      if (response.ok) {
        toast.success("GLS label cancelled.")
        setStatus(null)
        setActiveParcel(null)
        setParcelInput("")
      } else {
        const data = (await response.json()) as { error?: string }
        toast.error(data.error ?? "Failed to cancel label.")
      }
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setCanceling(false)
    }
  }, [activeParcel, prompt])

  return (
    <div className="p-6 max-w-2xl">
      <Text size="xlarge" weight="plus" className="mb-1">
        GLS Parcel Status
      </Text>
      <Text className="text-ui-fg-subtle mb-6">
        Enter a GLS parcel / tracking number to look up its current status.
      </Text>

      <div className="flex gap-2 mb-6">
        <Input
          placeholder="GLS parcel number"
          value={parcelInput}
          onChange={(e) => setParcelInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSearch()}
          className="flex-1"
        />
        <Button onClick={handleSearch} isLoading={loading} disabled={!normalizedInput}>
          Look up
        </Button>
      </div>

      {statusError && (
        <Text className="text-ui-fg-error mb-4">{statusError}</Text>
      )}

      {status && (
        <div className="rounded-md border border-ui-border-base p-4">
          <div className="flex items-center justify-between mb-3">
            <Text weight="plus">Parcel {status.parcel_number}</Text>
            {statusLabel && (
              <StatusBadge color={statusColor}>{statusLabel}</StatusBadge>
            )}
          </div>

          {status.status?.date && (
            <Text size="small" className="text-ui-fg-subtle mb-1">
              {new Date(status.status.date).toLocaleString()}
            </Text>
          )}

          {status.status?.info && (
            <Text size="small" className="text-ui-fg-subtle mb-3">
              {status.status.info}
            </Text>
          )}

          {Array.isArray(status.status_list) && status.status_list.length > 1 && (
            <div className="mt-3 border-t border-ui-border-base pt-3">
              <Text size="small" weight="plus" className="mb-2">
                History
              </Text>
              <ul className="space-y-1">
                {status.status_list.map((s, i) => (
                  <li key={i} className="text-sm text-ui-fg-subtle">
                    {s.date ? `[${new Date(s.date).toLocaleString()}] ` : ""}
                    {s.description ?? s.code}
                    {s.depot_city ? ` — ${s.depot_city}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 flex justify-end">
            <Button
              variant="danger"
              size="small"
              isLoading={canceling}
              onClick={handleCancel}
            >
              Cancel label
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

export const config = defineRouteConfig({
  label: "GLS",
})

export default GlsPage
