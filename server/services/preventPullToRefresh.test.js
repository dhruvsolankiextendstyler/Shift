const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const loadGuard = () =>
    import(
        pathToFileURL(
            path.join(__dirname, "../../client/src/services/preventPullToRefresh.js")
        ).href
    );

function createFakeEnv({ rootScrollTop = 0, scrollY = 0, listeners = {} } = {}) {
    const docEl = { nodeType: 1, scrollTop: rootScrollTop, parentElement: null };
    const doc = {
        documentElement: docEl,
        scrollingElement: docEl,
        addEventListener(type, fn) {
            listeners[type] = fn;
        },
        removeEventListener(type, fn) {
            if (listeners[type] === fn) delete listeners[type];
        }
    };
    const win = { scrollY };
    return { doc, win, docEl, listeners };
}

describe("Pull-to-refresh prevention guard", () => {
    it("blocks vertical pull-down when at the top of page and scroll containers", async () => {
        const { shouldBlockPullToRefresh, installPullToRefreshGuard } = await loadGuard();

        assert.equal(
            shouldBlockPullToRefresh({
                startedAtTop: true,
                hasScrollRoomAbove: false,
                dx: 2,
                dy: 24,
                stepDy: 8
            }),
            true
        );

        const { doc, win, listeners } = createFakeEnv();
        const uninstall = installPullToRefreshGuard(doc, win);
        const target = {
            nodeType: 1,
            scrollTop: 0,
            scrollHeight: 500,
            clientHeight: 500,
            parentElement: doc.documentElement
        };

        let prevented = false;
        listeners.touchstart({ touches: [{ clientX: 100, clientY: 100 }], target });
        listeners.touchmove({
            touches: [{ clientX: 102, clientY: 120 }],
            target,
            cancelable: true,
            preventDefault() {
                prevented = true;
            }
        });
        assert.equal(prevented, true);

        uninstall();
        assert.equal(listeners.touchmove, undefined);
    });

    it("never blocks upward swipes (scrolling down the page)", async () => {
        const { installPullToRefreshGuard } = await loadGuard();
        const { doc, win, listeners } = createFakeEnv();
        const uninstall = installPullToRefreshGuard(doc, win);
        const target = {
            nodeType: 1,
            scrollTop: 0,
            scrollHeight: 1200,
            clientHeight: 600,
            parentElement: doc.documentElement
        };

        let prevented = false;
        listeners.touchstart({ touches: [{ clientX: 100, clientY: 300 }], target });
        listeners.touchmove({
            touches: [{ clientX: 100, clientY: 240 }],
            target,
            cancelable: true,
            preventDefault() {
                prevented = true;
            }
        });
        assert.equal(prevented, false);
        uninstall();
    });

    it("preserves horizontal swipe gestures for Embla / Downtime / Friends", async () => {
        const { shouldBlockPullToRefresh, installPullToRefreshGuard } = await loadGuard();

        assert.equal(
            shouldBlockPullToRefresh({
                startedAtTop: true,
                hasScrollRoomAbove: false,
                dx: 45,
                dy: 10,
                stepDy: 4
            }),
            false
        );

        const { doc, win, listeners } = createFakeEnv();
        const uninstall = installPullToRefreshGuard(doc, win);
        const target = {
            nodeType: 1,
            scrollTop: 0,
            scrollHeight: 800,
            clientHeight: 800,
            parentElement: doc.documentElement
        };

        let prevented = false;
        listeners.touchstart({ touches: [{ clientX: 200, clientY: 200 }], target });
        listeners.touchmove({
            touches: [{ clientX: 140, clientY: 212 }],
            target,
            cancelable: true,
            preventDefault() {
                prevented = true;
            }
        });
        assert.equal(prevented, false);
        uninstall();
    });

    it("preserves scrolling back up inside modals, dropdowns, textareas, and scrolled pages", async () => {
        const { hasVerticalScrollRoomAbove, installPullToRefreshGuard } = await loadGuard();

        const { doc, win, listeners } = createFakeEnv();
        const modalPanel = {
            nodeType: 1,
            scrollTop: 80,
            scrollHeight: 900,
            clientHeight: 400,
            parentElement: doc.documentElement
        };
        const insideModalText = {
            nodeType: 1,
            scrollTop: 0,
            scrollHeight: 40,
            clientHeight: 40,
            parentElement: modalPanel
        };

        assert.equal(
            hasVerticalScrollRoomAbove(insideModalText, doc, win, () => ({ overflowY: "auto" })),
            true
        );

        // Simulate starting a scroll-up gesture while root is scrolled, then hitting scrollTop = 0 mid-gesture
        win.scrollY = 120;
        doc.scrollingElement.scrollTop = 120;

        let prevented = false;
        const uninstall = installPullToRefreshGuard(doc, win);
        listeners.touchstart({ touches: [{ clientX: 100, clientY: 100 }], target: insideModalText });

        win.scrollY = 0;
        doc.scrollingElement.scrollTop = 0;
        listeners.touchmove({
            touches: [{ clientX: 100, clientY: 220 }],
            target: insideModalText,
            cancelable: true,
            preventDefault() {
                prevented = true;
            }
        });
        assert.equal(prevented, false);
        uninstall();

        // Also verify scrolled ancestor container (modal/dropdown/textarea) with window.scrollY === 0 is never blocked
        const prevWindow = globalThis.window;
        globalThis.window = { getComputedStyle: () => ({ overflowY: "auto" }) };
        try {
            win.scrollY = 0;
            doc.scrollingElement.scrollTop = 0;
            modalPanel.scrollTop = 60;

            let preventedAncestor = false;
            const uninstallAncestor = installPullToRefreshGuard(doc, win);
            listeners.touchstart({ touches: [{ clientX: 100, clientY: 100 }], target: insideModalText });
            listeners.touchmove({
                touches: [{ clientX: 100, clientY: 160 }],
                target: insideModalText,
                cancelable: true,
                preventDefault() {
                    preventedAncestor = true;
                }
            });
            assert.equal(preventedAncestor, false);
            uninstallAncestor();
        } finally {
            globalThis.window = prevWindow;
        }
    });

    it("does not block pinch zoom or slider controls", async () => {
        const { shouldBlockPullToRefresh } = await loadGuard();

        assert.equal(
            shouldBlockPullToRefresh({
                startedAtTop: true,
                hasScrollRoomAbove: false,
                dx: 0,
                dy: 30,
                stepDy: 10,
                touchCount: 2
            }),
            false
        );

        assert.equal(
            shouldBlockPullToRefresh({
                startedAtTop: true,
                hasScrollRoomAbove: false,
                dx: 0,
                dy: 30,
                stepDy: 10,
                skip: true
            }),
            false
        );
    });
});
