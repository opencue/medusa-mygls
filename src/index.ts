

// Re-export the fulfillment provider for convenience.
export { default as GlsFulfillmentProvider } from "./providers/gls-fulfillment/index.js"

// Re-export the GLS client and all public types for advanced usage.
export {
  GLS_METADATA_KEY,
  resolveGlsConfig,
  createGlsShipment,
  getGlsParcelList,
  getGlsParcelStatuses,
  deleteGlsLabels,
  fetchGlsPickupPoints,
  buildGlsShipmentRequest,
  appendGlsShipmentLog,
  extractParcelIds,
  findParcelIdsByNumbers,
  resolveOrderReference,
  deriveGlsParcelMetadata,
  isGlsShippingOption,
  isGlsShippingMethod,
  readGlsPickupFromMetadata,
  readGlsPickupFromShippingMethodData,
  normalizeGlsPickupPoint,
} from "./lib/gls-client.js"

export type {
  GlsConfig,
  GlsAddress,
  GlsPickupPoint,
  GlsLabelOptions,
  GlsParcelDefaults,
  GlsShipmentInput,
  GlsShipmentResult,
  GlsShipmentLogEntry,
  GlsShipmentLogEntryInput,
} from "./lib/gls-client.js"
