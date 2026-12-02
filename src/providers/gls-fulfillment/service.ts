/**
 * GLS Hungary / MyGLS fulfillment provider for Medusa v2.
 *
 * Registers two fulfillment options:
 *   - gls-home-delivery  — standard home delivery
 *   - gls-pickup         — ParcelShop / locker delivery
 *
 * Pricing strategy is selected by the `pricing` plugin option:
 *   - "flat_rate"    — fixed amount for all orders (default)
 *   - "weight_based" — price_per_kg × total cart weight
 *   - "matrix"       — weight_band × package_band price table
 *   - "free"         — always 0, use Medusa's built-in price instead
 *
 * See README for full configuration reference.
 */

import { MedusaError, AbstractFulfillmentProviderService } from "@medusajs/framework/utils"
import type {
  CalculatedShippingOptionPrice,
  CalculateShippingOptionPriceContext,
  CreateFulfillmentResult,
  FulfillmentOption,
  ValidateFulfillmentDataContext,
  Logger,
} from "@medusajs/types"

// ─── Types ────────────────────────────────────────────────────────────────────

type InjectedDependencies = {
  logger?: Logger
}

type WeightBand = {
  id: string
  min_kg: number
  max_kg: number | null
}

type PackageBand = {
  id: string
  min_packages: number
  max_packages: number | null
}

type PriceRow = {
  id?: string
  weight_band_id: string
  package_band_id: string
  amount: number
}

type PriceMatrix = {
  weight_bands: WeightBand[]
  package_bands: PackageBand[]
  prices: PriceRow[]
}

type GlsFulfillmentPluginOptions = {
  /** Pricing strategy. Default: "flat_rate" */
  pricing?: "flat_rate" | "weight_based" | "matrix" | "free"

  /**
   * Flat-rate prices (HUF or the shop's currency) per option id.
   * Used when pricing = "flat_rate" (the default).
   * Example: { "gls-home-delivery": 1990, "gls-pickup": 1490 }
   */
  flat_rates?: Record<string, number>

  /**
   * Price per kilogram. Used when pricing = "weight_based".
   * Falls back to env var GLS_PRICE_PER_KG (default: 150).
   */
  price_per_kg?: number

  /**
   * Weight unit used in variant/product metadata. "kg" or "g". Default: "kg".
   */
  weight_unit?: "kg" | "g"

  /**
   * Maximum weight per single package (kg).
   * Used for auto-computing the number of parcels when pricing = "weight_based".
   */
  max_package_weight_kg?: number

  /**
   * Price matrix for matrix pricing. Can also be provided as a JSON string
   * in the GLS_PRICE_MATRIX env var.
   */
  price_matrix?: PriceMatrix

  /**
   * Order subtotal (HUF) above which these options require a custom quote.
   * When set and the cart exceeds this value, validateFulfillmentData throws.
   * Leave undefined to disable the guard.
   */
  quote_above?: number

  /** Whether calculated prices already include tax. Default: false. */
  is_calculated_price_tax_inclusive?: boolean

  /** Override the option names shown in the admin/storefront. */
  option_names?: {
    "gls-home-delivery"?: string
    "gls-pickup"?: string
  }
}

type ShippingWeightItem = {
  quantity?: number | string | Record<string, unknown> | null
  weight?: number | string | null
  unit_price?: number | null
  original_subtotal?: number | null
  variant?: { weight?: number | string | null } | null
  metadata?: Record<string, unknown> | null
}

// ─── Service ──────────────────────────────────────────────────────────────────

class GlsFulfillmentProviderService extends AbstractFulfillmentProviderService {
  static identifier = "gls"

  protected logger_?: Logger
  protected options_: GlsFulfillmentPluginOptions

  constructor(
    { logger }: InjectedDependencies = {},
    options: GlsFulfillmentPluginOptions = {}
  ) {
    super()
    this.logger_ = logger
    this.options_ = options
  }

  // ─── Pricing helpers ────────────────────────────────────────────────────────

