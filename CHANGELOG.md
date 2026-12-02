# Changelog

All notable changes to this project will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2024-12-02

### Added
- Initial release.
- `GlsFulfillmentProviderService` — Medusa v2 `AbstractFulfillmentProviderService` with four pricing strategies: `flat_rate`, `weight_based`, `matrix`, `free`.
- `gls-home-delivery` and `gls-pickup` (ParcelShop / locker) fulfillment options.
- `autoCreate` gate: label creation is always explicit (admin action), never automatic.
- GLS API client (`src/lib/gls-client.ts`): `createGlsShipment`, `getGlsParcelStatuses`, `getGlsParcelList`, `deleteGlsLabels`, `fetchGlsPickupPoints`.
- Admin REST routes: `POST /admin/gls/fulfillments/:id` (create label), `DELETE /admin/gls/fulfillments/:id` (cancel label), `GET /admin/gls/fulfillments/:id/statuses`, `GET /admin/gls/parcels/:parcel_number`, `GET /admin/gls/pickup-points`.
- Admin widget (`order.details.side.after`): shows GLS shipment status and label actions on the order detail page.
- Standalone GLS admin page (`/app/gls`): look up and cancel parcels by number.
- Full TypeScript types exported from `medusa-mygls`.
- Unit tests (vitest): GLS client and fulfillment service.
- README in English + Hungarian.
