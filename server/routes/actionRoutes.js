const express = require("express");
const Action = require("../models/Action");
const Session = require("../models/Session");
const Task = require("../models/Task");
const {
    escapeRegex,
    parseManualActionPayload,
    getManualTaskCompletionUpdate
} = require("../services/manualActionHelper");

const router = express.Router();

// START ACTION
router.post("/", async (req, res) => {
    try {
        const { sessionId, taskId } = req.body;

        // Confirm the referenced session and task belong to this user
        // before creating an action against them.
        const [session, task] = await Promise.all([
            Session.findOne({ _id: sessionId, user: req.userId }),
            Task.findOne({ _id: taskId, user: req.userId })
        ]);

        if (!session || !task) {
            return res.status(404).json({
                error: "Session or task not found"
            });
        }

        const action = await Action.create({
            sessionId,
            taskId,
            source: "shift",
            status: "started",
            user: req.userId
        });

        res.status(201).json(action);
    } catch (error) {
        res.status(400).json({
            error: error.message
        });
    }
});

// MANUAL COMPLETED ACTION — record a task the user finished outside SHIFT.
// Supports either selecting an existing task (taskId) or creating/reusing a
// task under an existing category (title + category), without requiring
// planning fields like priority, effort, or task type.
router.post("/manual", async (req, res) => {
    try {
        const parsed = parseManualActionPayload(req.body);
        if (parsed.error) {
            return res.status(400).json({ error: parsed.error });
        }

        let task = null;

        if (parsed.taskId) {
            task = await Task.findOne({
                _id: parsed.taskId,
                user: req.userId,
                status: { $ne: "deleted" }
            });

            if (!task) {
                return res.status(404).json({ error: "Selected task not found." });
            }

            const taskUpdate = getManualTaskCompletionUpdate(task);
            if (taskUpdate) {
                task = await Task.findByIdAndUpdate(task._id, taskUpdate, {
                    returnDocument: "after"
                });
            }
        } else {
            // Avoid creating duplicate tasks with the same name inside the same category.
            const safeCategory = escapeRegex(parsed.category);
            const safeTitle = escapeRegex(parsed.title);

            task = await Task.findOne({
                user: req.userId,
                status: { $ne: "deleted" },
                category: new RegExp(`^${safeCategory}$`, "i"),
                title: new RegExp(`^${safeTitle}$`, "i")
            });

            if (task) {
                const taskUpdate = getManualTaskCompletionUpdate(task);
                if (taskUpdate) {
                    task = await Task.findByIdAndUpdate(task._id, taskUpdate, {
                        returnDocument: "after"
                    });
                }
            } else {
                const taskStatus = parsed.type === "permanent" ? "active" : "completed";
                task = await Task.create({
                    user: req.userId,
                    title: parsed.title,
                    category: parsed.category,
                    estimatedTime: parsed.durationMinutes,
                    priority: parsed.priority,
                    effort: parsed.effort,
                    type: parsed.type,
                    status: taskStatus,
                    completionCount: parsed.type === "permanent" ? 1 : 0
                });
            }
        }

        const action = await Action.create({
            user: req.userId,
            taskId: task._id,
            sessionId: null,
            source: "manual",
            status: "completed",
            feedback: null,
            note: parsed.note,
            startedAt: parsed.completedAt,
            completedAt: parsed.completedAt,
            actualMinutes: parsed.durationMinutes
        });

        // Populate taskId so the response mirrors GET /actions shape.
        const populated = await Action.findById(action._id).populate("taskId");
        res.status(201).json(populated);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

// UPDATE ACTION
router.put("/:id", async (req, res) => {
    try {
        // Never let the client reassign ownership.
        const { user, ...updates } = req.body;

        const action = await Action.findOne({
            _id: req.params.id,
            user: req.userId
        });

        if (!action) {
            return res.status(404).json({
                error: "Action not found"
            });
        }

        // Idempotent completion: once an action is completed, its actualMinutes
        // and completedAt are authoritative. A duplicate/retried "complete"
        // (double-tap, flaky network) must not rewrite them with a slightly
        // different reading. Feedback and note can still be updated afterwards.
        if (action.status === "completed" && updates.status === "completed") {
            delete updates.status;
            delete updates.completedAt;
            delete updates.actualMinutes;
        }

        // Validate actualMinutes when supplied: a finite, non-negative number.
        // Anything else is dropped rather than persisted as garbage.
        if ("actualMinutes" in updates) {
            const m = Number(updates.actualMinutes);
            if (Number.isFinite(m) && m >= 0) {
                updates.actualMinutes = Math.round(m);
            } else {
                delete updates.actualMinutes;
            }
        }

        if ("note" in updates) {
            if (typeof updates.note === "string") {
                updates.note = updates.note.trim().slice(0, 1000);
            } else {
                delete updates.note;
            }
        }

        Object.assign(action, updates);
        await action.save();

        res.json(action);
    } catch (error) {
        res.status(400).json({
            error: error.message
        });
    }
});

// GET ACTION HISTORY (this user only)
router.get("/", async (req, res) => {
    try {
        const actions = await Action.find({ user: req.userId })
            .populate("sessionId")
            .populate("taskId")
            .sort({ createdAt: -1 });

        res.json(actions);
    } catch (error) {
        res.status(500).json({
            error: error.message
        });
    }
});

// THE LIVE ACTION — the single "started" action fresh enough to still be in
// motion. Used to mirror the focus lock onto the user's other devices.
// ponytail: 90-min freshness window so a day-old stuck "started" action
// doesn't re-lock a fresh session.
router.get("/live", async (req, res) => {
    try {
        const cutoff = new Date(Date.now() - 90 * 60 * 1000);
        const action = await Action.findOne({
            user: req.userId,
            status: "started",
            startedAt: { $gte: cutoff }
        })
            .sort({ startedAt: -1 })
            .populate("taskId");

        res.json(action || null);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// A single action — lets a device check whether a lock it's holding was
// resolved on another device.
router.get("/:id", async (req, res) => {
    try {
        const action = await Action.findOne({
            _id: req.params.id,
            user: req.userId
        }).populate("taskId");

        if (!action) {
            return res.status(404).json({ error: "Action not found" });
        }

        res.json(action);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

module.exports = router;