  private resolveNumber(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (typeof value === "string" && value.trim().length) {
      const parsed = Number(value)
      return Number.isFinite(parsed) ? parsed : null
    }
    if (value && typeof value === "object") {
      const rec = value as Record<string, unknown>
      const numeric = rec.numeric
      if (typeof numeric === "number" && Number.isFinite(numeric)) return numeric
      const raw = rec.value
      if (raw !== undefined) {
        const parsed = this.resolveNumber(raw)
        if (parsed !== null) return parsed
      }
    }
    return null
  }

  private resolveWeightUnit(): "kg" | "g" {
    const unit =
      this.options_.weight_unit ??
      process.env.GLS_WEIGHT_UNIT ??
      "kg"
    return (typeof unit === "string" ? unit.toLowerCase() : "kg") === "g" ? "g" : "kg"
  }

  private resolveItemWeight(item: ShippingWeightItem): number {
    const metadata =
      item.metadata && typeof item.metadata === "object"
        ? (item.metadata as Record<string, unknown>)
        : null
    const weightCandidate =
      item.variant?.weight ??
      item.weight ??
      metadata?.weight ??
      metadata?.weight_kg ??
      metadata?.weightKg ??
      metadata?.weight_g ??
      metadata?.weightG
    return this.resolveNumber(weightCandidate) ?? 0
  }

  private resolveItems(context: CalculateShippingOptionPriceContext): ShippingWeightItem[] {
    return Array.isArray(context?.items) ? (context.items as ShippingWeightItem[]) : []
  }

  private resolveTotalWeightKg(context: CalculateShippingOptionPriceContext): number {
    const unit = this.resolveWeightUnit()
    const items = this.resolveItems(context)
    let total = 0
    for (const item of items) {
      const quantity = this.resolveNumber(item.quantity) ?? 1
      const weight = this.resolveItemWeight(item)
      total += weight * quantity
    }
    const weightKg = unit === "g" ? total / 1000 : total
    if (items.length && weightKg === 0) {
      this.logger_?.warn(
        "[medusa-mygls] Cart weight is 0 — check variant weight or item metadata weight fields."
      )
    }
    return weightKg
  }

  private resolvePackagesCount(
    context: CalculateShippingOptionPriceContext,
    totalWeightKg: number
  ): number {
    const maxWeight =
      this.options_.max_package_weight_kg ??
      (process.env.GLS_MAX_PACKAGE_WEIGHT_KG
        ? Number(process.env.GLS_MAX_PACKAGE_WEIGHT_KG)
        : undefined)

    if (maxWeight && totalWeightKg > 0) {
      return Math.max(1, Math.ceil(totalWeightKg / maxWeight))
    }
    const items = this.resolveItems(context)
    let qty = 0
    for (const item of items) {
      const q = typeof item.quantity === "number" ? item.quantity : 1
      qty += q
    }
    return Math.max(1, qty)
  }

  private resolveCartSubtotal(context: CalculateShippingOptionPriceContext): number {
    const items = this.resolveItems(context)
    let total = 0
    for (const item of items) {
      const qty = this.resolveNumber(item.quantity) ?? 1
      const subtotal = item.original_subtotal
      if (typeof subtotal === "number" && Number.isFinite(subtotal)) {
        total += subtotal
      } else {
        const unit = typeof item.unit_price === "number" ? item.unit_price : 0
        total += unit * qty
      }
    }
    return total
  }

  private resolvePriceMatrix(): PriceMatrix | null {
    const candidate =
      this.options_.price_matrix ?? process.env.GLS_PRICE_MATRIX

    if (!candidate) return null

    let record: Record<string, unknown> | null = null
    if (typeof candidate === "string") {
      try {
        const parsed = JSON.parse(candidate)
        record = parsed && typeof parsed === "object" ? parsed : null
      } catch {
        return null
      }
    } else if (typeof candidate === "object") {
      record = candidate as Record<string, unknown>
    }
    if (!record) return null

    const weightBands = this.normalizeWeightBands(
      record.weight_bands ?? record.weightBands
    )
    const packageBands = this.normalizePackageBands(
      record.package_bands ?? record.packageBands
    )
    const prices = this.normalizePrices(
      record.prices ?? record.price_rows ?? record.priceRows
    )

    if (!weightBands || !packageBands || !prices) return null
    return { weight_bands: weightBands, package_bands: packageBands, prices }
  }

