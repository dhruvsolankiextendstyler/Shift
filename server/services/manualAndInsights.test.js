const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const {
    escapeRegex,
    parseOptionalMinutes,
    parseManualActionPayload,
    getManualTaskCompletionUpdate
} = require("./manualActionHelper");

const loadClientModule = (relPath) =>
    import(pathToFileURL(path.join(__dirname, "../../client/src/services", relPath)).href);

describe("Backend manual action helper", () => {
    it("accepts existing taskId without priority, effort, type, or duration", () => {
        const res = parseManualActionPayload({
            taskId: "task123",
            completedAt: "2026-10-10T12:00:00.000Z"
        });
        assert.equal(res.error, null);
        assert.equal(res.taskId, "task123");
        assert.equal(res.durationMinutes, null);
        assert.equal(res.note, "");
        assert.equal(res.completedAt.toISOString(), "2026-10-10T12:00:00.000Z");
    });

    it("accepts optional trimmed note and treats whitespace-only note as empty", () => {
        const withNote = parseManualActionPayload({
            taskId: "task123",
            note: "  Finished the React component I was stuck on.  "
        });
        assert.equal(withNote.error, null);
        assert.equal(withNote.note, "Finished the React component I was stuck on.");

        const blankNote = parseManualActionPayload({
            category: "Fitness",
            title: "Morning Walk",
            note: "   \n  "
        });
        assert.equal(blankNote.error, null);
        assert.equal(blankNote.note, "");

        const longNote = parseManualActionPayload({
            taskId: "task123",
            note: "a".repeat(1200)
        });
        assert.equal(longNote.note.length, 1000);
    });

    it("accepts new task name under existing category with optional duration", () => {
        const withoutDuration = parseManualActionPayload({
            category: "Fitness",
            title: "Morning Walk"
        });
        assert.equal(withoutDuration.error, null);
        assert.equal(withoutDuration.category, "Fitness");
        assert.equal(withoutDuration.title, "Morning Walk");
        assert.equal(withoutDuration.durationMinutes, null);

        const withDuration = parseManualActionPayload({
            category: "Fitness",
            title: "Morning Walk",
            actualMinutes: 20
        });
        assert.equal(withDuration.error, null);
        assert.equal(withDuration.durationMinutes, 20);
    });

    it("rejects missing taskId when title or category is absent, and rejects invalid durations", () => {
        assert.ok(parseManualActionPayload({ category: "Fitness" }).error);
        assert.ok(parseManualActionPayload({ title: "Walk" }).error);
        assert.ok(parseOptionalMinutes(0).error);
        assert.ok(parseOptionalMinutes(-10).error);
        assert.ok(parseOptionalMinutes(1500).error);
        assert.ok(parseOptionalMinutes("abc").error);
    });

    it("updates existing tasks appropriately without duplicating", () => {
        assert.deepEqual(
            getManualTaskCompletionUpdate({ type: "permanent", status: "active" }),
            { $inc: { completionCount: 1 } }
        );
        assert.deepEqual(
            getManualTaskCompletionUpdate({ type: "oneoff", status: "active" }),
            { status: "completed" }
        );
        assert.equal(
            getManualTaskCompletionUpdate({ type: "oneoff", status: "completed" }),
            null
        );
    });

    it("escapes regex metacharacters for duplicate task lookup", () => {
        assert.equal(escapeRegex("C++ (Core)"), "C\\+\\+ \\(Core\\)");
    });
});

