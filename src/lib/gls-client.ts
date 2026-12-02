/**
 * GLS Hungary / MyGLS API client
 *
 * Provides typed helpers for:
 *   - Creating parcel shipments and downloading PDF labels
 *   - Fetching parcel statuses
 *   - Deleting (cancelling) labels
 *   - Listing parcels by date range
 *
 * Configuration is resolved from environment variables (see README).
 * All functions accept an explicit GlsConfig, which is built by
 * resolveGlsConfig() from env vars — or constructed directly for testing.
 *
 * No shop-specific business logic lives here: pricing, tariff tables and
 * order-reference prefixes belong in the calling layer.
 */

import crypto from "node:crypto"
import type { FulfillmentDTO, OrderDTO, OrderShippingMethodDTO } from "@medusajs/types"

// ─── Public types ─────────────────────────────────────────────────────────────

export const GLS_METADATA_KEY = "gls_pickup"

export type GlsPickupPoint = {
  id: string
  oldId?: string
  title?: string
  address?: string
  postalcode?: string
  city?: string
  provider?: string
}

export type GlsAddress = {
  Name: string
  Street: string
  HouseNumber: string
  HouseNumberInfo?: string
  City: string
  ZipCode: string
  CountryIsoCode: string
  ContactName?: string
  ContactPhone?: string
  ContactEmail?: string
}

export type GlsLabelOptions = {
  typeOfPrinter?: string
  printPosition?: number
  showPrintDialog?: boolean
}

export type GlsParcelDefaults = {
  weightKg?: number
  lengthCm?: number
  widthCm?: number
  heightCm?: number
  packageType: number
}

export type GlsConfig = {
  baseUrl: string
  serviceName: string
  methodName: string
  format: string
  username: string
  password: string
  clientNumbers: number[]
  passwordEncoding: "base64" | "array"
  timeoutMs: number
  pickupAddress: GlsAddress
  labelOptions?: GlsLabelOptions
  webshopEngine: string
  dimensionUnit: "cm" | "mm"
  parcelDefaults: GlsParcelDefaults
  /**
   * Optional prefix for the client reference sent on every parcel.
   * Defaults to no prefix — the display_id (or order.id) is used as-is.
   * Example: "ORD-" → reference becomes "ORD-000042"
   */
  referencePrefix?: string
}

export type GlsShipmentInput = {
  order: OrderDTO
  fulfillment: FulfillmentDTO
  pickup?: GlsPickupPoint | null
}

export type GlsShipmentResult = {
  request: Record<string, unknown>
  response: unknown
  labelBase64?: string
  parcelIds?: number[]
}

export type GlsShipmentLogEntry = {
  timestamp: string
  action: string
  status: "success" | "warning" | "error" | "info"
  message?: string
  errors?: string[]
  request?: Record<string, unknown>
  response?: unknown
  details?: Record<string, unknown>
  source?: string
}

export type GlsShipmentLogEntryInput = Omit<GlsShipmentLogEntry, "timestamp"> & {
  timestamp?: string
}

// ─── Internal types ───────────────────────────────────────────────────────────

type GlsService = {
  Code: string
  PSDParameter?: {
    StringValue?: string
    IntegerValue?: number
  }
}

type GlsParcelProperty = {
  Content: string
  PackageType: number
  Height: number
  Length: number
  Width: number
  Weight: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_LOG_LIMIT = 50
const DEFAULT_BASE_URL = "https://api.mygls.hu"

// ─── Pure helpers ─────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)

const normalizeString = (value?: string | null): string => {
  if (typeof value !== "string") return ""
  return value.trim()
}

const normalizeOptionalString = (value?: string | null): string | undefined => {
  const s = normalizeString(value)
  return s || undefined
}

const parseClientNumbers = (value?: string): number[] => {
  if (!value) return []
  return value
    .split(",")
    .map((e) => Number(e.trim()))
    .filter((e) => Number.isFinite(e))
}

const parseCsvValues = (value?: string): string[] => {
  if (!value) return []
  return value
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean)
}

