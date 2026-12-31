# Changelog

All notable changes to wab-to-gisbuilder are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Infographic numbers and gauges become GisBuilder indicator widgets, with their caption, statistic, number format, color and scale.
- Label numbers keep the decimal places and thousands separator of the web map.
- The Dashboard theme migrates its dark style.

### Fixed

- Apps whose web map stores no initial viewpoint open at the extent of the web map item instead of the whole world.
- Layer groups that are turned off in the web map start turned off.
- Layers of secured or unreachable services are kept when the web map symbology tells their geometry, instead of being skipped.
- Infographic charts of Web AppBuilder 2.5 and later convert, with their order and series colors.

## [0.1.0] - 2026-12-12

First public release.

### Added

- Converts ArcGIS Web AppBuilder apps and ArcGIS web maps to a GisBuilder `app.json`, with a migration report in Markdown and JSON that classifies every item as migrated, migrated with differences or not migrated.
- Inputs: hosted apps from ArcGIS Online and ArcGIS Enterprise, Developer Edition apps, local app folders and bare web maps.
- Layout themes: Foldable, Launchpad, Jewelry Box, Tab, Dart and Dashboard, with the other themes mapped to the closest layout.
- Basemaps, operational layers, renderers with visual variables, labels and popups, including the symbology of map service sub-layers.
- Widgets, among them Search with every source option and the legacy Geocoder, Attribute Table, Query, Filter, Select, Chart, Infographic, Time Slider, Near Me, Info Summary, Draw, Edit and Print. On-screen widgets become map buttons.
- Secured content: the app's OAuth app id and resource proxy are carried over; tokens never appear in the output.
- `wab2gisbuilder` command-line interface and a public TypeScript API.
- Browser Web Worker build, used by the GisBuilder builder and the [online migration tool](https://gisbuilder-landing.gisbuilder-landing.workers.dev/migrate/). Public resources are read with JSONP when CORS blocks the browser.

[Unreleased]: https://github.com/ignaciofagian/wab-to-gisbuilder/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ignaciofagian/wab-to-gisbuilder/releases/tag/v0.1.0
