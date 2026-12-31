// -----------------------------------------------------------------------------
// What the devices show and what the scenes hear when a source stops answering:
// "Unknown" / 999 after about three minutes rather than the last values, no bus
// announced once gone, no threshold announced long after it was crossed.
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from './helpers/fakeGladys.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';
import { alertsFeed, lineAlert } from './helpers/fixtures.js';
import { encodeFeed } from './helpers/gtfsRealtimeEncoder.js';
import { normalizeConfig } from '../src/config.js';
import { pollDevice } from '../src/devices/index.js';
import { clearPollSchedule } from '../src/devices/pollSchedule.js';
import { PublishError } from '../src/devices/publish.js';
import { clearStateCache } from '../src/devices/stateCache.js';
import { clearReadings } from '../src/devices/readings.js';
import {
  clearOutages,
  LONG_FAILURE_MS,
  OUTAGE_AFTER_MS,
  outageOf,
  recordReadFailure,
  recordReadSuccess,
  setOutageListener,
} from '../src/devices/outage.js';
import { NO_DATA_SUMMARY, NO_DEPARTURE_MINUTES } from '../src/devices/stop.js';
import { clearSceneMemory } from '../src/scenes/triggers.js';
import { clearRealtimeCache } from '../src/api/realtime.js';
import { clearTransitousCache } from '../src/api/transitous.js';
import { SCENE_ACTIONS } from '../src/scenes/actions.js';
import { describeStatus } from '../src/status.js';
import { WIDGETS } from '../src/widgets/index.js';
import { NETWORK } from '../src/network.js';

const TRIPS = new URL(NETWORK.realtime.tripUpdatesUrl).pathname;
const TIMETABLE = '/v5/stoptimes';
const STOP = '50040';
const STOP_ID = `transit-stop:${STOP}`;
const OTHER = '61935';
const OTHER_ID = `transit-stop:${OTHER}`;
/** The id of each stop in the feeds. */
const IDS = { [STOP]: '40', [OTHER]: '12057', 50079: '79' };

const RAW = { stops: `${STOP}, ${OTHER}`, language: 'fr', max_departures: 2 };
/** Both ways to read a stop. */
const MODES = {
  'with a key': normalizeConfig({ ...RAW, ...{ api_key: 'k' } }),
  'without a key': normalizeConfig(RAW),
};
const keyed = (settings) => Boolean(settings.api_key);
const config = MODES['with a key'];

function createdGladys(codes = [STOP, OTHER]) {
  const gladys = createFakeGladys();
  gladys.devices = codes.map((code) => ({
    external_id: `transit-stop:${code}`,
    name: `Stop ${code}`,
    params: [
      { name: 'stop_code', value: code },
      { name: 'routes', value: '' },
    ],
  }));
  return gladys;
}

const last = (gladys, feature) =>
  gladys.published.filter((entry) => entry.featureExternalId === feature).at(-1);
const board = (gladys, id = STOP_ID) => [
  last(gladys, `${id}:departure_1`)?.state,
  last(gladys, `${id}:departure_1_route`)?.text,
  last(gladys, `${id}:departures`)?.text,
];
const thresholdsOf = (gladys) => gladys.sceneEvents.map(({ data }) => data.threshold);

const MINUTE = 60_000;
/** The failures, a minute apart, that make an outage: the last one is 3 minutes after the first. */
const OUTAGE_POLLS = 4;
/** The monotonic clock, which moves by a minute at each poll. */
let polls = 0;
const realNow = performance.now.bind(performance);

/** Poll a device a minute later, its interval elapsed. */
async function poll(gladys, externalId, settings = config) {
  polls += 1;
  clearPollSchedule();
  return pollDevice(gladys, { external_id: externalId }, settings).then(
    () => 'ok',
    (err) => err,
  );
}

/** Forget everything, as a container that starts. */
function restart() {
  clearPollSchedule();
  clearStateCache();
  clearReadings();
  clearSceneMemory();
  clearRealtimeCache();
  clearTransitousCache();
  clearOutages();
}