const parseNumber = (value?: string | null): number | undefined => {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

const normalizeNumericValue = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string") {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

const parsePositiveNumber = (value: unknown): number | undefined => {
  const parsed = normalizeNumericValue(value)
  return parsed && parsed > 0 ? parsed : undefined
}

const normalizeDimensionUnit = (value?: string | null): "cm" | "mm" =>
  value?.toLowerCase() === "mm" ? "mm" : "cm"

const normalizeDimensionValue = (value: number, unit: "cm" | "mm"): number => {
  const normalized = unit === "mm" ? value / 10 : value
  return Number(normalized.toFixed(2))
}

const parseBoolean = (value?: string | null): boolean | undefined => {
  if (!value) return undefined
  const s = value.trim().toLowerCase()
  if (s === "true") return true
  if (s === "false") return false
  return undefined
}

const resolvePasswordEncoding = (
  value?: string | null,
  format?: string
): "base64" | "array" => {
  if (value === "array" || value === "base64") return value
  if (format?.toLowerCase() === "json") return "array"
  return "base64"
}

const formatGlsDate = (value: Date): string =>
  `/Date(${value.getTime()})/`

const buildPasswordValue = (password: string, encoding: "base64" | "array"): unknown => {
  const digest = crypto.createHash("sha512").update(password, "utf8").digest()
  return encoding === "array" ? Array.from(digest) : digest.toString("base64")
}

const normalizeServiceName = (s: string): string => s.replace(/\.svc$/i, "")
const normalizeBaseUrl = (s: string): string => s.replace(/\/$/, "")

const splitStreetAndHouseNumber = (
  value?: string | null
): { street: string; houseNumber: string; houseNumberInfo?: string } => {
  const normalized = normalizeString(value)
  if (!normalized) return { street: "", houseNumber: "" }

  const match =
    normalized.match(/^(.+?)\s+(\d+)(.*)$/) ||
    normalized.match(/^(\d+)\s+(.+)$/)

  if (match) {
    if (match.length === 4) {
      const [, street, houseNumber, rest] = match
      return {
        street: normalizeString(street),
        houseNumber,
        houseNumberInfo: normalizeOptionalString(rest),
      }
    }
    if (match.length === 3) {
      const [, houseNumber, street] = match
      return { street: normalizeString(street), houseNumber }
    }
  }

  return { street: normalized, houseNumber: "" }
}

const buildEndpoint = (config: GlsConfig, methodOverride?: string): string => {
  const baseUrl = normalizeBaseUrl(config.baseUrl)
  const serviceName = normalizeServiceName(config.serviceName)
  const format = config.format.replace(/^\//, "").trim()
  const methodName = (methodOverride ?? config.methodName).replace(/^\//, "").trim()
  return `${baseUrl}/${serviceName}.svc/${format}/${methodName}`
}

// ─── Log helpers ──────────────────────────────────────────────────────────────

const normalizeLogStatus = (value: unknown): GlsShipmentLogEntry["status"] => {
  if (value === "success" || value === "warning" || value === "error" || value === "info") {
    return value
  }
  return "info"
}

const normalizeLogErrors = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const errors = value
    .map((entry) => (typeof entry === "string" ? entry.trim() : String(entry ?? "")))
    .filter(Boolean)
  return errors.length ? errors : undefined
}

const normalizeLogEntry = (entry: GlsShipmentLogEntryInput): GlsShipmentLogEntry => ({
  timestamp:
    typeof entry.timestamp === "string" && entry.timestamp.trim()
      ? entry.timestamp.trim()
      : new Date().toISOString(),
  action:
    typeof entry.action === "string" && entry.action.trim()
      ? entry.action.trim()
      : "unknown",
  status: normalizeLogStatus(entry.status),
  ...(typeof entry.message === "string" && entry.message.trim()
    ? { message: entry.message.trim() }
    : {}),
  ...(normalizeLogErrors(entry.errors) ? { errors: normalizeLogErrors(entry.errors) } : {}),
  ...(isRecord(entry.request) ? { request: entry.request } : {}),
  ...(entry.response !== undefined ? { response: entry.response } : {}),
  ...(isRecord(entry.details) ? { details: entry.details } : {}),
  ...(typeof entry.source === "string" && entry.source.trim()
    ? { source: entry.source.trim() }
    : {}),
})

export const appendGlsShipmentLog = (
  shipment: Record<string, unknown> | null,
  entry: GlsShipmentLogEntryInput,
  maxEntries: number = DEFAULT_LOG_LIMIT
): Record<string, unknown> => {
  const base = isRecord(shipment) ? shipment : {}
  const existingLog = Array.isArray(base.log) ? base.log.filter(isRecord) : []
  const normalizedEntry = normalizeLogEntry(entry)
  const nextLog = [...existingLog, normalizedEntry]

  if (maxEntries > 0 && nextLog.length > maxEntries) {
    nextLog.splice(0, nextLog.length - maxEntries)
  }

  return { ...base, log: nextLog }
}

// ─── Config resolution ────────────────────────────────────────────────────────

/**
 * Build a GlsConfig from environment variables.
 *
 * Required env vars:
 *   GLS_API_SERVICE, GLS_API_METHOD, GLS_USERNAME, GLS_PASSWORD,
 *   GLS_CLIENT_NUMBERS, GLS_PICKUP_NAME, GLS_PICKUP_STREET,
 *   GLS_PICKUP_HOUSE_NUMBER, GLS_PICKUP_CITY, GLS_PICKUP_ZIP,
 *   GLS_PICKUP_COUNTRY_CODE
 *
 * Optional env vars (see README for full list):
 *   GLS_API_BASE_URL (default: https://api.mygls.hu)
 *   GLS_API_FORMAT (default: json)
 *   GLS_API_TIMEOUT_MS, GLS_WEBSHOP_ENGINE, GLS_DIMENSION_UNIT,
 *   GLS_PARCEL_WEIGHT_KG, GLS_PARCEL_LENGTH_CM, GLS_PARCEL_WIDTH_CM,
 *   GLS_PARCEL_HEIGHT_CM, GLS_PARCEL_PACKAGE_TYPE,
 *   GLS_PASSWORD_ENCODING, GLS_LABEL_PRINTER_TYPE,
 *   GLS_LABEL_PRINT_POSITION, GLS_LABEL_SHOW_PRINT_DIALOG,
 *   GLS_PICKUP_HOUSE_NUMBER_INFO, GLS_PICKUP_CONTACT_NAME,
 *   GLS_PICKUP_CONTACT_PHONE, GLS_PICKUP_CONTACT_EMAIL,
 *   GLS_REFERENCE_PREFIX
 */
export const resolveGlsConfig = (): { config?: GlsConfig; missing: string[] } => {
  const missing: string[] = []

  const serviceName = normalizeString(process.env.GLS_API_SERVICE)
  const methodName = normalizeString(process.env.GLS_API_METHOD)
  const username = normalizeString(process.env.GLS_USERNAME)
  const password = normalizeString(process.env.GLS_PASSWORD)
  const clientNumbers = parseClientNumbers(process.env.GLS_CLIENT_NUMBERS)
  const pickupName = normalizeString(process.env.GLS_PICKUP_NAME)
  const pickupStreet = normalizeString(process.env.GLS_PICKUP_STREET)
  const pickupHouseNumber = normalizeString(process.env.GLS_PICKUP_HOUSE_NUMBER)
  const pickupCity = normalizeString(process.env.GLS_PICKUP_CITY)
  const pickupZip = normalizeString(process.env.GLS_PICKUP_ZIP)
  const pickupCountry = normalizeString(process.env.GLS_PICKUP_COUNTRY_CODE)
  const webshopEngine = normalizeString(process.env.GLS_WEBSHOP_ENGINE) || "Medusa"
  const dimensionUnit = normalizeDimensionUnit(process.env.GLS_DIMENSION_UNIT)

  if (!serviceName) missing.push("GLS_API_SERVICE")
  if (!methodName) missing.push("GLS_API_METHOD")
  if (!username) missing.push("GLS_USERNAME")
  if (!password) missing.push("GLS_PASSWORD")
  if (!clientNumbers.length) missing.push("GLS_CLIENT_NUMBERS")
  if (!pickupName) missing.push("GLS_PICKUP_NAME")
  if (!pickupStreet) missing.push("GLS_PICKUP_STREET")
  if (!pickupHouseNumber) missing.push("GLS_PICKUP_HOUSE_NUMBER")
  if (!pickupCity) missing.push("GLS_PICKUP_CITY")
  if (!pickupZip) missing.push("GLS_PICKUP_ZIP")
  if (!pickupCountry) missing.push("GLS_PICKUP_COUNTRY_CODE")

  if (missing.length) return { missing }

  const format = normalizeString(process.env.GLS_API_FORMAT) || "json"

  return {
    missing,
    config: {
      baseUrl: normalizeString(process.env.GLS_API_BASE_URL) || DEFAULT_BASE_URL,
      serviceName,
      methodName,
      format,
      username,
      password,
      clientNumbers,
      webshopEngine,
      dimensionUnit,
      parcelDefaults: {
        weightKg: parsePositiveNumber(process.env.GLS_PARCEL_WEIGHT_KG),
        lengthCm: parsePositiveNumber(process.env.GLS_PARCEL_LENGTH_CM),
        widthCm: parsePositiveNumber(process.env.GLS_PARCEL_WIDTH_CM),
        heightCm: parsePositiveNumber(process.env.GLS_PARCEL_HEIGHT_CM),
        packageType: parsePositiveNumber(process.env.GLS_PARCEL_PACKAGE_TYPE) ?? 1,
      },
      passwordEncoding: resolvePasswordEncoding(process.env.GLS_PASSWORD_ENCODING, format),
      timeoutMs: Number(process.env.GLS_API_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
      pickupAddress: {
        Name: pickupName,
        Street: pickupStreet,
        HouseNumber: pickupHouseNumber,
        HouseNumberInfo: normalizeOptionalString(process.env.GLS_PICKUP_HOUSE_NUMBER_INFO),
        City: pickupCity,
        ZipCode: pickupZip,
        CountryIsoCode: pickupCountry.toUpperCase(),
        ContactName:
          normalizeOptionalString(process.env.GLS_PICKUP_CONTACT_NAME) || pickupName,
        ContactPhone: normalizeOptionalString(process.env.GLS_PICKUP_CONTACT_PHONE),
        ContactEmail: normalizeOptionalString(process.env.GLS_PICKUP_CONTACT_EMAIL),
      },
      labelOptions: {
        typeOfPrinter: normalizeOptionalString(process.env.GLS_LABEL_PRINTER_TYPE),
        printPosition: parseNumber(process.env.GLS_LABEL_PRINT_POSITION),
        showPrintDialog: parseBoolean(process.env.GLS_LABEL_SHOW_PRINT_DIALOG),
      },
      referencePrefix: normalizeOptionalString(process.env.GLS_REFERENCE_PREFIX),
    },
  }
}

// ─── Pickup point helpers ─────────────────────────────────────────────────────

export const normalizeGlsPickupPoint = (
  input?: Partial<GlsPickupPoint> | null
): GlsPickupPoint | null => {
  if (!input || typeof input !== "object") return null
  const id = normalizeString(input.id)
  if (!id) return null
  return {
    id,
    oldId: normalizeOptionalString(input.oldId),
    title: normalizeOptionalString(input.title),
    address: normalizeOptionalString(input.address),
    postalcode: normalizeOptionalString(input.postalcode),
    city: normalizeOptionalString(input.city),
    provider: normalizeOptionalString(input.provider),
  }
}

/** Extract pickup point from order.metadata["gls_pickup"]. */
export const readGlsPickupFromMetadata = (
  metadata?: Record<string, unknown> | null
): GlsPickupPoint | null => {
  if (!metadata || typeof metadata !== "object") return null
  return normalizeGlsPickupPoint(metadata[GLS_METADATA_KEY] as Partial<GlsPickupPoint>)
}

/**
 * Extract pickup point from shipping-method data.
 *
 * The storefront sets `gls_pickup_id` (and optionally `pickup_point_name` /
 * `pickup_point_address`) when the customer picks a GLS parcel shop/locker.
 * This is the preferred source; `order.metadata["gls_pickup"]` is a fallback
 * kept for backward compatibility.
 *
 * Accepted keys (priority order):
 *   gls_pickup_id         — GLS-specific, set by the storefront cart
 *   gls_parcel_locker_id  — legacy alias
 *
 * Note: the generic `pickup_point_id` is intentionally NOT read because other
 * carriers (e.g. MPL) use the same key for their own pickup networks.
 */
export const readGlsPickupFromShippingMethodData = (
  data?: Record<string, unknown> | null
): GlsPickupPoint | null => {
  if (!data || typeof data !== "object") return null

  const rawId = data.gls_pickup_id ?? data.gls_parcel_locker_id
  const id = typeof rawId === "string" ? rawId.trim() : ""
  if (!id) return null

  return normalizeGlsPickupPoint({
    id,
    title:
      typeof data.pickup_point_name === "string" ? data.pickup_point_name : undefined,
    address:
      typeof data.pickup_point_address === "string" ? data.pickup_point_address : undefined,
  })
}

// ─── Shipping option detection ────────────────────────────────────────────────

export const isGlsShippingMethod = (
  method?: OrderShippingMethodDTO | null
): boolean => {
  if (!method) return false
  return isGlsShippingOption({
    id: method.shipping_option_id,
    name: method.name,
    data: method.data,
    metadata: method.metadata ?? undefined,
  })
}

type GlsShippingOptionLike = {
  id?: string | null
  name?: string | null
  provider_id?: string | null
  shipping_option_type_id?: string | null
  type?: { id?: string | null; code?: string | null; label?: string | null } | null
  data?: Record<string, unknown> | null
  metadata?: Record<string, unknown> | null
}

/** Returns true if the given option is managed by this GLS provider. */
export const isGlsShippingOption = (option?: GlsShippingOptionLike | null): boolean => {
  if (!option) return false

  const configuredTypeIds = parseCsvValues(process.env.GLS_SHIPPING_OPTION_TYPE_IDS)
  const configuredOptionIds = parseCsvValues(process.env.GLS_SHIPPING_OPTION_IDS)

  const optionTypeId =
    normalizeOptionalString(option.type?.id) ??
    normalizeOptionalString(option.shipping_option_type_id)
  const optionId = normalizeOptionalString(option.id)

  if (optionTypeId && configuredTypeIds.includes(optionTypeId)) return true
  if (optionId && configuredOptionIds.includes(optionId)) return true

  const tokens = [option.name, option.provider_id, optionId, option.type?.code, option.type?.label]
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.toLowerCase())

  if (tokens.some((v) => v.includes("gls"))) return true

  const dataValues = [option.data ?? undefined, option.metadata ?? undefined]
    .filter((v): v is Record<string, unknown> => Boolean(v))
    .flatMap((rec) => Object.values(rec))

  return dataValues.some((v) => typeof v === "string" && v.toLowerCase().includes("gls"))
}

// ─── Order / parcel helpers ───────────────────────────────────────────────────

/**
 * Build a client reference string for a GLS parcel.
 *
 * Uses `config.referencePrefix` (or `GLS_REFERENCE_PREFIX` env var) followed
 * by the order's display_id (zero-padded to 6 digits), falling back to
 * order.id when display_id is unavailable.
 */
export const resolveOrderReference = (order: OrderDTO, config?: GlsConfig): string => {
  const prefix =
    config?.referencePrefix ??
    normalizeOptionalString(process.env.GLS_REFERENCE_PREFIX) ??
    ""

  const displayId = order.display_id
  if (Number.isFinite(displayId)) {
    return `${prefix}${String(displayId).padStart(6, "0")}`
  }
  return `${prefix}${order.id}`
}

export const extractParcelIds = (payload: unknown): number[] => {
  const ids = new Set<number>()
  if (!payload || typeof payload !== "object") return []

  const seen = new Set<object>()
  const stack: unknown[] = [payload]

  while (stack.length) {
    const current = stack.pop()
    if (!current || typeof current !== "object") continue
    if (seen.has(current as object)) continue
    seen.add(current as object)

    if (Array.isArray(current)) {
      for (const item of current) stack.push(item)
      continue
    }

    const record = current as Record<string, unknown>
    const normalizeParcelId = (v: unknown) => {
      const parsed = normalizeNumericValue(v)
      return parsed && parsed > 0 ? Math.round(parsed) : null
    }
    const candidate =
      normalizeParcelId(record.ParcelId) ?? normalizeParcelId(record.parcelId)
    if (candidate) ids.add(candidate)
    for (const value of Object.values(record)) stack.push(value)
  }

  return Array.from(ids)
}

export const findParcelIdsByNumbers = (
  payload: unknown,
  parcelNumbers: string[]
): number[] => {
  const normalizeParcelNumberValue = (value: unknown): string | null => {
    if (typeof value === "number" && Number.isFinite(value)) return String(value)
    if (typeof value === "string") {
      const trimmed = value.trim()
      if (!trimmed) return null
      const digitsOnly = trimmed.replace(/\D/g, "")
      return digitsOnly ? digitsOnly : trimmed
    }
    return null
  }

  const ids = new Set<number>()
  const wantedExact = new Set(
    parcelNumbers
      .map((v) => normalizeParcelNumberValue(v))
      .filter((v): v is string => Boolean(v))
  )
  const wantedTrimmed = new Set(
    Array.from(wantedExact)
      .map((v) => (v.length > 1 ? v.slice(0, -1) : v))
      .filter(Boolean)
  )

  if (!wantedExact.size || !payload || typeof payload !== "object") return []

  const seen = new Set<object>()
  const stack: unknown[] = [payload]

  while (stack.length) {
    const current = stack.pop()
    if (!current || typeof current !== "object") continue
    if (seen.has(current as object)) continue
    seen.add(current as object)

    if (Array.isArray(current)) {
      for (const item of current) stack.push(item)
      continue
    }

    const record = current as Record<string, unknown>
    const numberCandidate =
      normalizeParcelNumberValue(record.ParcelNumberWithCheckdigit) ??
      normalizeParcelNumberValue(record.ParcelNumber)
    const idCandidate = (() => {
      const parsed = normalizeNumericValue(record.ParcelId ?? record.parcelId)
      return parsed && parsed > 0 ? Math.round(parsed) : null
    })()

    if (numberCandidate && idCandidate) {
      const matchesExact = wantedExact.has(numberCandidate)
      const matchesTrimmed = wantedTrimmed.has(numberCandidate)
      const matchesCandidateTrimmed =
        numberCandidate.length > 1 && wantedExact.has(numberCandidate.slice(0, -1))
      if (matchesExact || matchesTrimmed || matchesCandidateTrimmed) ids.add(idCandidate)
    }

    for (const value of Object.values(record)) stack.push(value)
  }

  return Array.from(ids)
}

// ─── Parcel metadata helpers ──────────────────────────────────────────────────

export const deriveGlsParcelMetadata = (
  order: OrderDTO,
  defaults: GlsConfig["parcelDefaults"],
  dimensionUnit: GlsConfig["dimensionUnit"]
): { metadata: Record<string, unknown>; updates: Record<string, unknown> } => {
  const resolveItemQuantity = (item: unknown) => {
    const q = typeof (item as { quantity?: unknown })?.quantity === "number"
      ? (item as { quantity: number }).quantity : undefined
    return q && q > 0 ? q : 0
  }

  const computeParcelCountFromItems = (ord: OrderDTO) => {
    const items = Array.isArray(ord.items) ? ord.items : []
    let count = 0
    for (const item of items) {
      if ((item as { requires_shipping?: boolean })?.requires_shipping === false) continue
      const quantity = typeof (item as { quantity?: number })?.quantity === "number"
        ? (item as { quantity: number }).quantity : undefined
      if (quantity && quantity > 0) count += quantity
    }
    return count ? Math.min(99, Math.max(1, Math.round(count))) : undefined
  }

  const resolveItemCandidate = (item: unknown, key: string) => {
    if (!item || typeof item !== "object") return undefined
    const rec = item as Record<string, unknown>
    const variant = rec.variant as Record<string, unknown> | null
    const product = (variant?.product as Record<string, unknown> | null) ?? null
    const inventory = (
      (variant?.inventory_items as Array<Record<string, unknown>> | null)?.[0]
        ?.inventory as Record<string, unknown> | null
    ) ?? null
    const metadata = rec.metadata as Record<string, unknown> | null
    return (
      variant?.[key] ??
      product?.[key] ??
      inventory?.[key] ??
      metadata?.[key] ??
      metadata?.[`${key}_cm`] ??
      metadata?.[`gls_${key}_cm`]
    )
  }

  const resolveItemWeight = (item: unknown) => {
    if (!item || typeof item !== "object") return undefined
    const rec = item as Record<string, unknown>
    const variant = rec.variant as Record<string, unknown> | null
    const product = (variant?.product as Record<string, unknown> | null) ?? null
    const inventory = (
      (variant?.inventory_items as Array<Record<string, unknown>> | null)?.[0]
        ?.inventory as Record<string, unknown> | null
    ) ?? null
    const metadata = rec.metadata as Record<string, unknown> | null
    return (
      variant?.weight ?? product?.weight ?? inventory?.weight ??
      metadata?.weight ?? metadata?.weight_kg ?? metadata?.gls_weight_kg
    )
  }

  const computeTotalWeightKg = (ord: OrderDTO) => {
    const items = Array.isArray(ord.items) ? ord.items : []
    let total = 0
    let hasWeight = false
    for (const item of items) {
      const weight = parsePositiveNumber(resolveItemWeight(item))
      if (!weight) continue
      const quantity = resolveItemQuantity(item)
      if (!quantity) continue
      total += weight * quantity
      hasWeight = true
    }
    return hasWeight ? total : undefined
  }

  const computeMaxDimension = (ord: OrderDTO, key: "length" | "width" | "height") => {
    const items = Array.isArray(ord.items) ? ord.items : []
    let maxValue: number | undefined
    for (const item of items) {
      const value = parsePositiveNumber(resolveItemCandidate(item, key))
      if (!value) continue
      if (!maxValue || value > maxValue) maxValue = value
    }
    return maxValue
  }

  const metadata = (order.metadata as Record<string, unknown> | null) ?? {}
  const updates: Record<string, unknown> = {}

  const existingCount =
    typeof metadata.gls_parcel_count === "number" && metadata.gls_parcel_count > 0
      ? Math.min(99, Math.round(metadata.gls_parcel_count))
      : undefined
  const computedCount = computeParcelCountFromItems(order)
  const parcelCount = existingCount ?? computedCount ?? 1
  if (!existingCount && computedCount) updates.gls_parcel_count = parcelCount

  const existingWeight = parsePositiveNumber(metadata.gls_weight_kg)
  const computedWeight = computeTotalWeightKg(order)
  const weight =
    existingWeight ??
    (computedWeight && parcelCount > 0
      ? Number((computedWeight / parcelCount).toFixed(2))
      : undefined) ??
    defaults.weightKg
  if (weight && (existingWeight === undefined || existingWeight !== weight)) {
    updates.gls_weight_kg = weight
  }

  for (const dim of ["length", "width", "height"] as const) {
    const metaKey = `gls_${dim}_cm`
    const existing = parsePositiveNumber(metadata[metaKey])
    const defaultVal = defaults[`${dim}Cm` as keyof GlsParcelDefaults] as number | undefined
    const raw = defaultVal ?? (existing === undefined ? undefined : existing) ?? computeMaxDimension(order, dim)
    const resolved = existing !== undefined && !defaultVal
      ? existing
      : raw ? normalizeDimensionValue(raw, dimensionUnit) : undefined
    if (resolved && (existing === undefined || existing !== resolved)) {
      updates[metaKey] = resolved
    }
  }

  const existingPackageType = parsePositiveNumber(metadata.gls_package_type)
  const packageType = existingPackageType ?? defaults.packageType
  if (!existingPackageType && packageType) updates.gls_package_type = packageType

  return { metadata: { ...metadata, ...updates }, updates }
}

// ─── Request building ─────────────────────────────────────────────────────────

const buildGlsAuthPayload = (config: GlsConfig) => ({
  Username: config.username,
  Password: buildPasswordValue(config.password, config.passwordEncoding),
  ClientNumberList: config.clientNumbers,
  WebshopEngine: config.webshopEngine,
})

const resolveAddressName = (order: OrderDTO): string => {
  const address = order.shipping_address
  const company = normalizeOptionalString(address?.company)
  const person = [
    normalizeOptionalString(address?.first_name),
    normalizeOptionalString(address?.last_name),
  ]
    .filter(Boolean)
    .join(" ")
    .trim()
  return company || person || normalizeOptionalString(order.email) || "Customer"
}

const buildDeliveryAddress = (order: OrderDTO): GlsAddress | null => {
  const address = order.shipping_address
  if (!address) return null

  const { street, houseNumber, houseNumberInfo } = splitStreetAndHouseNumber(address.address_1)
  const fallbackHouseInfo = normalizeOptionalString(address.address_2)
  const mergedHouseInfo = [houseNumberInfo, fallbackHouseInfo].filter(Boolean).join(" ").trim()

  const name = resolveAddressName(order)
  const city = normalizeOptionalString(address.city)
  const zip = normalizeOptionalString(address.postal_code)
  const country = normalizeOptionalString(address.country_code?.toUpperCase())

  if (!name || !street || !houseNumber || !city || !zip || !country) return null

  return {
    Name: name,
    Street: street,
    HouseNumber: houseNumber,
    HouseNumberInfo: mergedHouseInfo || undefined,
    City: city,
    ZipCode: zip,
    CountryIsoCode: country,
    ContactName: name,
    ContactPhone: normalizeOptionalString(address.phone),
    ContactEmail: normalizeOptionalString(order.email),
  }
}

const resolveParcelCount = (order: OrderDTO): number => {
  const metadata = (order.metadata as Record<string, unknown> | null) ?? null
  const rawCount = metadata?.gls_parcel_count
  if (typeof rawCount === "number" && rawCount > 0) return Math.min(99, Math.round(rawCount))

  const items = Array.isArray(order.items) ? order.items : []
  let count = 0
  for (const item of items) {
    if ((item as { requires_shipping?: boolean })?.requires_shipping === false) continue
    const quantity = typeof (item as { quantity?: number })?.quantity === "number"
      ? (item as { quantity: number }).quantity : undefined
    if (quantity && quantity > 0) count += quantity
  }
  return Math.min(99, Math.max(1, count || 1))
}

const buildParcelContent = (order: OrderDTO, reference: string): string => {
  const items = Array.isArray(order.items) ? order.items : []
  const titles = items
    .map((item) =>
      normalizeOptionalString(
        (item as { product_title?: string; title?: string })?.product_title ??
        (item as { title?: string })?.title ?? ""
      )
    )
    .filter(Boolean)
  const base = titles.length ? titles.join(", ") : `Order ${reference}`
  return base.length > 64 ? `${base.slice(0, 61)}...` : base
}

const resolveParcelWeightInfo = (
  input: GlsShipmentInput,
  defaults: GlsParcelDefaults
): { weight: number; isExplicit: boolean } | undefined => {
  const metadata = (input.order.metadata as Record<string, unknown> | null) ?? null
  const explicitWeight =
    parsePositiveNumber(metadata?.gls_weight_kg) ?? defaults.weightKg
  if (explicitWeight) return { weight: explicitWeight, isExplicit: true }

  const candidates = [
    input.fulfillment?.data
      ? (input.fulfillment.data as Record<string, unknown>).total_weight_kg
      : undefined,
    input.fulfillment?.data
      ? (input.fulfillment.data as Record<string, unknown>).total_weight
      : undefined,
    (input.order.shipping_methods?.[0]?.data as Record<string, unknown> | null)?.total_weight_kg,
    (input.order.shipping_methods?.[0]?.data as Record<string, unknown> | null)?.total_weight,
  ]
  for (const candidate of candidates) {
    const parsed = parsePositiveNumber(candidate)
    if (parsed) return { weight: parsed, isExplicit: false }
  }
  return undefined
}

const resolveParcelDimensions = (
  input: GlsShipmentInput,
  defaults: GlsParcelDefaults,
  dimensionUnit: "cm" | "mm"
) => {
  const metadata = (input.order.metadata as Record<string, unknown> | null) ?? null
  const computeMaxDimension = (ord: OrderDTO, key: "length" | "width" | "height") => {
    const items = Array.isArray(ord.items) ? ord.items : []
    let maxValue: number | undefined
    for (const item of items) {
      const rec = item as Record<string, unknown>
      const variant = rec.variant as Record<string, unknown> | null
      const val = parsePositiveNumber(variant?.[key])
      if (!val) continue
      if (!maxValue || val > maxValue) maxValue = val
    }
    return maxValue
  }

  const resolve = (key: "length" | "width" | "height", metaKey: string) => {
    const existing = parsePositiveNumber(metadata?.[metaKey])
    const defaultVal = defaults[`${key}Cm` as keyof GlsParcelDefaults] as number | undefined
    const raw = defaultVal ?? (existing === undefined ? undefined : existing) ??
      computeMaxDimension(input.order, key)
    return existing !== undefined && !defaultVal
      ? existing
      : raw ? normalizeDimensionValue(raw, dimensionUnit) : undefined
  }

  return {
    length: resolve("length", "gls_length_cm"),
    width: resolve("width", "gls_width_cm"),
    height: resolve("height", "gls_height_cm"),
    packageType:
      parsePositiveNumber(metadata?.gls_package_type) ?? defaults.packageType,
  }
}

const buildParcelPropertyList = (
  input: GlsShipmentInput,
  config: GlsConfig,
  reference: string,
  parcelCount: number
): GlsParcelProperty[] | undefined => {
  const weightInfo = resolveParcelWeightInfo(input, config.parcelDefaults)
  const { length, width, height, packageType } = resolveParcelDimensions(
    input,
    config.parcelDefaults,
    config.dimensionUnit
  )

  if (!weightInfo || !length || !width || !height || !packageType) return undefined

  const weightPerParcel =
    weightInfo.isExplicit || parcelCount <= 1
      ? weightInfo.weight
      : Number((weightInfo.weight / parcelCount).toFixed(2))

  return Array.from({ length: parcelCount }, () => ({
    Content: buildParcelContent(input.order, reference),
    PackageType: packageType,
    Height: height,
    Length: length,
    Width: width,
    Weight: weightPerParcel,
  }))
}

const buildServiceList = (pickup?: GlsPickupPoint | null): GlsService[] | undefined => {
  const pickupId = pickup?.id?.trim()
  if (!pickupId) return undefined
  return [{ Code: "PSD", PSDParameter: { StringValue: pickupId } }]
}

export const buildGlsShipmentRequest = (
  input: GlsShipmentInput,
  config: GlsConfig
): Record<string, unknown> => {
  const deliveryAddress = buildDeliveryAddress(input.order)
  if (!deliveryAddress) throw new Error("GLS: missing or invalid delivery address")

  const clientNumber = config.clientNumbers[0]
  if (!clientNumber) throw new Error("GLS: missing client number")

  const reference = resolveOrderReference(input.order, config)
  const parcelCount = resolveParcelCount(input.order)
  const parcelProperties = buildParcelPropertyList(input, config, reference, parcelCount)

  return {
    ...buildGlsAuthPayload(config),
    ParcelList: [
      {
        ClientNumber: clientNumber,
        ClientReference: reference,
        Count: parcelCount,
        Content: buildParcelContent(input.order, reference),
        PickupDate: formatGlsDate(new Date()),
        PickupAddress: config.pickupAddress,
        DeliveryAddress: deliveryAddress,
        ServiceList: buildServiceList(input.pickup),
        ...(parcelProperties ? { ParcelPropertyList: parcelProperties } : {}),
      },
    ],
    ...(config.labelOptions?.typeOfPrinter
      ? { TypeOfPrinter: config.labelOptions.typeOfPrinter }
      : {}),
    ...(typeof config.labelOptions?.printPosition === "number"
      ? { PrintPosition: config.labelOptions.printPosition }
      : {}),
    ...(typeof config.labelOptions?.showPrintDialog === "boolean"
      ? { ShowPrintDialog: config.labelOptions.showPrintDialog }
      : {}),
  }
}

// ─── Sanitization ─────────────────────────────────────────────────────────────

const sanitizeRequest = (payload: Record<string, unknown>): Record<string, unknown> => {
  const sanitized = { ...payload }
  if ("Password" in sanitized) sanitized.Password = "***"
  return sanitized
}

const sanitizeResponse = (payload: unknown): unknown => {
  if (!payload || typeof payload !== "object") return payload
  const sanitized = { ...(payload as Record<string, unknown>) }
  if ("Labels" in sanitized) sanitized.Labels = "***"
  if ("labels" in sanitized) sanitized.labels = "***"
  return sanitized
}

// ─── Label extraction ─────────────────────────────────────────────────────────

const coerceLabelValue = (value: unknown): string | null => {
  if (typeof value === "string") {
    const trimmed = value.trim()
    return trimmed ? trimmed : null
  }
  if (Array.isArray(value) && value.every((e) => typeof e === "number")) {
    return Buffer.from(value as number[]).toString("base64")
  }
  return null
}

const extractLabelBase64 = (payload: unknown): string | undefined => {
  if (!payload || typeof payload !== "object") return undefined

  const seen = new Set<object>()
  const stack: unknown[] = [payload]

  while (stack.length) {
    const current = stack.pop()
    if (!current || typeof current !== "object") continue
    if (seen.has(current as object)) continue
    seen.add(current as object)

    if (Array.isArray(current)) {
      for (const item of current) stack.push(item)
      continue
    }

    const record = current as Record<string, unknown>
    for (const [key, value] of Object.entries(record)) {
      if (key.toLowerCase() === "labels") {
        const label = coerceLabelValue(value)
        if (label) return label
      }
    }
    for (const value of Object.values(record)) stack.push(value)
  }
  return undefined
}

// ─── API calls ────────────────────────────────────────────────────────────────

async function glsFetch(
  endpoint: string,
  request: Record<string, unknown>,
  timeoutMs: number
): Promise<{ text: string; ok: boolean; status: number; statusText: string }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: controller.signal,
    })
    const text = await response.text()
    return { text, ok: response.ok, status: response.status, statusText: response.statusText }
  } finally {
    clearTimeout(timeout)
  }
}

