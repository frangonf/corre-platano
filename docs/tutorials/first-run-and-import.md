# First run and FIT import

This walkthrough shows how to go from a fresh CorrePlatano install to an analyzed workout with personal heart-rate zones.

## 1. Import your first FIT file

1. On a fresh install, select **Import FIT files** on **Today**. You can also use **Activities** → **Import FIT** at any time.
2. Choose one or more `.fit` files exported from your watch or training app.
   - _On Android, you can also share a `.fit` file directly to CorrePlatano from another app (such as Zepp) via the system share sheet._
3. Wait for the import progress panel to finish. Each file is committed individually; exact duplicate files are skipped cleanly without duplicating workouts.

### Optional import folder and XML tracks

Open **Activities → Import folder → Choose folder**. Use a dedicated folder of completed workouts. Activities checks the top level each time you open it or return from another app. **Check now** rescans. **Disconnect** stops discovery without deleting workouts. On Android the system picker grants read access to that folder. After a permission change, select it again. Keep the originals and avoid copying unfinished files directly under their final names.

The file picker also accepts a single timed GPX track with one segment and TCX files with one activity and timed track points. GPX does not supply timer time or a measured session distance here. TCX uses complete lap totals when present. Input timestamps must increase at whole-second resolution. File discovery skips invalid inputs, repeats and subfolders. It accepts up to 512 candidate filenames and queues up to 64 new files or 64 MiB per pass. Use the picker to see detailed errors for a skipped file.

## 2. Inspect the workout

Select **View activity** on the imported entry. On the detail screen you can:

- Check recorded distance, elapsed time, timer time, and start time.
- Jump to **Charts** and choose **Show individual charts and distributions** to explore the recorded series. Use the section shortcuts to return to the overview, laps or notes.
- Pan and zoom the route on the local offline map, highlight laps, and follow the chart-linked position marker.
- Read the **Metrics** card to see calculated values alongside their method, version, time coverage, and quality flags.

## 3. Set your heart-rate profile to unlock TRIMP and zones

By default, heart-rate reserve metrics stay unavailable instead of guessing your physiology.

1. Open **Settings** → **Athlete profile**.
2. Under **Add or update an entry**, fill in:
   - **Effective date** (set it on or before your earliest workout date so existing sessions pick it up)
   - **Resting HR (bpm)** and **Max HR (bpm)** (`Max` must exceed `Resting`)
   - **Zone 1 up to** through **Zone 4 up to (bpm)** (strictly increasing, at or below `Max HR`)
   - **Cadence unit** (`Strides/min (Zepp raw)` or `Steps/min`)
3. Select **Save profile entry**.

CorrePlatano automatically rebuilds your daily training load history from the earliest affected activity.

## 4. Review your dashboard

Switch to **Today** to check your running/walking progress, upcoming planned sessions, and CTL/ATL/TSB load trends.

## Next steps

- Connect an OpenCode Go key for AI analysis in [Configure OpenCode Go coach](../how-to/configure-opencode-go-coach.md).
- Understand what each metric and flag means in [Metrics, formulas & eligibility](../reference/metrics-and-zones.md).