beforeEach(() => {
  restart();
  setOutageListener(null);
  mock.method(performance, 'now', () => realNow() + polls * MINUTE);
});
afterEach(() => {
  mock.restoreAll();
  restoreFetch();
  setOutageListener(null);
});

/** The real-time feed with one bus, due in so many minutes. */
function feedWith(minutes, code = STOP) {
  const now = Math.floor(Date.now() / 1000);
  return encodeFeed({
    timestamp: now,
    entities: [
      {
        tripUpdate: {
          trip: { tripId: 'T1', routeId: '100' },
          stopTimeUpdates: [
            { stopSequence: 5, stopId: IDS[code], departure: { time: now + minutes * 60 + 5 } },
          ],
        },
      },
    ],
  });
}

/** The Transitous answer with that bus. */
function timetableWith(minutes, code = STOP) {
  const prefix = NETWORK.transitousPrefix;
  const place = {
    stopId: `${prefix}${IDS[code]}`,
    departure: new Date(Date.now() + minutes * MINUTE + 5000).toISOString(),
    scheduledDeparture: '2026-12-31T12:00:00Z',
    pickupType: 'NORMAL',
  };
  const tripId = `20261231_12:00_${prefix}T1`;
  return {
    stopTimes: [{ place, tripId, routeId: `${prefix}100`, routeShortName: '100', realTime: true }],
  };
}

const DOWN = { status: 503, body: 'down' };
/** What the source of these settings answers with a bus due in so many minutes. */
const busFor = (settings) => (minutes, code) =>
  keyed(settings) ? feedWith(minutes, code) : timetableWith(minutes, code);

/** Poll a stop, its source giving that answer; the last good read of the feed is not kept. */
function readStop(gladys, answer, settings = config, id = STOP_ID) {
  clearRealtimeCache();
  stubFetch(keyed(settings) ? { [TRIPS]: answer, [TIMETABLE]: DOWN } : { [TIMETABLE]: answer });
  return poll(gladys, id, settings);
}

test('an outage takes three failures in a row, and three minutes since the first', () => {
  const failure = (key, now) => recordReadFailure(key, null, now);
  const no = { entered: false, inOutage: false, long: false };
  // Every 30 seconds: a hole of a minute and a half is not one.
  for (let now = 0; now < OUTAGE_AFTER_MS; now += 30_000) assert.deepEqual(failure('a', now), no);
  assert.deepEqual(failure('a', 180_000), { entered: true, inOutage: true, long: false });
  const later = { entered: false, inOutage: true };
  assert.deepEqual(failure('a', LONG_FAILURE_MS - 1), { ...later, long: false });
  assert.deepEqual(failure('a', LONG_FAILURE_MS), { ...later, long: true });

  // Two failures are not one, however far apart: the third is.
  failure('b', 0);
  assert.deepEqual(failure('b', LONG_FAILURE_MS), no);
  assert.equal(failure('b', LONG_FAILURE_MS + 1).entered, true);

  // A good read starts the count again.
  for (const now of [0, 1]) failure('c', now);
  assert.equal(failure('c', OUTAGE_AFTER_MS - 1).inOutage, false);
  assert.equal(recordReadSuccess('c'), false);
  for (const now of [0, 1]) failure('c', OUTAGE_AFTER_MS + now);
  assert.equal(failure('c', 2 * OUTAGE_AFTER_MS - 1).inOutage, false);
  assert.equal(failure('c', 2 * OUTAGE_AFTER_MS).entered, true);
  assert.equal(recordReadSuccess('c'), true);
});

