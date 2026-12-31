# TODO

## Next patch

- Migration review minors: see `_lots/migration-reviews/w12-gladys-translink-r1.md`.
- Official logo (rule of Louis 2026-12-05): forbidden. https://www.translink.ca/terms-and-conditions: "Misuse of any Trademark ... is strictly prohibited", no right to use a displayed mark without written permission, branding "may not be reproduced without TransLink's express written consent". Owner read there: South Coast British Columbia Transportation Authority. Mobi by Rogers: owner unread.

Next patch: test the purge of a late bus past its first announced time (mutant time > nowSeconds, src/scenes/triggers.js); a bus seen again just after it left starts its remaining thresholds; retry once an event Gladys refuses; say in the docs that a restart forgets the thresholds already sent

Next patch: update-stops (lastingStopIds, LASTING_DAYS) refuses every new stop in the last 14 days of the timetable: accept a stop served until its last days, print the refused ones

Next patch, optional: count as failed a read the last good feed stands in for (`getTripUpdates`, `STALE_FEED_MAX_MS`), so that "0 min" goes about 5 minutes after an empty or cut answer rather than 8. Not done: the read has to be flagged through `getTripUpdates`, `onPoll` and `pollDevice`, and cut answers alternating with errors would make the board flicker between 999 and the real waits