  private normalizeWeightBands(value: unknown): WeightBand[] | null {
    if (!Array.isArray(value)) return null
    const bands = value
      .map((entry): WeightBand | null => {
        if (!entry || typeof entry !== "object") return null
        const rec = entry as Record<string, unknown>
        const id = typeof rec.id === "string" ? rec.id.trim() : null
        const minKg = this.resolveNumber(rec.min_kg ?? rec.minKg)
        const maxRaw = rec.max_kg ?? rec.maxKg
        let maxKg: number | null = null
        if (maxRaw !== null && maxRaw !== undefined) {
          const parsed = this.resolveNumber(maxRaw)
          if (parsed === null) return null
          maxKg = parsed
        }
        if (!id || minKg === null) return null
        return { id, min_kg: minKg, max_kg: maxKg }
      })
      .filter((b): b is WeightBand => Boolean(b))
      .sort((a, b) => a.min_kg - b.min_kg)
    return bands.length ? bands : null
  }

  private normalizePackageBands(value: unknown): PackageBand[] | null {
    if (!Array.isArray(value)) return null
    const bands = value
      .map((entry): PackageBand | null => {
        if (!entry || typeof entry !== "object") return null
        const rec = entry as Record<string, unknown>
        const id = typeof rec.id === "string" ? rec.id.trim() : null
        const minPackages = this.resolveNumber(rec.min_packages ?? rec.minPackages)
        const maxRaw = rec.max_packages ?? rec.maxPackages
        let maxPackages: number | null = null
        if (maxRaw !== null && maxRaw !== undefined) {
          const parsed = this.resolveNumber(maxRaw)
          if (parsed === null) return null
          maxPackages = parsed
        }
        if (!id || minPackages === null) return null
        return { id, min_packages: minPackages, max_packages: maxPackages }
      })
      .filter((b): b is PackageBand => Boolean(b))
      .sort((a, b) => a.min_packages - b.min_packages)
    return bands.length ? bands : null
  }

  private normalizePrices(value: unknown): PriceRow[] | null {
    if (!Array.isArray(value)) return null
    const rows = value
      .map((entry): PriceRow | null => {
        if (!entry || typeof entry !== "object") return null
        const rec = entry as Record<string, unknown>
        const weightBandId = typeof rec.weight_band_id === "string" ? rec.weight_band_id.trim()
          : typeof rec.weightBandId === "string" ? rec.weightBandId.trim() : null
        const packageBandId = typeof rec.package_band_id === "string" ? rec.package_band_id.trim()
          : typeof rec.packageBandId === "string" ? rec.packageBandId.trim() : null
        const amount = this.resolveNumber(
          rec.amount ?? rec.price ?? rec.price_huf ?? rec.priceHuf
        )
        if (!weightBandId || !packageBandId || amount === null) return null
        return {
          ...(typeof rec.id === "string" ? { id: rec.id } : {}),
          weight_band_id: weightBandId,
          package_band_id: packageBandId,
          amount,
        }
      })
      .filter((r): r is PriceRow => Boolean(r))
    return rows.length ? rows : null
  }

  private calculateMatrixPrice(
    totalWeightKg: number,
    packagesCount: number,
    matrix: PriceMatrix
  ): number {
    const weightBand = matrix.weight_bands.find(
      (b) => totalWeightKg >= b.min_kg && (b.max_kg === null || totalWeightKg <= b.max_kg)
    )
    if (!weightBand) throw new Error("[medusa-mygls] No matching weight band")

    const packageBand = matrix.package_bands.find(
      (b) => packagesCount >= b.min_packages && (b.max_packages === null || packagesCount <= b.max_packages)
    )
    if (!packageBand) throw new Error("[medusa-mygls] No matching package band")

    const row = matrix.prices.find(
      (r) => r.weight_band_id === weightBand.id && r.package_band_id === packageBand.id
    )
    if (!row) throw new Error("[medusa-mygls] No matching price row")

    return row.amount * packagesCount
  }

  // ─── AbstractFulfillmentProviderService interface ───────────────────────────

