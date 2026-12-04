import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../services/api";
import ErrorState from "../components/ErrorState";
import NumberReveal from "../components/NumberReveal";
import { computeDailyReflection, computeWeeklyReflection } from "../services/reflection";
import {
    dayKey,
    computeStreak,
    computeInsightsData,
    activityLevel,
    formatCalendarDate
} from "../services/insightsAnalytics";

export { dayKey, computeStreak };

/* ---------- tiny chart primitives (hand-rolled, theme-matched) ---------- */

// Donut: segments = [{ label, value, color }]. Center shows headline.
function Donut({ segments, centerValue, centerLabel, size = 168 }) {
    const total = segments.reduce((sum, s) => sum + s.value, 0);
    const r = 62;
    const circumference = 2 * Math.PI * r;
    const gap = total > 0 ? 3 : 0; // 3px surface gap between slices
    let offset = 0;

    return (
        <svg
            className="donut"
            viewBox={`0 0 ${size} ${size}`}
            width={size}
            height={size}
            role="img"
        >
            <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke="var(--viz-track)"
                    strokeWidth="16"
                />
                {total > 0 &&
                    segments
                        .filter((s) => s.value > 0)
                        .map((s) => {
                            const len =
                                (s.value / total) * circumference;
                            const dash = Math.max(len - gap, 0.5);
                            const el = (
                                <circle
                                    key={s.label}
                                    cx={size / 2}
                                    cy={size / 2}
                                    r={r}
                                    fill="none"
                                    stroke={s.color}
                                    strokeWidth="16"
                                    strokeLinecap="round"
                                    strokeDasharray={`${dash} ${circumference - dash}`}
                                    strokeDashoffset={-offset}
                                >
                                    <title>
                                        {s.label}: {s.value} (
                                        {Math.round(
                                            (s.value / total) * 100
                                        )}
                                        %)
                                    </title>
                                </circle>
                            );
                            offset += len;
                            return el;
                        })}
            </g>

            <text
                className="donut-value"
                x="50%"
                y="47%"
                textAnchor="middle"
            >
                {centerValue}
            </text>
            <text
                className="donut-label"
                x="50%"
                y="60%"
                textAnchor="middle"
            >
                {centerLabel}
            </text>
        </svg>
    );
}

function Legend({ segments }) {
    return (
        <ul className="legend">
            {segments.map((s) => (
                <li key={s.label}>
                    <span
                        className="legend-dot"
                        style={{ background: s.color }}
                    />
                    <span className="legend-name">{s.label}</span>
                    <strong>{s.value}</strong>
                </li>
            ))}
        </ul>
    );
}

// Horizontal magnitude bars (sequential blue). items = [{ label, value }]
// `scaleMax` fixes the 100% width reference (e.g. 100 for rates).
function BarList({ items, unit = "", scaleMax }) {
    const max = scaleMax ?? Math.max(...items.map((i) => i.value), 1);

    return (
        <div className="bar-list">
            {items.map((item) => (
                <div className="bar-row" key={item.label}>
                    <span className="bar-label">{item.label}</span>
                    <div className="bar-track">
                        <div
                            className="bar-fill"
                            style={{
                                width: `${(item.value / max) * 100}%`
                            }}
                        >
                            <title>
                                {item.label}: {item.value}
                                {unit}
                            </title>
                        </div>
                    </div>
                    <strong className="bar-value">
                        <NumberReveal value={item.value} suffix={unit} />
                    </strong>
                </div>
            ))}
        </div>
    );
}

