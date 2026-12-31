// -----------------------------------------------------------------------------
// The stops the operator has removed (`retired` in gtfs/stops.json): the device
// stays and says so, nothing proposes them, and one served again works again.
// Also a stop Transitous does not know, and the script that keeps the table.
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from './helpers/fakeGladys.js';
import { encodeFeed } from './helpers/gtfsRealtimeEncoder.js';
import { normalizeConfig } from '../src/config.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';
import { clearRealtimeCache, fetchDepartures } from '../src/api/realtime.js';
import { searchStops, stopByCode, stopsNear } from '../src/api/stops.js';
import { DeparturesUnavailableError, stopTimes } from '../src/api/transitous.js';
import { pollDevice } from '../src/devices/index.js';
import { clearPollSchedule } from '../src/devices/pollSchedule.js';
import { clearReadings } from '../src/devices/readings.js';
import { clearStateCache } from '../src/devices/stateCache.js';
import { NO_DEPARTURE_MINUTES } from '../src/devices/stop.js';
import { SCENE_ACTIONS } from '../src/scenes/actions.js';
import { clearSceneMemory } from '../src/scenes/triggers.js';
import { WIDGETS } from '../src/widgets/index.js';
import { NETWORK } from '../src/network.js';
import { buildRoutes, keepKeys } from '../scripts/update-stops.mjs';

const TRIP_UPDATES = new URL(NETWORK.realtime.tripUpdatesUrl).pathname;
/** Eastbound W Pender St @ Richards St: not in the GTFS of 2026-12-31. */
const REMOVED = '50079';
const SERVED = '50040';
const DEVICE = `transit-stop:${REMOVED}`;
const configOf = (raw) => normalizeConfig({ api_key: 'k3y', ...raw });
const SUMMARY = { en: 'Stop no longer served', fr: 'Arrêt plus desservi' };

/** A feed with one trip, at the stop_id given, in 10 minutes. */
const feedAt = (stopId) => {
  const now = Math.floor(Date.now() / 1000);
  return encodeFeed({
    timestamp: now,
    entities: [
      {
        tripUpdate: {
          trip: { tripId: 'T1', routeId: '6637' },
          stopTimeUpdates: [{ stopId, departure: { time: now + 630 } }],
        },
      },
    ],
  });
};

/** One poll of the device; what it published, by feature. */
async function poll(gladys, config, feed) {
  stubFetch({ [TRIP_UPDATES]: feed });
  gladys.published.length = 0;
  clearPollSchedule();
  clearStateCache();
  await pollDevice(gladys, { external_id: DEVICE }, config);
  return Object.fromEntries(
    gladys.published.map(({ featureExternalId, state, text }) => [
      featureExternalId.slice(DEVICE.length + 1),
      state ?? text,
    ]),
  );
}

beforeEach(() => {
  clearRealtimeCache();
  clearReadings();
  clearSceneMemory();
  clearPollSchedule();
  clearStateCache();
});
afterEach(() => restoreFetch());

test('a removed stop is still known, and never proposed', () => {
  const removed = stopByCode(REMOVED);
  assert.equal(removed.retired, true);
  assert.equal(stopByCode(SERVED).retired, false);
  const proposed = (stops) => stops.some(({ code }) => code === REMOVED);
  assert.ok(!proposed(searchStops(REMOVED)));
  assert.ok(!proposed(searchStops(removed.name, { limit: 99 })));
  assert.ok(!proposed(stopsNear(removed, 200)));
  // The others are.
  assert.equal(searchStops(SERVED)[0].code, SERVED);
  assert.equal(stopsNear(stopByCode(SERVED), 5)[0].distance, 0);
});

test('the device of a removed stop says so, and works again when the stop does', async () => {
  const elsewhere = stopByCode(SERVED).ids[0];
  for (const language of ['fr', 'en']) {
    clearRealtimeCache();
    clearReadings();
    const gladys = createFakeGladys();
    const config = configOf({ stops: REMOVED, max_departures: 1, language });
    const gone = await poll(gladys, config, feedAt(elsewhere));
    assert.deepEqual(gone, {
      departures: SUMMARY[language],
      departure_1: NO_DEPARTURE_MINUTES,
      departure_1_route: '',
    });
    // The scene action: unknown is not a count of zero.
    const action = await SCENE_ACTIONS.get_next_departures(gladys, {
      fields: { stop: DEVICE },
      config,
    });
    assert.deepEqual(action, {
      route: '',
      minutes: null,
      following_minutes: null,
      summary: SUMMARY[language],
      count: null,
    });
    // The card explains, right after the poll too.
    const card = await WIDGETS.departures(gladys, { settings: { stop: DEVICE }, config });
    const { text } = card.components[0];
    assert.match(
      text.fr,
      /^L’arrêt 50079 n’est plus desservi : il a été supprimé, déplacé ou suspendu/,
    );
    assert.match(text.en, /^Stop 50079 is no longer served: it was removed, moved or suspended/);

    // Back in service: the departures, then an empty board like any other stop.
    clearRealtimeCache();
    const back = await poll(gladys, config, feedAt(stopByCode(REMOVED).ids[0]));
    assert.deepEqual([back.departures, back.departure_1], ['50 10 min', 10]);
    const [stop] = config.watched.stops;
    stubFetch({ [TRIP_UPDATES]: feedAt(elsewhere) });
    const later = { now: Date.now() + 200_000, mono: performance.now() + 200_000 };
    assert.deepEqual(await fetchDepartures(config, stop, later), []);
  }
});

