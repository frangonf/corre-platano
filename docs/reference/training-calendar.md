# Calendar and journal reference

## Dates and ranges

| Surface                | Window                                                                         | Counting rule                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Month grid             | The displayed month, padded to whole Monday–Sunday rows                        | The legend excludes adjacent months. A same-day linked result has a logged marker. Both records remain in the agenda.                                                               |
| Selected week in Month | Monday through Sunday containing the selected local date                       | Planned totals include planned and completed targets. Skipped and cancelled targets are excluded. Recorded totals use active journal entries on their recording dates.              |
| Today weekly review    | Monday through today                                                           | Running and walking are separate. Comparison uses the same elapsed weekdays last week. Cancelled plans are excluded. Explicit skips stay visible.                                   |
| Adjustment review      | Previous seven days, plus today through seven days ahead for day-off conflicts | Key dates and same-day sport matches are excluded. A proposed move must be later than the original, in the next seven days, with clear adjacent days around workouts and key dates. |
| Training phase         | First through last date, inclusive                                             | Week 1 begins on the first day of the phase. Each seven days starts a new week. A final partial week counts.                                                                        |
| Event countdown        | Today to the earliest valid key date on or after today                         | Uses local calendar days. A label may follow the initial `YYYY-MM-DD` token after whitespace.                                                                                       |

Calendar dates use the library's local day. The grid remembers the selected date and last month or week view. Arrow keys move one day or one week, Home and End go to the ends of the week, Page Up and Page Down move by month, and Shift with Page Up or Page Down moves by year.

Each phase needs a nonblank name of up to 80 characters and a valid range. Up to 50 non-overlapping phases are stored with planning context. The same-day overlap warning checks unlinked planned sessions with known start times. Identical starts count. A start exactly at another session's end is allowed. An unknown duration cannot establish an end time.

## Plan outcomes in the weekly review

| Evidence                                                  | Display or next action                                                 |
| --------------------------------------------------------- | ---------------------------------------------------------------------- |
| At least one linked activity                              | Linked workout count and comparable targets.                           |
| Explicitly skipped                                        | Marked as skipped.                                                     |
| Marked complete with no link                              | Completion is recorded, with no measured result attached.              |
| Unlinked journal entry on the same day for the same sport | Review a possible match.                                               |
| All such activities linked to other plans                 | Check the existing assignment.                                         |
| No matching record, due today                             | Planned for today, or a protected-day reminder.                        |
| No matching record, earlier date                          | Review options when eligible. An absent recording does not set a skip. |

One plan can have multiple actuals. Each activity can belong to at most one plan. Comparisons use whole activities. Missing distance leaves the distance total unknown even if time is complete, and vice versa. A blank effort rating differs from a reported zero. See [metric eligibility](metrics-and-zones.md) and [training evidence](../explanation/training-evidence.md).

## Interval review

The app keeps the steps and intensity targets from the first link between a plan and an activity. Editing the plan later leaves that copy intact. For older links, the earliest available copy is the plan at the schema 14 upgrade or when an older link was restored. The app flags those copies because the original may have differed.

New single-session FIT imports can identify watch steps from the lap's workout reference and the corresponding step definitions. The app checks sport, repeat order, step roles when supplied, and prescribed duration or distance against the linked plan. Each occurrence needs its own usable lap. **Watch step** identifies a boundary reported by the watch. It says nothing about whether you met the target. Incomplete or conflicting references fall back to estimates. Older imports keep their original evidence and saved reviews.

The first version of the matching method (`ordered-intervals/v1`) uses these rules.

- Expand repeats in order. Prefer usable watch laps when there is a manual split. Otherwise look for sustained speed changes across three five-second windows on each side. Each change needs at least 0.4 m/s and 20% contrast. Replacing automatic laps requires at least two changes. Pauses and gaps over five seconds break a sample sequence.
- Match on timer duration or distance, in order. A suggested pair must be within 35% of the target. A likely match is within about 10% and has a clear lead over competing alignments. Intensity targets, pace and heart rate never decide which observation fits a step.
- An unmatched step may reflect missing data. Hills and changes in terrain can look like intervals. Short or gradual transitions can disappear. You can correct an assignment or clear it. You can also adjust the boundaries of intervals with sufficient recording coverage.
- Highlighted positions use elapsed time from the start. Paces use active time. Saved assignments belong to the selected recording and method version. Changing sources or linking multiple recordings to the plan can hide a review.

Boundary adjustments use whole elapsed seconds. Split one interval, move a shared boundary or merge adjacent intervals. The preview keeps the same outside edges and all gaps. Changed spans require continuous active time and distance samples no more than five seconds apart. A pace estimate uses change in cumulative distance, or the mean of two speeds when distance is unavailable. Within each sample pair the model assumes constant speed. Missing heart rate leaves the adjusted interval average unavailable. The original laps and journal totals stay intact.

After confirmation, the difference uses recorded duration or distance minus the prescribed value. For explicit pace or heart rate targets, the review shows time in range, observed time and active time separately. Heart rate uses linear interpolation between valid adjacent samples. Missing periods contribute to neither in-range nor observed time. A lap average cannot establish time in range. Zone boundaries were not captured with the plan, so a zone-only target has no time-in-range estimate. Short intervals can end before heart rate reflects the effort.

History uses earlier saved reviews with the same sport and expanded sequence of step roles, targets and intensity bounds. Names, dates and notes can differ. The mean work pace is total work timer time divided by total work distance, in minutes per kilometre. It requires time and distance for every work step. First and last refer to the prescribed work steps, even if a match is missing. Terrain and conditions may differ between sessions.

### Comparing work intervals

A pair needs positive active time and distance for the same work position in both recordings. A missing second repetition leaves the third paired with the third. The paired pace divides total active time by total distance for just those positions. Activity effort is the athlete’s whole-session rating. HR counts tell you how many paired intervals have a reported or calculated mean, without claiming complete sensor coverage.

Active recovery compares assigned recovery intervals between consecutive paired work steps. All intervening intervals must be assigned in order with known timer time. The separate elapsed gap includes pauses and any unassigned time between those efforts. Neither measure bridges a missing work repetition. A positive duration difference means more time in this session. A negative pace difference means fewer seconds per kilometre.

For example, five of six 800 m efforts might average 4:18/km against 4:23/km for the same five earlier efforts. With 30 seconds longer active recoveries and two missing HR values, you can compare the splits. The evidence cannot establish a fitness change.

The app reports the median and range of complete work paces when available for at least three of the five earlier exact matches. These describe recorded results. Different weather, terrain, sensors or recovery can affect them. **Same work, different session** shows up to three additional matches from the 30 most recent earlier linked reviews of this sport with a different plan structure. Work steps must have identical duration or distance and intensity targets, in order. Other steps can differ. These sessions never enter the median.

## Coach follow-up

The suggested question asks about 28 days. Within the requested range, the goals and schedule tool returns up to 12 recent eligible plans through today with directly accepted Coach changes. It includes the count of accepted changes and current status. Linked workout counts require activity sharing. A copied plan retains its sharing restrictions without inheriting a new decision. See [sharing controls](../explanation/local-first-and-ai-privacy.md).
