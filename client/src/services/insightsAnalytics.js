import { toUnifiedActivities } from "./unifiedActivity.js";

// Parse a local YYYY-MM-DD key into a local Date at midnight without UTC shifts.
export function parseLocalDayKey(key) {
    if (typeof key !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const d = new Date(year, month - 1, day);
    if (
        d.getFullYear() !== year ||
        d.getMonth() !== month - 1 ||
        d.getDate() !== day
    ) {
        return null;
    }
    return d;
}

export const dayKey = (d) => {
    if (typeof d === "string") {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
        if (match) return `${match[1]}-${match[2]}-${match[3]}`;
    }
    const x = new Date(d);
    if (Number.isNaN(x.getTime())) return "";
    const m = String(x.getMonth() + 1).padStart(2, "0");
    const day = String(x.getDate()).padStart(2, "0");
    return `${x.getFullYear()}-${m}-${day}`;
};

export function formatCalendarDate(dateOrKey) {
    const d =
        typeof dateOrKey === "string"
            ? parseLocalDayKey(dateOrKey) || new Date(dateOrKey)
            : new Date(dateOrKey);
    if (!d || Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric"
    });
}

export function shiftDayKey(key, deltaDays) {
    const base = parseLocalDayKey(key);
    if (!base) return key;
    base.setDate(base.getDate() + deltaDays);
    return dayKey(base);
}

// Activity intensity level for calendars:
// 0 = none, 1 = 1 move, 2 = 2 moves, 3 = 3 moves, 4 = 4+ moves.
export function activityLevel(count) {
    if (!count || count <= 0) return 0;
    if (count === 1) return 1;
    if (count === 2) return 2;
    if (count === 3) return 3;
    return 4;
}

const toUtcDayNumber = (key) => {
    const [y, m, day] = key.split("-").map(Number);
    return Date.UTC(y, m - 1, day) / 86400000;
};

// Consecutive-day streak from a Set of YYYY-MM-DD strings.
// Current streak counts back from today (grace: yesterday still counts).
export function computeStreak(dateSet) {
    if (dateSet.size === 0) return { current: 0, longest: 0 };

    const dates = [...dateSet].sort();

    // longest run
    let longest = 1;
    let run = 1;
    for (let i = 1; i < dates.length; i++) {
        const diff = toUtcDayNumber(dates[i]) - toUtcDayNumber(dates[i - 1]);
        run = diff === 1 ? run + 1 : 1;
        longest = Math.max(longest, run);
    }

    // current run ending today or yesterday
    let current = 0;
    const cursor = new Date();
    cursor.setHours(0, 0, 0, 0);
    if (!dateSet.has(dayKey(cursor))) {
        cursor.setDate(cursor.getDate() - 1); // grace day
    }
    while (dateSet.has(dayKey(cursor))) {
        current++;
        cursor.setDate(cursor.getDate() - 1);
    }

    return { current, longest };
}

// Legacy Action records created before `source` existed do not have the field;
// treat missing or unrecognized `source` values as "shift".
export function getActionSource(action) {
    return action?.source === "manual" ? "manual" : "shift";
}

export function isManualAction(action) {
    return getActionSource(action) === "manual";
}

