export const NEW_TASK_OPTION_VALUE = "__new__";

// Extracts sorted, case-insensitively deduplicated category labels from non-deleted tasks.
export function extractTaskCategories(tasks = []) {
    const seen = new Map();
    for (const task of tasks) {
        if (!task || task.status === "deleted") continue;
        const raw = typeof task.category === "string" ? task.category.trim() : "";
        if (!raw) continue;
        const key = raw.toLowerCase();
        if (!seen.has(key)) {
            seen.set(key, raw);
        }
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// Returns tasks belonging to the selected category (non-deleted), deduplicated
// by title (preferring active tasks over completed if duplicates exist) and sorted.
export function getTasksForCategory(tasks = [], selectedCategory = "") {
    const normCat =
        typeof selectedCategory === "string"
            ? selectedCategory.trim().toLowerCase()
            : "";
    if (!normCat) return [];

    const byTitle = new Map();
    for (const task of tasks) {
        if (!task || task.status === "deleted") continue;
        const cat =
            typeof task.category === "string"
                ? task.category.trim().toLowerCase()
                : "";
        if (cat !== normCat) continue;

        const title = typeof task.title === "string" ? task.title.trim() : "";
        if (!title) continue;
        const titleKey = title.toLowerCase();

        const existing = byTitle.get(titleKey);
        if (!existing || (existing.status !== "active" && task.status === "active")) {
            byTitle.set(titleKey, task);
        }
    }

    return [...byTitle.values()].sort((a, b) =>
        (a.title || "").localeCompare(b.title || "")
    );
}

// Validates the progressive Category -> Task (-> New Task Name) -> Time -> Date flow.
// Note is optional.
export function validateManualTaskForm({
    category,
    selectedTaskChoice,
    newTaskTitle,
    durationMinutes,
    completedDate
}) {
    const hasCategory = typeof category === "string" && category.trim().length > 0;
    if (!hasCategory) {
        return {
            isValid: false,
            error: "Please select a category.",
            durationError: ""
        };
    }

    const hasTaskChoice =
        typeof selectedTaskChoice === "string" && selectedTaskChoice.length > 0;
    if (!hasTaskChoice) {
        return {
            isValid: false,
            error: "Please select a task or choose + Add New Task.",
            durationError: ""
        };
    }

    if (selectedTaskChoice === NEW_TASK_OPTION_VALUE) {
        const trimmedName =
            typeof newTaskTitle === "string" ? newTaskTitle.trim() : "";
        if (!trimmedName) {
            return {
                isValid: false,
                error: "Please enter a name for the new task.",
                durationError: ""
            };
        }
    }

    const rawDuration =
        durationMinutes === undefined || durationMinutes === null
            ? ""
            : String(durationMinutes).trim();
    if (!rawDuration) {
        return {
            isValid: false,
            error: "Please enter time spent in minutes.",
            durationError: ""
        };
    }

    const mins = Number(rawDuration);
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
        const msg = "Time spent must be between 1 and 1440 minutes.";
        return {
            isValid: false,
            error: msg,
            durationError: msg
        };
    }

    if (completedDate !== undefined && !String(completedDate || "").trim()) {
        return {
            isValid: false,
            error: "Please select a completion date.",
            durationError: ""
        };
    }

    return { isValid: true, error: "", durationError: "" };
}

// Builds the normalized request body for POST /api/actions/manual from the same
// state used by the modal UI. Populates `taskId` for existing tasks while also
// carrying `title`, `category`, and `estimatedTime` for full backend compatibility.
export function buildManualActionPayload({
    category,
    selectedTaskChoice,
    tasksInCategory = [],
    newTaskTitle = "",
    durationMinutes,
    note = "",
    completedDate
}) {
    const parsedMinutes = Math.round(Number(durationMinutes));
    const trimmedNote = typeof note === "string" ? note.trim().slice(0, 1000) : "";
    const [y, m, d] = String(completedDate || "").split("-").map(Number);
    const completedAt =
        Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)
            ? new Date(y, m - 1, d, 12, 0, 0).toISOString()
            : new Date(`${completedDate}T12:00:00`).toISOString();

    if (selectedTaskChoice === NEW_TASK_OPTION_VALUE) {
        return {
            category: category.trim(),
            title: newTaskTitle.trim(),
            estimatedTime: parsedMinutes,
            actualMinutes: parsedMinutes,
            note: trimmedNote,
            completedAt
        };
    }

    const pickedTask = tasksInCategory.find((t) => t._id === selectedTaskChoice);
    return {
        taskId: selectedTaskChoice,
        category: (pickedTask?.category || category || "").trim(),
        title: (pickedTask?.title || "").trim(),
        estimatedTime: parsedMinutes,
        actualMinutes: parsedMinutes,
        note: trimmedNote,
        completedAt
    };
}
