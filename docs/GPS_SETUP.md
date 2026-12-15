# Staff tracking: phone setup, how the numbers are worked out, and limits

## What it does

- **Live**: every field person on one map, with how precise their last position is, battery, and what they are doing now ("At B.K Marketing · 23 min", "Moving", "No signal for 47 min"). Choose a person to see their route so far today.
- **Day report**: one person, one day. The route on the map, every stop numbered with its duration and the store or office it was at, every trip with its kilometres, any time the phone went quiet, and a check of the visits they logged against where the GPS says they were.
- **Summary**: per person over a week, a Nepali month or any range: days tracked, kilometres (and how many were to or between stores), stores visited, time in stores, at the office, at other stops, and travelling. Open a person for each day, and a day for its route. CSV download needs the download permission.

## Why a phone app is needed

Browsers pause web pages when the phone locks or the app is not in front. The in-app GPS control (a foreground tracker) therefore only reports while the app is open. For a phone in a pocket with the screen off there are two routes:

- **Android: the Brand Bucket Field app** (below). The same website inside an app shell, plus a background location service. It connects itself to the person's account, so there is nothing to type or import.
- **iPhone, or anyone who prefers it: the free OwnTracks app**, set up once as described after that.

### Brand Bucket Field (Android app)

Source: `android-app/` (Capacitor shell + a small native plugin; see `android-app/README.md`). The signed install file is served from `public/app/brandbucket-field.apk` and linked from **Profile → GPS sharing → Keep tracking when the phone is locked** in any browser. The app loads the live website, so website updates need no new install.

How it works:

1. The rider installs the file (allowing "install unknown apps" for the browser once), opens it and signs in as usual.
2. The website, running in the app, makes the person's private key through their signed-in session (`POST /api/gps/devices`, same as OwnTracks) and hands it to the app. The key is stored encrypted on the phone (Android Keystore). A new key replaces the old one every 60 days, or when the server refuses it.
3. The website also hands down the working schedule (hours, days off, holidays, leave, "end my day", manual duty). The app starts and stops its own foreground service by it, so a rider who never opens the app in the morning is still tracked, and the phone does not track at night.
4. While active, the service asks Google's fused location provider for high-accuracy fixes (every 15 s while moving, every 60 s when standing still), keeps a fix only if it is better than 100 m, and has moved about 20 m or has not been recorded for 3 minutes. Fixes from a mock-location app are not recorded. Each fix is saved in a file on the phone, then posted in batches to `/api/gps/owntracks` (the same receiver and format as OwnTracks, Basic auth, `User-Agent: BrandBucketField/...`, saved with source `app`). Without signal, fixes wait (up to about 12,000) and are sent when it returns. Fixes older than 60 hours are dropped; the server takes 72.
5. After a restart or an app update it starts again by itself. A 15-minute alarm restarts it if the phone's battery manager stops it.

In the app, **Profile → GPS sharing** shows a checklist: location "all the time", battery "Unrestricted", notifications, connected, the last position and accuracy, and positions waiting to be sent. A banner at the top asks to finish the first two when missing.

Things that cannot be tested without a phone, and that should be checked on the first rider's phone: that background fixes keep arriving with the screen off for a full working day (Xiaomi, Oppo, Vivo, Realme and Samsung phones are the usual trouble: allow Autostart and set battery to Unrestricted), the permission screens on that Android version, and photo capture and PDF sharing inside the app shell.

### OwnTracks

Each person installs the free **OwnTracks** app once. It keeps reporting in the background and queues positions while there is no signal, then sends them when the connection returns. The server accepts those late positions into the trail.

### One-time setup (about two minutes, on the staff member's own phone)

