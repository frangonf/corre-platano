# First run and FIT import

Use a fresh library and one FIT file in this lesson. You can inspect a recorded workout without enabling Coach or entering a heart-rate profile. The steps use English labels.

## 1. Import your first FIT file

1. On a fresh install, select **Import FIT files** on **Today**. You can also use **Activities** → **Import FIT** at any time.
2. Choose one or more `.fit` files exported from your watch or training app.
   - _On Android, you can also share a `.fit` file directly to CorrePlatano from another app (such as Zepp) via the system share sheet._
3. Wait for the import progress panel to finish. Each file is committed individually. Repeating the same file leaves the workout count unchanged.

## 2. Inspect the workout

Select **View activity** on the imported entry. On the detail screen you can:

- Check recorded distance, elapsed time, timer time, and start time.
- Jump to **Charts** and choose **Show individual charts and distributions** to explore the recorded series. Use the section shortcuts to return to the overview, laps or notes.
- Pan and zoom the route on the local offline map, highlight laps, and follow the chart-linked position marker.
- Read the **Metrics** card to see calculated values alongside their method, version, time coverage, and quality flags.

## 3. Finish the workout review

Open the recording. If it matches a planned session, check the sport, date and title before choosing **Link and mark complete**. Leave it unlinked if you are unsure. Enter a note and choose **Save effort and notes**. Leave effort blank if unknown. A zero is a rating.

## 4. Add an optional heart-rate profile

Skip this step if you do not have your own values. Heart-rate reserve metrics will stay unavailable.

1. Open **Settings** → **Athlete profile**.
2. Under **Add or update an entry**, fill in:
   - **Effective date** (set it on or before your earliest workout date so existing sessions pick it up)
   - **Resting HR (bpm)** and **Max HR (bpm)** (`Max` must exceed `Resting`)
   - **Zone 1 up to** through **Zone 4 up to (bpm)** (strictly increasing, at or below `Max HR`)
   - **Cadence unit** (`Strides/min (Zepp raw)` or `Steps/min`)
3. Select **Save profile entry**.

CorrePlatano automatically rebuilds your daily training load history from the earliest affected activity.

## 5. Review your dashboard

Open **Today**. If the activity is from this week, choose **Review this week** to check its sport and recorded totals. For an older workout, open **Plan → Calendar** and select its date.

## Next steps

- [Plan your first walk](plan-a-week.md) and compare the target with the result.
- [Import other formats, review Health Connect or reconcile a manual entry](../how-to/manage-workouts.md).
- Connect an OpenCode Go key for AI analysis in [Configure OpenCode Go coach](../how-to/configure-opencode-go-coach.md).
- Understand what each metric and flag means in [Metrics, formulas & eligibility](../reference/metrics-and-zones.md).