// Calendar heatmap: trailing `weeks` weeks of daily completed activity counts.
function Heatmap({ counts, weeks = 17 }) {
    const navigate = useNavigate();
    const wrapRef = useRef(null);
    const lastPointerTypeRef = useRef("mouse");
    const [tooltip, setTooltip] = useState(null);
    const [tappedKey, setTappedKey] = useState(null);

    const cells = useMemo(() => {
        const days = weeks * 7;
        const today = new Date();
        const end = new Date(today);
        end.setHours(0, 0, 0, 0);
        end.setDate(end.getDate() + (6 - end.getDay()));

        const list = [];
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(end);
            d.setDate(end.getDate() - i);
            const key = dayKey(d);
            list.push({
                key,
                labelDate: formatCalendarDate(d),
                count: counts[key] || 0
            });
        }
        return list;
    }, [counts, weeks]);

    const tappedCell = useMemo(
        () => (tappedKey ? cells.find((c) => c.key === tappedKey) || null : null),
        [tappedKey, cells]
    );

    const formatMovesText = (cell) =>
        `${cell.labelDate} — ${cell.count} ${cell.count === 1 ? "move" : "moves"}`;

    const showTooltipForCell = (cell, targetEl) => {
        const wrapEl = wrapRef.current;
        if (!wrapEl || !targetEl) return;
        const wrapRect = wrapEl.getBoundingClientRect();
        const cellRect = targetEl.getBoundingClientRect();
        const rawX = cellRect.left - wrapRect.left + cellRect.width / 2;
        const pad = 96;
        const clampedX =
            wrapRect.width > pad * 2
                ? Math.max(pad, Math.min(rawX, wrapRect.width - pad))
                : wrapRect.width / 2;
        const y = cellRect.top - wrapRect.top;
        setTooltip({ cell, x: clampedX, y });
    };

    const handleCellClick = (cell) => {
        if (lastPointerTypeRef.current === "touch") {
            if (tappedKey === cell.key) {
                navigate(`/history?date=${cell.key}`);
                return;
            }
            setTooltip(null);
            setTappedKey(cell.key);
            return;
        }
        navigate(`/history?date=${cell.key}`);
    };

    return (
        <div className="heatmap-wrap" ref={wrapRef}>
            {tooltip && (
                <div
                    className="heatmap-tooltip"
                    role="tooltip"
                    style={{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }}
                >
                    {formatMovesText(tooltip.cell)}
                </div>
            )}

            <div
                className="heatmap"
                role="grid"
                aria-label="Activity calendar"
                onScroll={() => setTooltip(null)}
            >
                {cells.map((cell) => {
                    const lvl = activityLevel(cell.count);
                    const isSelected = tappedCell?.key === cell.key;
                    const label = formatMovesText(cell);
                    return (
                        <button
                            key={cell.key}
                            type="button"
                            className={`heat-cell heat-${lvl}${isSelected ? " is-selected" : ""}`}
                            aria-label={`${label}. View in History`}
                            data-date={cell.key}
                            data-count={cell.count}
                            onPointerDown={(e) => {
                                lastPointerTypeRef.current = e.pointerType || "mouse";
                            }}
                            onMouseEnter={(e) => {
                                if (lastPointerTypeRef.current === "touch") return;
                                showTooltipForCell(cell, e.currentTarget);
                            }}
                            onMouseLeave={() => setTooltip(null)}
                            onFocus={(e) => {
                                if (lastPointerTypeRef.current === "touch") return;
                                showTooltipForCell(cell, e.currentTarget);
                            }}
                            onBlur={() => setTooltip(null)}
                            onClick={() => handleCellClick(cell)}
                        />
                    );
                })}
            </div>

            {tappedCell && (
                <div className="heatmap-tap-bar" role="status">
                    <span className="heatmap-tap-text">
                        {formatMovesText(tappedCell)}
                    </span>
                    <button
                        type="button"
                        className="heatmap-tap-link"
                        onClick={() => navigate(`/history?date=${tappedCell.key}`)}
                    >
                        View day →
                    </button>
                </div>
            )}

            <div className="heat-scale" aria-label="Less activity to more activity">
                <span>Less activity</span>
                <span className="heat-cell heat-0" aria-hidden="true" />
                <span className="heat-cell heat-1" aria-hidden="true" />
                <span className="heat-cell heat-2" aria-hidden="true" />
                <span className="heat-cell heat-3" aria-hidden="true" />
                <span className="heat-cell heat-4" aria-hidden="true" />
                <span>More activity</span>
            </div>
        </div>
    );
}

// Line chart: points = [{ label, value }] where value is 0..100 (rate).
function LineChart({ points }) {
    const w = 620;
    const h = 220;
    const padX = 34;
    const padY = 24;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;

    const n = points.length;
    const x = (i) => (n === 1 ? padX + innerW / 2 : padX + (i / (n - 1)) * innerW);
    const y = (v) => padY + innerH - (v / 100) * innerH;

    const line = points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
    const area = `${padX},${padY + innerH} ${line} ${x(n - 1)},${padY + innerH}`;

    return (
        <svg
            className="linechart"
            viewBox={`0 0 ${w} ${h}`}
            width="100%"
            role="img"
            preserveAspectRatio="xMidYMid meet"
        >
            {/* gridlines at 0/50/100% */}
            {[0, 50, 100].map((g) => (
                <g key={g}>
                    <line
                        className="grid-line"
                        x1={padX}
                        x2={w - padX}
                        y1={y(g)}
                        y2={y(g)}
                    />
                    <text className="grid-tick" x={4} y={y(g) + 4}>
                        {g}
                    </text>
                </g>
            ))}

            {n > 1 && (
                <polygon className="line-area" points={area} />
            )}
            <polyline className="line-path" points={line} />

            {points.map((p, i) => (
                <circle
                    key={p.label}
                    className="line-dot"
                    cx={x(i)}
                    cy={y(p.value)}
                    r="4"
                >
                    <title>
                        {p.label}: {p.value}% completed
                    </title>
                </circle>
            ))}

            {points.map((p, i) => (
                <text
                    key={`lbl-${p.label}`}
                    className="line-xlabel"
                    x={x(i)}
                    y={h - 4}
                    textAnchor="middle"
                >
                    {p.label}
                </text>
            ))}
        </svg>
    );
}

