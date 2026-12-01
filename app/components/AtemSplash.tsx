"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Image from "next/image";

const ALWAYS_SHOW_IN_DEVELOPMENT = true;
const SESSION_KEY = "atem-intro-seen";

type SplashPhase = "black" | "entering" | "holding" | "exiting" | "done";

interface TimingConfig {
  blackMs: number;
  enterMs: number;
  holdMs: number;
  exitMs: number;
}

const MOBILE_TIMING: TimingConfig = {
  blackMs: 280,
  enterMs: 950,
  holdMs: 650,
  exitMs: 420,
};

const DESKTOP_TIMING: TimingConfig = {
  blackMs: 220,
  enterMs: 780,
  holdMs: 520,
  exitMs: 380,
};

export default function AtemSplash() {
  const [phase, setPhase] = useState<SplashPhase>("black");
  const [reducedMotion, setReducedMotion] = useState(false);
  const [timing, setTiming] = useState<TimingConfig>(MOBILE_TIMING);

  useEffect(() => {
    const isDev = process.env.NODE_ENV === "development";
    const shouldAlwaysShow = isDev && ALWAYS_SHOW_IN_DEVELOPMENT;

    let alreadySeen = false;
    try {
      alreadySeen = window.sessionStorage.getItem(SESSION_KEY) === "true";
    } catch {
      alreadySeen = false;
    }

    if (!shouldAlwaysShow && alreadySeen) {
      setPhase("done");
      return;
    }

    try {
      window.sessionStorage.setItem(SESSION_KEY, "true");
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }

    const htmlEl = document.documentElement;
    const bodyEl = document.body;
    const prevHtmlOverflow = htmlEl.style.overflow;
    const prevBodyOverflow = bodyEl.style.overflow;

    let scrollLocked = true;
    htmlEl.style.overflow = "hidden";
    bodyEl.style.overflow = "hidden";

    const unlockScroll = () => {
      if (!scrollLocked) return;
      scrollLocked = false;
      htmlEl.style.overflow = prevHtmlOverflow;
      bodyEl.style.overflow = prevBodyOverflow;
    };

    const timers: number[] = [];
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      setReducedMotion(true);
      timers.push(
        window.setTimeout(() => {
          setPhase("holding");
        }, 20),
        window.setTimeout(() => {
          setPhase("exiting");
        }, 220),
        window.setTimeout(() => {
          unlockScroll();
          setPhase("done");
        }, 400)
      );
    } else {
      const isDesktop = window.matchMedia("(min-width: 768px)").matches;
      const activeTiming = isDesktop ? DESKTOP_TIMING : MOBILE_TIMING;
      setTiming(activeTiming);

      const tEnter = activeTiming.blackMs;
      const tHold = tEnter + activeTiming.enterMs;
      const tExit = tHold + activeTiming.holdMs;
      const tDone = tExit + activeTiming.exitMs;

      timers.push(
        window.setTimeout(() => {
          setPhase("entering");
        }, tEnter),
        window.setTimeout(() => {
          setPhase("holding");
        }, tHold),
        window.setTimeout(() => {
          setPhase("exiting");
        }, tExit),
        window.setTimeout(() => {
          unlockScroll();
          setPhase("done");
        }, tDone)
      );
    }

    return () => {
      for (const id of timers) {
        window.clearTimeout(id);
      }
      unlockScroll();
    };
  }, []);

  if (phase === "done") {
    return null;
  }

  const splashStyle = {
    "--atem-enter-duration": `${timing.enterMs}ms`,
    "--atem-line-duration": `${timing.holdMs}ms`,
    "--atem-exit-duration": `${timing.exitMs}ms`,
  } as CSSProperties;

  const rootClassName = [
    "atem-splash",
    `atem-splash--${phase}`,
    reducedMotion ? "atem-splash--reduced" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClassName} style={splashStyle} aria-hidden="true">
      <div className="atem-splash__content">
        <div className="atem-splash__logo-wrap">
          <span className="atem-splash__halo" />
          <Image
            src="/brand/atem-logo.png"
            alt="ATEM"
            width={1536}
            height={1536}
            priority
            sizes="(max-width: 767px) 78vw, 380px"
            draggable={false}
            className="atem-splash__logo atem-splash__logo--mark"
          />
          <Image
            src="/brand/atem-logo.png"
            alt=""
            width={1536}
            height={1536}
            priority
            sizes="(max-width: 767px) 84vw, 410px"
            draggable={false}
            className="atem-splash__logo atem-splash__logo--word"
          />
        </div>
        <div className="atem-splash__line" />
      </div>
    </div>
  );
}
