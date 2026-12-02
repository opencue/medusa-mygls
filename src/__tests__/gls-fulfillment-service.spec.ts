/**
 * Unit tests for the GLS fulfillment provider service.
 *
 * Tests pricing strategies (flat_rate, weight_based, matrix, free),
 * option validation, and the pickup-id requirement for gls-pickup.
 */

import { describe, it, expect } from "vitest"
import GlsFulfillmentProviderService from "../providers/gls-fulfillment/service.js"

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeContext(
  items: Array<{
    quantity?: number
    unit_price?: number
    original_subtotal?: number
    weight?: number
  }>
) {
  return {
    id: "cart_test",
    currency_code: "huf",
    shipping_address: null,
    items: items.map((item) => ({
      quantity: item.quantity ?? 1,
      unit_price: item.unit_price ?? 0,
      original_subtotal: item.original_subtotal,
      variant: {
        id: "v1",
        weight: item.weight ?? 0,
        product: { id: "p1" },
      },
      product: { id: "p1" },
    })),
  } as any
}

// ─── getFulfillmentOptions ────────────────────────────────────────────────────

describe("getFulfillmentOptions", () => {
  it("returns both default options", async () => {
    const service = new GlsFulfillmentProviderService()
    const options = await service.getFulfillmentOptions()
    const ids = options.map((o) => o.id)
    expect(ids).toContain("gls-home-delivery")
    expect(ids).toContain("gls-pickup")
  })

  it("respects custom option names", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      {
        option_names: {
          "gls-home-delivery": "GLS Házhozszállítás",
          "gls-pickup": "GLS Csomagautomata",
        },
      }
    )
    const options = await service.getFulfillmentOptions()
    const homeDelivery = options.find((o) => o.id === "gls-home-delivery")
    expect(homeDelivery?.name).toBe("GLS Házhozszállítás")
  })
})

// ─── pricing: free ────────────────────────────────────────────────────────────

describe("pricing: free", () => {
  it("always returns 0", async () => {
    const service = new GlsFulfillmentProviderService({}, { pricing: "free" })
    const ctx = makeContext([{ quantity: 1, unit_price: 50000, weight: 2 }])
    const result = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(result.calculated_amount).toBe(0)
  })
})

// ─── pricing: flat_rate ───────────────────────────────────────────────────────

describe("pricing: flat_rate", () => {
  it("returns configured flat rate for the option", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      {
        pricing: "flat_rate",
        flat_rates: {
          "gls-home-delivery": 1990,
          "gls-pickup": 1490,
        },
      }
    )
    const ctx = makeContext([{ quantity: 1 }])

    const home = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(home.calculated_amount).toBe(1990)

    const pickup = await service.calculatePrice({ id: "gls-pickup" }, {}, ctx)
    expect(pickup.calculated_amount).toBe(1490)
  })

  it("returns 0 for unknown option id", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      { pricing: "flat_rate", flat_rates: {} }
    )
    const ctx = makeContext([])
    const result = await service.calculatePrice({ id: "unknown-option" }, {}, ctx)
    expect(result.calculated_amount).toBe(0)
  })

  it("is the default strategy", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      { flat_rates: { "gls-home-delivery": 999 } }
    )
    const ctx = makeContext([])
    const result = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(result.calculated_amount).toBe(999)
  })
})

// ─── pricing: weight_based ────────────────────────────────────────────────────

describe("pricing: weight_based", () => {
  it("multiplies total weight by price_per_kg", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      { pricing: "weight_based", price_per_kg: 200 }
    )
    // 2 × 1.5 kg = 3 kg → 3 × 200 = 600
    const ctx = makeContext([{ quantity: 2, weight: 1.5 }])
    const result = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(result.calculated_amount).toBe(600)
  })

  it("handles zero-weight items without throwing", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      { pricing: "weight_based", price_per_kg: 200 }
    )
    const ctx = makeContext([{ quantity: 1, weight: 0 }])
    const result = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(result.calculated_amount).toBe(0)
  })
})

// ─── pricing: matrix ─────────────────────────────────────────────────────────