test('the cause shown is the one the outage started with', () => {
  const cause = (en) => ({ userMessage: { en, fr: en } });
  recordReadFailure('a', cause('first'), 0);
  recordReadFailure('a', cause('second'), 1);
  recordReadFailure('a', cause('third'), OUTAGE_AFTER_MS);
  recordReadFailure('a', cause('fourth'), LONG_FAILURE_MS);
  recordReadFailure('b', null, 0);
  assert.deepEqual(outageOf(['b', 'a']), { keys: ['a'], ...cause('third') });
});

test('a listener that fails does not break the reads', async () => {
  for (const listener of [
    () => {
      throw new Error('no');
    },
    () => Promise.reject(new Error('no')),
  ]) {
    clearOutages();
    setOutageListener(listener);
    for (const now of [0, 1, OUTAGE_AFTER_MS]) recordReadFailure('a', null, now);
    assert.deepEqual(outageOf(['a']).keys, ['a']);
    await new Promise((resolve) => setImmediate(resolve));
  }
});

for (const [mode, settings] of Object.entries(MODES)) {
  const bus = busFor(settings);
  const read = (gladys, answer, id) => readStop(gladys, answer, settings, id);

  test(`${mode}: a source that keeps failing leaves 999 and "no data", then the stop recovers`, async () => {
    const gladys = createdGladys();
    let reports = 0;
    setOutageListener(() => {
      reports += 1;
    });
    assert.equal(await read(gladys, bus(2)), 'ok');
    const before = board(gladys);
    assert.deepEqual(before.slice(0, 2), [2, '100']);
    // Two minutes: the last values stand (one timeout must not blank a board).
    for (let i = 1; i < OUTAGE_POLLS; i += 1)
      assert.ok((await read(gladys, DOWN)) instanceof Error);
    assert.deepEqual(board(gladys), before);
    assert.equal(reports, 0);
    // Three: unknown everywhere, and the status line told.
    await read(gladys, DOWN);
    assert.deepEqual(board(gladys), [NO_DEPARTURE_MINUTES, '', NO_DATA_SUMMARY.fr]);
    assert.equal(last(gladys, `${STOP_ID}:departure_2`).state, NO_DEPARTURE_MINUTES);
    assert.equal(reports, 1);
    const published = gladys.published.length;
    await read(gladys, DOWN);
    assert.equal(gladys.published.length, published, 'the unknown states are published once');

    assert.equal(await read(gladys, bus(2)), 'ok');
    assert.deepEqual(board(gladys), before);
    assert.equal(reports, 2);
  });

  test(`${mode}: the status line says it, one stop then all of them`, async () => {
    const gladys = createdGladys();
    const down = async (id) => {
      for (let i = 0; i < OUTAGE_POLLS; i += 1) await read(gladys, DOWN, id);
      return describeStatus(gladys, settings);
    };
    assert.equal(describeStatus(gladys, settings).connected, true);
    const one = await down(STOP_ID);
    assert.equal(one.connected, true, 'the other stop still reads');
    assert.match(
      one.message.fr,
      /ne peuvent pas être lues.* 1 appareil affiche « Inconnu » ou 999/,
    );
    assert.match(one.message.en, /cannot be read.* 1 device shows “Unknown” or 999/);
    assert.deepEqual(board(gladys, OTHER_ID), [undefined, undefined, undefined]);

    // Several devices, then none left.
    const both = await down(OTHER_ID);
    assert.equal(both.connected, false);
    assert.match(both.message.fr, /Tous les appareils affichent/);
    assert.match(both.message.en, /Every device shows/);
    for (const text of Object.values(both.message)) assert.doesNotMatch(text, /\d+ min/);

    assert.equal(await read(gladys, bus(2)), 'ok');
    assert.equal(await read(gladys, bus(2, OTHER), OTHER_ID), 'ok');
    const back = describeStatus(gladys, settings);
    assert.equal(back.connected, true);
    assert.doesNotMatch(back.message.fr, /999/);
  });

  test(`${mode}: a hole of 5 minutes loses no approach, a longer one announces none late`, async () => {
    // A bus due in 12 minutes, then 4 after the hole: 10 and 5 are crossed in it.
    for (const [failures, expected] of [
      [3, ['5', '10', '3']],
      [5, ['5', '10', '3']],
      [6, ['3']],
    ]) {
      restart();
      const gladys = createdGladys();
      await read(gladys, bus(12));
      for (let i = 0; i < failures; i += 1) await read(gladys, DOWN);
      await read(gladys, bus(4));
      await read(gladys, bus(3));
      assert.deepEqual(thresholdsOf(gladys), expected, `${failures} failures`);
    }
  });

  test(`${mode}: Gladys refusing the states is no outage of the source`, async () => {
    const gladys = createdGladys();
    const accept = gladys.publishStates;
    const refuse = async () => {
      throw new Error('Gladys is restarting');
    };
    gladys.publishStates = refuse;
    const key = STOP_ID;
    for (let i = 0; i < 2 * OUTAGE_POLLS; i += 1) {
      const err = await read(gladys, bus(9));
      assert.ok(err instanceof PublishError);
      assert.equal(err.message, 'Gladys is restarting');
    }
    assert.deepEqual(outageOf([key]).keys, []);
    // Refusing the unknown states does not hide why the read failed.
    for (let i = 0; i < OUTAGE_POLLS; i += 1) {
      assert.ok(!((await read(gladys, DOWN)) instanceof PublishError));
    }
    assert.deepEqual(outageOf([key]).keys, [key]);
    // Taking them again, it gets them at the next failed read.
    gladys.publishStates = accept;
    await read(gladys, DOWN);
    assert.deepEqual(board(gladys), [NO_DEPARTURE_MINUTES, '', NO_DATA_SUMMARY.fr]);
    // The source answers again: its outage is over, whatever Gladys does.
    gladys.publishStates = refuse;
    assert.ok((await read(gladys, bus(9))) instanceof PublishError);
    assert.deepEqual(outageOf([key]).keys, []);
  });

  test(`${mode}: a bus gone during a failure is not announced when the source is back`, async () => {
    for (const failures of [1, 3]) {
      restart();
      const gladys = createdGladys();
      await read(gladys, bus(3));
      for (let i = 0; i < failures; i += 1) await read(gladys, DOWN);
      // Still on the board for two reads after it left.
      assert.equal(await read(gladys, bus(-0.2)), 'ok');
      assert.equal(board(gladys)[0], 0);
      assert.equal(await read(gladys, bus(-0.3)), 'ok');
      assert.deepEqual(thresholdsOf(gladys), [], `${failures} failures`);
    }
  });

  test(`${mode}: a bus due now, or seen again since the failure, is still announced`, async () => {
    for (const minutes of [[0], [3, -0.2]]) {
      restart();
      const gladys = createdGladys();
      await read(gladys, bus(3));
      await read(gladys, DOWN);
      for (const wait of minutes) assert.equal(await read(gladys, bus(wait)), 'ok');
      assert.deepEqual(thresholdsOf(gladys), ['1', '2'], `${minutes}`);
    }
  });

  test(`${mode}: a bus gone while Gladys refused the states is not announced`, async () => {
    const gladys = createdGladys();
    const accept = gladys.publishStates;
    await read(gladys, bus(3));
    gladys.publishStates = async () => {
      throw new Error('Gladys is restarting');
    };
    assert.ok((await read(gladys, bus(2))) instanceof PublishError);
    gladys.publishStates = accept;
    assert.equal(await read(gladys, bus(-0.2)), 'ok');
    assert.deepEqual(thresholdsOf(gladys), []);
  });
}

