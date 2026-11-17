# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## References

Consult these first for anything about the module contract (manifest fields, widget API, host imports, permissions, i18n):

1. [MODULES.md](https://github.com/ulsklyc/yuvomi/blob/main/MODULES.md): the module authoring reference. This is the first point of reference.
2. [ulsklyc/yuvomi](https://github.com/ulsklyc/yuvomi): the host app repo. It provides `/i18n.js`, `/utils/*` and the module loader.

## What this is

A "Public Transport" extension module for the Yuvomi FamilyPlanner host app. It shows live departures for favorite stops using the keyless transport.rest API (`https://v6.db.transport.rest`, a public HAFAS wrapper), which the browser reaches only through this module's same-origin sidecar. The frontend is plain ES modules plus CSS, with no build step, no linter and no tests. The module can only run inside the host app, which loads it via `module.json`.

## Architecture

- `module.json` is the manifest. It declares the entry (`index.js`), the stylesheet, the menu item, i18n (default locale `en`), and the `departures` dashboard widget with its `optionsSchema` (`stop_id`, `stop_name`) and permissions.
- `index.js` is the full-page view. It exports `render(container, context)` and uses `context.signal` for teardown. It owns the search box (300 ms debounce, minimum 3 characters), the favorites chips, and the departure board, which auto-refreshes every 30 s. Every in-flight request and timer is cancelled on `signal` abort. All DOM is built by string templates plus `insertAdjacentHTML`, so everything interpolated must go through `esc()`.
- `widgets/departures.js` is the dashboard widget. It exports `renderWidget(container, { size, options })`. It uses `options.stop_id`/`stop_name` and falls back to the first favorite. It shows 6 rows for sizes `3x*`/`4x*` and 4 otherwise.
- `sidecar/server.js` is a dependency-free Node 18+ proxy (`YUVOMI_URL` required, `PORT` default 8787). It serves only GET `/api/extensions/public-transport/locations` and `/stops/:id/departures`, validates and clamps parameters, and checks the caller via `GET {YUVOMI_URL}/api/v1/auth/me` (denies when `permissions.modules['ext:public-transport']` is `none`). The manifest declares it through `capabilities.api.prefix`. The reverse proxy must route that prefix to it without stripping it.
- `lib/transport.js` is shared by the page and the widget. It holds the API calls (to the sidecar, never to an external origin) (`searchStops`, `fetchDepartures`), `normalizeDeparture`, which maps the HAFAS shape to `{lineName, product, destination, when, delayMinutes, cancelled, platform}`, `formatClock`, and favorites persistence.
- Favorites are stored in `localStorage` under `yuvomi:ext:public-transport:favorites`. This is the only state, and the page and widget share it.

## Host-provided imports

`/i18n.js` (`t`) and `/utils/html.js` (`esc`) are absolute paths resolved by the host app. Per MODULES.md these two and `/api.js` are the only stable imports, so never import other `/utils/*` files (they are hashed). Build the page markup with the host classes `page-toolbar`, `app-page__body`, `page-section` and `page-measure`. They do not exist in this repo, so don't try to resolve or install them. Their source is in the host repo linked under References.

## Conventions

- i18n keys live in `locales/en.json` and `locales/de.json` and are looked up as `extensions.public-transport.<key>`. The helper is `tt()`, defined at the top of both `index.js` and the widget. Always add a new key to both locale files. Widget keys are flat dotted strings, e.g. `"widgets.departures"`.
- CSS classes use the `pt-` prefix. Line-badge colors are keyed by product, e.g. `pt-row__line--<product>`, and the product names must match the keys in `PRODUCT_LABELS` in `lib/transport.js`.
- Code, comments and identifiers are in English. The German strings belong only in `locales/de.json`.