function parseResponseBody(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null
  } catch {
    return text
  }
}

/** Create a shipment and get the PDF label. */
export const createGlsShipment = async (
  input: GlsShipmentInput,
  config: GlsConfig
): Promise<GlsShipmentResult> => {
  const endpoint = buildEndpoint(config)
  const request = buildGlsShipmentRequest(input, config)
  const { text, ok, status, statusText } = await glsFetch(endpoint, request, config.timeoutMs)
  const data = parseResponseBody(text)

  if (!ok) throw new Error(`GLS API error (${status} ${statusText})`)

  const labelBase64 = extractLabelBase64(data) ?? undefined
  const parcelIds = extractParcelIds(data)

  return {
    request: sanitizeRequest(request),
    response: sanitizeResponse(data),
    labelBase64,
    parcelIds: parcelIds.length ? parcelIds : undefined,
  }
}

/** List parcels by pickup or print date range. */
export const getGlsParcelList = async (
  config: GlsConfig,
  params: {
    pickupDateFrom?: Date
    pickupDateTo?: Date
    printDateFrom?: Date
    printDateTo?: Date
  }
): Promise<{ request: Record<string, unknown>; response: unknown }> => {
  const methodName = normalizeString(process.env.GLS_PARCEL_LIST_METHOD) || "GetParcelList"
  const endpoint = buildEndpoint(config, methodName)
  const request: Record<string, unknown> = { ...buildGlsAuthPayload(config) }

  if (params.pickupDateFrom) request.PickupDateFrom = formatGlsDate(params.pickupDateFrom)
  if (params.pickupDateTo) request.PickupDateTo = formatGlsDate(params.pickupDateTo)
  if (params.printDateFrom) request.PrintDateFrom = formatGlsDate(params.printDateFrom)
  if (params.printDateTo) request.PrintDateTo = formatGlsDate(params.printDateTo)

  const { text, ok, status, statusText } = await glsFetch(endpoint, request, config.timeoutMs)
  const data = parseResponseBody(text)

  if (!ok) throw new Error(`GLS API error (${status} ${statusText})`)

  return { request: sanitizeRequest(request), response: sanitizeResponse(data) }
}