test('a later estimate says that the bus has not left after all: it is announced', async () => {
  const gladys = createdGladys();
  for (const answer of [feedWith(3), DOWN, feedWith(-0.2), feedWith(0.5)]) {
    await readStop(gladys, answer);
  }
  assert.deepEqual(thresholdsOf(gladys), ['1', '2']);
});

test('a threshold already announced is not announced again after a long outage', async () => {
  const gladys = createdGladys();
  await readStop(gladys, feedWith(11));
  await readStop(gladys, feedWith(9));
  for (let i = 0; i < 6; i += 1) await readStop(gladys, DOWN);
  for (const minutes of [12, 9]) await readStop(gladys, feedWith(minutes));
  assert.deepEqual(thresholdsOf(gladys), ['10']);
});

const REMOVED = '50079';
const REMOVED_ID = `transit-stop:${REMOVED}`;
const removedConfig = normalizeConfig({ stops: REMOVED, api_key: 'k', language: 'fr' });

test('a removed stop is no outage, however long', async () => {
  const gladys = createdGladys();
  for (let i = 0; i < 2 * OUTAGE_POLLS; i += 1) {
    assert.equal(await readStop(gladys, feedWith(9), removedConfig, REMOVED_ID), 'ok');
  }
  assert.equal(board(gladys, REMOVED_ID)[2], 'Arrêt plus desservi');
  assert.deepEqual(outageOf([REMOVED_ID]).keys, []);
});

