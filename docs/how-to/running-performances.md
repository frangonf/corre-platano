# Inspect recorded running efforts

Open **Plan → Progress → Running · observed best efforts**. The report checks up to the latest 64 active, resolved FIT runs in the 90-day window. Older records, removed entries, pending duplicates, walks and manual entries stay outside the curve. The panel shows how many recorded runs it checked and how many contributed.

For each duration the bar represents speed relative to the fastest point in the displayed curve. The rows list up to two fastest efforts on different dates, with distance, pace and elapsed bounds. Open a date to highlight the source interval. A missing duration means the data did not supply a usable window. Terrain, effort, sensor precision and conditions can all differ.

## Calculation

`recorded-running-windows/v1` uses recorded cumulative distance, a resolved timer consistent with the total within one second, and the distance pipeline’s 2% agreement check against session and available lap totals. Reconstructed GPS or speed distances are excluded. Running edges over 12 m/s invalidate the source for best efforts, even when the totals agree. This conservative filter catches counter jumps and can exclude genuine sprints. The reporting window ends on the current day in the library timezone. The scan requires continuous data through each window, with a maximum of five seconds between adjacent samples. Pauses and gaps break the window. An inferred continuous timer is marked. To bound processing the report skips runs with more than 100,000 samples, 512 timer events or 1,500 laps.

The calculation treats speed as constant between adjacent observations. It tests windows anchored at both sample starts and ends, interpolating the opposite endpoint. This finds the best window under that model even when the start falls between samples. Device agreement with its own totals cannot establish ground-truth accuracy. A fast training segment can be submaximal. The curve describes recorded sessions only.
