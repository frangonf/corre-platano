# Inspect recorded running efforts

Open **Plan → Progress → Running · observed best efforts**. The report checks up to the latest 64 active, resolved FIT runs in the 90-day window. Older records, removed entries, pending duplicates, walks and manual entries stay outside the curve. The panel shows how many recorded runs it checked and how many contributed.

For each duration the bar represents speed relative to the fastest point in the displayed curve. The rows list up to two fastest efforts on different dates, with distance, pace and elapsed bounds. Open a date to highlight the source interval. A missing duration means the data did not supply a usable window. Terrain, effort, sensor precision and conditions can all differ.

## Calculation

`recorded-running-windows/v1` uses recorded cumulative distance, a resolved timer consistent with the total within one second, and the distance pipeline’s 2% agreement check against session and available lap totals. Reconstructed GPS or speed distances are excluded. Running edges over 12 m/s invalidate the source for best efforts, even when the totals agree. This conservative filter catches counter jumps and can exclude genuine sprints. The reporting window ends on the current day in the library timezone. The scan requires continuous data through each window, with a maximum of five seconds between adjacent samples. Pauses and gaps break the window. An inferred continuous timer is marked. To bound processing the report skips runs with more than 100,000 samples, 512 timer events or 1,500 laps.

The calculation treats speed as constant between adjacent observations. It tests windows anchored at both sample starts and ends, interpolating the opposite endpoint. This finds the best window under that model even when the start falls between samples. Device agreement with its own totals cannot establish ground-truth accuracy. A fast training segment can be submaximal. The curve describes recorded sessions only.

## Estimate critical speed from your own tests

Open **Critical speed · experimental** below the observed curve. Only use existing maximal tests recorded as entire uninterrupted FIT runs. A session must have continuous distance coverage from start to finish, timer and elapsed duration within one second, and 2–20 minutes of timer time. A timer inferred from agreeing totals remains labelled. The app cannot detect a warm-up, a downhill course, a sensor bias or whether the effort was maximal.

1. Select 3–8 comparable tests on distinct local dates. Include at least one test in each duration band of 2–4, 5–10 and 12–20 minutes.
2. Optionally select a separate later test, within the fitted duration range, to compare the model against a result excluded from fitting.
3. Enter the course, protocol and conditions, confirm that all selected runs were comparable maximal efforts and request the estimate.

The app checks for overlapping recordings in UTC even if the devices used different local dates. The comparison must start after all fitted recordings finish and have a later local date. The most recent fitted test is selected by its UTC timestamp.

The filters are implementation choices to separate durations and limit reuse of a single session. They do not prescribe a testing protocol. Selection and results clear when you close the section. No Coach tool, training zone or planner update uses this fit.

### Interpret the numbers

`running-distance-time/v1` rechecks the selected source recordings locally. It fits session distance in metres against timer time in seconds by ordinary least squares. The slope is critical speed (CS) in metres per second. The intercept D′ has units of metres. The fit is withheld if either parameter is nonpositive or nonfinite, CS reaches a fitted test’s average speed, or an absolute residual exceeds 5% of that test’s recorded distance. This last threshold is a product guard and offers no guarantee of accuracy.

Residuals are recorded distance minus fitted distance. With three tests there is only one residual degree of freedom. An alternate regression of mean speed on inverse duration gives shorter trials more influence. Each omitted-test refit shows sensitivity to individual observations. These diagnostics require finite, positive parameters and may use as few as two points. They do not give confidence intervals.

The optional later comparison predicts distance at that test’s recorded duration and compares the error to simply maintaining the most recent fitted test’s speed. Both errors are actual minus predicted metres. Picking a test after seeing its outcome can bias the comparison. A single comparison cannot establish performance on future runs. Measurement error, fatigue, changes in fitness and differing conditions can shift both CS and D′. Avoid using these numbers to prescribe training or predict races.

### Evidence and limits

The [systematic review of field methods](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2025.1520914/full) and the [review of running protocols](https://link.springer.com/article/10.1007/s40279-026-02410-x) describe how the choice of efforts and model affects critical speed. The screening rules above are product choices. They still need validation on independent recordings. [Marathon data from recreational runners](https://pubmed.ncbi.nlm.nih.gov/32472926/) illustrate how a close fit can coexist with substantial prediction error. Use the held-out comparison to inspect errors within the tested durations.
