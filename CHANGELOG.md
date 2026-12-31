# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.10] - 2026-12-31

### Fixed

- During an outage of TransLink (or Transitous, without a key), the last departures and line statuses
  stayed on screen as if they were current, and the configuration page said "connected". After about 3
  minutes (three failed reads in a row at least), a stop now shows 999 and "No data right now", the
  lines `Unknown`, and the configuration page says so, until the next good read.
- "Departure approaching" could announce, once the source was back, a bus already gone, or a threshold
  crossed up to 15 minutes earlier. A bus that left during the failure is no longer announced, and after
  5 minutes without a good read the thresholds crossed meanwhile are dropped.
- An empty answer of the alerts feed read as every line back to normal, and started "Line status
  changed" twice for a line still disrupted. It is now a failed read.
- A stop number missing from the stop list, a typing mistake for instance, left its device empty: only the
  dashboard card said why. The device now shows 999 and "Unknown stop: check its number", and the scene
  action "Read the next departures" returns that text and empty numbers instead of failing.

## [0.1.9] - 2026-12-31

### Fixed

- A stop TransLink no longer serves said "No upcoming departure". The device, the dashboard card and the
  scene action now say "Stop no longer served" (« Arrêt plus desservi »), and the stop search and the
  nearby stops leave it out. Your device and its number stay, and it works again by itself if the stop is
  served again. The 19 stops concerned: 50079, 50115, 50289, 50971, 51171, 54381, 57233, 57267, 57268,
  58445, 58446, 59862, 60547, 60579, 61430, 61648, 61677, 62096 and 62168.
- When Transitous does not know a stop, the departures are said to be unavailable, not the whole service.
- 7 stops TransLink renumbered at the same place work again under the number you chose: 51083 (now
  62155), 51547 (62184), 57224 (62150), 57240 (62170), 57348 (62179), 58269 (50924) and 61520 (50094).
  The search proposes the new number.
- A bus several hours or days away read in minutes ("~5200 min"). In the summary, on the dashboard card
  and in the text of the scene action, a wait of more than 120 minutes now reads in hours ("~7 h"), and
  from 48 hours in days ("~3 d", « ~3 j » in French). The minutes of the devices and of the scenes stay
  in minutes.

### Changed

- The stop list is up to date (timetable until 2027-04-18): 52 more stops. Every stop keeps its number:
  your devices stay as they are.

## [0.1.8] - 2026-12-31

### Fixed

- Without an API key, a quiet stop next to a busy one could say "no departure" (999), or miss departures:
  Transitous also answered for the stops around it, whose buses filled the list. Only the stop
  itself is asked now, for instance 52736 (Metrotown Station @ Bay 4) and 50963. The lines and directions
  given with a stop no longer miss some for the same reason. The number of requests does not change.

## [0.1.7] - 2026-12-31

### Fixed

- "Departure approaching" trigger: it fires once per departure and threshold. It could start a scene several
  times for one bus:
  - in real time, when the estimate went back and forth around the threshold (6, 5, 6, 5 minutes);
  - with the timetable (no API key), at a quiet stop, when the list also holds the same trip of the
    next days: it fired at every refresh.
- The same trigger: a bus missing from one refresh, just when it crosses the threshold, now fires at
  the next one.

### Security

- `ws` 8.23.4 in the lock (GHSA-rx28-c24h-x234, memory exhaustion through retained buffers;
  dependency of the integration SDK).

## [0.1.6] - 2026-12-10

### Fixed

- Line status widget: the title showed "[object Object]".

## [0.1.5] - 2026-12-09

### Changed

- Trademark notice for TransLink and Mobi (no logo: the TransLink terms forbid using its marks and branding without written consent)

## [0.1.4] - 2026-12-04

### Security

- `ws` 8.23.1 in the lock (GHSA-37g9-w4hg-h9qr, memory exhaustion from unbounded pong replies; dependency of the integration SDK).

## [0.1.3] - 2026-11-24

### Changed

- Integration SDK 0.16 (no change for the devices).
- Declared for Canada only (`countries: ["CA"]`): the Gladys catalog of an
  instance located elsewhere no longer lists it in its browse views (the
  search still finds it). Requires Gladys 5.3.0 or later.

## [0.1.2] - 2026-10-13

### Changed

- Shared tooling of the LM1LC3N7 Gladys integrations: CI on Node 22 and 24 with `npm audit`, Release workflow driven by this changelog, GitHub Releases from its sections, grouped Dependabot updates.
- Gladys integration SDK 0.15: poll-frequency and batch validation of the discovered devices, state heartbeat, the SDK fake Gladys for the tests.

## [0.1.1] - 2026-10-11

### Fixed

- A real-time feed served cut short or empty for a moment no longer empties
  the boards: the last good read stands in for up to 5 minutes.
- A trip on a detour, which the real-time feed lists twice, shows once on
  the board, with its route.
- The real-time requests accept any content type: some servers refuse a
  strict protobuf one.
- A real-time departure that Transitous has not listed yet gets the
  direction of its route when the route has only one at that stop.
- The status line says why no stop was found (no house location, location
  refused) even when the line status is the only device.

## [0.1.0] - 2026-10-11

### Added

- First version, derived from gladys-stm (STM Montréal).
- Next departures of every TransLink stop (bus, SkyTrain, SeaBus, West Coast
  Express): from Transitous without any account (timetable, and real time
  where Transitous has it), from the TransLink GTFS-Realtime feed with a free
  key.
- Status of the Expo, Millennium and Canada lines, the SeaBus and the West
  Coast Express, from the TransLink service alerts (with a key).
- Mobi stations: bikes, e-bikes and free docks.
- The closest stops and Mobi stations suggested from the house location; a
  SkyTrain station is offered once for all its platforms.
- Stop search by name or number, in the stop list shipped with the image.
- Dashboard widgets, scene triggers and scene actions (Gladys 5.1.0+).

[Unreleased]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.10...HEAD
[0.1.10]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-translink/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/LM1LC3N7/gladys-translink/releases/tag/v0.1.0