/** A number mistyped: in no stop list. */
const UNLISTED = '99999';
const UNLISTED_ID = `transit-stop:${UNLISTED}`;
const UNLISTED_SUMMARY = {
  en: 'Unknown stop: check its number',
  fr: 'Arrêt inconnu : vérifiez son numéro',
};

for (const [mode, settings] of Object.entries(MODES)) {
  const bus = busFor(settings);
  const watching = (stops) => normalizeConfig({ ...settings, stops, watch_lines: false });
  const both = watching(`${UNLISTED}, ${STOP}`);
  const pollBoth = async (gladys, answer) => {
    assert.equal(await readStop(gladys, answer, both, UNLISTED_ID), 'ok');
    return readStop(gladys, answer, both);
  };

  test(`${mode}: an unknown stop alone says so, and is no outage`, async () => {
    const alone = watching(UNLISTED);
    const gladys = createdGladys([UNLISTED]);
    const before = describeStatus(gladys, alone);
    assert.equal(before.connected, true);
    for (let i = 0; i < 2 * OUTAGE_POLLS; i += 1) {
      assert.equal(await readStop(gladys, DOWN, alone, UNLISTED_ID), 'ok');
    }
    assert.deepEqual(board(gladys, UNLISTED_ID), [NO_DEPARTURE_MINUTES, '', UNLISTED_SUMMARY.fr]);
    assert.deepEqual(outageOf([UNLISTED_ID]).keys, []);
    assert.deepEqual(describeStatus(gladys, alone), before);

    const english = { ...alone, language: 'en' };
    await readStop(gladys, DOWN, english, UNLISTED_ID);
    assert.equal(board(gladys, UNLISTED_ID)[2], UNLISTED_SUMMARY.en);
  });

  test(`${mode}: an unknown stop does not hide the cause of an outage`, async () => {
    const gladys = createdGladys([UNLISTED, STOP]);
    for (let i = 0; i < OUTAGE_POLLS; i += 1) assert.equal(await pollBoth(gladys, bus(9)), 'ok');
    const good = describeStatus(gladys, both);
    assert.equal(good.connected, true);
    assert.doesNotMatch(good.message.fr, /999/);

    for (let i = 0; i < OUTAGE_POLLS; i += 1) await pollBoth(gladys, { status: 500, body: '' });
    const down = describeStatus(gladys, both);
    assert.match(down.message.fr, /ne peuvent pas être lues.* Tous les appareils affichent/);
    assert.match(down.message.en, /cannot be read.* Every device shows/);
    assert.equal(board(gladys, UNLISTED_ID)[2], UNLISTED_SUMMARY.fr);
    assert.equal(board(gladys)[2], NO_DATA_SUMMARY.fr);

    assert.equal(await pollBoth(gladys, bus(9)), 'ok');
    assert.deepEqual(describeStatus(gladys, both), good);
  });

  test(`${mode}: an unknown stop added then deleted does not change what is said of the source`, async () => {
    const gladys = createdGladys([STOP]);
    const [stop] = gladys.devices;
    const [unlisted] = createdGladys([UNLISTED]).devices;
    for (const [answer, expected] of [
      [bus(9), true],
      [DOWN, false],
    ]) {
      const said = [];
      for (const devices of [[stop], [stop, unlisted], [stop]]) {
        gladys.devices = devices;
        for (let i = 0; i < OUTAGE_POLLS; i += 1) {
          for (const { external_id: id } of devices) {
            await readStop(gladys, answer, watching(STOP), id);
          }
        }
        said.push(describeStatus(gladys, watching(STOP)));
      }
      const [alone, added, deleted] = said;
      assert.deepEqual(
        said.map(({ connected }) => connected),
        [expected, expected, expected],
      );
      assert.deepEqual(deleted, alone);
      // Only the number of stops watched moves; an outage does not count them.
      const uncounted = ({ message }) => message.fr.replace(/\d+ arrêts?/, 'n');
      assert.equal(uncounted(added), uncounted(alone));
    }
  });
}

