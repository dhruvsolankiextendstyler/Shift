function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Parse an optional duration input into a rounded positive integer of minutes,
// or null when intentionally omitted. Throws/returns error for invalid values.
function parseOptionalMinutes(rawValue) {
    if (rawValue === undefined || rawValue === null || rawValue === "") {
        return { value: null, error: null };
    }

    const num = Number(rawValue);
    if (!Number.isFinite(num) || num <= 0 || num > 1440) {
        return {
            value: null,
            error: "Duration must be between 1 and 1440 minutes."
        };
    }

    return { value: Math.round(num), error: null };
}

// Validates and normalizes the POST /api/actions/manual request body.
// Supports:
//   1. Selecting an existing task by taskId (with optional duration & completedAt)
//   2. Creating/reusing a task by category + title (with optional duration & completedAt)
function parseManualActionPayload(body = {}) {
    const {
        taskId,
        title,
        category,
        estimatedTime,
        actualMinutes,
        duration,
        priority,
        effort,
        type,
        completedAt,
        note
    } = body;

    const resolvedAt = completedAt ? new Date(completedAt) : new Date();
    if (Number.isNaN(resolvedAt.getTime())) {
        return { error: "Invalid completedAt date." };
    }

    const rawDuration =
        actualMinutes !== undefined
            ? actualMinutes
            : duration !== undefined
            ? duration
            : estimatedTime;

    const parsedMinutes = parseOptionalMinutes(rawDuration);
    if (parsedMinutes.error) {
        return { error: parsedMinutes.error };
    }

    const trimmedTaskId =
        typeof taskId === "string" && taskId.trim() ? taskId.trim() : null;
    const trimmedCategory =
        typeof category === "string" ? category.trim() : "";
    const trimmedTitle = typeof title === "string" ? title.trim() : "";
    const trimmedNote =
        typeof note === "string" ? note.trim().slice(0, 1000) : "";

    if (!trimmedTaskId && (!trimmedTitle || !trimmedCategory)) {
        return {
            error: "Select an existing task or provide a category and new task name."
        };
    }

    return {
        error: null,
        taskId: trimmedTaskId,
        title: trimmedTitle,
        category: trimmedCategory,
        durationMinutes: parsedMinutes.value,
        note: trimmedNote,
        priority: ["low", "medium", "high"].includes(priority)
            ? priority
            : "medium",
        effort: ["low", "medium", "high"].includes(effort)
            ? effort
            : "medium",
        type: type === "permanent" ? "permanent" : "oneoff",
        completedAt: resolvedAt
    };
}

// Determines how an existing Task document should be updated when manually
// logged as completed.
function getManualTaskCompletionUpdate(task) {
    if (!task) return null;
    if (task.type === "permanent") {
        return { $inc: { completionCount: 1 } };
    }
    if (task.status !== "completed") {
        return { status: "completed" };
    }
    return null;
}

module.exports = {
    escapeRegex,
    parseOptionalMinutes,
    parseManualActionPayload,
    getManualTaskCompletionUpdate
};
