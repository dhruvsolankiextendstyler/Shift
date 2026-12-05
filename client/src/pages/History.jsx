import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiFetch, registerCacheClearHandler } from "../services/api";
import { reflectCompletionOnTask } from "../services/resolve";
import {
    activityLevel,
    dayKey,
    formatCalendarDate,
    parseLocalDayKey,
    shiftDayKey
} from "../services/insightsAnalytics";
import ErrorState from "../components/ErrorState";
import Modal from "../components/Modal";
import Select from "../components/Select";
import { useIsMobile } from "../hooks/useIsMobile";
import Footer from "../components/Footer";
import { computeDailyReflection } from "../services/reflection";
import { toUnifiedActivities } from "../services/unifiedActivity";
import { clearTasksCache } from "./Tasks";
import {
    NEW_TASK_OPTION_VALUE,
    extractTaskCategories,
    getTasksForCategory,
    validateManualTaskForm,
    buildManualActionPayload
} from "../services/manualTaskForm";

// History is a calendar of everything the user has done — task actions (from
// /actions) merged with downtime sessions (from /activity/history), the SAME
// records Insights reads — grouped by LOCAL day so an 11pm session lands on the
// right date. dayKey (local YYYY-MM-DD) is shared with Insights/FocusLock.

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const KIND_META = {
    task: { label: "Task", mark: "✓" },
    read: { label: "Deep Read", mark: "✦" },
    vocab: { label: "Word Forge", mark: "✦" },
    word: { label: "Word Forge", mark: "✦" },
    article: { label: "Deep Read", mark: "✦" }
};

// Time pieces for an entry's meta line. For manual tasks, show the entered
// duration simply (e.g. "20 min"). For SHIFT tasks, actual focused time is the
// headline; the estimate is shown only as planning context, never as time spent.
function timeMetaBits(e) {
    if (e.kind !== "task") {
        return e.minutes != null ? [`${e.minutes} min`] : [];
    }
    if (e.source === "manual") {
        return e.minutes != null ? [`${e.minutes} min`] : [];
    }
    if (e.minutes != null) {
        const bits = [`${e.minutes} min focused`];
        if (e.estimatedMinutes != null && e.estimatedMinutes !== e.minutes) {
            bits.push(`est ${e.estimatedMinutes} min`);
        }
        return bits;
    }
    return e.estimatedMinutes != null ? [`est ${e.estimatedMinutes} min`] : [];
}

function getActionNote(entry) {
    if (!entry) return "";
    const raw =
        typeof entry.action?.note === "string"
            ? entry.action.note
            : entry.note;
    return typeof raw === "string" ? raw.trim() : "";
}

function formatSessionState(session) {
    if (!session) return "";
    return [
        session.mood,
        session.energy,
        session.availableTime
            ? session.isPlus
                ? "1 hr+"
                : `${session.availableTime} min`
            : null
    ]
        .filter(Boolean)
        .join(" • ");
}

let cachedHistoryEntries = null;
let cachedHistoryTasks = null;

export function clearHistoryCache() {
    cachedHistoryEntries = null;
    cachedHistoryTasks = null;
}
registerCacheClearHandler(clearHistoryCache);