test('the card and the scene action explain an unknown stop', async () => {
  const gladys = createdGladys([UNLISTED]);
  const card = await WIDGETS.departures(gladys, { settings: { stop: UNLISTED_ID }, config });
  assert.match(
    card.components[0].text.fr,
    /L’arrêt 99999 n’est pas dans la liste des arrêts TransLink/,
  );
  assert.match(card.components[0].text.en, /Stop 99999 is not in the TransLink stop list/);
  const fields = { stop: UNLISTED_ID };
  assert.deepEqual(await SCENE_ACTIONS.get_next_departures(gladys, { fields, config }), {
    route: '',
    minutes: null,
    following_minutes: null,
    summary: UNLISTED_SUMMARY.fr,
    count: null,
  });
});

test('a removed stop shows the outage of its source, then its own message again', async () => {
  const gladys = createdGladys([REMOVED]);
  const read = (answer) => readStop(gladys, answer, removedConfig, REMOVED_ID);
  const status = () => describeStatus(gladys, removedConfig);
  for (let i = 0; i < OUTAGE_POLLS; i += 1) assert.ok((await read(DOWN)) instanceof Error);
  assert.equal(status().connected, false);
  assert.match(status().message.fr, /ne peuvent pas être lues/);
  assert.equal(board(gladys, REMOVED_ID)[2], NO_DATA_SUMMARY.fr);
  assert.equal(await read(feedWith(9)), 'ok');
  assert.equal(status().connected, true);
  assert.equal(board(gladys, REMOVED_ID)[2], 'Arrêt plus desservi');
});

test('a bus gone while its stop was said no longer served is not announced', async () => {
  const gladys = createdGladys();
  // The second read: the feed without this stop.
  for (const answer of [feedWith(3, REMOVED), feedWith(3), feedWith(-0.2, REMOVED)]) {
    assert.equal(await readStop(gladys, answer, removedConfig, REMOVED_ID), 'ok');
  }
  assert.equal(board(gladys, REMOVED_ID)[0], 0);
  assert.deepEqual(thresholdsOf(gladys), []);
});

const ALERTS = new URL(NETWORK.realtime.alertsUrl).pathname;
const LINES_ID = 'transit-lines:network';
const lineOf = (gladys) =>
  ['status', 'message'].map((key) => last(gladys, `${LINES_ID}:line_expo_${key}`)?.text);
const lineEventsOf = (gladys) => gladys.sceneEvents.map(({ data }) => `${data.line} ${data.event}`);
const DISRUPTED = alertsFeed([lineAlert('expo')]);
const NORMAL = alertsFeed([]);

function readLines(gladys, answer) {
  stubFetch({ [ALERTS]: answer });
  return poll(gladys, LINES_ID);
}

