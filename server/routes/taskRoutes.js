const express = require("express");
const Task = require("../models/Task");

const router = express.Router();

// CREATE
router.post("/", async (req, res) => {
    try {
        const estimatedTime = Number(req.body.estimatedTime);
        if (!Number.isFinite(estimatedTime) || estimatedTime <= 0) {
            return res.status(400).json({ error: "Estimated time must be greater than 0" });
        }

        const task = await Task.create({
            title: req.body.title,
            category: req.body.category,
            estimatedTime,
            priority: req.body.priority,
            effort: req.body.effort,
            type: req.body.type,
            user: req.userId
        });

        res.status(201).json(task);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

// GET TASKS (this user only)
router.get("/", async (req, res) => {
    try {
        const tasks = await Task.find({
            user: req.userId,
            status: { $ne: "deleted" }
        });

        res.json(tasks);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// UPDATE
router.put("/:id", async (req, res) => {
    try {
        // Never let the client reassign ownership.
        const { user, incrementCompletion, ...updates } = req.body;

        // Permanent tasks stay active; completing one just bumps the tally.
        const update = incrementCompletion
            ? { $inc: { completionCount: 1 } }
            : updates;

        const task = await Task.findOneAndUpdate(
            { _id: req.params.id, user: req.userId },
            update,
            { returnDocument: "after", runValidators: true }
        );

        if (!task) {
            return res.status(404).json({
                error: "Task not found"
            });
        }

        res.json(task);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

// SOFT DELETE
router.delete("/:id", async (req, res) => {
    try {
        const task = await Task.findOneAndUpdate(
            { _id: req.params.id, user: req.userId },
            { status: "deleted" },
            { returnDocument: "after" }
        );

        if (!task) {
            return res.status(404).json({
                error: "Task not found"
            });
        }

        res.json({
            message: "Task deleted successfully",
            task
        });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

module.exports = router;
