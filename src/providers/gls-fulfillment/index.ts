import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import GlsFulfillmentProviderService from "./service.js"

export default ModuleProvider(Modules.FULFILLMENT, {
  services: [GlsFulfillmentProviderService],
})
