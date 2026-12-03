# medusa-mygls

GLS Hungary / MyGLS fulfillment provider plugin for [Medusa v2](https://docs.medusajs.com/).

Supports home delivery and ParcelShop / locker delivery. Creating a fulfillment does not create a GLS label; staff request labels from the Medusa admin.

---

## Features

- **Two fulfillment options** — `gls-home-delivery` and `gls-pickup` (ParcelShop / locker)
- **Four pricing strategies** — `flat_rate`, `weight_based`, `matrix`, `free`
- **Label management** — create, download, and cancel GLS PDF labels from the admin
- **Parcel status** — live GLS tracking status in the order widget and admin page
- **Pickup point list** — proxies the public GLS ParcelShop feed
- **Admin widget** — order detail widget with status badges and label actions
- **Admin page** — standalone parcel lookup page under `/app/gls`
- **TypeScript** — fully typed, all types exported
- **MIT licensed**, no telemetry

---

## Installation

The `medusa-mygls` package is not published to the public npm registry. Build it from this repository and install the generated tarball.
Use Node.js 22 for the build.

```bash
# Outside your Medusa project
git clone https://github.com/opencue/medusa-mygls.git
cd medusa-mygls
npm install
npm run build
npm pack --ignore-scripts

# In your Medusa backend; copy the tarball to vendor/ first
npm install ./vendor/medusa-mygls-1.0.0.tgz
```

If the version changes, use the filename printed by `npm pack`. Make the tarball available under `vendor/` before your CI installs dependencies, or publish the package to your own registry instead.

---

## Setup

### 1. Register the plugin and fulfillment provider

In `medusa-config.ts`:

```ts
import { defineConfig } from "@medusajs/framework/utils"

export default defineConfig({
  plugins: ["medusa-mygls"],
  modules: [{
    resolve: "@medusajs/medusa/fulfillment",
    options: {
      providers: [
        {
          resolve: "medusa-mygls/providers/gls-fulfillment",
          id: "gls",
          options: {
            // Pricing strategy — see "Pricing" below.
            pricing: "flat_rate",
            flat_rates: {
              "gls-home-delivery": 1990,  // in your shop's currency (smallest unit)
              "gls-pickup": 1490,
            },
          },
        },
      ],
    },
  }],
})
```

Merge these entries into your existing config. The `plugins` entry registers
the admin routes, page, and widget; the fulfillment provider supplies the
shipping options.

### 2. Set environment variables

```dotenv
# ── Required ──────────────────────────────────────────────────────────────────
GLS_API_SERVICE=ParcelService
GLS_API_METHOD=CreateParcels
GLS_USERNAME=your_mygls_username
GLS_PASSWORD=your_mygls_password
GLS_CLIENT_NUMBERS=12345          # comma-separated if multiple

# Pickup address (your warehouse / dispatch address)
GLS_PICKUP_NAME=My Store
GLS_PICKUP_STREET=Warehouse Street
GLS_PICKUP_HOUSE_NUMBER=10
GLS_PICKUP_CITY=Budapest
GLS_PICKUP_ZIP=1011
GLS_PICKUP_COUNTRY_CODE=HU

# ── Optional ──────────────────────────────────────────────────────────────────
GLS_API_BASE_URL=https://api.mygls.hu       # test: https://api.test.mygls.hu
GLS_API_FORMAT=json
GLS_API_TIMEOUT_MS=15000

# Parcel dimensions / weight defaults (used when variant data is missing)
GLS_PARCEL_WEIGHT_KG=1
GLS_PARCEL_LENGTH_CM=20
GLS_PARCEL_WIDTH_CM=15
GLS_PARCEL_HEIGHT_CM=10
GLS_PARCEL_PACKAGE_TYPE=1

# Optional label printer settings
GLS_LABEL_PRINTER_TYPE=
GLS_LABEL_PRINT_POSITION=
GLS_LABEL_SHOW_PRINT_DIALOG=false

# Optional pickup address extras
GLS_PICKUP_HOUSE_NUMBER_INFO=
GLS_PICKUP_CONTACT_NAME=
GLS_PICKUP_CONTACT_PHONE=
GLS_PICKUP_CONTACT_EMAIL=

# Optional: prefix for the client reference on parcels (e.g. "SHOP-" → "SHOP-000042")
GLS_REFERENCE_PREFIX=

# Weight-based pricing
GLS_PRICE_PER_KG=150
GLS_WEIGHT_UNIT=kg              # or "g"
GLS_MAX_PACKAGE_WEIGHT_KG=      # auto-split heavy orders into multiple parcels

# Matrix pricing (JSON string; can also be passed as plugin option)
GLS_PRICE_MATRIX=

# Miscellaneous
GLS_CALCULATED_PRICE_TAX_INCLUSIVE=false
GLS_SHIPPING_OPTION_IDS=        # csv list of your Medusa shipping option IDs
GLS_SHIPPING_OPTION_TYPE_IDS=   # csv list of your Medusa shipping option type IDs
GLS_WEBSHOP_ENGINE=Medusa
GLS_DIMENSION_UNIT=cm           # or "mm"

# Public GLS ParcelShop feed URL override (default is the official GLS JSON)
GLS_PICKUP_FEED_URL=
```

### 3. Create shipping options in Medusa admin

Go to **Settings → Regions → Shipping options** and add:

| Option ID | Provider | Description |
|---|---|---|
| `gls-home-delivery` | `pp_gls` | GLS Home Delivery |
| `gls-pickup` | `pp_gls` | GLS ParcelShop |

---

## Pricing

Choose one strategy in the plugin `options`:

### `flat_rate` (default)

Fixed price per shipping option, regardless of weight or cart value.

```ts
options: {
  pricing: "flat_rate",
  flat_rates: {
    "gls-home-delivery": 1990,
    "gls-pickup": 1490,
  },
}
```

### `weight_based`

Price is computed as `total_cart_weight × price_per_kg`.

```ts
options: {
  pricing: "weight_based",
  price_per_kg: 200,       // optional, default: GLS_PRICE_PER_KG env var or 150
  weight_unit: "kg",       // "kg" or "g"
}
```

Variant weight is read from `variant.weight`. Set the weight on your product variants or pass it in item metadata (`weight`, `weight_kg`, `gls_weight_kg`).

### `matrix`

A two-dimensional lookup table: weight bands × package bands.

```ts
options: {
  pricing: "matrix",
  price_matrix: {
    weight_bands: [
      { id: "light", min_kg: 0,  max_kg: 10   },
      { id: "heavy", min_kg: 10, max_kg: null },
    ],
    package_bands: [
      { id: "one",   min_packages: 1, max_packages: 1    },
      { id: "multi", min_packages: 2, max_packages: null },
    ],
    prices: [
      { weight_band_id: "light", package_band_id: "one",   amount: 1500 },
      { weight_band_id: "light", package_band_id: "multi", amount: 2500 },
      { weight_band_id: "heavy", package_band_id: "one",   amount: 2000 },
      { weight_band_id: "heavy", package_band_id: "multi", amount: 3000 },
    ],
  },
}
```

### `free`

Always returns 0. Use Medusa's built-in price field on the shipping option instead.

### Custom quote guard

```ts
options: {
  pricing: "flat_rate",
  flat_rates: { "gls-home-delivery": 1990, "gls-pickup": 1490 },
  // Orders above this subtotal (in your currency's smallest unit) will be
  // rejected at add-shipping-method time with a "custom quote required" error.
  quote_above: 300_000,
}
```

---

## Admin API

The plugin exposes the following admin routes (all require Medusa admin authentication):

| Method | Path | Description |
|---|---|---|
| `POST` | `/admin/gls/fulfillments/:id` | Create a GLS label for a fulfillment |
| `DELETE` | `/admin/gls/fulfillments/:id` | Cancel (delete) the GLS label |
| `GET` | `/admin/gls/fulfillments/:id/statuses` | Get parcel tracking statuses |
| `GET` | `/admin/gls/parcels/:parcel_number` | Get status for a single parcel |
| `DELETE` | `/admin/gls/parcels/:parcel_number` | Cancel a parcel by tracking number |
| `GET` | `/admin/gls/pickup-points` | List ParcelShop / locker locations |

The created label PDF (`base64`) and parcel IDs are stored in
`fulfillment.metadata.gls_shipment`. The log array in that object records
all create/delete events with timestamps.

---

## Storefront integration

When the customer selects GLS ParcelShop, the storefront must pass the pickup
point ID when calling the Medusa storefront SDK:

```ts
// JavaScript / TypeScript
await client.carts.addShippingMethod(cartId, {
  option_id: "so_gls-pickup",
  data: {
    gls_pickup_id: "ABC123",           // GLS ParcelShop ID
    pickup_point_name: "Budapest Keleti GLS pont", // optional, displayed in admin
    pickup_point_address: "Baross tér 10",         // optional
  },
})
```

Fetch available ParcelShop locations from the public feed via the admin proxy or
directly from the GLS public JSON:

```
GET /admin/gls/pickup-points?country=HU
```

---

## Test vs. production

| Environment | Base URL |
|---|---|
| Test (sandbox) | `https://api.test.mygls.hu` |
| Production | `https://api.mygls.hu` |

Set `GLS_API_BASE_URL` to the appropriate URL. The sandbox has its own
credentials — use the credentials provided by GLS in their developer portal.

> **Important:** Never mix production credentials with the sandbox URL or vice
> versa. Labels created in the sandbox are not shipped by GLS.

---

## Running tests

```bash
npm install
npm test
```

All tests use fake data only — no network calls, no GLS credentials required.

---

## Advanced usage

Import the low-level client directly for custom workflows:

```ts
import {
  resolveGlsConfig,
  createGlsShipment,
  getGlsParcelStatuses,
  deleteGlsLabels,
  fetchGlsPickupPoints,
} from "medusa-mygls"
```

---

## Contributing

Pull requests welcome. Please open an issue first for large changes.

---

## License

MIT © opencue contributors

---

---

## Magyar dokumentáció / Hungarian section

### Telepítés

Kövesse a [forrásból telepítés lépéseit](#installation), majd a létrehozott `.tgz` fájlt telepítse a Medusa backendbe.

### Konfiguráció (`medusa-config.ts`)

A `plugins` listához adja hozzá a `"medusa-mygls"` bejegyzést az admin felület és API-végpontok betöltéséhez, majd regisztrálja a szállítási szolgáltatót:

```ts
{
  resolve: "medusa-mygls/providers/gls-fulfillment",
  id: "gls",
  options: {
    pricing: "flat_rate",
    flat_rates: {
      "gls-home-delivery": 1990, // forint, legkisebb egység (fillér nincs)
      "gls-pickup": 1490,
    },
  },
}
```

### Kötelező környezeti változók

| Változó | Leírás |
|---|---|
| `GLS_API_SERVICE` | GLS API service neve (pl. `ParcelService`) |
| `GLS_API_METHOD` | API metódus neve (pl. `CreateParcels`) |
| `GLS_USERNAME` | MyGLS felhasználónév |
| `GLS_PASSWORD` | MyGLS jelszó |
| `GLS_CLIENT_NUMBERS` | Ügyfélszám(ok), vesszővel elválasztva |
| `GLS_PICKUP_NAME` | Feladási cím neve |
| `GLS_PICKUP_STREET` | Feladási cím utca |
| `GLS_PICKUP_HOUSE_NUMBER` | Feladási cím házszám |
| `GLS_PICKUP_CITY` | Feladási cím város |
| `GLS_PICKUP_ZIP` | Feladási cím irányítószám |
| `GLS_PICKUP_COUNTRY_CODE` | Feladási cím ország (pl. `HU`) |

### Teszt vs. éles környezet

| Környezet | URL |
|---|---|
| Teszt (sandbox) | `https://api.test.mygls.hu` |
| Éles | `https://api.mygls.hu` |

A `GLS_API_BASE_URL` változóval állítható be. Teszt és éles hitelesítő adatok nem cserélhetők fel.

### Admin API

A plugin az alábbi admin útvonalakat regisztrálja (Medusa admin hitelesítés szükséges):

- `POST /admin/gls/fulfillments/:id` — GLS címke létrehozása
- `DELETE /admin/gls/fulfillments/:id` — GLS címke törlése
- `GET /admin/gls/fulfillments/:id/statuses` — csomagkövetés
- `GET /admin/gls/parcels/:parcel_number` — egyedi csomag státusz
- `GET /admin/gls/pickup-points` — csomagautomata lista

### Csomagautomata integráció

A vásárló csomagautomatát választ; a storefront a `gls_pickup_id`-t adja át:

```ts
await client.carts.addShippingMethod(cartId, {
  option_id: "so_gls-pickup",
  data: {
    gls_pickup_id: "ABC123",
    pickup_point_name: "Budapest Keleti GLS pont",
    pickup_point_address: "Baross tér 10",
  },
})
```

### Árazási stratégiák

- `flat_rate` — fix összeg opciónként (alapértelmezett)
- `weight_based` — kg-alapú, `price_per_kg` szorzóval
- `matrix` — súlysáv × csomag-sáv mátrix
- `free` — mindig 0, Medusában kézzel adható meg az ár

### Tesztek futtatása

```bash
npm install
npm test
```

Minden teszt szintetikus adatokat használ — nincs hálózati hívás, nincs szükség éles hitelesítő adatokra.

## Star History

<a href="https://www.star-history.com/?repos=opencue%2Fmedusa-mygls&amp;type=date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=opencue/medusa-mygls&amp;type=Date&amp;theme=dark">
    <img alt="GitHub Star History for opencue/medusa-mygls" src="https://api.star-history.com/svg?repos=opencue/medusa-mygls&amp;type=Date">
  </picture>
</a>
