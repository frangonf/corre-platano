# Bring workouts into the journal and resolve duplicates

Start in **Activities**. For a first import, follow [Import and inspect your first workout](../tutorials/first-run-and-import.md). Keep your original exports until you have [verified a backup](export-and-restore.md).

## Import a folder or timed track

1. Put completed exports in a dedicated folder. Finish copying files before putting them under their final names.
2. Open **Import folder · FIT, GPX, TCX → Choose folder** and grant read access. The app scans the top level when you open Activities or return to it. Choose **Check now** to rescan. Re-select the folder if permissions change.
3. Review the import results. Discovery skips invalid files, repeats and subfolders. It considers up to 512 candidate filenames and queues up to 64 new files or 64 MiB per pass. Use the individual picker to see why a file was skipped.
4. Choose **Disconnect** to stop discovery. Your existing workouts and the source files stay in place.

The file picker also accepts a single timed GPX track with one segment or one TCX activity with timed track points. Timestamps must increase at whole-second resolution. GPX supplies neither timer time nor a measured session distance here. TCX uses complete lap totals when present. A course exported without timestamps cannot serve as a timed workout.

## Review Health Connect sessions on Android 14 or later

1. Open **Health Connect · Android 14+ → Review sessions** and allow exercise access. The request covers up to 100 recent exercise records from the last 28 days. It shows supported runs and walks.
2. Compare the source, start time, sport and elapsed time with your journal. Elapsed time includes pauses. If you already have the recording, leave the matching summary unsaved.
3. Choose **Save elapsed time** to create a manual journal entry. Use **Save as separate session** only for a distinct workout on that day. If an entry already exists at that time, check the calendar first.
4. Revoke exercise access in Health Connect when wanted. Previously saved entries remain local and follow your backup and Coach sharing choices.

A watch app must have written the session to Health Connect for this route to work. Use the detailed FIT export for laps and recorded samples.

## Choose the right match

| What you see                                                      | Action                                                                                       | Result                                                                                                         |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The exact same file again                                         | Check the import result                                                                      | The existing workout stays in place.                                                                           |
| Two imported recordings for review                                | Compare start, duration and source. Choose **Same workout** or **Keep both separate**.       | The first choice keeps both files and counts the existing workout once. The second counts distinct activities. |
| A manual entry and a FIT file still outside the library           | Open the manual entry in **Plan** and use **Replace with FIT**. Choose the matching session. | The new recording takes over the manual entry's identity.                                                      |
| A manual or Health Connect entry and a recording already imported | Follow the steps below.                                                                      | The imported recording keeps its identity.                                                                     |
| An imported activity that fulfils a plan                          | Open the recording, check the proposed plan and choose **Link and mark complete**.           | The plan can now show actual versus target. Linking does not remove a separate manual entry.                   |

## Combine an existing recording with a log entry

1. Resolve any pending imported duplicate first. Open **View activity** for the recording. Save any intended edits to effort and notes.
2. Under **Already logged this workout?**, compare the same-day entries for this sport. If two workouts really took place, leave both alone.
3. For the matching entry choose **Same workout · count once**. Check the calendar total, note, rating, shoes and plan link.
4. If you chose incorrectly, use **Undo** immediately. A later journal or calendar change can prevent reversal.

A conflicting note, effort rating, shoe assignment or plan link can block the operation. Refresh and compare both entries before retrying. Keep both if you cannot establish which details belong to the recording. See [how entries count](../explanation/training-evidence.md).

## Review intervals in a structured workout

1. Open a FIT recording and choose **Link and mark complete** for a plan with at least two steps. The review needs one recording for the entire plan, the same sport and a resolved duplicate status.
2. Open **Review intervals**. Compare each target with the lap or sample estimate shown below it. A likely match can still be wrong. Choose **Highlight step** to locate the effort on the charts and, when available, the route.
3. Choose **Edit step** to pick a different interval or **No matching interval**. Use each interval once, in order. If two steps compete for the same interval, clear one first.
4. For a missed or misplaced lap press, open **Adjust interval boundaries**. Choose the recorded interval and action. Set the elapsed second using the slider or number field. Use **Preview change** to check the new measurements. You can undo the last ten adjustments before saving. Splitting keeps the first part assigned. Merging clears the second assignment.
5. Choose **Confirm and save matches**. You can reopen the review to correct it again. Reloading after a conflict discards your unsaved edits.
6. Open **Compare past sessions** to see how many work intervals you matched and compare pace with up to five earlier reviews. Choose **Inspect paired reps** to see which positions contribute. Check active recovery and elapsed gaps separately. Follow a date to inspect the recording.

Reviews stay on the device and work offline. Changing a match leaves the recording and weekly totals alone. See [how interval review works](../reference/training-calendar.md#interval-review).

### Review overlapping exercise records

On Android, refresh Health Connect after importing workouts. The review checks each run or walk against accepted recordings using absolute start and end times, even across midnight or a timezone change. It shows the largest overlap for the same sport and prioritizes an identical start. The calendar displays the recorded time using the saved offset or timezone. Journal duration uses the source timer when present and elapsed time otherwise.

An identical start, a matching manual entry at that minute, or a previously saved source key blocks another save. Other overlaps require an explicit choice to save separately. Leave a duplicate unselected. The source key is a local hash of the provider and record ID. Changes in Health Connect do not automatically update or re-create a saved entry.
