import { useCallback, useEffect, useRef, useState } from "react";
import {
    QUOTE_INTERVAL_MS,
    QUOTE_STORAGE_KEY,
    getActiveQuoteState
} from "../services/quotes";

const EXIT_MS = 220;
const ENTER_MS = 320;

export default function QuoteHero() {
    const [quoteState, setQuoteState] = useState(() => getActiveQuoteState());
    const [phase, setPhase] = useState("idle"); // "idle" | "exiting" | "entering"

    const stateRef = useRef(quoteState);
    const transitioningRef = useRef(false);
    const timersRef = useRef({ exit: null, enter: null, expiry: null });

    useEffect(() => {
        stateRef.current = quoteState;
    }, [quoteState]);

    const clearTransitionTimers = useCallback(() => {
        if (timersRef.current.exit) {
            clearTimeout(timersRef.current.exit);
            timersRef.current.exit = null;
        }
        if (timersRef.current.enter) {
            clearTimeout(timersRef.current.enter);
            timersRef.current.enter = null;
        }
    }, []);

    const transitionToQuote = useCallback(
        (nextState) => {
            const reduced =
                typeof window !== "undefined" &&
                window.matchMedia("(prefers-reduced-motion: reduce)").matches;

            if (reduced) {
                setQuoteState(nextState);
                setPhase("idle");
                return;
            }

            clearTransitionTimers();
            transitioningRef.current = true;
            setPhase("exiting");

            timersRef.current.exit = setTimeout(() => {
                setQuoteState(nextState);
                setPhase("entering");

                timersRef.current.enter = setTimeout(() => {
                    setPhase("idle");
                    transitioningRef.current = false;
                }, ENTER_MS);
            }, EXIT_MS);
        },
        [clearTransitionTimers]
    );

    const checkAndRotate = useCallback(() => {
        if (transitioningRef.current) return;
        const next = getActiveQuoteState();
        if (next.index !== stateRef.current.index) {
            transitionToQuote(next);
        } else if (next.activatedAt !== stateRef.current.activatedAt) {
            setQuoteState(next);
        }
    }, [transitionToQuote]);

    useEffect(() => {
        const elapsed = Math.max(0, Date.now() - quoteState.activatedAt);
        const remaining = Math.max(0, QUOTE_INTERVAL_MS - elapsed);

        timersRef.current.expiry = setTimeout(checkAndRotate, remaining);

        const onVisibilityChange = () => {
            if (!document.hidden) {
                checkAndRotate();
            }
        };

        const onStorage = (e) => {
            if (e.key === QUOTE_STORAGE_KEY) {
                checkAndRotate();
            }
        };

        document.addEventListener("visibilitychange", onVisibilityChange);
        window.addEventListener("storage", onStorage);

        return () => {
            if (timersRef.current.expiry) {
                clearTimeout(timersRef.current.expiry);
                timersRef.current.expiry = null;
            }
            document.removeEventListener("visibilitychange", onVisibilityChange);
            window.removeEventListener("storage", onStorage);
        };
    }, [quoteState.activatedAt, checkAndRotate]);

    useEffect(() => () => clearTransitionTimers(), [clearTransitionTimers]);

    const text = quoteState.quote || "";
    const lengthClass =
        text.length > 60
            ? " now-quote--long"
            : text.length > 32
            ? " now-quote--medium"
            : "";
    const phaseClass = phase !== "idle" ? ` is-${phase}` : "";

    return (
        <div className="hero now-quote-hero">
            <h1 className={`now-quote${lengthClass}${phaseClass}`}>
                {text}
            </h1>
        </div>
    );
}
