// Surgical pull-to-refresh guard for mobile browsers where CSS
// overscroll-behavior-y alone can still allow swipe-down refreshes (e.g. from
// non-scrollable headers, short views, or WebViews). Never calls
// preventDefault() globally: vertical scrolling, horizontal swipes, pinch-zoom,
// and scrolling inside modals, dropdowns, or textareas stay untouched.

export function isScrollableY(
    el,
    getStyle = (node) =>
        typeof window !== "undefined" && typeof window.getComputedStyle === "function"
            ? window.getComputedStyle(node)
            : null
) {
    if (!el || el.nodeType !== 1) return false;
    if (el.scrollHeight <= el.clientHeight) return false;
    const overflowY = getStyle(el)?.overflowY;
    return overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
}

export function hasVerticalScrollRoomAbove(
    target,
    doc = typeof document !== "undefined" ? document : null,
    win = typeof window !== "undefined" ? window : null,
    getStyle
) {
    if (!doc) return false;

    const rootScroller = doc.scrollingElement || doc.documentElement;
    if ((rootScroller && rootScroller.scrollTop > 0) || (win && win.scrollY > 0)) {
        return true;
    }

    const resolveStyle =
        getStyle ||
        (win && typeof win.getComputedStyle === "function"
            ? (node) => win.getComputedStyle(node)
            : undefined);

    let cur =
        target && target.nodeType === 1
            ? target
            : target && target.parentElement
              ? target.parentElement
              : null;

    while (cur && cur !== doc.documentElement) {
        if (cur.scrollTop > 0 && isScrollableY(cur, resolveStyle)) {
            return true;
        }
        cur = cur.parentElement;
    }

    return false;
}

export function shouldBlockPullToRefresh({
    startedAtTop,
    hasScrollRoomAbove,
    dx,
    dy,
    stepDy,
    touchCount = 1,
    skip = false
}) {
    if (skip || touchCount !== 1 || !startedAtTop || hasScrollRoomAbove) {
        return false;
    }
    if (dy <= 6 || stepDy <= 0) {
        return false;
    }
    return dy > Math.abs(dx) * 1.25;
}

function isExcludedTarget(target) {
    return (
        typeof Element !== "undefined" &&
        target instanceof Element &&
        Boolean(target.closest('.slide-confirm, input[type="range"]'))
    );
}

export function installPullToRefreshGuard(
    doc = typeof document !== "undefined" ? document : null,
    win = typeof window !== "undefined" ? window : null
) {
    if (!doc || !win) return () => {};

    let active = false;
    let skip = false;
    let startedAtTop = false;
    let startX = 0;
    let startY = 0;
    let prevY = 0;

    const reset = () => {
        active = false;
        skip = false;
        startedAtTop = false;
    };

    const onTouchStart = (e) => {
        if (!e.touches || e.touches.length !== 1) {
            reset();
            return;
        }
        active = true;
        skip = isExcludedTarget(e.target);
        startedAtTop = !skip && !hasVerticalScrollRoomAbove(e.target, doc, win);
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        prevY = startY;
    };

    const onTouchMove = (e) => {
        if (!active || skip || !e.touches || e.touches.length !== 1) return;

        const currentX = e.touches[0].clientX;
        const currentY = e.touches[0].clientY;
        const dx = currentX - startX;
        const dy = currentY - startY;
        const stepDy = currentY - prevY;
        prevY = currentY;

        const hasScrollRoomAbove = hasVerticalScrollRoomAbove(e.target, doc, win);
        if (hasScrollRoomAbove) {
            // Once any container scrolls down during this touch, never block
            // scrolling back up in the same gesture.
            startedAtTop = false;
            return;
        }

        if (
            shouldBlockPullToRefresh({
                startedAtTop,
                hasScrollRoomAbove,
                dx,
                dy,
                stepDy,
                touchCount: e.touches.length,
                skip
            }) &&
            e.cancelable
        ) {
            e.preventDefault();
        }
    };

    doc.addEventListener("touchstart", onTouchStart, { passive: true });
    doc.addEventListener("touchmove", onTouchMove, { passive: false });
    doc.addEventListener("touchend", reset, { passive: true });
    doc.addEventListener("touchcancel", reset, { passive: true });

    return () => {
        doc.removeEventListener("touchstart", onTouchStart);
        doc.removeEventListener("touchmove", onTouchMove);
        doc.removeEventListener("touchend", reset);
        doc.removeEventListener("touchcancel", reset);
    };
}
