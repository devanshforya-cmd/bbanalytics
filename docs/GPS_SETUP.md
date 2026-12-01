# Staff tracking: phone setup, how the numbers are worked out, and limits

## What it does

- **Live**: every field person on one map, with how precise their last position is, battery, and what they are doing now ("At B.K Marketing · 23 min", "Moving", "No signal for 47 min"). Choose a person to see their route so far today.
- **Day report**: one person, one day. The route on the map, every stop numbered with its duration and the store or office it was at, every trip with its kilometres, any time the phone went quiet, and a check of the visits they logged against where the GPS says they were.
- **Summary**: per person over a week, a Nepali month or any range: days tracked, kilometres (and how many were to or between stores), stores visited, time in stores, at the office, at other stops, and travelling. Open a person for each day, and a day for its route. CSV download needs the download permission.

## Why a phone app is needed

Browsers pause web pages when the phone locks or the app is not in front. The in-app GPS control (a foreground tracker) therefore only reports while the app is open. For a phone in a pocket with the screen off, each person installs the free **OwnTracks** app once. It keeps reporting in the background and queues positions while there is no signal, then sends them when the connection returns. The server accepts those late positions into the trail.

### One-time setup (about two minutes, on the staff member's own phone)

1. Open the app on the live site: **Profile → GPS sharing → Keep tracking when the phone is locked** (or **Staff tracking → Set up my phone**).
2. Install **OwnTracks** (Android or iPhone link in the panel).
3. Choose **Set up my phone**, then **Open in OwnTracks** and import. This fills in the server address, private key and tuned settings (HTTP mode, Move monitoring, 30-second fixes while moving, fixes worse than 100 m ignored). To set up from a computer, scan the QR code with the phone camera, or download the config file.
4. Allow location **all the time** with **Precise** on. On Android set the app's battery use to **Unrestricted**; on iPhone turn on Background App Refresh. Do not swipe the app away.
5. Press **Check that it is reporting**. The panel shows the last position, its accuracy and the battery once the first position arrives.

The private key is shown once, is stored only as a SHA-256 hash, lasts 90 days and is replaced when set up again (the old phone stops working). It only allows sending that person's position. Disconnecting removes it immediately.

An existing **Traccar Client** pairing keeps working through the older receiver (`/api/gps/native`). OwnTracks is recommended because it queues offline positions and needs no typing.

### Receivers

| Address | For | Auth |
|---|---|---|
| `POST /api/gps/owntracks` | OwnTracks (HTTP mode) | Basic: username = user id, password = private token |
| `/api/gps/native` | Traccar Client (OsmAnd protocol) | `id` = `<user id>.<token>` |
| `POST /api/gps/ping` | the web app (foreground) | signed-in session |

While the phone app is reporting, the browser's own positions are ignored so the trail is not mixed from two sources.

Positions are only kept while the person is on duty or inside working hours (and not on leave); outside that the receiver replies "received" but stores nothing.

## How stops, trips and kilometres are worked out

Raw phone positions are noisy: a person standing still "moves" tens of metres, and a bad fix can land a kilometre away. The server therefore cleans and analyses the trail (`src/lib/gps-analysis.ts`):

1. **Clean**: positions less precise than ±100 m, duplicates and impossible jumps (over 130 km/h after allowing for each fix's own error) are dropped.
2. **Stops**: a run of positions that stays within about 50 m. At a pinned store or the office it counts from **2 minutes**; anywhere else from **5 minutes**. One stray wobble inside a stay does not split it. A stay split by a short wobble at the same place is rejoined.
3. **Places**: a stop is matched to the nearest pinned store (distributor, branch or retailer) or the **office** (set in Settings) within 150 m. Time at stores, at the office, and at other stops is totalled separately.
4. **Trips**: the travel between two stops. Distance is summed along the cleaned positions, so standing still adds nothing. Trips that start or end at a store are the "to or between stores" distance.
5. **Silence**: more than 20 minutes without a position is a **gap**. It is shown, never counted as travel or as a stop, and its straight-line distance is reported separately. If the person is back at the same place after up to 90 minutes of silence, it is treated as one stay (and marked as such).
6. **Quality**: each day is rated Good, Fair or Poor from typical accuracy and how much of the day was silent.

Finished days are saved in `gps_day_summary` and reused until the day's trail changes, so a month loads quickly.

### Optional: road-snapped routes (OSRM)

Set `OSRM_URL` (and optionally `OSRM_PROFILE`, default `driving`) to an [OSRM](https://project-osrm.org) server loaded with Nepal's map data. Day reports then draw each trip on the actual roads and show the road distance beside the GPS distance. Use your own or a hosted instance; the public demo server is not meant for production traffic. If it is unset, slow or down, the GPS trace is drawn as is and nothing else changes.

## Data

- `gps_track`: every accepted position (accuracy, speed, battery, source, connection). Unique per person and capture time, so a phone retrying never creates duplicates. Remove old rows with `select prune_gps_track(180);`.
- `gps_pings`: the one latest position per person (the live dot).
- `gps_day_summary`: cached per-day numbers.
All three are written and read only by the server; none is exposed to browsers directly.

## Honest limits

- Accuracy is a phone's: typically 5–20 m outdoors, worse indoors or between tall buildings. Stops at stores close together (under about 50 m apart) can be matched to the wrong one.
- A phone that is off, in flight mode, out of coverage for long, or whose tracking app was closed or battery-restricted by the phone cannot report. That shows as "No signal" and is never guessed.
- Background behaviour differs by phone make and OS version. Check that a new phone really reports with the screen off before relying on it.
- The in-browser tracker and a real phone's background reception need a real-device test; code tests cover the analysis, receivers and storage rules.