  async getFulfillmentOptions(): Promise<FulfillmentOption[]> {
    const names = this.options_.option_names ?? {}
    return [
      {
        id: "gls-home-delivery",
        name: names["gls-home-delivery"] ?? "GLS Home Delivery",
      },
      {
        id: "gls-pickup",
        name: names["gls-pickup"] ?? "GLS ParcelShop",
      },
    ]
  }

  async validateFulfillmentData(
    optionData: Record<string, unknown>,
    data: Record<string, unknown>,
    context: ValidateFulfillmentDataContext
  ): Promise<Record<string, unknown>> {
    const optionId =
      (typeof optionData.id === "string" ? optionData.id : undefined) ??
      (typeof data.option_id === "string" ? data.option_id : undefined)

    // Quote guard: refuse options above the configured subtotal threshold.
    if (this.options_.quote_above !== undefined) {
      const subtotal = this.resolveCartSubtotal(context as unknown as CalculateShippingOptionPriceContext)
      if (subtotal > this.options_.quote_above) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          `GLS shipping requires a custom quote for orders above ${this.options_.quote_above}. Please contact us.`
        )
      }
    }

    // ParcelShop requires a pickup point ID.
    if (optionId === "gls-pickup") {
      const pickupId =
        typeof data.gls_pickup_id === "string" ? data.gls_pickup_id.trim()
          : typeof data.gls_parcel_locker_id === "string" ? data.gls_parcel_locker_id.trim()
            : ""
      if (!pickupId) {
        throw new Error("GLS ParcelShop delivery requires a gls_pickup_id.")
      }
      return { ...data, gls_pickup_id: pickupId }
    }

    return data
  }

  async calculatePrice(
    optionData: Record<string, unknown>,
    _data: Record<string, unknown>,
    context: CalculateShippingOptionPriceContext
  ): Promise<CalculatedShippingOptionPrice> {
    const safeOptionData = optionData ?? {}
    const safeContext = (context ?? {}) as CalculateShippingOptionPriceContext
    const optionId = typeof safeOptionData.id === "string" ? safeOptionData.id : undefined
    const taxInclusive =
      this.options_.is_calculated_price_tax_inclusive === true ||
      process.env.GLS_CALCULATED_PRICE_TAX_INCLUSIVE === "true"
    const toResult = (amount: number) => ({
      calculated_amount: amount,
      is_calculated_price_tax_inclusive: taxInclusive,
    })

    const strategy = this.options_.pricing ?? "flat_rate"

    if (strategy === "free") return toResult(0)

    if (strategy === "flat_rate") {
      const flatRates = this.options_.flat_rates ?? {}
      const amount = optionId ? (flatRates[optionId] ?? 0) : 0
      return toResult(amount)
    }

    if (strategy === "weight_based") {
      const totalWeightKg = this.resolveTotalWeightKg(safeContext)
      const pricePerKg =
        this.options_.price_per_kg ??
        (process.env.GLS_PRICE_PER_KG ? Number(process.env.GLS_PRICE_PER_KG) : 150)
      return toResult(Math.round(totalWeightKg * pricePerKg))
    }

    if (strategy === "matrix") {
      const matrix = this.resolvePriceMatrix()
      if (!matrix) {
        this.logger_?.warn("[medusa-mygls] pricing=matrix but no valid price_matrix configured; returning 0")
        return toResult(0)
      }
      const totalWeightKg = this.resolveTotalWeightKg(safeContext)
      const packagesCount = this.resolvePackagesCount(safeContext, totalWeightKg)
      try {
        const amount = this.calculateMatrixPrice(totalWeightKg, packagesCount, matrix)
        return toResult(amount)
      } catch (err) {
        this.logger_?.warn(`[medusa-mygls] Matrix pricing error: ${(err as Error).message}`)
        return toResult(0)
      }
    }

    return toResult(0)
  }

  async canCalculate(): Promise<boolean> {
    return true
  }

  async validateOption(_data: Record<string, unknown>): Promise<boolean> {
    return true
  }

  async createFulfillment(): Promise<CreateFulfillmentResult> {
    return { data: {}, labels: [] }
  }

  async cancelFulfillment(): Promise<Record<string, unknown>> {
    return {}
  }

  async createReturnFulfillment(): Promise<CreateFulfillmentResult> {
    return { data: {}, labels: [] }
  }
}

export default GlsFulfillmentProviderService
