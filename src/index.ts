/**
 * medusa-mygls — GLS Hungary / MyGLS fulfillment plugin for Medusa v2
 *
 * Register the provider in medusa-config.ts:
 *
 * ```ts
 * import GlsFulfillmentProvider from "medusa-mygls/providers/gls-fulfillment"
 *
 * const plugins: PluginDetails[] = []
 *
 * const modules: ModulesConfig = {
 *   [Modules.FULFILLMENT]: {
 *     resolve: "@medusajs/fulfillment",
 *     options: {
 *       providers: [
 *         {
 *           resolve: GlsFulfillmentProvider,
 *           id: "gls",
 *           options: {
 *             pricing: "flat_rate",
 *             flat_rates: {
 *               "gls-home-delivery": 1990,
 *               "gls-pickup": 1490,
 *             },
 *           },
 *         },
 *       ],
 *     },
 *   },
 * }
 * ```
 *
 * See README.md for the full configuration reference.
 */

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