1. Open the app on the live site: **Profile → GPS sharing → Keep tracking when the phone is locked** (or **Staff tracking → Set up my phone**).
2. Install **OwnTracks** (Android or iPhone link in the panel).
3. Choose **Set up my phone**, then **Open in OwnTracks** and import. This fills in the server address, private key and tuned settings (HTTP mode, Move monitoring, 30-second fixes while moving, fixes worse than 100 m ignored). To set up from a computer, scan the QR code with the phone camera, or download the config file.
4. Allow location **all the time** with **Precise** on. On Android set the app's battery use to **Unrestricted**; on iPhone turn on Background App Refresh. Do not swipe the app away.
5. Press **Check that it is reporting**. The panel shows the last position, its accuracy and the battery once the first position arrives.

The private key is shown once, is stored only as a SHA-256 hash, lasts 90 days and is replaced when set up again (the old phone stops working; there is one key per person, so setting up the Android app on a phone replaces an OwnTracks setup on another). It only allows sending that person's position. Disconnecting removes it immediately.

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
4. **Trips**: the travel between two stops. Distance is measured along the road the trip was matched to (see below), so standing still adds nothing. Trips that start or end at a store are the "to or between stores" distance.
5. **Silence**: more than 20 minutes without a position is a **gap**. It is shown, never counted as travel or as a stop, and its straight-line distance is reported separately. If the person is back at the same place after up to 90 minutes of silence, it is treated as one stay (and marked as such).
6. **Quality**: each day is rated Good, Fair or Poor from typical accuracy and how much of the day was silent.

Finished days are saved in `gps_day_summary` and reused until the day's trail changes, so a month loads quickly.

### Distance by road

A phone reports a position every so often and the straight line between two reports cuts every corner, so adding those lines up runs short (8–25% on Kathmandu roads in testing, more the further apart the reports are). Each finished trip is therefore matched to the road network with [Valhalla](https://valhalla.github.io/valhalla/) map-matching: the trip's kilometres are the length of the route actually driven, and the map draws that route.

- **No set-up needed.** It uses the public OpenStreetMap-hosted Valhalla (`https://valhalla1.openstreetmap.de`). That server is a free community service for light use; each trip is asked about **once** and the answer is kept in `gps_trip_roads`, so the load is small. If the field team grows a lot, run your own Valhalla with Nepal's map data and set `ROAD_ROUTING_URL` to it.
- **What leaves the system:** only the coordinates of a finished trip, with no name, phone or other identity. Set `ROAD_ROUTING=off` to stop sending anything; distances then go back to straight lines between GPS points.
- `ROAD_ROUTING_COSTING` (default `auto`) picks Valhalla's vehicle profile; `motor_scooter` is the other one worth trying for bikes.
- **Safe fallbacks.** A trip whose match looks implausible (road shorter than half, or more than 2.5 times longer than the GPS line, or ending far from the last position), a trip the service cannot match, and a trip that is still in progress keep the straight-line distance and are labelled "straight-line". If the service is unreachable the day shows the straight-line figure and is matched on a later look. Silence gaps are never bridged: the route is matched on each side of the gap and the gap itself is still shown and not counted.
- Old days are re-measured the next time they are opened or summarised. `select prune_gps_trip_roads(180);` removes saved routes older than 180 days.

## Data

- `gps_track`: every accepted position (accuracy, speed, battery, source, connection). Unique per person and capture time, so a phone retrying never creates duplicates. Remove old rows with `select prune_gps_track(180);`.
- `gps_pings`: the one latest position per person (the live dot).
- `gps_day_summary`: cached per-day numbers.
- `gps_trip_roads`: the matched road route and distance of each finished trip.
All of these are written and read only by the server; none is exposed to browsers directly.

## Honest limits

- Accuracy is a phone's: typically 5–20 m outdoors, worse indoors or between tall buildings. Stops at stores close together (under about 50 m apart) can be matched to the wrong one.
- A phone that is off, in flight mode, out of coverage for long, or whose tracking app was closed or battery-restricted by the phone cannot report. That shows as "No signal" and is never guessed.
- Background behaviour differs by phone make and OS version. Check that a new phone really reports with the screen off before relying on it.
- The in-browser tracker and a real phone's background reception need a real-device test; code tests cover the analysis, receivers and storage rules.