describe("History Add Completed Task form logic", () => {
    const sampleTasks = [
        { _id: "1", title: "5 km Easy Run", category: "Fitness", estimatedTime: 30, status: "active" },
        { _id: "2", title: "Mobility Stretch", category: "Fitness", estimatedTime: 15, status: "completed" },
        { _id: "3", title: "Practice React", category: "CS", estimatedTime: 45, status: "active" },
        { _id: "4", title: "Deleted Workout", category: "Fitness", estimatedTime: 20, status: "deleted" },
        { _id: "5", title: "5 km Easy Run", category: "fitness", estimatedTime: 30, status: "completed" }
    ];

    it("extracts deduplicated non-deleted categories", async () => {
        const { extractTaskCategories } = await loadClientModule("manualTaskForm.js");
        const cats = extractTaskCategories(sampleTasks);
        assert.deepEqual(cats, ["CS", "Fitness"]);
    });

    it("filters tasks strictly to selected category and excludes deleted/duplicate titles", async () => {
        const { getTasksForCategory } = await loadClientModule("manualTaskForm.js");
        const fitnessTasks = getTasksForCategory(sampleTasks, "Fitness");
        assert.deepEqual(
            fitnessTasks.map((t) => ({ id: t._id, title: t.title })),
            [
                { id: "1", title: "5 km Easy Run" },
                { id: "2", title: "Mobility Stretch" }
            ]
        );

        const csTasks = getTasksForCategory(sampleTasks, "CS");
        assert.deepEqual(
            csTasks.map((t) => t.title),
            ["Practice React"]
        );

        assert.deepEqual(getTasksForCategory(sampleTasks, ""), []);
    });

    it("enforces progressive Category -> Task -> Submit validation rules", async () => {
        const { validateManualTaskForm, NEW_TASK_OPTION_VALUE } = await loadClientModule("manualTaskForm.js");

        // No category -> invalid
        assert.equal(
            validateManualTaskForm({ category: "", selectedTaskChoice: "1", newTaskTitle: "", durationMinutes: "" }).isValid,
            false
        );

        // Category selected, no task -> invalid
        assert.equal(
            validateManualTaskForm({ category: "Fitness", selectedTaskChoice: "", newTaskTitle: "", durationMinutes: "" }).isValid,
            false
        );

        // Category + existing task -> valid
        assert.equal(
            validateManualTaskForm({ category: "Fitness", selectedTaskChoice: "1", newTaskTitle: "", durationMinutes: "30" }).isValid,
            true
        );

        // + Add New Task with blank name -> invalid
        assert.equal(
            validateManualTaskForm({ category: "Fitness", selectedTaskChoice: NEW_TASK_OPTION_VALUE, newTaskTitle: "   ", durationMinutes: "" }).isValid,
            false
        );

        // + Add New Task with valid name (and optional duration omitted or provided) -> valid
        assert.equal(
            validateManualTaskForm({ category: "Fitness", selectedTaskChoice: NEW_TASK_OPTION_VALUE, newTaskTitle: "Morning Walk", durationMinutes: "" }).isValid,
            true
        );
        assert.equal(
            validateManualTaskForm({ category: "Fitness", selectedTaskChoice: NEW_TASK_OPTION_VALUE, newTaskTitle: "Morning Walk", durationMinutes: "20" }).isValid,
            true
        );

        // Invalid duration -> invalid
        assert.equal(
            validateManualTaskForm({ category: "Fitness", selectedTaskChoice: "1", newTaskTitle: "", durationMinutes: "0" }).isValid,
            false
        );
    });
});

