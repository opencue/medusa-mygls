/**
 * Unit tests for the GLS API client (src/lib/gls-client.ts).
 *
 * No real network calls — all tests use fake/mock data only.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import {
  resolveGlsConfig,
  buildGlsShipmentRequest,
  readGlsPickupFromShippingMethodData,
  readGlsPickupFromMetadata,
  GLS_METADATA_KEY,
  appendGlsShipmentLog,
  extractParcelIds,
  findParcelIdsByNumbers,
  resolveOrderReference,
  normalizeGlsPickupPoint,
} from "../lib/gls-client.js"
import type { GlsConfig, GlsPickupPoint } from "../lib/gls-client.js"
import type { OrderDTO } from "@medusajs/types"

// ─── Test fixtures ────────────────────────────────────────────────────────────

const fakeConfig: GlsConfig = {
  baseUrl: "https://api.example-gls.test",
  serviceName: "ParcelService",
  methodName: "CreateParcels",
  format: "json",
  username: "testuser",
  password: "testpass",
  clientNumbers: [99999],
  passwordEncoding: "base64",
  timeoutMs: 5000,
  pickupAddress: {
    Name: "Test Warehouse",
    Street: "Warehouse Street",
    HouseNumber: "10",
    City: "Budapest",
    ZipCode: "1011",
    CountryIsoCode: "HU",
  },
  webshopEngine: "Medusa",
  dimensionUnit: "cm",
  parcelDefaults: {
    weightKg: 1,
    lengthCm: 20,
    widthCm: 15,
    heightCm: 10,
    packageType: 1,
  },
}

const fakeOrder: OrderDTO = {
  id: "order_test_01",
  display_id: 42,
  currency_code: "huf",
  email: "customer@example.test",
  metadata: null,
  items: [],
  shipping_address: {
    first_name: "Test",
    last_name: "Customer",
    address_1: "Main Street 5",
    city: "Budapest",
    postal_code: "1055",
    country_code: "hu",
    phone: null,
    company: null,
    address_2: null,
  },
  billing_address: null,
  shipping_methods: [],
} as unknown as OrderDTO

const fakeFullfilment = {
  id: "ful_test_01",
  shipping_option_id: null,
  metadata: null,
  data: null,
  labels: [],
} as any

// ─── resolveGlsConfig ─────────────────────────────────────────────────────────

describe("resolveGlsConfig", () => {
  const requiredEnv: Record<string, string> = {
    GLS_API_SERVICE: "ParcelService",
    GLS_API_METHOD: "CreateParcels",
    GLS_USERNAME: "testuser",
    GLS_PASSWORD: "testpass",
    GLS_CLIENT_NUMBERS: "99999",
    GLS_PICKUP_NAME: "Test Warehouse",
    GLS_PICKUP_STREET: "Warehouse Street",
    GLS_PICKUP_HOUSE_NUMBER: "10",
    GLS_PICKUP_CITY: "Budapest",
    GLS_PICKUP_ZIP: "1011",
    GLS_PICKUP_COUNTRY_CODE: "HU",
  }

  beforeEach(() => {
    for (const [key, value] of Object.entries(requiredEnv)) {
      process.env[key] = value
    }
  })

  afterEach(() => {
    for (const key of Object.keys(requiredEnv)) {
      delete process.env[key]
    }
  })

  it("returns a config when all required env vars are present", () => {
    const { config, missing } = resolveGlsConfig()
    expect(missing).toHaveLength(0)
    expect(config).toBeDefined()
    expect(config?.username).toBe("testuser")
    expect(config?.clientNumbers).toEqual([99999])
    expect(config?.baseUrl).toBe("https://api.mygls.hu") // default
  })

  it("returns missing list when required vars are absent", () => {
    delete process.env.GLS_USERNAME
    delete process.env.GLS_PASSWORD
    const { config, missing } = resolveGlsConfig()
    expect(config).toBeUndefined()
    expect(missing).toContain("GLS_USERNAME")
    expect(missing).toContain("GLS_PASSWORD")
  })

  it("respects GLS_API_BASE_URL override", () => {
    process.env.GLS_API_BASE_URL = "https://sandbox.example-gls.test"
    const { config } = resolveGlsConfig()
    expect(config?.baseUrl).toBe("https://sandbox.example-gls.test")
    delete process.env.GLS_API_BASE_URL
  })

  it("applies GLS_REFERENCE_PREFIX", () => {
    process.env.GLS_REFERENCE_PREFIX = "SHOP-"
    const { config } = resolveGlsConfig()
    expect(config?.referencePrefix).toBe("SHOP-")
    delete process.env.GLS_REFERENCE_PREFIX
  })
})

// ─── resolveOrderReference ────────────────────────────────────────────────────

describe("resolveOrderReference", () => {
  it("pads display_id to 6 digits", () => {
    const ref = resolveOrderReference(fakeOrder)
    expect(ref).toBe("000042")
  })

  it("applies a custom prefix from config", () => {
    const ref = resolveOrderReference(fakeOrder, { ...fakeConfig, referencePrefix: "ORD-" })
    expect(ref).toBe("ORD-000042")
  })

  it("falls back to order.id when display_id is missing", () => {
    const order = { ...fakeOrder, display_id: undefined } as unknown as OrderDTO
    const ref = resolveOrderReference(order)
    expect(ref).toBe("order_test_01")
  })
})

// ─── normalizeGlsPickupPoint ──────────────────────────────────────────────────

describe("normalizeGlsPickupPoint", () => {
  it("returns null for null/empty input", () => {
    expect(normalizeGlsPickupPoint(null)).toBeNull()
    expect(normalizeGlsPickupPoint({})).toBeNull()
  })

  it("trims whitespace from id", () => {
    const result = normalizeGlsPickupPoint({ id: "  GLS-001  " })
    expect(result?.id).toBe("GLS-001")
  })

  it("preserves optional fields", () => {
    const result = normalizeGlsPickupPoint({
      id: "GLS-001",
      title: "Budapest 1",
      city: "Budapest",
    })
    expect(result?.title).toBe("Budapest 1")
    expect(result?.city).toBe("Budapest")
  })
})

// ─── readGlsPickupFromShippingMethodData ──────────────────────────────────────

describe("readGlsPickupFromShippingMethodData", () => {
  it("extracts id from gls_pickup_id", () => {
    const result = readGlsPickupFromShippingMethodData({ gls_pickup_id: "GLS-001" })
    expect(result).not.toBeNull()
    expect(result!.id).toBe("GLS-001")
  })

  it("accepts the legacy gls_parcel_locker_id alias", () => {
    const result = readGlsPickupFromShippingMethodData({ gls_parcel_locker_id: "GLS-003" })
    expect(result?.id).toBe("GLS-003")
  })

  it("ignores generic pickup_point_id (other carriers use this key too)", () => {
    expect(
      readGlsPickupFromShippingMethodData({ pickup_point_id: "MPL-1", pickup_provider: "mpl" })
    ).toBeNull()
  })

  it("trims whitespace from id", () => {
    expect(readGlsPickupFromShippingMethodData({ gls_pickup_id: "  GLS-005  " })?.id).toBe(
      "GLS-005"
    )
  })

  it("returns null for missing / empty id", () => {
    expect(readGlsPickupFromShippingMethodData(null)).toBeNull()
    expect(readGlsPickupFromShippingMethodData({})).toBeNull()
    expect(readGlsPickupFromShippingMethodData({ gls_pickup_id: "" })).toBeNull()
    expect(readGlsPickupFromShippingMethodData({ gls_pickup_id: 42 })).toBeNull()
  })

  it("captures optional title and address", () => {
    const result = readGlsPickupFromShippingMethodData({
      gls_pickup_id: "GLS-004",
      pickup_point_name: "Budapest GLS pont",
      pickup_point_address: "Váci út 1",
    })
    expect(result?.id).toBe("GLS-004")
    expect(result?.title).toBe("Budapest GLS pont")
    expect(result?.address).toBe("Váci út 1")
  })
})

// ─── readGlsPickupFromMetadata ────────────────────────────────────────────────

describe("readGlsPickupFromMetadata", () => {
  it("reads from order.metadata[gls_pickup]", () => {
    const metadata = {
      [GLS_METADATA_KEY]: { id: "META-001", title: "Test pont" } as GlsPickupPoint,
    }
    const result = readGlsPickupFromMetadata(metadata)
    expect(result?.id).toBe("META-001")
  })

  it("returns null for missing key", () => {
    expect(readGlsPickupFromMetadata({})).toBeNull()
    expect(readGlsPickupFromMetadata(null)).toBeNull()
  })
})

// ─── buildGlsShipmentRequest ──────────────────────────────────────────────────

describe("buildGlsShipmentRequest", () => {
  it("builds a valid request structure", () => {
    const request = buildGlsShipmentRequest(
      { order: fakeOrder, fulfillment: fakeFullfilment, pickup: null },
      fakeConfig
    )
    expect(request).toHaveProperty("ParcelList")
    const parcel = (request.ParcelList as any[])[0]
    expect(parcel.ClientNumber).toBe(99999)
    expect(parcel.ClientReference).toBe("000042")
    expect(parcel.PickupAddress.Name).toBe("Test Warehouse")
    expect(parcel.DeliveryAddress.Name).toBe("Test Customer")
  })

  it("adds PSD service entry for parcel shop delivery", () => {
    const pickup = readGlsPickupFromShippingMethodData({ gls_pickup_id: "GLS-SHOP-99" })
    const request = buildGlsShipmentRequest(
      { order: fakeOrder, fulfillment: fakeFullfilment, pickup },
      fakeConfig
    )
    const parcel = (request.ParcelList as any[])[0]
    const psd = (parcel.ServiceList as any[])?.find((s: any) => s.Code === "PSD")
    expect(psd).toBeDefined()
    expect(psd.PSDParameter.StringValue).toBe("GLS-SHOP-99")
  })

  it("omits ServiceList for home delivery", () => {
    const request = buildGlsShipmentRequest(
      { order: fakeOrder, fulfillment: fakeFullfilment, pickup: null },
      fakeConfig
    )
    const parcel = (request.ParcelList as any[])[0]
    expect(parcel.ServiceList).toBeUndefined()
  })

  it("sanitizes password in the returned request", () => {
    // The returned `request` is the sanitized version — password should be "***"
    // but only internally; the actual payload sent to GLS has the real hash.
    // buildGlsShipmentRequest returns the RAW request for building the POST body.
    // The sanitizeRequest call happens inside createGlsShipment, not here.
    // So Password should be present in the raw request.
    const request = buildGlsShipmentRequest(
      { order: fakeOrder, fulfillment: fakeFullfilment },
      fakeConfig
    )
    // Raw request must have a hashed Password (array or base64 string)
    expect(request.Password).toBeDefined()
    expect(request.Password).not.toBe("testpass")
  })

  it("throws when delivery address is missing", () => {
    const orderWithoutAddress = {
      ...fakeOrder,
      shipping_address: null,
    } as unknown as OrderDTO
    expect(() =>
      buildGlsShipmentRequest(
        { order: orderWithoutAddress, fulfillment: fakeFullfilment },
        fakeConfig
      )
    ).toThrow("missing or invalid delivery address")
  })
})

// ─── appendGlsShipmentLog ─────────────────────────────────────────────────────

describe("appendGlsShipmentLog", () => {
  it("appends an entry to an empty shipment", () => {
    const result = appendGlsShipmentLog(null, { action: "test", status: "info", message: "hi" })
    expect(Array.isArray(result.log)).toBe(true)
    expect((result.log as any[]).length).toBe(1)
    expect((result.log as any[])[0].action).toBe("test")
  })

  it("preserves existing log entries", () => {
    const base = appendGlsShipmentLog(null, { action: "first", status: "info" })
    const result = appendGlsShipmentLog(base, { action: "second", status: "success" })
    expect((result.log as any[]).length).toBe(2)
  })

  it("respects maxEntries limit", () => {
    let shipment: Record<string, unknown> = {}
    for (let i = 0; i < 5; i++) {
      shipment = appendGlsShipmentLog(shipment, { action: `entry${i}`, status: "info" }, 3)
    }
    expect((shipment.log as any[]).length).toBe(3)
    expect((shipment.log as any[]).at(-1).action).toBe("entry4")
  })
})

// ─── extractParcelIds ─────────────────────────────────────────────────────────

describe("extractParcelIds", () => {
  it("extracts ParcelId values from a nested response", () => {
    const response = {
      CreatedParcels: [{ ParcelId: 123456, ParcelNumberWithCheckdigit: "123456789" }],
    }
    const ids = extractParcelIds(response)
    expect(ids).toContain(123456)
  })

  it("returns empty array for non-object input", () => {
    expect(extractParcelIds(null)).toEqual([])
    expect(extractParcelIds("string")).toEqual([])
  })
})

// ─── findParcelIdsByNumbers ───────────────────────────────────────────────────

describe("findParcelIdsByNumbers", () => {
  it("matches parcel numbers to IDs", () => {
    const response = {
      ParcelList: [
        { ParcelId: 1001, ParcelNumberWithCheckdigit: "12345678901" },
        { ParcelId: 1002, ParcelNumberWithCheckdigit: "98765432101" },
      ],
    }
    const ids = findParcelIdsByNumbers(response, ["12345678901"])
    expect(ids).toContain(1001)
    expect(ids).not.toContain(1002)
  })

  it("handles check-digit trimming (last digit stripped)", () => {
    const response = {
      ParcelList: [{ ParcelId: 2001, ParcelNumberWithCheckdigit: "12345678901" }],
    }
    // tracking number without check digit
    const ids = findParcelIdsByNumbers(response, ["1234567890"])
    expect(ids).toContain(2001)
  })

  it("returns empty for no match", () => {
    expect(findParcelIdsByNumbers({ ParcelList: [] }, ["999"])).toEqual([])
  })
})
