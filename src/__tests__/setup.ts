/**
 * Vitest setup: provide lightweight stubs for Medusa v2 framework utilities
 * so the tests can run without a full Medusa installation.
 */

import { vi } from "vitest"

// Stub @medusajs/types — only type imports are used; no runtime values needed.
vi.mock("@medusajs/types", () => ({}))

// Stub AbstractFulfillmentProviderService
vi.mock("@medusajs/framework/utils", async () => {
  class AbstractFulfillmentProviderService {
    // Abstract methods — subclass implements these
  }

  class MedusaError extends Error {
    static Types = {
      NOT_ALLOWED: "NOT_ALLOWED",
      INVALID_DATA: "INVALID_DATA",
      NOT_FOUND: "NOT_FOUND",
    }

    type: string

    constructor(type: string, message: string) {
      super(message)
      this.type = type
    }
  }

  const ModuleProvider = (module: unknown, opts: unknown) => ({ module, opts })
  const Modules = { FULFILLMENT: "fulfillment" }

  return {
    AbstractFulfillmentProviderService,
    MedusaError,
    ModuleProvider,
    Modules,
  }
})
