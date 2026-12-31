# TODO

## Next patch

- Migration review minors: see `_lots/migration-reviews/w12-gladys-translink-r1.md`.
- Official logo (rule of Louis 2026-12-05): forbidden. https://www.translink.ca/terms-and-conditions: "Misuse of any Trademark ... is strictly prohibited", no right to use a displayed mark without written permission, branding "may not be reproduced without TransLink's express written consent". Owner read there: South Coast British Columbia Transportation Authority. Mobi by Rogers: owner unread.

Next patch: test the purge of a late bus past its first announced time (mutant time > nowSeconds, src/scenes/triggers.js); a bus seen again just after it left starts its remaining thresholds; retry once an event Gladys refuses; say in the docs that a restart forgets the thresholds already sent

Next patch: update-stops (lastingStopIds, LASTING_DAYS) refuses every new stop in the last 14 days of the timetable: accept a stop served until its last days, print the refused ones; no outage rule here yet (src/devices/outage.js of gladys-edmonton-transit): the last values stay on screen while the source is down
