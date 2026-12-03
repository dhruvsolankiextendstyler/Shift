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

// Validates the progressive Category -> Task (-> New Task Name) -> Submit form.
export function validateManualTaskForm({
    category,
    selectedTaskChoice,
    newTaskTitle,
    durationMinutes
}) {
    const hasCategory = typeof category === "string" && category.trim().length > 0;
    if (!hasCategory) {
        return { isValid: false, error: "Select a category first.", durationError: "" };
    }

    const hasTaskChoice =
        typeof selectedTaskChoice === "string" && selectedTaskChoice.length > 0;
    if (!hasTaskChoice) {
        return { isValid: false, error: "Select a task or add a new one.", durationError: "" };
    }

    if (selectedTaskChoice === NEW_TASK_OPTION_VALUE) {
        const trimmedName =
            typeof newTaskTitle === "string" ? newTaskTitle.trim() : "";
        if (!trimmedName) {
            return { isValid: false, error: "Enter a name for the new task.", durationError: "" };
        }
    }

    if (
        durationMinutes !== undefined &&
        durationMinutes !== null &&
        String(durationMinutes).trim() !== ""
    ) {
        const mins = Number(durationMinutes);
        if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
            const msg = "Duration must be between 1 and 1440 minutes.";
            return {
                isValid: false,
                error: msg,
                durationError: msg
            };
        }
    }

    return { isValid: true, error: "", durationError: "" };
}
