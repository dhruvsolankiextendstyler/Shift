const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const loadQuotesModule = () =>
    import(pathToFileURL(path.join(__dirname, "../../client/src/services/quotes.js")).href);

function createMemoryStorage() {
    const store = new Map();
    return {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
    };
}

describe("Now page rotating quote system", () => {
    it("includes all 59 curated quotes with exact text and 12-hour interval", async () => {
        const { QUOTES, QUOTE_INTERVAL_MS } = await loadQuotesModule();

        assert.equal(QUOTE_INTERVAL_MS, 12 * 60 * 60 * 1000);
        assert.equal(QUOTES.length, 59);
        assert.equal(QUOTES[0], "Karmanyava dhikaraste ma phaleshu kadachana.");
        assert.equal(
            QUOTES[20],
            "It’s worth remembering that for any change to happen in your life, you must be wrong about something."
        );
        assert.equal(QUOTES[27], "Do anything. You are setting an example—good or bad.");
        assert.equal(QUOTES[48], "Embrace the discipline.");
        assert.equal(QUOTES[58], "Jeet gaya to zindagi badlegi, warna main.");
        assert.ok(QUOTES.every((q) => typeof q === "string" && q.trim().length > 0));
    });

    it("initializes cleanly on first visit and keeps the same quote across refreshes within 12 hours", async () => {
        const { getActiveQuoteState, QUOTES, QUOTE_INTERVAL_MS } = await loadQuotesModule();
        const storage = createMemoryStorage();

        const t0 = 1_760_000_000_000;
        const first = getActiveQuoteState(t0, storage);
        assert.equal(first.index, 0);
        assert.equal(first.quote, QUOTES[0]);
        assert.equal(first.activatedAt, t0);
        assert.equal(first.changed, false);

        // Refresh immediately, 6 hours later, and 11h59m59s later -> identical quote
        for (const offset of [0, 6 * 3600 * 1000, QUOTE_INTERVAL_MS - 1]) {
            const repeat = getActiveQuoteState(t0 + offset, storage);
            assert.equal(repeat.index, 0);
            assert.equal(repeat.quote, QUOTES[0]);
            assert.equal(repeat.activatedAt, t0);
            assert.equal(repeat.changed, false);
        }
    });

    it("advances to the next quote after 12 hours and persists the new active window", async () => {
        const { getActiveQuoteState, QUOTES, QUOTE_INTERVAL_MS } = await loadQuotesModule();
        const storage = createMemoryStorage();

        const t0 = 1_760_000_000_000;
        getActiveQuoteState(t0, storage);

        const t1 = t0 + QUOTE_INTERVAL_MS;
        const second = getActiveQuoteState(t1, storage);
        assert.equal(second.index, 1);
        assert.equal(second.quote, QUOTES[1]);
        assert.equal(second.activatedAt, t1);
        assert.equal(second.changed, true);

        // Subsequent refresh within the next 12 hours stays on quote 1
        const stillSecond = getActiveQuoteState(t1 + 3600 * 1000, storage);
        assert.equal(stillSecond.index, 1);
        assert.equal(stillSecond.quote, QUOTES[1]);
        assert.equal(stillSecond.activatedAt, t1);
        assert.equal(stillSecond.changed, false);
    });

    it("loops back to the first quote after the final quote expires", async () => {
        const {
            getActiveQuoteState,
            writeStoredQuoteState,
            QUOTES,
            QUOTE_INTERVAL_MS
        } = await loadQuotesModule();
        const storage = createMemoryStorage();

        const t0 = 1_760_000_000_000;
        const lastIndex = QUOTES.length - 1;
        writeStoredQuoteState({ index: lastIndex, activatedAt: t0 }, storage);

        // Before 12 hours: remains on final quote
        const beforeExpiry = getActiveQuoteState(t0 + QUOTE_INTERVAL_MS - 1000, storage);
        assert.equal(beforeExpiry.index, lastIndex);
        assert.equal(beforeExpiry.quote, QUOTES[lastIndex]);
        assert.equal(beforeExpiry.changed, false);

        // At 12 hours: wraps back to index 0
        const wrapped = getActiveQuoteState(t0 + QUOTE_INTERVAL_MS, storage);
        assert.equal(wrapped.index, 0);
        assert.equal(wrapped.quote, QUOTES[0]);
        assert.equal(wrapped.activatedAt, t0 + QUOTE_INTERVAL_MS);
        assert.equal(wrapped.changed, true);
    });

    it("recovers safely from corrupt storage and backwards clock adjustments", async () => {
        const { getActiveQuoteState, QUOTE_STORAGE_KEY, resolveQuoteState, QUOTES } =
            await loadQuotesModule();
        const storage = createMemoryStorage();

        storage.setItem(QUOTE_STORAGE_KEY, "{not-valid-json");
        const t0 = 1_760_000_000_000;
        const recovered = getActiveQuoteState(t0, storage);
        assert.equal(recovered.index, 0);
        assert.equal(recovered.quote, QUOTES[0]);

        // Clock moved backwards -> keep active quote index, re-anchor timestamp
        const backwards = resolveQuoteState({ index: 5, activatedAt: t0 }, t0 - 5000, QUOTES.length);
        assert.equal(backwards.index, 5);
        assert.equal(backwards.activatedAt, t0 - 5000);
        assert.equal(backwards.changed, false);
        assert.equal(backwards.shouldPersist, true);
    });
});