/** Get tracking statuses for a single parcel. */
export const getGlsParcelStatuses = async (
  config: GlsConfig,
  params: { parcelNumber: string | number; returnPOD?: boolean; languageIsoCode?: string }
): Promise<{ request: Record<string, unknown>; response: unknown }> => {
  const methodName = normalizeString(process.env.GLS_PARCEL_STATUS_METHOD) || "GetParcelStatuses"
  const endpoint = buildEndpoint(config, methodName)

  const normalizedParcelNumber = (() => {
    if (typeof params.parcelNumber === "number" && Number.isFinite(params.parcelNumber)) {
      return String(params.parcelNumber)
    }
    if (typeof params.parcelNumber === "string") {
      const trimmed = params.parcelNumber.trim()
      if (!trimmed) return null
      return trimmed.replace(/\D/g, "") || trimmed
    }
    return null
  })()

  if (!normalizedParcelNumber) throw new Error("GLS: missing parcel number")
  const parcelNumber = Number(normalizedParcelNumber)
  if (!Number.isFinite(parcelNumber)) throw new Error("GLS: invalid parcel number")

  const request: Record<string, unknown> = {
    ...buildGlsAuthPayload(config),
    ParcelNumber: parcelNumber,
  }

  if (params.returnPOD === true) request.ReturnPOD = true
  const language = normalizeString(params.languageIsoCode)
  if (language) request.LanguageIsoCode = language.toUpperCase()

  const { text, ok, status, statusText } = await glsFetch(endpoint, request, config.timeoutMs)
  const data = parseResponseBody(text)

  if (!ok) throw new Error(`GLS API error (${status} ${statusText})`)

  return { request: sanitizeRequest(request), response: sanitizeResponse(data) }
}