export function isShiftAction(action) {
    return getActionSource(action) === "shift";
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TIME_BUCKETS = [
    { label: "Morning", test: (h) => h >= 5 && h < 12 },
    { label: "Afternoon", test: (h) => h >= 12 && h < 17 },
    { label: "Evening", test: (h) => h >= 17 && h < 21 },
    { label: "Night", test: (h) => h >= 21 || h < 5 }
];
const MOOD_ORDER = ["low", "okay", "good", "great", "angry", "overwhelmed"];

// Pure Insights analytics calculation. Separates SHIFT-recommended action
// metrics (completion rate, skips, feedback) from manually logged completions,
// while unifying completed accomplishments for category totals, time spent,
// streaks, rhythm, and activity heatmap.
export function computeInsightsData({
    actions = [],
    tasks = [],
    activity = { readCount: 0, vocabCount: 0 },
    activityHistory = []
}) {
    const shiftActions = actions.filter(isShiftAction);
    const manualActions = actions.filter(isManualAction);

    const total = actions.length;
    const completed = actions.filter((a) => a.status === "completed").length;
    const skipped = actions.filter((a) => a.status === "skipped").length;
    const started = actions.filter((a) => a.status === "started").length;

    // SHIFT-only recommendation outcomes (never inflated by manual logs)
    const shiftTotal = shiftActions.length;
    const shiftCompleted = shiftActions.filter((a) => a.status === "completed").length;
    const shiftSkipped = shiftActions.filter((a) => a.status === "skipped").length;
    const shiftStarted = shiftActions.filter((a) => a.status === "started").length;
    const shiftCompletionRate =
        shiftTotal > 0 ? Math.round((shiftCompleted / shiftTotal) * 100) : 0;

    // Manual completions
    const manualTotal = manualActions.length;
    const manualCompleted = manualActions.filter((a) => a.status === "completed").length;

    // Feedback outcomes strictly from SHIFT-recommended actions
    const better = shiftActions.filter((a) => a.feedback === "better").length;
    const same = shiftActions.filter((a) => a.feedback === "same").length;
    const worse = shiftActions.filter((a) => a.feedback === "worse").length;
    const feedbackTotal = better + same + worse;
    const betterRate =
        feedbackTotal > 0 ? Math.round((better / feedbackTotal) * 100) : 0;

    // Unified activity stream across tasks and downtime
    const unified = toUnifiedActivities(actions, activityHistory);

    const readCountFromHistory = activityHistory.filter((v) => v.type === "read").length;
    const vocabCountFromHistory = activityHistory.filter((v) => v.type === "vocab").length;
    const readCount = activityHistory.length > 0 ? readCountFromHistory : activity.readCount || 0;
    const vocabCount = activityHistory.length > 0 ? vocabCountFromHistory : activity.vocabCount || 0;
    const totalCompletedAll = completed + readCount + vocabCount;

    const activitySplit = [
        { label: "Tasks", value: completed, color: "var(--viz-blue)" },
        { label: "Words", value: vocabCount, color: "var(--viz-good)" },
        { label: "Articles", value: readCount, color: "#d29922" }
    ];

    const sourceSplit = [
        { label: "SHIFT", value: shiftCompleted, color: "var(--viz-blue)" },
        { label: "Manual", value: manualCompleted, color: "var(--viz-warn)" }
    ];

    // Duration patterns across completed tasks (prefer actualMinutes, fall back to estimatedTime)
    const durationBuckets = [
        { label: "< 15 min", value: 0 },
        { label: "15–30 min", value: 0 },
        { label: "31–60 min", value: 0 },
        { label: "60+ min", value: 0 }
    ];
    actions.forEach((a) => {
        if (a.status !== "completed") return;
        const mins =
            Number.isFinite(a.actualMinutes) && a.actualMinutes > 0
                ? a.actualMinutes
                : a.taskId?.estimatedTime;
        if (typeof mins === "number" && mins > 0) {
            if (mins < 15) durationBuckets[0].value++;
            else if (mins <= 30) durationBuckets[1].value++;
            else if (mins <= 60) durationBuckets[2].value++;
            else durationBuckets[3].value++;
        }
    });
    const hasDurations = durationBuckets.some((b) => b.value > 0);

    // Daily counts & active days across ALL completed activities
    // (SHIFT completed actions, manual completed tasks, and downtime sessions).
    const dayCounts = {};
    const activeDays = new Set();
    unified.forEach((e) => {
        if (e.status === "completed") {
            const key = dayKey(e.date);
            if (key) {
                dayCounts[key] = (dayCounts[key] || 0) + 1;
                activeDays.add(key);
            }
        }
    });

    // Permanent tasks
    const permanentTasks = tasks
        .filter((t) => t.type === "permanent")
        .sort((a, b) => (b.completionCount || 0) - (a.completionCount || 0))
        .map((t) => ({ label: t.title, value: t.completionCount || 0 }));
    const permanentLogged = permanentTasks.reduce((s, t) => s + t.value, 0);

    // Untouched active tasks
    const touched = new Set(actions.map((a) => a.taskId?._id).filter(Boolean));
    const untouched = tasks.filter(
        (t) => t.status === "active" && !touched.has(t._id)
    ).length;

    // Rhythm — weekday + time-of-day (all completed task moves)
    const weekdayCounts = Array(7).fill(0);
    const bucketCounts = TIME_BUCKETS.map(() => 0);
    actions.forEach((a) => {
        if (a.status !== "completed") return;
        const ref = a.completedAt || a.createdAt;
        if (!ref) return;
        const d = new Date(ref);
        weekdayCounts[d.getDay()]++;
        const h = d.getHours();
        const bi = TIME_BUCKETS.findIndex((b) => b.test(h));
        if (bi >= 0) bucketCounts[bi]++;
    });
    const weekdayItems = WEEKDAYS.map((label, i) => ({
        label,
        value: weekdayCounts[i]
    }));
    const timeItems = TIME_BUCKETS.map((b, i) => ({
        label: b.label,
        value: bucketCounts[i]
    }));

    // Mood -> completion rate (SHIFT sessions only)
    const moodTotals = {};
    shiftActions.forEach((a) => {
        const m = a.sessionId?.mood;
        if (!m) return;
        if (!moodTotals[m]) moodTotals[m] = { total: 0, done: 0 };
        moodTotals[m].total++;
        if (a.status === "completed") moodTotals[m].done++;
    });
    const moodItems = MOOD_ORDER.filter((m) => moodTotals[m]).map((m) => ({
        label: m,
        value: Math.round((moodTotals[m].done / moodTotals[m].total) * 100)
    }));

    // Category-wise streaks (all completed actions)
    const catDays = {};
    actions.forEach((a) => {
        if (a.status !== "completed") return;
        const ref = a.completedAt || a.createdAt;
        if (!ref) return;
        const c = a.taskId?.category;
        if (!c) return;
        (catDays[c] ||= new Set()).add(dayKey(ref));
    });
    const categoryStreaks = Object.entries(catDays)
        .map(([label, set]) => ({ label, ...computeStreak(set) }))
        .sort((a, b) => b.current - a.current || b.longest - a.longest);
    const overallStreak = computeStreak(activeDays);

    // Completion trend — last 8 active weeks for SHIFT recommendations only
    const weekMap = {};
    shiftActions.forEach((a) => {
        const ref = a.completedAt || a.createdAt;
        if (!ref) return;
        const d = new Date(ref);
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() - d.getDay()); // back to Sunday
        const key = dayKey(d);
        if (!weekMap[key]) weekMap[key] = { total: 0, done: 0 };
        weekMap[key].total++;
        if (a.status === "completed") weekMap[key].done++;
    });
    const trendPoints = Object.keys(weekMap)
        .sort()
        .slice(-8)
        .map((key) => {
            const d = parseLocalDayKey(key) || new Date(key);
            return {
                label: `${d.getMonth() + 1}/${d.getDate()}`,
                value: Math.round((weekMap[key].done / weekMap[key].total) * 100)
            };
        });

    // Category completion counts & time invested (all completed actions: SHIFT + manual)
    const catCounts = {};
    const catMinutes = {};
    let totalFocusMinutes = 0;

    actions.forEach((a) => {
        if (a.status !== "completed") return;
        const cat = a.taskId?.category || "Other";
        catCounts[cat] = (catCounts[cat] || 0) + 1;

        if (Number.isFinite(a.actualMinutes) && a.actualMinutes > 0) {
            catMinutes[cat] = (catMinutes[cat] || 0) + a.actualMinutes;
            totalFocusMinutes += a.actualMinutes;
        }
    });

    const categories = Object.entries(catCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([label, value]) => ({ label, value }));

    const categoryMinutes = Object.entries(catMinutes)
        .sort((a, b) => b[1] - a[1])
        .map(([label, value]) => ({ label, value }));

    // Contextual user notes preserved for future Insights analysis without
    // altering any current numerical calculations.
    const notes = unified
        .filter((e) => e.kind === "task" && e.note)
        .map((e) => ({
            id: e.id,
            title: e.title,
            category: e.category,
            source: e.source === "manual" ? "manual" : "shift",
            status: e.status,
            feedback: e.feedback,
            note: e.note,
            date: e.date
        }));

    return {
        total,
        completed,
        skipped,
        started,
        shiftTotal,
        shiftCompleted,
        shiftSkipped,
        shiftStarted,
        shiftCompletionRate,
        completionRate: shiftCompletionRate,
        manualTotal,
        manualCompleted,
        better,
        same,
        worse,
        feedbackTotal,
        betterRate,
        categories,
        categoryMinutes,
        totalFocusMinutes,
        sourceSplit,
        activitySplit,
        totalCompletedAll,
        durationBuckets,
        hasDurations,
        dayCounts,
        permanentTasks,
        permanentLogged,
        untouched,
        weekdayItems,
        timeItems,
        moodItems,
        categoryStreaks,
        overallStreak,
        trendPoints,
        notes,
        readCount: activity.readCount || readCount,
        vocabCount: activity.vocabCount || vocabCount
    };
}
