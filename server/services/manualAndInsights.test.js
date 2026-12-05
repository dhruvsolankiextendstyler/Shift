const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const Module = require("node:module");
const {
    escapeRegex,
    parseRequiredMinutes,
    parseManualActionPayload,
    getManualTaskCompletionUpdate
} = require("./manualActionHelper");

const loadClientModule = (relPath) =>
    import(pathToFileURL(path.join(__dirname, "../../client/src/services", relPath)).href);

describe("Backend manual action helper", () => {
    it("accepts existing taskId with required duration without priority, effort, or type", () => {
        const res = parseManualActionPayload({
            taskId: "task123",
            actualMinutes: 30,
            completedAt: "2026-12-03T12:00:00.000Z"
        });
        assert.equal(res.error, null);
        assert.equal(res.taskId, "task123");
        assert.equal(res.durationMinutes, 30);
        assert.equal(res.note, "");
        assert.equal(res.completedAt.toISOString(), "2026-12-03T12:00:00.000Z");
    });

    it("accepts optional trimmed note and treats whitespace-only note as empty", () => {
        const withNote = parseManualActionPayload({
            taskId: "task123",
            actualMinutes: 30,
            note: "  Finished the React component I was stuck on.  "
        });
        assert.equal(withNote.error, null);
        assert.equal(withNote.note, "Finished the React component I was stuck on.");

        const blankNote = parseManualActionPayload({
            category: "Fitness",
            title: "Morning Walk",
            actualMinutes: 20,
            note: "   \n  "
        });
        assert.equal(blankNote.error, null);
        assert.equal(blankNote.note, "");

        const longNote = parseManualActionPayload({
            taskId: "task123",
            actualMinutes: 25,
            note: "a".repeat(1200)
        });
        assert.equal(longNote.note.length, 1000);
    });

    it("requires time spent and accepts new task name under existing category", () => {
        const withoutDuration = parseManualActionPayload({
            category: "Fitness",
            title: "Morning Walk"
        });
        assert.equal(withoutDuration.error, "Time spent in minutes is required.");

        const withDuration = parseManualActionPayload({
            category: "Fitness",
            title: "Morning Walk",
            actualMinutes: 20
        });
        assert.equal(withDuration.error, null);
        assert.equal(withDuration.category, "Fitness");
        assert.equal(withDuration.title, "Morning Walk");
        assert.equal(withDuration.durationMinutes, 20);
    });

    it("rejects missing taskId when title or category is absent, and rejects invalid durations", () => {
        assert.ok(parseManualActionPayload({ category: "Fitness", actualMinutes: 20 }).error);
        assert.ok(parseManualActionPayload({ title: "Walk", actualMinutes: 20 }).error);
        assert.ok(parseRequiredMinutes("").error);
        assert.ok(parseRequiredMinutes(0).error);
        assert.ok(parseRequiredMinutes(-10).error);
        assert.ok(parseRequiredMinutes(1500).error);
        assert.ok(parseRequiredMinutes("abc").error);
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

    it("enforces progressive Category -> Task -> Time -> Date validation rules", async () => {
        const { validateManualTaskForm, NEW_TASK_OPTION_VALUE } = await loadClientModule("manualTaskForm.js");

        // Test 4: Missing category -> validation error
        const missingCat = validateManualTaskForm({
            category: "",
            selectedTaskChoice: "1",
            newTaskTitle: "",
            durationMinutes: "30",
            completedDate: "2026-12-03"
        });
        assert.equal(missingCat.isValid, false);
        assert.match(missingCat.error, /category/i);

        // Test 5: Missing task -> validation error
        const missingTask = validateManualTaskForm({
            category: "Run",
            selectedTaskChoice: "",
            newTaskTitle: "",
            durationMinutes: "30",
            completedDate: "2026-12-03"
        });
        assert.equal(missingTask.isValid, false);
        assert.match(missingTask.error, /task/i);

        // Test 6: Missing time -> validation error
        const missingTime = validateManualTaskForm({
            category: "Run",
            selectedTaskChoice: "1",
            newTaskTitle: "",
            durationMinutes: "",
            completedDate: "2026-12-03"
        });
        assert.equal(missingTime.isValid, false);
        assert.match(missingTime.error, /time/i);

        // Category + existing task + valid time + date -> valid
        assert.equal(
            validateManualTaskForm({
                category: "Run",
                selectedTaskChoice: "1",
                newTaskTitle: "",
                durationMinutes: "30",
                completedDate: "2026-12-03"
            }).isValid,
            true
        );

        // + Add New Task with blank name -> invalid
        assert.equal(
            validateManualTaskForm({
                category: "Run",
                selectedTaskChoice: NEW_TASK_OPTION_VALUE,
                newTaskTitle: "   ",
                durationMinutes: "20",
                completedDate: "2026-12-03"
            }).isValid,
            false
        );

        // + Add New Task with valid name & time -> valid
        assert.equal(
            validateManualTaskForm({
                category: "Run",
                selectedTaskChoice: NEW_TASK_OPTION_VALUE,
                newTaskTitle: "Morning Walk",
                durationMinutes: "20",
                completedDate: "2026-12-03"
            }).isValid,
            true
        );

        // Invalid duration -> invalid
        assert.equal(
            validateManualTaskForm({
                category: "Run",
                selectedTaskChoice: "1",
                newTaskTitle: "",
                durationMinutes: "0",
                completedDate: "2026-12-03"
            }).isValid,
            false
        );
    });
});

describe("End-to-end Add Completed Task route + UI payload flow", () => {
    function createRouteHarness(initialTasks = []) {
        const tasksDb = initialTasks.map((t) => ({ ...t }));
        const actionsDb = [];
        const routes = {};

        const mockExpress = {
            Router() {
                return {
                    post(p, fn) { routes[`POST ${p}`] = fn; },
                    put(p, fn) { routes[`PUT ${p}`] = fn; },
                    get(p, fn) { routes[`GET ${p}`] = fn; }
                };
            }
        };

        const matchesFilter = (doc, query) => {
            for (const [k, v] of Object.entries(query)) {
                if (k === "status" && v && v.$ne) {
                    if (doc.status === v.$ne) return false;
                } else if (v instanceof RegExp) {
                    if (!v.test(String(doc[k] || ""))) return false;
                } else if (doc[k] !== v) {
                    return false;
                }
            }
            return true;
        };

        const TaskModel = {
            async findOne(query) {
                return tasksDb.find((t) => matchesFilter(t, query)) || null;
            },
            async findByIdAndUpdate(id, update) {
                const doc = tasksDb.find((t) => t._id === id);
                if (!doc) return null;
                if (update.$inc) {
                    for (const [k, val] of Object.entries(update.$inc)) {
                        doc[k] = (doc[k] || 0) + val;
                    }
                } else {
                    Object.assign(doc, update);
                }
                return { ...doc };
            },
            async create(data) {
                const doc = { _id: `task_${tasksDb.length + 1}`, ...data };
                tasksDb.push(doc);
                return { ...doc };
            }
        };

        const ActionModel = {
            async create(data) {
                const doc = { _id: `action_${actionsDb.length + 1}`, ...data };
                actionsDb.push(doc);
                return { ...doc };
            },
            findById(id) {
                const doc = actionsDb.find((a) => a._id === id) || null;
                return {
                    async populate() {
                        if (!doc) return null;
                        const task = tasksDb.find((t) => t._id === doc.taskId) || null;
                        return { ...doc, taskId: task };
                    }
                };
            },
            find(query) {
                const list = actionsDb.filter((a) => matchesFilter(a, query));
                return {
                    populate() { return this; },
                    sort() {
                        return Promise.resolve(
                            list.map((doc) => ({
                                ...doc,
                                taskId: tasksDb.find((t) => t._id === doc.taskId) || null
                            }))
                        );
                    }
                };
            }
        };

        const originalLoad = Module._load;
        const routePath = path.resolve(__dirname, "../routes/actionRoutes.js");
        delete require.cache[routePath];

        Module._load = function (request, parent, isMain) {
            if (request === "express") return mockExpress;
            if (request === "../models/Task") return TaskModel;
            if (request === "../models/Action") return ActionModel;
            if (request === "../models/Session") return {};
            return originalLoad.call(this, request, parent, isMain);
        };

        try {
            require(routePath);
        } finally {
            Module._load = originalLoad;
        }

        async function invoke(methodKey, body) {
            let statusCode = 200;
            let jsonBody = null;
            const res = {
                status(code) {
                    statusCode = code;
                    return this;
                },
                json(payload) {
                    jsonBody = payload;
                    return this;
                }
            };
            await routes[methodKey]({ userId: "user_1", body }, res);
            return { statusCode, body: jsonBody };
        }

        return { invoke, tasksDb, actionsDb };
    }

    it("Test 1 & Test 2: records existing Run task with note (9km) and without note and renders in History", async () => {
        const {
            validateManualTaskForm,
            buildManualActionPayload
        } = await loadClientModule("manualTaskForm.js");
        const { toUnifiedActivities } = await loadClientModule("unifiedActivity.js");

        const existingTasks = [
            { _id: "run_task_1", user: "user_1", title: "Run", category: "Run", estimatedTime: 30, type: "permanent", status: "active", completionCount: 0 }
        ];
        const harness = createRouteHarness(existingTasks);

        // Exact failing screenshot scenario:
        // Category: Run, Task: Run, Note: 9km, Time Spent: 30, Date Completed: 2026-12-03
        const form1 = {
            category: "Run",
            selectedTaskChoice: "run_task_1",
            tasksInCategory: existingTasks,
            newTaskTitle: "",
            durationMinutes: "30",
            note: "9km",
            completedDate: "2026-12-03"
        };
        assert.equal(validateManualTaskForm(form1).isValid, true);
        const payload1 = buildManualActionPayload(form1);
        const res1 = await harness.invoke("POST /manual", payload1);

        assert.equal(res1.statusCode, 201);
        assert.equal(res1.body.source, "manual");
        assert.equal(res1.body.status, "completed");
        assert.equal(res1.body.actualMinutes, 30);
        assert.equal(res1.body.note, "9km");
        assert.equal(res1.body.taskId._id, "run_task_1");
        assert.equal(harness.tasksDb.length, 1); // No duplicate Task created
        assert.equal(harness.tasksDb[0].completionCount, 1);

        // Test 2: Existing task without note
        const form2 = {
            category: "Run",
            selectedTaskChoice: "run_task_1",
            tasksInCategory: existingTasks,
            newTaskTitle: "",
            durationMinutes: "30",
            note: "",
            completedDate: "2026-12-03"
        };
        assert.equal(validateManualTaskForm(form2).isValid, true);
        const res2 = await harness.invoke("POST /manual", buildManualActionPayload(form2));
        assert.equal(res2.statusCode, 201);
        assert.equal(res2.body.note, "");

        // Verify History representation via GET /
        const listRes = await harness.invoke("GET /", {});
        const unified = toUnifiedActivities(listRes.body, []);
        assert.equal(unified.length, 2);
        const withNote = unified.find((u) => u.id === res1.body._id);
        const withoutNote = unified.find((u) => u.id === res2.body._id);
        assert.equal(withNote.title, "Run");
        assert.equal(withNote.category, "Run");
        assert.equal(withNote.minutes, 30);
        assert.equal(withNote.note, "9km");
        assert.equal(withNote.source, "manual");
        assert.equal(withoutNote.note, "");
    });

    it("Test 3 & Test 6: creates a new task under existing category and rejects missing time on backend", async () => {
        const {
            validateManualTaskForm,
            buildManualActionPayload,
            NEW_TASK_OPTION_VALUE
        } = await loadClientModule("manualTaskForm.js");

        const existingTasks = [
            { _id: "run_task_1", user: "user_1", title: "Run", category: "Run", estimatedTime: 30, type: "oneoff", status: "active" }
        ];
        const harness = createRouteHarness(existingTasks);

        // Test 3: New task under existing category
        const newForm = {
            category: "Run",
            selectedTaskChoice: NEW_TASK_OPTION_VALUE,
            tasksInCategory: existingTasks,
            newTaskTitle: "Hill Sprints",
            durationMinutes: "25",
            note: "8 intervals",
            completedDate: "2026-12-03"
        };
        assert.equal(validateManualTaskForm(newForm).isValid, true);
        const res3 = await harness.invoke("POST /manual", buildManualActionPayload(newForm));

        assert.equal(res3.statusCode, 201);
        assert.equal(res3.body.source, "manual");
        assert.equal(res3.body.status, "completed");
        assert.equal(res3.body.actualMinutes, 25);
        assert.equal(res3.body.note, "8 intervals");
        assert.equal(res3.body.taskId.title, "Hill Sprints");
        assert.equal(res3.body.taskId.category, "Run");
        assert.equal(harness.tasksDb.length, 2);

        // Test 6: Missing time rejected by backend route
        const badRes = await harness.invoke("POST /manual", {
            taskId: "run_task_1",
            category: "Run",
            title: "Run",
            note: "9km"
        });
        assert.equal(badRes.statusCode, 400);
        assert.match(badRes.body.error, /time/i);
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

        // Mood -> Outcome metric removed from Insights analytics
        assert.equal(d.moodItems, undefined);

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

describe("Activity calendar intensity, local date handling, and notes preservation", () => {
    it("maps activity counts 0, 1, 2, 3, 4+ to progressive levels 0..4", async () => {
        const { activityLevel } = await loadClientModule("insightsAnalytics.js");

        assert.equal(activityLevel(0), 0);
        assert.equal(activityLevel(undefined), 0);
        assert.equal(activityLevel(1), 1);
        assert.equal(activityLevel(2), 2);
        assert.equal(activityLevel(3), 3);
        assert.equal(activityLevel(4), 4);
        assert.equal(activityLevel(9), 4);
    });

    it("parses, formats, and shifts YYYY-MM-DD keys using local dates without UTC drift", async () => {
        const {
            dayKey,
            parseLocalDayKey,
            formatCalendarDate,
            shiftDayKey
        } = await loadClientModule("insightsAnalytics.js");

        assert.equal(dayKey("2026-12-04"), "2026-12-04");
        assert.equal(formatCalendarDate("2026-12-04"), "December 4, 2026");
        assert.equal(shiftDayKey("2026-12-04", -1), "2026-12-03");
        assert.equal(shiftDayKey("2026-12-04", 1), "2026-12-05");
        assert.equal(shiftDayKey("2026-03-01", -1), "2026-02-28");
        assert.equal(parseLocalDayKey("2026-02-30"), null);
        assert.equal(parseLocalDayKey("invalid"), null);

        const parsed = parseLocalDayKey("2026-12-04");
        assert.equal(parsed.getFullYear(), 2026);
        assert.equal(parsed.getMonth(), 11);
        assert.equal(parsed.getDate(), 4);
    });

    it("counts completed SHIFT, manual, and downtime moves per local date and ignores skipped/started", async () => {
        const { computeInsightsData } = await loadClientModule("insightsAnalytics.js");
        const { buildManualActionPayload } = await loadClientModule("manualTaskForm.js");

        // Manual task logged today (Dec 4) for an earlier selected Date Completed (Dec 1)
        const manualPayload = buildManualActionPayload({
            category: "Run",
            selectedTaskChoice: "t_run",
            tasksInCategory: [{ _id: "t_run", title: "Morning Run", category: "Run" }],
            durationMinutes: "42",
            note: "9km.\nFelt much better after the run.",
            completedDate: "2026-12-01"
        });

        const dec4Noon = new Date(2026, 11, 4, 15, 0, 0).toISOString();
        const dec4Late = new Date(2026, 11, 4, 23, 30, 0).toISOString();
        const dec4Start = new Date(2026, 11, 4, 10, 0, 0).toISOString();

        const d = computeInsightsData({
            actions: [
                // Completed manual task with selected date Dec 1 (createdAt Dec 4 should NOT be used)
                {
                    _id: "m_dec1",
                    source: "manual",
                    status: "completed",
                    actualMinutes: manualPayload.actualMinutes,
                    note: manualPayload.note,
                    completedAt: manualPayload.completedAt,
                    createdAt: dec4Noon,
                    taskId: { _id: "t_run", title: "Morning Run", category: "Run" }
                },
                // Completed SHIFT task on Dec 4
                {
                    _id: "s_dec4_1",
                    source: "shift",
                    status: "completed",
                    actualMinutes: 25,
                    feedback: "better",
                    note: "Locked in nicely.",
                    completedAt: dec4Noon,
                    createdAt: dec4Noon,
                    sessionId: { mood: "good", energy: "medium", availableTime: 30 },
                    taskId: { _id: "t_code", title: "Build feature", category: "CS" }
                },
                // Completed SHIFT task late night Dec 4 (23:30 local)
                {
                    _id: "s_dec4_2",
                    source: "shift",
                    status: "completed",
                    actualMinutes: 15,
                    feedback: "same",
                    note: "",
                    completedAt: dec4Late,
                    createdAt: dec4Late,
                    sessionId: { mood: "okay", energy: "low", availableTime: 15 },
                    taskId: { _id: "t_read", title: "Review PR", category: "CS" }
                },
                // Skipped SHIFT task on Dec 4 -> must NOT count toward completed moves
                {
                    _id: "s_dec4_skip",
                    source: "shift",
                    status: "skipped",
                    createdAt: dec4Start,
                    sessionId: { mood: "low", energy: "low", availableTime: 15 },
                    taskId: { _id: "t_skip", title: "Clean desk", category: "Home" }
                },
                // Started (incomplete) SHIFT task on Dec 4 -> must NOT count toward completed moves
                {
                    _id: "s_dec4_started",
                    source: "shift",
                    status: "started",
                    startedAt: dec4Start,
                    createdAt: dec4Start,
                    sessionId: { mood: "okay", energy: "medium", availableTime: 30 },
                    taskId: { _id: "t_start", title: "Write docs", category: "CS" }
                }
            ],
            tasks: [],
            activity: { readCount: 1, vocabCount: 0 },
            activityHistory: [
                { _id: "act_1", type: "read", title: "Systems Thinking", completedAt: dec4Noon }
            ]
        });

        assert.equal(d.dayCounts["2026-12-01"], 1);
        assert.equal(d.dayCounts["2026-12-04"], 3);
        assert.equal(d.dayCounts["2026-12-03"], undefined);
    });

    it("preserves multiline notes in unified activities and omits whitespace-only notes", async () => {
        const { toUnifiedActivities } = await loadClientModule("unifiedActivity.js");

        const unified = toUnifiedActivities([
            {
                _id: "a_multi",
                source: "manual",
                status: "completed",
                actualMinutes: 40,
                note: "9km.\nFelt much better after the run.\nGood start to the day.",
                completedAt: "2026-12-04T12:00:00.000Z",
                taskId: { title: "Morning Run", category: "Fitness" }
            },
            {
                _id: "a_empty",
                source: "shift",
                status: "completed",
                actualMinutes: 20,
                note: "   \n ",
                completedAt: "2026-12-04T14:00:00.000Z",
                taskId: { title: "Quick Stretch", category: "Fitness" }
            }
        ]);

        const withNote = unified.find((e) => e.id === "a_multi");
        const withoutNote = unified.find((e) => e.id === "a_empty");

        assert.equal(
            withNote.note,
            "9km.\nFelt much better after the run.\nGood start to the day."
        );
        assert.equal(withoutNote.note, "");
    });

    it("reads action.note consistently for both SHIFT and manual actions", async () => {
        const { toUnifiedActivities } = await loadClientModule("unifiedActivity.js");

        const unified = toUnifiedActivities([
            {
                _id: "shift_with_note",
                source: "shift",
                status: "completed",
                actualMinutes: 20,
                note: "SHIFT flow note",
                completedAt: "2026-12-04T10:00:00.000Z",
                taskId: { title: "Focus Block", category: "CS" }
            },
            {
                _id: "manual_with_note",
                source: "manual",
                status: "completed",
                actualMinutes: 30,
                note: "Manual flow note",
                completedAt: "2026-12-04T12:00:00.000Z",
                taskId: { title: "Morning Run", category: "Fitness" }
            }
        ]);

        const shiftItem = unified.find((e) => e.id === "shift_with_note");
        const manualItem = unified.find((e) => e.id === "manual_with_note");

        assert.equal(shiftItem.note, "SHIFT flow note");
        assert.equal(shiftItem.action.note, "SHIFT flow note");
        assert.equal(manualItem.note, "Manual flow note");
        assert.equal(manualItem.action.note, "Manual flow note");
    });

    it("parses date-only YYYY-MM-DD completedAt in backend helper without UTC shift", () => {
        const res = parseManualActionPayload({
            taskId: "task123",
            actualMinutes: 30,
            completedAt: "2026-12-04",
            note: "Line 1\nLine 2"
        });
        assert.equal(res.error, null);
        assert.equal(res.completedAt.getFullYear(), 2026);
        assert.equal(res.completedAt.getMonth(), 11);
        assert.equal(res.completedAt.getDate(), 4);
        assert.equal(res.note, "Line 1\nLine 2");
    });
});