/** Delete (cancel) labels for given parcel IDs. */
export const deleteGlsLabels = async (
  parcelIds: number[],
  config: GlsConfig
): Promise<{ request: Record<string, unknown>; response: unknown }> => {
  const methodName = normalizeString(process.env.GLS_DELETE_LABEL_METHOD) || "DeleteLabels"
  const endpoint = buildEndpoint(config, methodName)
  const request = { ...buildGlsAuthPayload(config), ParcelIdList: parcelIds }

  const { text, ok, status, statusText } = await glsFetch(endpoint, request, config.timeoutMs)
  const data = parseResponseBody(text)

  if (!ok) throw new Error(`GLS API error (${status} ${statusText})`)

  return { request: sanitizeRequest(request), response: sanitizeResponse(data) }
}

/**
 * Fetch the public GLS Hungary ParcelShop/locker list.
 *
 * Uses the public GLS feed — no authentication required.
 * Returns the raw parsed JSON response.
 *
 * @param countryCode ISO 3166-1 alpha-2, default "HU"
 * @param feedUrl     Override the default public feed URL
 */
export const fetchGlsPickupPoints = async (
  countryCode = "HU",
  feedUrl?: string
): Promise<unknown> => {
  const url =
    feedUrl ??
    (normalizeString(process.env.GLS_PICKUP_FEED_URL) ||
      `https://gls-group.com/app/json/psd_${countryCode.toUpperCase()}.json`)

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)

  try {
    const response = await fetch(url, { signal: controller.signal })
    const text = await response.text()
    if (!response.ok) throw new Error(`GLS pickup feed error (${response.status})`)
    return parseResponseBody(text)
  } finally {
    clearTimeout(timeout)
  }
}