/* ------------------------------ data hook ------------------------------ */

export const INSIGHTS_TABS = [
    { id: "overview", label: "Overview" },
    { id: "reflection", label: "Reflection" },
    { id: "rhythm", label: "Rhythm" },
    { id: "streaks", label: "Streaks" },
    { id: "trends", label: "Trends" }
];

// Fetches actions + tasks once and returns the derived analytics.
// Shared by the desktop page and the mobile swipe pager.
export function useInsightsData() {
    const [actions, setActions] = useState([]);
    const [tasks, setTasks] = useState([]);
    const [activity, setActivity] = useState({ readCount: 0, vocabCount: 0 });
    const [activityHistory, setActivityHistory] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);

    // `silent` skips the loading flip so a background refresh (e.g. re-entering
    // the Insights tab on mobile, where the slide never unmounts) doesn't blank
    // the charts — it just swaps in fresh numbers. useCallback keeps `reload`
    // stable so callers can safely put it in effect deps.
    const load = useCallback(async ({ silent = false } = {}) => {
        if (!silent) setLoading(true);
        setError(false);
        try {
            const [actionsRes, tasksRes, activityRes, historyRes] = await Promise.all([
                apiFetch("/actions"),
                apiFetch("/tasks"),
                apiFetch("/activity"),
                apiFetch("/activity/history")
            ]);
            if (!actionsRes.ok || !tasksRes.ok) {
                throw new Error("Request failed");
            }
            setActions(await actionsRes.json());
            setTasks(await tasksRes.json());
            // Downtime counts and dated history are nice-to-have
            if (activityRes.ok) {
                setActivity(await activityRes.json());
            }
            if (historyRes.ok) {
                setActivityHistory(await historyRes.json());
            }
        } catch (err) {
            console.error("Failed to load insights:", err);
            setError(true);
        } finally {
            if (!silent) setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const d = useMemo(() => {
        const analytics = computeInsightsData({
            actions,
            tasks,
            activity,
            activityHistory
        });
        const dailyReflection = computeDailyReflection(actions, activityHistory);
        const weeklyReflection = computeWeeklyReflection(actions, activityHistory);

        return {
            ...analytics,
            dailyReflection,
            weeklyReflection
        };
    }, [actions, tasks, activity, activityHistory]);

    const isEmpty =
        d.total === 0 &&
        d.permanentLogged === 0 &&
        d.readCount === 0 &&
        d.vocabCount === 0;

    return { loading, error, reload: load, d, isEmpty };
}

/* ---------- per-tab content (pure — no fetch, no tab bar) ---------- */

export function InsightsTabContent({ d, tab }) {
    const outcomeSegments = [
        { label: "Completed", value: d.shiftCompleted, color: "var(--viz-good)" },
        { label: "Skipped", value: d.shiftSkipped, color: "var(--viz-muted)" },
        { label: "In progress", value: d.shiftStarted, color: "var(--viz-blue)" }
    ];
    const feedbackSegments = [
        { label: "Better", value: d.better, color: "var(--viz-good)" },
        { label: "Same", value: d.same, color: "var(--viz-muted)" },
        { label: "Worse", value: d.worse, color: "var(--viz-worse)" }
    ];
    const hasFeedback = d.feedbackTotal > 0;

    if (tab === "overview") {
        return (
            <>
                <div className="stats-grid">
                    <div className="stat-card">
                        <span>Completed actions</span>
                        <strong><NumberReveal value={d.completed} /></strong>
                    </div>
                    <div className="stat-card">
                        <span>SHIFT recommended</span>
                        <strong><NumberReveal value={d.shiftTotal} /></strong>
                    </div>
                    <div className="stat-card">
                        <span>Completed manually</span>
                        <strong><NumberReveal value={d.manualCompleted} /></strong>
                    </div>
                    <div className="stat-card">
                        <span>SHIFT completion rate</span>
                        <strong><NumberReveal value={d.shiftCompletionRate} suffix="%" /></strong>
                    </div>
                </div>

                <div className="stats-grid three">
                    <div className="stat-card">
                        <span>Skipped actions</span>
                        <strong><NumberReveal value={d.shiftSkipped} /></strong>
                    </div>
                    <div className="stat-card">
                        <span>Permanent logged</span>
                        <strong><NumberReveal value={d.permanentLogged} /></strong>
                    </div>
                    <div className="stat-card">
                        <span>Untouched tasks</span>
                        <strong><NumberReveal value={d.untouched} /></strong>
                    </div>
                </div>

                <div className="insights-grid">
                    <section className="insight-card">
                        <p className="eyebrow">SHIFT OUTCOMES</p>
                        <h2>How recommendations land</h2>
                        {d.shiftTotal > 0 ? (
                            <div className="chart-with-legend">
                                <Donut
                                    segments={outcomeSegments}
                                    centerValue={`${d.shiftCompletionRate}%`}
                                    centerLabel="SHIFT rate"
                                />
                                <Legend segments={outcomeSegments} />
                            </div>
                        ) : (
                            <p className="chart-empty">
                                No SHIFT recommendations logged yet — check in on
                                Now to get your next move.
                            </p>
                        )}
                    </section>

                    <section className="insight-card">
                        <p className="eyebrow">STATE SHIFT</p>
                        <h2>Did SHIFT move the needle?</h2>
                        {hasFeedback ? (
                            <div className="chart-with-legend">
                                <Donut
                                    segments={feedbackSegments}
                                    centerValue={`${d.betterRate}%`}
                                    centerLabel="felt better"
                                />
                                <Legend segments={feedbackSegments} />
                            </div>
                        ) : (
                            <p className="chart-empty">
                                No feedback logged yet — finish a SHIFT move
                                and tell us how it felt.
                            </p>
                        )}
                    </section>
                </div>

                {(d.completed > 0 || d.totalCompletedAll > 0) && (
                    <div className="insights-grid">
                        <section className="insight-card">
                            <p className="eyebrow">COMPLETION SOURCE</p>
                            <h2>SHIFT vs manual</h2>
                            {d.completed > 0 ? (
                                <div className="chart-with-legend">
                                    <Donut
                                        segments={d.sourceSplit}
                                        centerValue={d.completed}
                                        centerLabel="completed"
                                    />
                                    <Legend segments={d.sourceSplit} />
                                </div>
                            ) : (
                                <p className="chart-empty">
                                    Complete a task via SHIFT or log one manually
                                    in History.
                                </p>
                            )}
                        </section>

                        <section className="insight-card">
                            <p className="eyebrow">ACTIVITY MIX</p>
                            <h2>Where your moves go</h2>
                            <div className="chart-with-legend">
                                <Donut
                                    segments={d.activitySplit}
                                    centerValue={d.totalCompletedAll}
                                    centerLabel="completed"
                                />
                                <Legend segments={d.activitySplit} />
                            </div>
                        </section>
                    </div>
                )}

                {d.categories.length > 0 && (
                    <div className="insights-grid">
                        <section className="insight-card">
                            <p className="eyebrow">MOST COMPLETED</p>
                            <h2>Top categories</h2>
                            <BarList items={d.categories} />
                        </section>

                        <section className="insight-card">
                            <p className="eyebrow">TIME INVESTED</p>
                            <h2>Time by category</h2>
                            {d.categoryMinutes.length > 0 ? (
                                <BarList items={d.categoryMinutes} unit=" min" />
                            ) : (
                                <p className="chart-empty">
                                    Complete timed sessions or log durations to
                                    see time spent per category.
                                </p>
                            )}
                        </section>
                    </div>
                )}

                {d.totalCompletedAll > 0 && (
                    <section className="insight-card wide">
                        <p className="eyebrow">DURATIONS</p>
                        <h2>Preferred task length</h2>
                        {d.hasDurations ? (
                            <BarList items={d.durationBuckets} />
                        ) : (
                            <p className="chart-empty">
                                Complete tasks with durations to see length patterns.
                            </p>
                        )}
                    </section>
                )}

                <section className="insight-card wide">
                    <p className="eyebrow">✦ DOWNTIME</p>
                    <h2>Between the moves</h2>
                    <p className="chart-sub">
                        Reading and vocab sessions you finished — every
                        time you hit Done in Deep Read or Word Forge.
                    </p>
                    {d.readCount + d.vocabCount > 0 ? (
                        <BarList
                            items={[
                                { label: "Deep Read", value: d.readCount },
                                { label: "Word Forge", value: d.vocabCount }
                            ]}
                            unit="×"
                        />
                    ) : (
                        <p className="chart-empty">
                            No downtime sessions yet — open the tools
                            button and explore Words and Articles.
                        </p>
                    )}
                </section>

                <section className="insight-card wide">
                    <p className="eyebrow">MOMENTUM</p>
                    <h2>Your activity calendar</h2>
                    <p className="chart-sub">
                        Every day you made a move over the last few
                        months.
                    </p>
                    <Heatmap counts={d.dayCounts} />
                </section>

                {d.permanentTasks.length > 0 && (
                    <section className="insight-card wide">
                        <p className="eyebrow">∞ PERMANENT</p>
                        <h2>Your recurring streaks</h2>
                        <p className="chart-sub">
                            Habits that stay in the pool — ranked by how
                            often you've logged them.
                        </p>
                        <BarList items={d.permanentTasks} unit="×" />
                    </section>
                )}
            </>
        );
    }

    if (tab === "reflection") {
        const daily = d.dailyReflection;
        const weekly = d.weeklyReflection;

        return (
            <>
                {/* DAILY REFLECTION */}
                <section className="insight-card wide reflection-card">
                    <div className="reflection-card-head">
                        <div>
                            <p className="eyebrow">✦ TODAY'S REFLECTION</p>
                            <h2>{daily.hasData ? daily.observation : "Today at a glance"}</h2>
                            {daily.secondaryObservation && (
                                <p className="reflection-sub">{daily.secondaryObservation}</p>
                            )}
                        </div>
                    </div>

                    <div className="stats-grid">
                        <div className="stat-card">
                            <span>Completed moves</span>
                            <strong><NumberReveal value={daily.totalCompleted} /></strong>
                        </div>
                        <div className="stat-card">
                            <span>Categories</span>
                            <strong><NumberReveal value={daily.categoryCount} /></strong>
                        </div>
                        <div className="stat-card">
                            <span>Focus time</span>
                            <strong><NumberReveal value={daily.totalMinutes} suffix=" min" /></strong>
                        </div>
                        <div className="stat-card">
                            <span>Downtime sessions</span>
                            <strong><NumberReveal value={daily.readCount + daily.vocabCount} /></strong>
                        </div>
                    </div>

                    {daily.categories.length > 0 && (
                        <div className="reflection-section">
                            <p className="chart-sub">Category breakdown for today</p>
                            <BarList items={daily.categories.map(([label, value]) => ({ label, value }))} />
                        </div>
                    )}
                </section>

                {/* WEEKLY REFLECTION */}
                <section className="insight-card wide reflection-card">
                    <div className="reflection-card-head">
                        <div>
                            <p className="eyebrow">✦ WEEKLY SUMMARY</p>
                            <h2>{weekly.trend}</h2>
                            {weekly.comparison && (
                                <p className="reflection-sub">{weekly.comparison}</p>
                            )}
                        </div>
                    </div>

                    <div className="stats-grid three">
                        <div className="stat-card">
                            <span>Completed this week</span>
                            <strong><NumberReveal value={weekly.totalCompleted} /></strong>
                        </div>
                        <div className="stat-card">
                            <span>Active days</span>
                            <strong><NumberReveal value={weekly.activeDaysCount} suffix=" / 7" /></strong>
                        </div>
                        <div className="stat-card">
                            <span>Total focus time</span>
                            <strong><NumberReveal value={weekly.totalMinutes} suffix=" min" /></strong>
                        </div>
                    </div>

                    {weekly.categories.length > 0 && (
                        <div className="reflection-section">
                            <p className="chart-sub">Where your week was spent</p>
                            <BarList items={weekly.categories.map(([label, value]) => ({ label, value }))} />
                        </div>
                    )}
                </section>
            </>
        );
    }

    if (tab === "rhythm") {
        return (
            <>
                <div className="insights-grid">
                    <section className="insight-card">
                        <p className="eyebrow">BY WEEKDAY</p>
                        <h2>When you show up</h2>
                        <p className="chart-sub">
                            Completed moves, grouped by day of the week.
                        </p>
                        <BarList items={d.weekdayItems} />
                    </section>

                    <section className="insight-card">
                        <p className="eyebrow">TIME OF DAY</p>
                        <h2>Your peak window</h2>
                        <p className="chart-sub">
                            When your completed moves actually happen.
                        </p>
                        <BarList items={d.timeItems} />
                    </section>
                </div>

                <section className="insight-card wide">
                    <p className="eyebrow">MOOD → OUTCOME</p>
                    <h2>Does your headspace decide it?</h2>
                    <p className="chart-sub">
                        Completion rate by the mood you checked in with.
                    </p>
                    {d.moodItems.length > 0 ? (
                        <BarList
                            items={d.moodItems}
                            unit="%"
                            scaleMax={100}
                        />
                    ) : (
                        <p className="chart-empty">
                            Not enough check-ins yet.
                        </p>
                    )}
                </section>
            </>
        );
    }

    if (tab === "streaks") {
        return (
            <>
                <div className="stats-grid two">
                    <div className="stat-card">
                        <span>Current streak</span>
                        <strong>
                            <NumberReveal value={d.overallStreak.current} />
                            <span className="unit">
                                {" "}
                                day
                                {d.overallStreak.current === 1 ? "" : "s"}
                            </span>
                        </strong>
                    </div>
                    <div className="stat-card">
                        <span>Longest streak</span>
                        <strong>
                            <NumberReveal value={d.overallStreak.longest} />
                            <span className="unit">
                                {" "}
                                day
                                {d.overallStreak.longest === 1 ? "" : "s"}
                            </span>
                        </strong>
                    </div>
                </div>

                <section className="insight-card wide">
                    <p className="eyebrow">✦ BY CATEGORY</p>
                    <h2>Keep the chain alive</h2>
                    <p className="chart-sub">
                        Consecutive days you completed a move in each
                        category.
                    </p>
                    {d.categoryStreaks.length > 0 ? (
                        <div className="streak-list">
                            {d.categoryStreaks.map((s) => (
                                <div className="streak-row" key={s.label}>
                                    <span className="streak-cat">
                                        {s.label}
                                    </span>
                                    <span className="streak-current">
                                        <NumberReveal value={s.current} /> day
                                        {s.current === 1 ? "" : "s"}
                                    </span>
                                    <span className="streak-best">
                                        best {s.longest}
                                    </span>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="chart-empty">
                            Complete a move to start a streak.
                        </p>
                    )}
                </section>
            </>
        );
    }

    // trends
    return (
        <section className="insight-card wide">
            <p className="eyebrow">COMPLETION TREND</p>
            <h2>Are you getting sharper?</h2>
            <p className="chart-sub">
                Weekly SHIFT recommendation completion rate over your last 8 active weeks.
            </p>
            {d.trendPoints.length > 1 ? (
                <LineChart points={d.trendPoints} />
            ) : (
                <p className="chart-empty">
                    Need at least two active weeks to plot a trend. Keep
                    moving.
                </p>
            )}
        </section>
    );
}

/* ---------- empty state (shared by desktop + mobile) ---------- */

export function InsightsEmpty() {
    return (
        <div className="empty-state">
            <h2>Nothing to show yet.</h2>
            <p>
                Make a few moves and your patterns start to surface
                here.
            </p>
        </div>
    );
}

/* ------------------------------ desktop page ------------------------------ */

function Insights() {
    const { loading, error, reload, d, isEmpty } = useInsightsData();
    const [tab, setTab] = useState("overview");

    if (loading) {
        return <p className="message">Crunching your patterns...</p>;
    }

    if (error) {
        return <ErrorState onRetry={reload} />;
    }

    return (
        <div className="insights-page">
            <div className="page-heading">
                <div>
                    <p className="eyebrow">✦ THE BIGGER PICTURE</p>
                    <h1>Insights</h1>
                    <p className="page-description">
                        The story your moves tell over time.
                    </p>
                </div>
            </div>

            {isEmpty ? (
                <InsightsEmpty />
            ) : (
                <>
                    <div className="insights-tabs" role="tablist">
                        {INSIGHTS_TABS.map((t) => (
                            <button
                                key={t.id}
                                role="tab"
                                aria-selected={tab === t.id}
                                className={`insights-tab ${tab === t.id ? "active" : ""}`}
                                onClick={() => setTab(t.id)}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>

                    <InsightsTabContent d={d} tab={tab} />
                </>
            )}
        </div>
    );
}

export default Insights;