// One fetch of the merged history + user tasks; distinguishes loading / error /
// data so the UI renders each state separately (an error is never masked as "empty").
function useActivityHistory() {
    const hasCache = cachedHistoryEntries !== null && cachedHistoryTasks !== null;
    const [entries, setEntries] = useState(() => cachedHistoryEntries || []);
    const [tasks, setTasks] = useState(() => cachedHistoryTasks || []);
    const [loading, setLoading] = useState(!hasCache);
    const [error, setError] = useState(false);

    const load = useCallback(async ({ silent = false } = {}) => {
        if (!silent && cachedHistoryEntries === null) setLoading(true);
        setError(false);
        try {
            const [actionsRes, activityRes, tasksRes] = await Promise.all([
                apiFetch("/actions"),
                apiFetch("/activity/history"),
                apiFetch("/tasks")
            ]);
            if (!actionsRes.ok || !activityRes.ok) {
                throw new Error("Request failed");
            }
            const [actions, activities, tasksList] = await Promise.all([
                actionsRes.json(),
                activityRes.json(),
                tasksRes.ok ? tasksRes.json() : Promise.resolve(cachedHistoryTasks || [])
            ]);
            const unified = toUnifiedActivities(actions, activities);
            const normalizedTasks = Array.isArray(tasksList) ? tasksList : [];
            cachedHistoryEntries = unified;
            cachedHistoryTasks = normalizedTasks;
            setEntries(unified);
            setTasks(normalizedTasks);
        } catch (err) {
            console.error("Failed to load history:", err);
            if (cachedHistoryEntries === null) setError(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load({ silent: cachedHistoryEntries !== null });
    }, [load]);

    return { entries, tasks, loading, error, reload: load };
}

// Monday-first grid of Date objects covering `month`. new Date(y, m, n)
// normalises out-of-range days, so trailing/leading days, month lengths and
// leap years all fall out for free — nothing is hardcoded.
function buildMonthCells(year, month) {
    const leading = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const total = Math.ceil((leading + daysInMonth) / 7) * 7;
    return Array.from(
        { length: total },
        (_, i) => new Date(year, month, 1 - leading + i)
    );
}

function History({ active = true }) {
    const isMobile = useIsMobile();
    const [searchParams, setSearchParams] = useSearchParams();
    const { entries, tasks, loading, error, reload } = useActivityHistory();
    const [busyId, setBusyId] = useState(null);
    const [activeTaskEntry, setActiveTaskEntry] = useState(null);

    const today = useMemo(() => new Date(), []);
    const todayKey = dayKey(today);

    const rawDateParam = searchParams.get("date");
    const filteredDateKey = useMemo(() => {
        const parsed = parseLocalDayKey(rawDateParam);
        return parsed ? dayKey(parsed) : null;
    }, [rawDateParam]);
    const isDateFiltered = Boolean(filteredDateKey);
    const filteredDateLabel = filteredDateKey
        ? formatCalendarDate(filteredDateKey)
        : "";

    const [view, setView] = useState(() => {
        const initialDate = parseLocalDayKey(rawDateParam) || today;
        return {
            year: initialDate.getFullYear(),
            month: initialDate.getMonth()
        };
    });
    const [selectedKey, setSelectedKey] = useState(
        () => filteredDateKey || todayKey
    );
    const [dir, setDir] = useState(0);

    // ── Add Completed Task modal state ───────────────────────────────────────
    const [addingTask, setAddingTask] = useState(false);
    const [addCategory, setAddCategory] = useState("");
    const [selectedTaskChoice, setSelectedTaskChoice] = useState("");
    const [newTaskTitle, setNewTaskTitle] = useState("");
    const [addDuration, setAddDuration] = useState("");
    const [addDate, setAddDate] = useState(todayKey);
    const [addNote, setAddNote] = useState("");
    const [addSaving, setAddSaving] = useState(false);
    const [addError, setAddError] = useState("");

    const existingCategories = useMemo(
        () => extractTaskCategories(tasks),
        [tasks]
    );

    const categoryOptions = useMemo(
        () => existingCategories.map((c) => ({ value: c, label: c })),
        [existingCategories]
    );

    const tasksInCategory = useMemo(
        () => getTasksForCategory(tasks, addCategory),
        [tasks, addCategory]
    );

    const taskOptions = useMemo(
        () => [
            ...tasksInCategory.map((t) => ({ value: t._id, label: t.title })),
            { value: NEW_TASK_OPTION_VALUE, label: "+ Add New Task" }
        ],
        [tasksInCategory]
    );

    const formValidation = useMemo(
        () =>
            validateManualTaskForm({
                category: addCategory,
                selectedTaskChoice,
                newTaskTitle,
                durationMinutes: addDuration,
                completedDate: addDate
            }),
        [addCategory, selectedTaskChoice, newTaskTitle, addDuration, addDate]
    );

    const openAddTask = () => {
        // Pre-select the active date (clamped to today) and refresh tasks
        // in the background so newly added Tasks appear immediately.
        const activeDate = filteredDateKey || selectedKey;
        setAddDate(activeDate > todayKey ? todayKey : activeDate);
        setAddCategory("");
        setSelectedTaskChoice("");
        setNewTaskTitle("");
        setAddDuration("");
        setAddNote("");
        setAddError("");
        setAddingTask(true);
        reload({ silent: true });
    };

    const handleCategoryChange = (nextCategory) => {
        setAddCategory(nextCategory);
        setSelectedTaskChoice("");
        setNewTaskTitle("");
        setAddDuration("");
        setAddNote("");
        setAddError("");
    };

    const handleTaskChoiceChange = (choice) => {
        setSelectedTaskChoice(choice);
        setAddError("");
        if (choice === NEW_TASK_OPTION_VALUE) {
            setNewTaskTitle("");
            setAddDuration("");
        } else {
            setNewTaskTitle("");
            const picked = tasksInCategory.find((t) => t._id === choice);
            setAddDuration(
                picked &&
                    Number.isFinite(picked.estimatedTime) &&
                    picked.estimatedTime > 0
                    ? String(picked.estimatedTime)
                    : ""
            );
        }
    };

    const saveManualTask = async () => {
        if (!formValidation.isValid) {
            setAddError(formValidation.error);
            return;
        }

        setAddSaving(true);
        setAddError("");

        try {
            const payload = buildManualActionPayload({
                category: addCategory,
                selectedTaskChoice,
                tasksInCategory,
                newTaskTitle,
                durationMinutes: addDuration,
                note: addNote,
                completedDate: addDate
            });

            const res = await apiFetch("/actions/manual", {
                method: "POST",
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                throw new Error(
                    data.error || "Failed to save — please try again."
                );
            }

            setAddingTask(false);
            clearTasksCache();
            if (addDate) {
                if (isDateFiltered) {
                    if (addDate !== filteredDateKey) {
                        setSearchParams({ date: addDate });
                    }
                } else {
                    setSelectedKey(addDate);
                    const parsedDate = parseLocalDayKey(addDate);
                    if (parsedDate) {
                        setView({
                            year: parsedDate.getFullYear(),
                            month: parsedDate.getMonth()
                        });
                    }
                }
            }
            await reload();
        } catch (err) {
            setAddError(err.message);
        } finally {
            setAddSaving(false);
        }
    };
    // ────────────────────────────────────────────────────────────────────────

    // Re-pull when the History tab is re-entered on mobile (the slide never
    // unmounts), so a just-finished activity shows without a manual reload.
    const wasActive = useRef(active);
    useEffect(() => {
        if (active && !wasActive.current) {
            reload({ silent: cachedHistoryEntries !== null });
        }
        wasActive.current = active;
    }, [active, reload]);

    // Group by local day; a day's intensity = completed activities that day.
    const { byDay, completedByDay } = useMemo(() => {
        const grouped = {};
        const completed = {};
        for (const e of entries) {
            const k = dayKey(e.date);
            (grouped[k] ||= []).push(e);
            if (e.status === "completed") {
                completed[k] = (completed[k] || 0) + 1;
            }
        }
        return { byDay: grouped, completedByDay: completed };
    }, [entries]);

    const cells = useMemo(
        () => buildMonthCells(view.year, view.month),
        [view]
    );
    const monthLabel = new Date(view.year, view.month, 1).toLocaleDateString(
        undefined,
        { month: "long", year: "numeric" }
    );

    const changeMonth = (delta) => {
        setDir(delta);
        setView((v) => {
            const d = new Date(v.year, v.month + delta, 1);
            return { year: d.getFullYear(), month: d.getMonth() };
        });
    };

    const goToday = () => {
        const shown = view.year * 12 + view.month;
        const cur = today.getFullYear() * 12 + today.getMonth();
        setDir(shown > cur ? -1 : shown < cur ? 1 : 0);
        setView({ year: today.getFullYear(), month: today.getMonth() });
        setSelectedKey(todayKey);
    };

    // Selecting a trailing/leading day also slides to that day's month.
    const selectCell = (d) => {
        setSelectedKey(dayKey(d));
        if (d.getMonth() !== view.month || d.getFullYear() !== view.year) {
            setDir(d > new Date(view.year, view.month, 1) ? 1 : -1);
            setView({ year: d.getFullYear(), month: d.getMonth() });
        }
    };

    const resolveAction = async (entry, status) => {
        setBusyId(entry.id);
        try {
            const res = await apiFetch(`/actions/${entry.id}`, {
                method: "PUT",
                body: JSON.stringify(
                    status === "completed"
                        ? { status, completedAt: new Date() }
                        : { status }
                )
            });
            if (!res.ok) throw new Error();
            if (status === "completed" && entry.action?.taskId) {
                await reflectCompletionOnTask(entry.action.taskId);
                clearTasksCache();
            }
            await reload();
        } finally {
            setBusyId(null);
        }
    };

    const clearDateFilter = () => {
        setSelectedKey(todayKey);
        setView({ year: today.getFullYear(), month: today.getMonth() });
        setSearchParams({});
    };

    const navigateFilteredDate = (nextKey) => {
        if (!nextKey) return;
        setSearchParams({ date: nextKey });
    };

    const activeKey = filteredDateKey || selectedKey;

    const selectedEntries = useMemo(
        () => byDay[activeKey] || [],
        [byDay, activeKey]
    );
    const activeDateObj = useMemo(
        () => parseLocalDayKey(activeKey) || today,
        [activeKey, today]
    );
    const selectedLabel = activeDateObj.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        ...(isDateFiltered ? { year: "numeric" } : {})
    });

    const dailyReflection = useMemo(() => {
        const actions = selectedEntries
            .filter((e) => e.kind === "task" && e.action)
            .map((e) => e.action);
        const activities = selectedEntries
            .filter((e) => e.kind !== "task")
            .map((e) => ({
                type: e.kind,
                title: e.title,
                completedAt: e.date
            }));
        return computeDailyReflection(
            actions,
            activities,
            new Date(
                activeDateObj.getFullYear(),
                activeDateObj.getMonth(),
                activeDateObj.getDate(),
                12,
                0,
                0
            )
        );
    }, [selectedEntries, activeDateObj]);

    const heading = (
        <div className="page-heading">
            <div>
                <p className="eyebrow">
                    {isDateFiltered ? "↺ FILTERED BY DATE" : "↺ THE TRAIL YOU'VE LEFT"}
                </p>
                <h1>
                    {isDateFiltered
                        ? `History — ${filteredDateLabel}`
                        : "History"}
                </h1>
                <p className="page-description">
                    {isDateFiltered
                        ? `Activities recorded on ${filteredDateLabel}.`
                        : "Every move you've made, mapped across your days."}
                </p>
            </div>
            <button
                className="secondary-button history-add-btn"
                onClick={openAddTask}
                id="history-add-task-btn"
            >
                + Add Completed Task
            </button>
        </div>
    );

    const filterBar = isDateFiltered && (
        <div className="history-filter-bar" role="region" aria-label="Date filter controls">
            <button
                type="button"
                className="secondary-button history-reset-btn"
                onClick={clearDateFilter}
                id="history-clear-filter-btn"
            >
                ← View all history
            </button>
            <div className="history-date-nav">
                <button
                    type="button"
                    className="cal-arrow"
                    aria-label="Previous day"
                    onClick={() =>
                        navigateFilteredDate(shiftDayKey(filteredDateKey, -1))
                    }
                >
                    ←
                </button>
                <span className="history-date-pill">{filteredDateLabel}</span>
                <button
                    type="button"
                    className="cal-arrow"
                    aria-label="Next day"
                    onClick={() =>
                        navigateFilteredDate(shiftDayKey(filteredDateKey, 1))
                    }
                >
                    →
                </button>
            </div>
        </div>
    );

    const dayDetailSection = (
        <section className="cal-detail" key={activeKey}>
            <p className="eyebrow">{selectedLabel}</p>
            <h2 className="cal-detail-count">
                {selectedEntries.length > 0
                    ? `${selectedEntries.length} ${
                          selectedEntries.length === 1
                              ? "activity"
                              : "activities"
                      }`
                    : "Nothing logged"}
            </h2>

            {dailyReflection.hasData && (
                <div className="cal-reflection-banner">
                    <p className="cal-reflection-obs">
                        {dailyReflection.observation}
                    </p>
                    {dailyReflection.secondaryObservation && (
                        <p className="cal-reflection-sub">
                            {dailyReflection.secondaryObservation}
                        </p>
                    )}
                </div>
            )}

            {selectedEntries.length === 0 ? (
                <div className="history-day-empty">
                    <p className="cal-empty">
                        {isDateFiltered
                            ? `No activities recorded on ${filteredDateLabel}.`
                            : "No activities on this day."}
                    </p>
                    {isDateFiltered && (
                        <button
                            type="button"
                            className="secondary-button"
                            onClick={clearDateFilter}
                        >
                            View all history
                        </button>
                    )}
                </div>
            ) : (
                <ul className="cal-list">
                    {selectedEntries.map((e, i) => {
                        const isTask = e.kind === "task";
                        const isManual = isTask && e.source === "manual";
                        const isShift = isTask && e.source !== "manual";
                        const sessionLabel = isShift
                            ? formatSessionState(e.session)
                            : "";

                        const hasInlineButtons = isTask && e.status === "started";

                        return (
                            <li
                                key={e.id}
                                className={`cal-item kind-${e.kind}${
                                    isManual
                                        ? " source-manual"
                                        : isShift
                                        ? " source-shift"
                                        : ""
                                }${isTask ? " is-clickable" : ""}`}
                                style={{ "--i": i }}
                                role={isTask && !hasInlineButtons ? "button" : undefined}
                                tabIndex={isTask && !hasInlineButtons ? 0 : undefined}
                                aria-haspopup={isTask && !hasInlineButtons ? "dialog" : undefined}
                                aria-label={
                                    isTask && !hasInlineButtons
                                        ? `View details for ${e.title}`
                                        : undefined
                                }
                                onClick={
                                    isTask
                                        ? () => setActiveTaskEntry(e)
                                        : undefined
                                }
                                onKeyDown={
                                    isTask && !hasInlineButtons
                                        ? (ev) => {
                                              if (
                                                  ev.key === "Enter" ||
                                                  ev.key === " "
                                              ) {
                                                  ev.preventDefault();
                                                  setActiveTaskEntry(e);
                                              }
                                          }
                                        : undefined
                                }
                            >
                                <span className="cal-item-mark">
                                    {KIND_META[e.kind].mark}
                                </span>
                                <div className="cal-item-body">
                                    <div className="cal-item-top">
                                        <span className="cal-item-kind">
                                            {KIND_META[e.kind].label}
                                        </span>
                                        {isManual && (
                                            <span className="cal-item-manual-badge">
                                                Completed manually
                                            </span>
                                        )}
                                        {isShift &&
                                            e.status &&
                                            e.status !== "completed" && (
                                                <span
                                                    className={`status-badge ${e.status}`}
                                                >
                                                    {e.status === "started"
                                                        ? "in progress"
                                                        : e.status}
                                                </span>
                                            )}
                                    </div>
                                    <p className="cal-item-title">{e.title}</p>
                                    <p className="cal-item-meta">
                                        {[
                                            e.category,
                                            ...timeMetaBits(e),
                                            e.date.toLocaleTimeString(
                                                undefined,
                                                {
                                                    hour: "numeric",
                                                    minute: "2-digit"
                                                }
                                            )
                                        ]
                                            .filter(Boolean)
                                            .join(" · ")}
                                    </p>
                                    {isShift && (
                                        <div className="cal-item-shift-details">
                                            {sessionLabel && (
                                                <span className="cal-shift-chip">
                                                    State: {sessionLabel}
                                                </span>
                                            )}
                                            {e.status && (
                                                <span
                                                    className={`cal-shift-chip status-${e.status}`}
                                                >
                                                    Status:{" "}
                                                    {e.status === "started"
                                                        ? "in progress"
                                                        : e.status}
                                                </span>
                                            )}
                                            {e.feedback && (
                                                <span
                                                    className={`cal-shift-chip fb-${e.feedback}`}
                                                >
                                                    Feedback: {e.feedback}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                    {isTask && e.status === "started" && (
                                        <div className="cal-item-actions">
                                            <button
                                                type="button"
                                                className="small-button"
                                                disabled={busyId === e.id}
                                                onClick={(ev) => {
                                                    ev.stopPropagation();
                                                    resolveAction(
                                                        e,
                                                        "completed"
                                                    );
                                                }}
                                            >
                                                Mark done ✓
                                            </button>
                                            <button
                                                type="button"
                                                className="small-button"
                                                disabled={busyId === e.id}
                                                onClick={(ev) => {
                                                    ev.stopPropagation();
                                                    resolveAction(e, "skipped");
                                                }}
                                            >
                                                Skip
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );

    if (loading) {
        return <p className="message">Pulling up your moves...</p>;
    }

    return (
        <div className="history-page">
            {heading}

            {error ? (
                <ErrorState onRetry={reload} />
            ) : isDateFiltered ? (
                <>
                    {filterBar}
                    {dayDetailSection}
                </>
            ) : entries.length === 0 ? (
                <div className="empty-state">
                    <h2>Your story starts with one move.</h2>
                    <p>
                        Finish a task, a Deep Read, or a Word Forge word and it
                        lights up here — day by day. Or add one you already
                        completed with the button above.
                    </p>
                </div>
            ) : (
                <div className="cal-layout">
                    <section className="cal-card">
                        <header className="cal-head">
                            <div className="cal-title">
                                <h2>{monthLabel}</h2>
                                <button className="cal-today" onClick={goToday}>
                                    Today
                                </button>
                            </div>
                            <div className="cal-nav">
                                <button
                                    className="cal-arrow"
                                    aria-label="Previous month"
                                    onClick={() => changeMonth(-1)}
                                >
                                    ←
                                </button>
                                <button
                                    className="cal-arrow"
                                    aria-label="Next month"
                                    onClick={() => changeMonth(1)}
                                >
                                    →
                                </button>
                            </div>
                        </header>

                        <div className="cal-weekdays" aria-hidden="true">
                            {WEEKDAYS.map((w) => (
                                <span key={w}>{w}</span>
                            ))}
                        </div>

                        <div
                            className="cal-grid"
                            key={`${view.year}-${view.month}`}
                            data-dir={dir}
                        >
                            {cells.map((d) => {
                                const k = dayKey(d);
                                const count = completedByDay[k] || 0;
                                const inMonth = d.getMonth() === view.month;
                                const isToday = k === todayKey;
                                const isSel = k === selectedKey;
                                return (
                                    <button
                                        key={k}
                                        type="button"
                                        className={
                                            "cal-day" +
                                            (inMonth ? "" : " out") +
                                            (isToday ? " today" : "") +
                                            (isSel ? " sel" : "")
                                        }
                                        aria-pressed={isSel}
                                        aria-label={`${k}, ${count} completed`}
                                        onClick={() => selectCell(d)}
                                    >
                                        <span className="cal-num">
                                            {d.getDate()}
                                        </span>
                                        {count > 0 && (
                                            <span
                                                className={`cal-dots lvl-${activityLevel(count)}`}
                                                aria-hidden="true"
                                            >
                                                {Array.from({
                                                    length: Math.min(count, 3)
                                                }).map((_, i) => (
                                                    <i key={i} />
                                                ))}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </section>

                    {dayDetailSection}
                </div>
            )}

            {/* Add Completed Task modal */}
            <AddTaskModal
                open={addingTask}
                onClose={() => setAddingTask(false)}
                addCategory={addCategory}
                onCategoryChange={handleCategoryChange}
                categoryOptions={categoryOptions}
                selectedTaskChoice={selectedTaskChoice}
                onTaskChoiceChange={handleTaskChoiceChange}
                taskOptions={taskOptions}
                newTaskTitle={newTaskTitle}
                setNewTaskTitle={setNewTaskTitle}
                addDuration={addDuration}
                setAddDuration={setAddDuration}
                addDate={addDate}
                setAddDate={setAddDate}
                addNote={addNote}
                setAddNote={setAddNote}
                maxDate={todayKey}
                addSaving={addSaving}
                addError={addError || formValidation.durationError}
                onClearError={() => {
                    if (addError) setAddError("");
                }}
                onSave={saveManualTask}
            />

            {/* Task Note detail modal */}
            <Modal
                open={Boolean(activeTaskEntry)}
                onClose={() => setActiveTaskEntry(null)}
                labelledBy="history-note-modal-title"
                variant="dialog"
            >
                {activeTaskEntry && (() => {
                    const taskNote = getActionNote(activeTaskEntry);
                    return (
                        <div className="history-note-modal">
                            <div className="history-note-modal-head">
                                <h2
                                    id="history-note-modal-title"
                                    className="history-note-modal-title"
                                >
                                    {activeTaskEntry.title}
                                </h2>
                                <button
                                    type="button"
                                    className="text-button history-note-close"
                                    onClick={() => setActiveTaskEntry(null)}
                                    aria-label="Close"
                                >
                                    ✕
                                </button>
                            </div>

                            {taskNote && (
                                <div className="history-note-modal-body">
                                    <span className="history-note-modal-label">
                                        Note
                                    </span>
                                    <p className="history-note-modal-text">
                                        {taskNote}
                                    </p>
                                </div>
                            )}
                        </div>
                    );
                })()}
            </Modal>

            {isMobile && <Footer isMobile />}
        </div>
    );
}

// ── Progressive Category → Task → Submit modal for logging completed tasks ──
function AddTaskModal({
    open,
    onClose,
    addCategory,
    onCategoryChange,
    categoryOptions,
    selectedTaskChoice,
    onTaskChoiceChange,
    taskOptions,
    newTaskTitle,
    setNewTaskTitle,
    addDuration,
    setAddDuration,
    addDate,
    setAddDate,
    addNote,
    setAddNote,
    maxDate,
    addSaving,
    addError,
    onClearError,
    onSave
}) {
    const hasCategory = Boolean(addCategory);
    const isNewTask = selectedTaskChoice === NEW_TASK_OPTION_VALUE;

    return (
        <Modal
            open={open}
            onClose={onClose}
            labelledBy="add-task-title"
            variant="dialog"
        >
            <div className="add-task-modal">
                <div className="form-heading">
                    <h2 id="add-task-title" className="modal-title">
                        Add Completed Task
                    </h2>
                    <button
                        type="button"
                        className="text-button"
                        onClick={onClose}
                        aria-label="Close"
                    >
                        ✕
                    </button>
                </div>

                <p className="add-task-modal-sub">
                    Record something completed outside SHIFT — it appears in
                    History and feeds your Insights.
                </p>

                <div className="task-form">
                    {/* Step 1 — Select Category */}
                    <div className="input-group">
                        <label htmlFor="manual-category-select">Category</label>
                        <Select
                            id="manual-category-select"
                            value={addCategory}
                            onChange={onCategoryChange}
                            options={categoryOptions}
                            disabled={categoryOptions.length === 0}
                            placeholder={
                                categoryOptions.length === 0
                                    ? "No categories yet"
                                    : "Select category"
                            }
                        />
                        {categoryOptions.length === 0 && (
                            <p className="add-task-hint">
                                Add your first task in{" "}
                                <Link
                                    to="/tasks"
                                    className="link-inline-btn"
                                    onClick={onClose}
                                >
                                    Tasks
                                </Link>{" "}
                                to populate categories here.
                            </p>
                        )}
                    </div>

                    {/* Step 2 — Select Task (or + Add New Task) */}
                    <div className="input-group">
                        <label htmlFor="manual-task-select">Task</label>
                        <Select
                            id="manual-task-select"
                            value={selectedTaskChoice}
                            onChange={onTaskChoiceChange}
                            options={taskOptions}
                            disabled={!hasCategory}
                            placeholder={
                                !hasCategory
                                    ? "Select a category first"
                                    : "Select task"
                            }
                        />
                        {hasCategory && !isNewTask && (
                            <div className="manual-new-task-toggle">
                                <span className="manual-or-divider">or</span>
                                <button
                                    type="button"
                                    className="text-button manual-add-new-btn"
                                    onClick={() =>
                                        onTaskChoiceChange(NEW_TASK_OPTION_VALUE)
                                    }
                                >
                                    + Add New Task
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Step 2b — New Task Name (only when + Add New Task selected) */}
                    {hasCategory && isNewTask && (
                        <div className="input-group">
                            <label htmlFor="manual-new-task-input">
                                New Task Name
                            </label>
                            <input
                                id="manual-new-task-input"
                                placeholder="e.g. Morning Walk"
                                value={newTaskTitle}
                                onChange={(e) => {
                                    onClearError();
                                    setNewTaskTitle(e.target.value);
                                }}
                                autoFocus
                            />
                        </div>
                    )}

                    {/* Optional Note (after Task selection / creation) */}
                    <div className="input-group">
                        <label htmlFor="manual-note-input">
                            Note (optional)
                        </label>
                        <textarea
                            id="manual-note-input"
                            rows={3}
                            maxLength={1000}
                            placeholder="Add a note about this task..."
                            value={addNote}
                            disabled={!hasCategory}
                            onChange={(e) => setAddNote(e.target.value)}
                        />
                    </div>

                    {/* Time spent & date completed (locked until category chosen) */}
                    <div className="form-row manual-meta-row">
                        <div className="input-group">
                            <label htmlFor="manual-duration-input">
                                Time spent (min)
                            </label>
                            <input
                                id="manual-duration-input"
                                type="number"
                                min="1"
                                max="1440"
                                placeholder={
                                    !hasCategory
                                        ? "Select category first"
                                        : "Minutes (e.g. 30)"
                                }
                                value={addDuration}
                                disabled={!hasCategory}
                                onChange={(e) => {
                                    onClearError();
                                    setAddDuration(e.target.value);
                                }}
                            />
                        </div>

                        <div className="input-group">
                            <label htmlFor="manual-date-input">
                                Date completed
                            </label>
                            <input
                                id="manual-date-input"
                                type="date"
                                value={addDate}
                                max={maxDate}
                                disabled={!hasCategory}
                                onChange={(e) => {
                                    onClearError();
                                    setAddDate(e.target.value);
                                }}
                            />
                        </div>
                    </div>

                    {addError && <p className="add-task-error">{addError}</p>}

                    <button
                        className="primary-button"
                        onClick={onSave}
                        disabled={addSaving}
                        id="add-task-submit-btn"
                    >
                        {addSaving ? (
                            <span className="btn-spinner" />
                        ) : (
                            "Add Completed Task"
                        )}
                    </button>
                </div>
            </div>
        </Modal>
    );
}

export default History;