describe("Unified Activity & Insights Analytics (SHIFT vs Manual)", () => {
    it("visually normalizes manual vs SHIFT actions and preserves legacy records without source", async () => {
        const { toUnifiedActivities } = await loadClientModule("unifiedActivity.js");

        const actions = [
            {
                _id: "a1",
                source: "manual",
                status: "completed",
                actualMinutes: 20,
                note: "  Finished the React component I was stuck on.  ",
                completedAt: "2026-10-12T12:00:00Z",
                taskId: { title: "Morning Walk", category: "Fitness", estimatedTime: 20 }
            },
            {
                _id: "a2",
                // legacy record missing `source` and `note`
                status: "completed",
                feedback: "better",
                actualMinutes: 45,
                completedAt: "2026-10-12T15:00:00Z",
                sessionId: { mood: "good", energy: "high", availableTime: 60, isPlus: false },
                taskId: { title: "Practice React", category: "CS", estimatedTime: 60 }
            },
            {
                _id: "a3",
                source: "manual",
                status: "completed",
                actualMinutes: 15,
                note: "   ",
                completedAt: "2026-10-12T18:00:00Z",
                taskId: { title: "Evening Stretch", category: "Fitness", estimatedTime: 15 }
            }
        ];

        const unified = toUnifiedActivities(actions, []);
        const manual = unified.find((u) => u.id === "a1");
        const shift = unified.find((u) => u.id === "a2");
        const blankNoteManual = unified.find((u) => u.id === "a3");

        assert.equal(manual.source, "manual");
        assert.equal(manual.minutes, 20);
        assert.equal(manual.session, null);
        assert.equal(manual.feedback, null);
        assert.equal(manual.note, "Finished the React component I was stuck on.");

        assert.equal(blankNoteManual.note, "");

        assert.equal(shift.source, "recommended");
        assert.equal(shift.minutes, 45);
        assert.equal(shift.feedback, "better");
        assert.equal(shift.note, "");
        assert.deepEqual(shift.session, {
            mood: "good",
            energy: "high",
            availableTime: 60,
            isPlus: false
        });
    });

    it("computes accurate SHIFT metrics separately from manual completions without breaking legacy records", async () => {
        const { computeInsightsData } = await loadClientModule("insightsAnalytics.js");

        const actions = [
            // Legacy SHIFT completed (no source field), felt better, 40m actual
            {
                _id: "s1",
                status: "completed",
                feedback: "better",
                actualMinutes: 40,
                completedAt: "2026-10-10T10:00:00Z",
                sessionId: { mood: "good", energy: "high", availableTime: 60 },
                taskId: { _id: "t1", title: "Practice React", category: "CS", estimatedTime: 60 }
            },
            // Explicit SHIFT completed, felt same, null actualMinutes (should NOT add fake estimate time)
            {
                _id: "s2",
                source: "shift",
                status: "completed",
                feedback: "same",
                actualMinutes: null,
                completedAt: "2026-10-11T10:00:00Z",
                sessionId: { mood: "okay", energy: "medium", availableTime: 30 },
                taskId: { _id: "t2", title: "Read Docs", category: "CS", estimatedTime: 30 }
            },
            // SHIFT skipped
            {
                _id: "s3",
                source: "shift",
                status: "skipped",
                feedback: null,
                actualMinutes: null,
                createdAt: "2026-10-12T10:00:00Z",
                sessionId: { mood: "low", energy: "low", availableTime: 15 },
                taskId: { _id: "t3", title: "Write Tests", category: "CS", estimatedTime: 15 }
            },
            // SHIFT started (in progress)
            {
                _id: "s4",
                source: "shift",
                status: "started",
                feedback: null,
                actualMinutes: null,
                createdAt: "2026-10-13T10:00:00Z",
                sessionId: { mood: "good", energy: "medium", availableTime: 30 },
                taskId: { _id: "t4", title: "Debug API", category: "CS", estimatedTime: 30 }
            },
            // Manual completed task with 20m actual
            {
                _id: "m1",
                source: "manual",
                status: "completed",
                feedback: null,
                actualMinutes: 20,
                completedAt: "2026-10-13T12:00:00Z",
                sessionId: null,
                taskId: { _id: "t5", title: "Morning Walk", category: "Fitness", estimatedTime: 20 }
            },
            // Manual completed task without duration (actualMinutes: null)
            {
                _id: "m2",
                source: "manual",
                status: "completed",
                feedback: null,
                actualMinutes: null,
                completedAt: "2026-10-14T12:00:00Z",
                sessionId: null,
                taskId: { _id: "t6", title: "Evening Stretch", category: "Fitness", estimatedTime: null }
            }
        ];

        const tasks = [
            { _id: "t1", title: "Practice React", category: "CS", status: "active", type: "permanent", completionCount: 1 },
            { _id: "t7", title: "Untouched Task", category: "Reading", status: "active", type: "oneoff", completionCount: 0 }
        ];

        const d = computeInsightsData({ actions, tasks, activity: { readCount: 1, vocabCount: 2 }, activityHistory: [] });

        // Overall completed = 2 SHIFT + 2 Manual = 4
        assert.equal(d.completed, 4);
        assert.equal(d.manualCompleted, 2);

        // SHIFT-only metrics (never inflated by m1, m2)
        assert.equal(d.shiftTotal, 4);
        assert.equal(d.shiftCompleted, 2);
        assert.equal(d.shiftSkipped, 1);
        assert.equal(d.shiftStarted, 1);
        assert.equal(d.shiftCompletionRate, 50); // 2 of 4 = 50% (not 4 of 6 = 67%!)

        // Feedback outcomes strictly from SHIFT actions
        assert.equal(d.better, 1);
        assert.equal(d.same, 1);
        assert.equal(d.worse, 0);
        assert.equal(d.feedbackTotal, 2);
        assert.equal(d.betterRate, 50);

        // Categories completed across both SHIFT and manual: CS = 2, Fitness = 2
        const catMap = Object.fromEntries(d.categories.map((c) => [c.label, c.value]));
        assert.equal(catMap.CS, 2);
        assert.equal(catMap.Fitness, 2);

        // Category minutes spent: CS = 40 (only actualMinutes, NOT t2's 30m estimate), Fitness = 20
        const minMap = Object.fromEntries(d.categoryMinutes.map((c) => [c.label, c.value]));
        assert.equal(minMap.CS, 40);
        assert.equal(minMap.Fitness, 20);
        assert.equal(d.totalFocusMinutes, 60);

        // Source split
        assert.deepEqual(
            d.sourceSplit.map((s) => ({ label: s.label, value: s.value })),
            [
                { label: "SHIFT", value: 2 },
                { label: "Manual", value: 2 }
            ]
        );

        // Mood items strictly from SHIFT sessions
        assert.deepEqual(d.moodItems, [
            { label: "low", value: 0 },
            { label: "okay", value: 100 },
            { label: "good", value: 50 }
        ]);

        // Permanent & untouched preserved
        assert.equal(d.permanentLogged, 1);
        assert.equal(d.untouched, 1);
    });

    it("handles accounts with only manual tasks cleanly without NaN or fake SHIFT metrics", async () => {
        const { computeInsightsData } = await loadClientModule("insightsAnalytics.js");

        const d = computeInsightsData({
            actions: [
                {
                    _id: "m1",
                    source: "manual",
                    status: "completed",
                    actualMinutes: 25,
                    note: "Felt energized after laps",
                    completedAt: "2026-10-14T12:00:00Z",
                    taskId: { _id: "t1", title: "Swim", category: "Fitness" }
                }
            ],
            tasks: [],
            activity: { readCount: 0, vocabCount: 0 },
            activityHistory: []
        });

        assert.equal(d.completed, 1);
        assert.equal(d.manualCompleted, 1);
        assert.equal(d.shiftTotal, 0);
        assert.equal(d.shiftCompletionRate, 0);
        assert.equal(d.betterRate, 0);
        assert.deepEqual(d.trendPoints, []);
        assert.deepEqual(d.categories, [{ label: "Fitness", value: 1 }]);
        assert.deepEqual(d.categoryMinutes, [{ label: "Fitness", value: 25 }]);
        assert.equal(d.notes.length, 1);
        assert.equal(d.notes[0].note, "Felt energized after laps");
        assert.equal(d.notes[0].source, "manual");
        assert.equal(d.notes[0].category, "Fitness");
    });
});