describe("pricing: matrix", () => {
  const matrix = {
    weight_bands: [
      { id: "light", min_kg: 0, max_kg: 5 },
      { id: "heavy", min_kg: 5, max_kg: null },
    ],
    package_bands: [
      { id: "one", min_packages: 1, max_packages: 1 },
      { id: "multi", min_packages: 2, max_packages: null },
    ],
    prices: [
      { weight_band_id: "light", package_band_id: "one", amount: 1500 },
      { weight_band_id: "light", package_band_id: "multi", amount: 2500 },
      { weight_band_id: "heavy", package_band_id: "one", amount: 2000 },
      { weight_band_id: "heavy", package_band_id: "multi", amount: 3000 },
    ],
  }

  it("resolves correct price from matrix", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      { pricing: "matrix", price_matrix: matrix }
    )
    // 1 item × 2 kg = 2 kg → light band, 1 package → 1500
    const ctx = makeContext([{ quantity: 1, weight: 2 }])
    const result = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(result.calculated_amount).toBe(1500)
  })

  it("handles multi-package scenario", async () => {
    const service = new GlsFulfillmentProviderService(
      {},
      { pricing: "matrix", price_matrix: matrix }
    )
    // 3 items → 3 packages, 1 kg each = light band, multi band → 2500 × 3 = 7500
    const ctx = makeContext([{ quantity: 3, weight: 1 }])
    const result = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(result.calculated_amount).toBe(7500)
  })

  it("returns 0 when no matrix is configured", async () => {
    const service = new GlsFulfillmentProviderService({}, { pricing: "matrix" })
    const ctx = makeContext([{ quantity: 1 }])
    const result = await service.calculatePrice({ id: "gls-home-delivery" }, {}, ctx)
    expect(result.calculated_amount).toBe(0)
  })
})

// ─── validateFulfillmentData ──────────────────────────────────────────────────

describe("validateFulfillmentData", () => {
  it("requires gls_pickup_id for gls-pickup option", async () => {
    const service = new GlsFulfillmentProviderService()
    await expect(
      service.validateFulfillmentData({ id: "gls-pickup" }, {}, {} as any)
    ).rejects.toThrow("gls_pickup_id")
  })

  it("accepts and stores gls_pickup_id", async () => {
    const service = new GlsFulfillmentProviderService()
    const result = await service.validateFulfillmentData(
      { id: "gls-pickup" },
      { gls_pickup_id: "GLS-SHOP-01" },
      {} as any
    )
    expect(result.gls_pickup_id).toBe("GLS-SHOP-01")
  })

  it("accepts legacy gls_parcel_locker_id alias", async () => {
    const service = new GlsFulfillmentProviderService()
    const result = await service.validateFulfillmentData(
      { id: "gls-pickup" },
      { gls_parcel_locker_id: "GLS-LOCKER-01" },
      {} as any
    )
    expect(result.gls_pickup_id).toBe("GLS-LOCKER-01")
  })

  it("passes home delivery without pickup id", async () => {
    const service = new GlsFulfillmentProviderService()
    const result = await service.validateFulfillmentData(
      { id: "gls-home-delivery" },
      {},
      {} as any
    )
    expect(result).toBeDefined()
  })

  it("throws when cart subtotal exceeds quote_above threshold", async () => {
    const service = new GlsFulfillmentProviderService({}, { quote_above: 100_000 })
    const ctx = makeContext([{ quantity: 1, original_subtotal: 150_000 }])
    await expect(
      service.validateFulfillmentData({ id: "gls-home-delivery" }, {}, ctx as any)
    ).rejects.toThrow("custom quote")
  })

  it("accepts orders below the quote_above threshold", async () => {
    const service = new GlsFulfillmentProviderService({}, { quote_above: 100_000 })
    const ctx = makeContext([{ quantity: 1, original_subtotal: 50_000 }])
    const result = await service.validateFulfillmentData(
      { id: "gls-home-delivery" },
      {},
      ctx as any
    )
    expect(result).toBeDefined()
  })
})

// ─── canCalculate / validateOption ───────────────────────────────────────────

describe("canCalculate / validateOption", () => {
  const service = new GlsFulfillmentProviderService()

  it("canCalculate returns true", async () => {
    expect(await service.canCalculate()).toBe(true)
  })

  it("validateOption returns true", async () => {
    expect(await service.validateOption({})).toBe(true)
  })
})