test('a filter on another route does not make a stop "no longer served"', async () => {
  const config = configOf({ stops: `${REMOVED}@ZZ, ${SERVED}` });
  const [filtered, served] = config.watched.stops;
  stubFetch({ [TRIP_UPDATES]: feedAt(stopByCode(REMOVED).ids[0]) });
  assert.deepEqual(await fetchDepartures(config, filtered), []);
  assert.deepEqual(await fetchDepartures(config, served), []);
});

test('Transitous: an unknown stop is not an outage, and one unknown id leaves the others', async (t) => {
  const notFound = { status: 404, body: 'stop not found' };
  stubFetch({ '/v5/stoptimes': notFound });
  await assert.rejects(stopTimes(REMOVED), (err) => {
    assert.ok(err instanceof DeparturesUnavailableError);
    assert.deepEqual([err.retired, err.summary], [true, SUMMARY]);
    return true;
  });
  await assert.rejects(stopTimes(SERVED), (err) => {
    assert.ok(err instanceof DeparturesUnavailableError);
    assert.equal(err.retired, false);
    assert.deepEqual(err.summary, { en: 'Timetable unavailable', fr: 'Horaire indisponible' });
    assert.match(
      err.userMessage.en,
      /^The timetable service \(Transitous\) does not know stop 50040 /,
    );
    assert.match(err.userMessage.fr, /ne connaît pas l’arrêt 50040 pour l’instant/);
    return true;
  });

  // A code read by two ids.
  const stop = stopByCode(SERVED);
  const { ids, query } = stop;
  t.after(() => Object.assign(stop, { ids, query }));
  Object.assign(stop, { ids: ['A1', 'B2'], query: ['A1', 'B2'] });
  const place = { departure: new Date(Date.now() + 600_000).toISOString() };
  const two = (first) => (url) =>
    url.includes('A1') ? first : { stopTimes: [{ place, routeShortName: 'X' }] };
  stubFetch({ '/v5/stoptimes': two(notFound) });
  assert.deepEqual(
    (await stopTimes(SERVED)).map(({ route }) => route),
    ['X'],
  );
  // Not read is not unknown: the list would be cut without a word.
  stubFetch({ '/v5/stoptimes': two({ status: 400, body: 'no' }) });
  await assert.rejects(stopTimes(SERVED), { name: 'TransitousError', status: 400 });
  // Known, without any departure.
  stubFetch({ '/v5/stoptimes': { stopTimes: [] } });
  assert.deepEqual(await stopTimes(SERVED), []);
});

test('a stop Transitous does not know shows "timetable unavailable", not "no departure"', async () => {
  const config = configOf({ stops: SERVED, max_departures: 1, language: 'fr' });
  const stop = stopByCode(SERVED);
  stop.scheduleOnly = true;
  try {
    stubFetch({ '/v5/stoptimes': { status: 404, body: 'stop not found' } });
    const gladys = createFakeGladys();
    await pollDevice(gladys, { external_id: `transit-stop:${SERVED}` }, config);
    assert.deepEqual(
      gladys.published.map(({ state, text }) => state ?? text),
      ['Horaire indisponible', NO_DEPARTURE_MINUTES, ''],
    );
    // An outage is one: the read fails.
    clearPollSchedule();
    stubFetch({ '/v5/stoptimes': { status: 503, body: 'down' } });
    await assert.rejects(pollDevice(gladys, { external_id: `transit-stop:${SERVED}` }, config));
  } finally {
    stop.scheduleOnly = false;
  }
});

test('a renumbered stop shows the departures of its new number', async () => {
  const { renumbered } = NETWORK.gtfs;
  assert.equal(Object.keys(renumbered).length, 7);
  for (const [old, next] of Object.entries(renumbered)) {
    const [from, to] = [stopByCode(old), stopByCode(next)];
    assert.deepEqual([from.retired, to.retired], [true, false], old);
    assert.equal(from.name, to.name);
    assert.deepEqual([from.ids.length, from.ids[1], from.query], [2, to.ids[0], to.ids], old);
  }
  // 51083 is now 62155 (stop_id 13197): the real time by either id.
  const config = configOf({ stops: '51083' });
  const [stop] = config.watched.stops;
  for (const id of stopByCode('51083').ids) {
    clearRealtimeCache();
    stubFetch({ [TRIP_UPDATES]: feedAt(id) });
    assert.equal((await fetchDepartures(config, stop)).length, 1, id);
  }
  // The timetable: the new pole alone, not the ones around it.
  const calls = stubFetch({ '/v5/stoptimes': { stopTimes: [] } });
  await stopTimes('51083');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /stopId=ca-bc-TransLink_13197&n=10&radius=1&exactRadius=true$/);
});

