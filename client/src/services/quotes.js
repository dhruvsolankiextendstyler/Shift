export const QUOTE_STORAGE_KEY = "shift_quote_state";
export const QUOTE_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours

export const QUOTES = [
    "Karmanyava dhikaraste ma phaleshu kadachana.",
    "Ugly preparation days remain powerful all the time.",
    "Mr. Cohle knew exactly who he was; and thus, knew what he wanted.",
    "Silence is the key.",
    "Become friends with your course mates as soon as possible.",
    "Lord, protect me from my friends; I can take care of my enemies.",
    "Don't be in your cocoon.",
    "I am not here to play games.",
    "Better to be a warrior in a garden than a gardener in a war.",
    "You are not terribly important to me.",
    "The things that you own end up owning you.",
    "I don't wanna die without any scars.",
    "Sticking feathers up your butt doesn't make you a chicken.",
    "It's only after we've lost everything that we're free to do anything.",
    "I have got stuff to do.",
    "Don't be shitty to yourself. There's plenty of people out there that'll do that for you.",
    "Straight as an arrow, no sugar.",
    "I want to chase that moment.",
    "In the conditions of peace, the man attacks himself.",
    "Compare fights with academics and SSB shit. It's painful. Embrace it.",
    "It’s worth remembering that for any change to happen in your life, you must be wrong about something.",
    "For you are dust, and to dust we shall return.",
    "Well, it's a start.",
    "It's not for everyone. If you get it, you get it.",
    "You can do it like it's a great weight on you, or you can do it like it's part of the dance.",
    "A leader must know more than the men he commands.",
    "Cut the foreplay and just ask.",
    "Do anything. You are setting an example—good or bad.",
    "Depression can't hit a moving target.",
    "What a lovely surprise to finally discover how unlonely being alone can be.",
    "It's tough to put effort in without expecting returns. Do not expect.",
    "Such a privilege to be misunderstood, and not explaining.",
    "A candle doesn't lose anything by lighting another candle.",
    "Nothing is for free. If it is not costing you money, it costs you health, peace or time.",
    "Be a man she cannot out-man.",
    "Good, better, best. Never let it rest.",
    "It's not about caring. It's about winning.",
    "I am against having emotions, never against using them.",
    "No one is another me.",
    "Sometimes the good guys have to do bad things to make the bad guys pay.",
    "Originality is just undetected plagiarism.",
    "Veni, vidi, vici.",
    "Mental toughness is a perishable skill.",
    "Pain doesn't allow you to think rationally.",
    "Outwork your self-doubt.",
    "I know of no better life purpose than to perish in attempting the great and impossible.",
    "Nature doesn't punish the evil. It punishes the weak.",
    "Make Sunday the longest day of the week.",
    "Embrace the discipline.",
    "Choose the unglamorous side.",
    "If you succeed, you will be a dream for others.",
    "You need more 'phone off' periods. Just don't switch it on.",
    "Earn it while you can.",
    "Too much too soon is a recipe for disaster.",
    "Balls > brain.",
    "For now, we clap for others and show love.",
    "Diminishing marginal utility.",
    "If they don't call, they don't call.",
    "Jeet gaya to zindagi badlegi, warna main."
];

// Pure state resolver for 12-hour quote persistence and sequential rotation.
// Returns { index, activatedAt, changed, shouldPersist }.
export function resolveQuoteState(
    storedState,
    nowMs = Date.now(),
    totalQuotes = QUOTES.length
) {
    if (!totalQuotes || totalQuotes <= 0) {
        return { index: 0, activatedAt: nowMs, changed: false, shouldPersist: false };
    }

    const validStored =
        storedState &&
        typeof storedState === "object" &&
        Number.isInteger(storedState.index) &&
        storedState.index >= 0 &&
        storedState.index < totalQuotes &&
        typeof storedState.activatedAt === "number" &&
        Number.isFinite(storedState.activatedAt) &&
        storedState.activatedAt > 0;

    if (!validStored) {
        return {
            index: 0,
            activatedAt: nowMs,
            changed: false,
            shouldPersist: true
        };
    }

    // If local clock shifted backwards, preserve the active quote and re-anchor.
    if (nowMs < storedState.activatedAt) {
        return {
            index: storedState.index,
            activatedAt: nowMs,
            changed: false,
            shouldPersist: true
        };
    }

    const elapsed = nowMs - storedState.activatedAt;
    if (elapsed < QUOTE_INTERVAL_MS) {
        return {
            index: storedState.index,
            activatedAt: storedState.activatedAt,
            changed: false,
            shouldPersist: false
        };
    }

    const nextIndex = (storedState.index + 1) % totalQuotes;
    return {
        index: nextIndex,
        activatedAt: nowMs,
        changed: true,
        shouldPersist: true
    };
}

export function readStoredQuoteState(storage) {
    const store =
        storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return null;
    try {
        const raw = store.getItem(QUOTE_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export function writeStoredQuoteState(state, storage) {
    const store =
        storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return;
    try {
        store.setItem(
            QUOTE_STORAGE_KEY,
            JSON.stringify({
                index: state.index,
                activatedAt: state.activatedAt
            })
        );
    } catch {
        // Ignore storage quota/private-mode write failures cleanly
    }
}

export function getActiveQuoteState(nowMs = Date.now(), storage) {
    const stored = readStoredQuoteState(storage);
    const resolved = resolveQuoteState(stored, nowMs, QUOTES.length);
    if (resolved.shouldPersist) {
        writeStoredQuoteState(resolved, storage);
    }
    return {
        index: resolved.index,
        activatedAt: resolved.activatedAt,
        changed: resolved.changed,
        quote: QUOTES[resolved.index]
    };
}
