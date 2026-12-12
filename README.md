# wab-to-gisbuilder

[![Latest release](https://img.shields.io/github/v/release/ignaciofagian/wab-to-gisbuilder?sort=semver)](https://github.com/ignaciofagian/wab-to-gisbuilder/releases)
[![License: AGPL-3.0](https://img.shields.io/github/license/ignaciofagian/wab-to-gisbuilder)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/ignaciofagian/wab-to-gisbuilder?style=flat)](https://github.com/ignaciofagian/wab-to-gisbuilder/stargazers)
[![Convert online](https://img.shields.io/badge/convert-online-2257d6)](https://gisbuilder-landing.gisbuilder-landing.workers.dev/migrate/)

Migration toolkit that converts ArcGIS Web AppBuilder applications and ArcGIS web maps into [GisBuilder](https://github.com/ignaciofagian/gisbuilder) applications.

Web AppBuilder is being retired. `wab-to-gisbuilder` reads an existing app, and the web map it uses, and writes a GisBuilder `app.json` together with a migration report that lists everything that could not be carried over unchanged. The result runs on [MapLibre GL JS](https://maplibre.org/) with the GisBuilder viewer and can be edited further in the GisBuilder visual builder.

It ships as a command-line tool, as a TypeScript library, and as a browser Web Worker that the GisBuilder builder runs. A separate [import service](https://github.com/ignaciofagian/wab-to-gisbuilder-service) runs it on a server for apps the browser cannot read.

## Try it online

[Convert a Web AppBuilder app in your browser](https://gisbuilder-landing.gisbuilder-landing.workers.dev/migrate/), with nothing to install. Paste the link or item id of a public Web AppBuilder app or ArcGIS web map. The page runs this converter's browser worker and shows the migration report and a live preview of the result. It lets you download the `app.json` and the report, or open the app in the [GisBuilder builder](https://gisbuilder-landing.gisbuilder-landing.workers.dev/builder/) to keep editing.

Nothing is uploaded: the app is read and converted in your browser. Secured apps, and servers that block both cross-origin requests and JSONP, need the command-line tool or the [import service](https://github.com/ignaciofagian/wab-to-gisbuilder-service).

To see what a converted app looks like, open the [Restless Earth demo](https://gisbuilder-landing.gisbuilder-landing.workers.dev/demos/restless-earth/). More about GisBuilder on the [website](https://gisbuilder-landing.gisbuilder-landing.workers.dev/).

## Contents

- [Try it online](#try-it-online)
- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Command-line usage](#command-line-usage)
- [Browser worker](#browser-worker)
- [Import service](#import-service)
- [Migration coverage](#migration-coverage)
- [Secured content](#secured-content)
- [Library usage and extension](#library-usage-and-extension)
- [Development](#development)
- [Releases](#releases)
- [Contributing](#contributing)
- [License](#license)
- [Trademarks](#trademarks)

## Features

- **Inputs:** hosted apps from ArcGIS Online and ArcGIS Enterprise, Developer Edition apps, local app folders, and bare web maps.
- **Map content:** the layout theme, map extent, basemaps, operational layers, renderers, labels, popups and widgets.
- **Report:** a migration report in Markdown and JSON that classifies every item as migrated, migrated with differences, or not migrated.
- **Secured content:** the app's OAuth app id and resource proxy are carried over, and tokens never appear in the output.
- **Deployable output:** optionally, the built viewer is copied next to `app.json`, which gives a static site.
- **Runs anywhere:** the conversion core has no Node-only dependencies, so it also runs in browsers as a Web Worker.

## Requirements

- Node.js 22.18 or later
- pnpm 10 (`corepack enable`)
- A checkout of [GisBuilder](https://github.com/ignaciofagian/gisbuilder) in a sibling folder. The `app.json` contract is linked from there until the packages are published to npm.

## Installation

```sh
git clone https://github.com/ignaciofagian/gisbuilder.git
git clone https://github.com/ignaciofagian/wab-to-gisbuilder.git

cd gisbuilder && pnpm install && pnpm build && cd ..
cd wab-to-gisbuilder && pnpm install && pnpm build
```

The built command is `dist/cli/main.js`. Run `pnpm link --global` to put `wab2gisbuilder` on your `PATH`.

## Command-line usage

```sh
wab2gisbuilder <input> [options]
```

During development, `pnpm cli <input> [options]` runs the same command from the TypeScript sources.

### Inputs

| Input                                         | Example                                                                    |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| Hosted app link (ArcGIS Online or Enterprise) | `https://acme.maps.arcgis.com/apps/webappviewer/index.html?id=<itemId>`    |
| Item page link                                | `https://gis.example.com/portal/home/item.html?id=<itemId>`                |
| Item id of an app or a web map                | `0123456789abcdef0123456789abcdef --portal https://gis.example.com/portal` |
| Developer Edition app link                    | `https://example.com/apps/myapp/` (reads `config.json`)                    |
| Local app folder or `config.json`             | `./downloads/myapp`                                                        |

### Options

| Option                | Description                                                                          |
| --------------------- | ------------------------------------------------------------------------------------ |
| `-o, --out <dir>`     | Output folder. Default: `./out/<app-slug>`.                                          |
| `--portal <url>`      | Portal used for bare item ids. Default: `https://www.arcgis.com`.                    |
| `--token <token>`     | ArcGIS token for secured content (or `ARCGIS_TOKEN`). Sent only to the portal hosts. |
| `--webmap <pathOrId>` | Use another web map, given as a local JSON file or an item id.                       |
| `--basemaps <ids>`    | Basemap presets offered in the gallery, for example `esri-imagery,osm`.              |
| `--layout-theme <id>` | Force a layout theme: `foldable`, `launchpad`, `jewelry-box`, `tab` or `dart`.       |
| `--viewer-dist <dir>` | Copy a built viewer into the output folder to produce a deployable static site.      |
| `--json`              | Print a machine-readable summary.                                                    |

### Output

| File                    | Content                                  |
| ----------------------- | ---------------------------------------- |
| `app.json`              | The GisBuilder application configuration |
| `migration-report.md`   | The migration report, for people         |
| `migration-report.json` | The same report, for tools               |

### Examples

Migrate a hosted app:

```sh
wab2gisbuilder "https://acme.maps.arcgis.com/apps/webappviewer/index.html?id=<itemId>" -o ./out/acme
```

Migrate the bundled sample offline and preview it in the GisBuilder viewer (`pnpm dev` in `../gisbuilder`, then open `http://localhost:5173/?config=./apps/census-explorer/app.json`):

```sh
pnpm cli fixtures/sample-app \
  --webmap fixtures/sample-app/webmap.json \
  -o ../gisbuilder/packages/viewer/public/apps/census-explorer
```

Produce a deployable static site:

```sh
(cd ../gisbuilder && pnpm --filter @ignaciofagian/gisbuilder-viewer build)
wab2gisbuilder <input> -o ./site --viewer-dist ../gisbuilder/packages/viewer/dist
```

## Browser worker

`pnpm build` also writes `dist/worker/converter-worker.js`: the converter as one self-contained module Web Worker. The GisBuilder builder serves it and converts apps directly in the browser, so no server is involved and ArcGIS tokens never leave the user's machine. Only item ids and links are accepted; local files and folders need the command line.

The worker answers `{ type: 'convert', id, input, portalUrl?, token? }` messages with the converted configuration and its migration issues (see `src/browser/protocol.ts`). Errors report whether the browser could not reach a server, which usually means the server does not allow cross-origin requests (CORS). ArcGIS Online and ArcGIS Enterprise allow them by default.

Some portals restrict the origins allowed for `/sharing/rest`. When the page sets `jsonp: true`, the worker sends it `jsonp` messages for blocked public `f=json` requests; the page loads them with JSONP in a sandboxed frame and answers with `jsonp-result`. Requests with a token never use JSONP. The migration report lists the hosts read this way.

## Import service

The HTTP import service, which the GisBuilder builder falls back to when the browser cannot read an app, lives in its own repository: [wab-to-gisbuilder-service](https://github.com/ignaciofagian/wab-to-gisbuilder-service).

## Migration coverage

| Area          | Migrated                                                                                                                                                                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Application   | <ul><li>Title, subtitle and logo</li><li>Theme color</li><li>Initial extent, reprojected with proj4 when needed</li></ul>                                                                                                                                                                                    |
| Layout themes | <ul><li>Mapped directly: Foldable, Launchpad, Jewelry Box, Tab and Dart</li><li>Mapped to the closest layout: Box, Billboard, Plateau, Dashboard and Pocket</li></ul>                                                                                                                                        |
| Basemaps      | <ul><li>Tiled map services, vector tile layers, web tiled layers and OpenStreetMap</li><li>Reference layers</li><li>Basemap Gallery entries and presets</li></ul>                                                                                                                                            |
| Layers        | <ul><li>Feature layers and feature collections</li><li>Map image and tiled map services</li><li>Image services, vector tile layers, WMS, web tiled layers, GeoJSON and group layers</li></ul>                                                                                                                |
| Renderers     | <ul><li>Simple, unique value (up to three fields) and class breaks, including normalization</li><li>Color, size and rotation visual variables</li><li>All symbol types: SMS, PMS, SLS, SFS and PFS</li></ul>                                                                                                 |
| Labels        | <ul><li>Simple Arcade expressions, legacy `[FIELD]` expressions and `{FIELD}` templates</li><li>Placement, font, halo and scale range</li></ul>                                                                                                                                                              |
| Popups        | Titles, field lists and descriptions, including text elements of newer web maps                                                                                                                                                                                                                              |
| Widgets       | About, Add Data, Attribute Table, Basemap Gallery, Bookmark, Chart, Coordinate, Draw, Edit, Smart Editor, Filter, Home, Infographic (charts), Info Summary, Layer List, Legend, Measurement, My Location, Near Me, Overview Map, Print, Query, Scalebar, Search, Select, Splash, Swipe, Time Slider and Zoom |

Placement of widgets:

- **On-screen widgets** become map controls in the matching corner.
- **Widgets from the widget pool** become panels in the layout theme.

Anything else is reported as "Not migrated" or "Migrated with differences", with the reason. Examples are complex Arcade, popup media and attachments, scene layers and 3D content, and widgets without a counterpart.

## Secured content

Tokens are never written to the output: every `token` URL parameter is removed from the generated `app.json`.

| Web AppBuilder                                                                     | GisBuilder                                                     |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `appId` and `portalUrl`                                                            | `auth.portals[{ url, clientId }]`, OAuth 2.0 sign-in with PKCE |
| `httpProxy` (`url`, `alwaysUseProxy`, `rules`)                                     | `auth.proxy`                                                   |
| Services answering 401, 403, 498 or 499, non-public items, or a run with `--token` | An `auth` section and an `account` sign-in control             |

After migrating a secured app, complete these steps. The report lists them too.

1. Register the viewer's `oauth-callback.html` address as a redirect URI of the portal's OAuth app.
2. Deploy a resource proxy at the configured address, if the app used one.
3. Configure an OAuth app id. Without one, users sign in with a username and password form, which does not support SAML or social logins.

## Library usage and extension

```ts
import { HttpArcGisClient, migrate, resolveInput } from '@ignaciofagian/wab-to-gisbuilder';

const client = new HttpArcGisClient();
const input = await resolveInput('<item id or link>', { client });
const { config, report } = await migrate(input, { client });
```

Extension points:

- **Layer types.** Register a `LayerConverter` in `layerConverters` (`src/convert/layers/index.ts`), keyed by the web map `layerType`.
- **Widgets.** Register a `WidgetConverter` in `widgetConverters` (`src/convert/widgets/converters.ts`), keyed by the Web AppBuilder widget name. A converter returns GisBuilder widget instances, so the viewer must have a widget of the same `type`.

Converters receive an injected `ArcGisClient`, so they can be unit tested with canned responses (see `src/test-utils.ts`).

## Development

| Command          | Description                                     |
| ---------------- | ----------------------------------------------- |
| `pnpm build`     | Compile to `dist/` and build the browser worker |
| `pnpm test`      | Run the test suite with Vitest                  |
| `pnpm typecheck` | Type-check                                      |
| `pnpm lint`      | Lint with ESLint                                |
| `pnpm format`    | Format with Prettier                            |
| `pnpm check`     | Typecheck, lint and test                        |

## Releases

Versions are published on the [releases page](https://github.com/ignaciofagian/wab-to-gisbuilder/releases) and listed in the [changelog](CHANGELOG.md). Each release carries the browser worker, `converter-worker.js`, ready to serve next to the GisBuilder builder.

To hear about new versions, choose **Watch → Custom → Releases** at the top of the repository.

## Contributing

The most useful help is a Web AppBuilder app that does not convert well. Try it in the [online migration tool](https://gisbuilder-landing.gisbuilder-landing.workers.dev/migrate/), then [open an issue](https://github.com/ignaciofagian/gisbuilder/issues/new?template=wab_conversion.yml) with the app link, when it is public, and the migration report.

Pull requests are welcome: keep each change focused, add a test next to the converter you change, and run `pnpm test` and `pnpm lint` before opening it. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).

If the converter saved you work, a star on this repository and on [GisBuilder](https://github.com/ignaciofagian/gisbuilder) helps other people find it.

## License

Copyright (C) 2026 Ignacio Fagian.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License, version 3, as published by the Free Software Foundation. See [LICENSE](LICENSE).

Commercial licenses are available for organizations that cannot comply with the AGPL, for example to embed the converter in proprietary products or services. [Get in touch](https://gisbuilder-landing.gisbuilder-landing.workers.dev/#contact).

## Trademarks

ArcGIS and Web AppBuilder are trademarks of Esri. This project is independent and is not affiliated with, sponsored by or endorsed by Esri.