test('a renumbered stop is never said removed', async () => {
  const [old, next] = ['51083', '62155'];
  assert.deepEqual([stopByCode(old).retired, stopByCode(old).removed], [true, false]);
  assert.equal(stopByCode(REMOVED).removed, true);
  assert.equal(stopByCode(next).removed, false);
  // No bus at all, as every night: like any stop, an empty board.
  const gladys = createFakeGladys();
  const config = configOf({ stops: old, max_departures: 1, language: 'fr' });
  const device = `transit-stop:${old}`;
  stubFetch({ [TRIP_UPDATES]: feedAt(stopByCode(SERVED).ids[0]) });
  await pollDevice(gladys, { external_id: device }, config);
  assert.deepEqual(
    gladys.published.map(({ state, text }) => state ?? text),
    ['Aucun passage à venir', NO_DEPARTURE_MINUTES, ''],
  );
  const action = await SCENE_ACTIONS.get_next_departures(gladys, {
    fields: { stop: device },
    config,
  });
  assert.deepEqual([action.summary, action.count], ['Aucun passage à venir', 0]);
  // Transitous does not know its new number: unknown, not removed.
  stubFetch({ '/v5/stoptimes': { status: 404, body: 'stop not found' } });
  await assert.rejects(stopTimes(old), (err) => {
    assert.ok(err instanceof DeparturesUnavailableError);
    return err.retired === false && err.summary.fr === 'Horaire indisponible';
  });
});

test('a new GTFS keeps every key, retires what is gone, and gives no key to another stop', () => {
  const stop = (key, name, { lat = 45, id = key, ids = [id], query = ids } = {}) => [
    ...[key, name, lat, -75, ids, query],
  ];
  const known = [
    stop('1', 'Same'),
    stop('2', 'Renamed'),
    stop('3', 'Other stop_id'),
    stop('4', 'Gone'),
    stop('5', 'Gone, new number'),
    stop('6', 'Code given away'),
    stop('7', 'New code'),
    stop('8', 'Moved'),
    stop('9', 'Moved away'),
  ];
  const fresh = [
    stop('1', 'Same'),
    stop('2', 'New name'),
    stop('3', 'other STOP id', { id: '33' }),
    stop('50', 'Gone, new number'),
    stop('6', 'Another place', { id: '66' }),
    stop('70', 'New code', { id: '7' }),
    stop('8', 'Moved', { lat: 45.004 }),
    stop('9', 'Moved and renamed', { lat: 45.002 }),
    stop('10', 'Brand new'),
    stop('11', 'A depot'),
  ];
  const idsOf = (stops) => new Set(stops.flatMap(([, , , , ids]) => ids));
  const gtfs = {
    inGtfs: idsOf(fresh),
    served: idsOf(fresh.filter(([key]) => key !== '11')),
    renumbered: { 5: '50' },
  };
  const result = keepKeys(fresh, known, gtfs);
  const byKey = new Map(result.stops.map((entry) => [entry[0], entry]));
  assert.deepEqual([...byKey.keys()], ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '50']);
  assert.deepEqual(result.retired, ['4', '5']);
  assert.deepEqual(result.unmatched, ['6', '7', '9']);
  assert.equal(byKey.get('2')[1], 'New name');
  assert.deepEqual(byKey.get('3')[4], ['33']);
  assert.equal(byKey.get('8')[2], 45.004);
  for (const [key, index] of [
    ['4', 3],
    ['6', 5],
    ['7', 6],
    ['9', 8],
  ]) {
    assert.deepEqual(byKey.get(key), known[index], key);
  }
  // The old number reads both, and asks the timetable for the new one.
  assert.deepEqual(byKey.get('5').slice(4), [['5', '50'], ['50']]);
  // The same GTFS again changes nothing.
  assert.deepEqual(keepKeys(fresh, result.stops, gtfs), result);
  // A stop that comes back is a stop like the others.
  const back = keepKeys([...fresh, stop('4', 'Gone')], result.stops, {
    ...gtfs,
    inGtfs: new Set([...gtfs.inGtfs, '4']),
  });
  assert.deepEqual(back.retired, ['5']);
});

test('a route the GTFS has no more keeps its label', () => {
  const rows = [{ route_id: '5-2', route_short_name: '5' }];
  assert.deepEqual(buildRoutes(rows, { '5-1': '5', '5-2': 'old' }), {
    5: '5',
    '5-1': '5',
    '5-2': '5',
  });
});

test('an outage is not told as a removed stop', async () => {
  const down = { status: 500, body: 'down' };
  stubFetch({ [TRIP_UPDATES]: down, '/v5/stoptimes': down });
  const gladys = createFakeGladys();
  const config = configOf({ stops: REMOVED, max_departures: 1 });
  const unread = (err) => !(err instanceof TypeError || err instanceof DeparturesUnavailableError);
  await assert.rejects(
    SCENE_ACTIONS.get_next_departures(gladys, { fields: { stop: DEVICE }, config }),
    unread,
  );
  await assert.rejects(pollDevice(gladys, { external_id: DEVICE }, config), unread);
});
