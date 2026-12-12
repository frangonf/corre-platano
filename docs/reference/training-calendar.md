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

## Coach follow-up

The suggested question asks about 28 days. Within the requested range, the goals and schedule tool returns up to 12 recent eligible plans through today with directly accepted Coach changes. It includes the count of accepted changes and current status. Linked workout counts require activity sharing. A copied plan retains its sharing restrictions without inheriting a new decision. See [sharing controls](../explanation/local-first-and-ai-privacy.md).
