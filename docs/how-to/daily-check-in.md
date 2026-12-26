# Keep a private daily check-in

Open **Today → Daily check-in · private**. The panel loads observations only when you open it. Saving a check-in is optional. It needs no device connection or additional permissions.

## Record one day

1. Check the date. It follows the library’s time zone. You can enter or correct earlier days.
2. Select **Training day** or **Rest day** if you know. Leave this blank if unsure. A day without a check-in stays unknown. The answer leaves the calendar, activity count and training load unchanged.
3. For fatigue, soreness and stress choose 1 for very low through 5 for very high. For sleep quality choose 1 for very poor through 5 for excellent. Enter your own estimate of sleep for the night ending on this date. Leave both time fields blank if you have no estimate. An explicit zero records no sleep.
4. Optionally add resting measurements as described below. Select **Save check-in**. You can answer a single question. Closing the panel discards pending edits.

Open **Review days and gaps** to inspect earlier entries, then select a date to edit it. Use **Delete check-in** and confirm to remove that day from this library. If another edit is detected, reload the saved version before trying again.

## Use comparable resting measurements

Enter at most one resting heart rate and one heart rate variability (HRV) reading per day. Each has its own measurement conditions.

- For HRV use a device or analysis tool that reports the root mean square of successive differences (RMSSD) in milliseconds from beat intervals. A heart rate in beats per minute, a different HRV statistic or a vendor score cannot supply that value. Skip the measurement if you cannot identify it.
- Record the device and method together. Use a distinct label if the source or algorithm changes. Select the morning posture or overnight measurement, then the analysis window in whole minutes. For example, a seated five-minute morning measurement and an overnight summary use different protocols. Use the actual analysis duration. Leave the observation out if it is unknown.
- The panel suggests the most recent protocol. Check it each time. **Signal quality** starts at **Unknown** for each new reading. Choose **Checked and accepted** only after reviewing the source’s quality information. You can keep an uncertain reading for reference without counting it toward a baseline.

## Read the comparison

Choose one measure under **Your recent observations**. The chart plots eligible readings on their calendar dates. The selected day is yellow. A dashed line marks the prior median when available. Gaps remain empty. The day list includes reported values, skipped questions, missing days and reasons for exclusion.

The comparison uses the 28 calendar days before the selected date. Each measure uses its own available days. For resting readings the reference is the most recent protocol through that date within the displayed window. Source label, timing, posture and window length must match exactly. Only accepted readings qualify. A change can leave too few comparable observations.

After seven qualifying prior days, the app shows the median and the observed minimum and maximum. Seven days is a display rule. These are personal observations with no readiness score, medical interpretation or training recommendation.

## Protect your entries

Coach, nearby sharing and training summaries do not receive check-ins. Details you type separately in a chat are part of that message.

[Full library backups](export-and-restore.md) include all saved check-ins. Use an encrypted backup and keep it private. Readable ZIP exports omit these entries by default. To include a copy, select the private check-in option directly before exporting. The ZIP then contains an unencrypted `recovery.json` with dates, update timestamps, reported answers and measurement conditions. The option resets on export, including cancellation. Deleting a day leaves previous backups and exports unchanged.

## Why these measures stay separate

A [systematic review of athlete monitoring](https://pubmed.ncbi.nlm.nih.gov/26423706/) found that self-reported well-being measures responded to changes in training. Each question here tracks one observation so you can see which values have changed. The app does not combine them into a single score.

The [review of HRV-guided training](https://pubmed.ncbi.nlm.nih.gov/34639599/) found no clear endurance performance advantage over predefined training. The chart describes your recorded history. It cannot determine whether a hard session is appropriate today.