test('a line that changes during an outage is announced once, at the first good read', async () => {
  for (const [before, after, expected] of [
    [NORMAL, DISRUPTED, ['expo disrupted']],
    [DISRUPTED, NORMAL, ['expo restored']],
    [DISRUPTED, DISRUPTED, []],
    [NORMAL, NORMAL, []],
  ]) {
    for (const failures of [OUTAGE_POLLS, 30]) {
      restart();
      const gladys = createdGladys();
      await readLines(gladys, before);
      const known = lineOf(gladys);
      for (let i = 1; i < OUTAGE_POLLS; i += 1) await readLines(gladys, DOWN);
      assert.deepEqual(lineOf(gladys), known);
      for (let i = OUTAGE_POLLS; i <= failures; i += 1) {
        assert.match((await readLines(gladys, DOWN)).message, /503/);
      }
      assert.deepEqual(lineOf(gladys), ['Inconnu', '']);
      for (let i = 0; i < 3; i += 1) assert.equal(await readLines(gladys, after), 'ok');
      assert.deepEqual(lineEventsOf(gladys), expected);
    }
  }
});

test('beside an unknown stop, the lines alone say whether the source answers', async () => {
  const gladys = createdGladys([UNLISTED]);
  gladys.devices.push({ external_id: LINES_ID, name: 'Lines', params: [] });
  const settings = { ...config, watched: { ...config.watched, stops: [] } };
  await readLines(gladys, NORMAL);
  assert.equal(describeStatus(gladys, settings).connected, true);
  for (let i = 0; i < OUTAGE_POLLS; i += 1) await readLines(gladys, DOWN);
  assert.equal(describeStatus(gladys, settings).connected, false);
});

test('an empty alerts answer is a failed read, not every line back to normal', async () => {
  const gladys = createdGladys();
  await readLines(gladys, DISRUPTED);
  const known = lineOf(gladys);
  assert.match((await readLines(gladys, new Uint8Array(0))).message, /empty feed/);
  assert.deepEqual(lineOf(gladys), known);
  await readLines(gladys, DISRUPTED);
  assert.deepEqual(gladys.sceneEvents, []);
});

test('the status line gives the cause, then what is left to add', () => {
  const cause = { en: 'The source refuses.', fr: 'La source refuse.' };
  const wait = {
    en: `${cause.en} Every device shows “Unknown” or 999 until the next good read.`,
    fr: `${cause.fr} Tous les appareils affichent « Inconnu » ou 999 jusqu’à la prochaine bonne lecture.`,
  };
  for (const now of [0, 1, OUTAGE_AFTER_MS]) {
    recordReadFailure(STOP_ID, { userMessage: cause }, now);
  }
  const gladys = createdGladys();
  gladys.devices.pop();
  // Nothing left to add, then the other stop, not created: it does not count as one that reads.
  const statusOf = (stops) =>
    describeStatus(
      gladys,
      normalizeConfig({ stops, api_key: 'k', watch_lines: false, language: 'fr' }),
    );
  assert.deepEqual(statusOf(STOP), { connected: false, message: wait });
  const waiting = statusOf(`${STOP}, ${OTHER}`);
  assert.equal(waiting.connected, false);
  assert.ok(waiting.message.en.startsWith(`${wait.en} Ready: `), waiting.message.en);
  assert.ok(waiting.message.fr.startsWith(`${wait.fr} Prêt : `), waiting.message.fr);
});

test('a bike station, whose counts have no "unknown", keeps them and is no outage', async () => {
  const gladys = createdGladys();
  const id = 'bike-station:3';
  const settings = normalizeConfig({ bike_stations: '3' });
  stubFetch({ '/': DOWN });
  for (let i = 0; i < 2 * OUTAGE_POLLS; i += 1) {
    assert.match((await poll(gladys, id, settings)).message, /503/);
  }
  assert.deepEqual(gladys.published, []);
  assert.deepEqual(outageOf([id]).keys, []);
});
