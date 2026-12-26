# Record a run or walk with an Android phone

This is a draft recorder. Keep your usual watch recording while validating it. Compare overlapping results before counting both.

1. Open **Activities → Phone recording**. Choose **Start run** or **Start walk** while the app is visible. Allow precise location and notifications. There is no request for background location access.
2. Wait for **GPS active** before relying on the route or pace. The active clock starts immediately. A poor or missing GPS signal does not pause it.
3. Use **Mark lap**, **Pause** and **Resume** on the activity screen or the ongoing notification. The location service runs with the screen locked. Android can hide notification controls on a locked screen. Pausing stops location updates.
4. Choose **Finish** to stop capture. Reopen **Activities** and choose **Save to activities** to commit the recording. The service never saves or discards your draft automatically. A repeated save after a crash uses the original hash to avoid a second copy.
5. For an interrupted recording, inspect the last checkpoint. Choose **Resume**, **Finish** or **Discard draft**. Discard requires a second confirmation. If the device restarted, the length of the interruption is unknown and omitted.

## Optional Bluetooth heart rate

Pair a compatible Bluetooth LE heart rate strap in Android settings. Before starting or recovering an interrupted session, choose **Use a paired heart rate strap**. Approve Nearby devices access on Android 12 or later and select the strap from the paired device list. Devices that require discovery without pairing are unsupported. Choose **Without a strap** to record with GPS alone.

The recorder subscribes to the standard Heart Rate Measurement characteristic on the selected device. After five seconds without a reading, displayed heart rate becomes unavailable. The recorder retries a lost connection while running. Pause and finish release the connection. A beat-interval indicator reports the presence of intervals in the latest notification. The app does not save individual beat intervals, device names or Bluetooth addresses in the workout. It does not derive HRV from beats per minute. Compare against a reference sensor and test disconnection, permission denial and recovery on hardware before relying on the signal.

## Measurement limits

The private journal preserves the start timestamp, source offset and monotonic millisecond offsets. The library stores whole seconds. A discarded draft is deleted. Saved originals and backups contain sensitive coordinates. A pending draft stays in app-private storage outside the library backup. Do not clear application data before saving it.

GPS pace comes from the current fix. The session distance is a local estimate. Fixes over two seconds old, with reported horizontal uncertainty over 15 metres, or speeds over 12 m/s are rejected. The estimate uses the distance between retained positions, suppresses drift when the reported speed is below 0.3 m/s, skips pauses and breaks at missing positions, implausible jumps and sample gaps over five seconds. At least 95% of active time needs usable edges. No value is extrapolated to fill missing time. These thresholds still require field validation.

A draft is limited to 24 hours or approximately 32 MiB. Low storage and permission changes can interrupt it. After process death, time stops at the last durable observation or heartbeat. No movement is inferred during the interruption.

## Before release

Check an actual measured route and manual splits against the recorded times. Exercise screen lock, background navigation, notification controls, an extended GPS outage, a stationary period, revoked permissions and battery restrictions. Repeat with process termination, reboot, a wall-clock change, low storage and an interrupted save. Verify that **Finish** stops the service and sensors and that resume creates no jump in the route. Audit requests locally while keeping the device connected. These device checks remain open.
