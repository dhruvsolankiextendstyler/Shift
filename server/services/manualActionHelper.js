function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Parse a required duration input into a rounded positive integer of minutes.
function parseRequiredMinutes(rawValue) {
    if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
        return { value: null, error: "Time spent in minutes is required." };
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
//   1. Selecting an existing task by taskId (with required duration & optional note)
//   2. Creating/reusing a task by category + title (with required duration & optional note)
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

    let resolvedAt = new Date();
    if (completedAt) {
        if (typeof completedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(completedAt.trim())) {
            const [y, m, d] = completedAt.trim().split("-").map(Number);
            resolvedAt = new Date(y, m - 1, d, 12, 0, 0);
        } else {
            resolvedAt = new Date(completedAt);
        }
    }
    if (Number.isNaN(resolvedAt.getTime())) {
        return { error: "Invalid completedAt date." };
    }

    const rawDuration =
        actualMinutes !== undefined && actualMinutes !== null && actualMinutes !== ""
            ? actualMinutes
            : duration !== undefined && duration !== null && duration !== ""
            ? duration
            : estimatedTime;

    const parsedMinutes = parseRequiredMinutes(rawDuration);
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
            error: "Please select an existing task or provide a category and new task name."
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
    parseOptionalMinutes: parseRequiredMinutes,
    parseRequiredMinutes,
    parseManualActionPayload,
    getManualTaskCompletionUpdate
};
