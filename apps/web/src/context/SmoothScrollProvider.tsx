import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import Lenis from "lenis";

export interface SmoothScrollOptions {
  offset?: number;
  immediate?: boolean;
}

export interface SmoothScrollContextValue {
  scrollTo: (
    target: string | HTMLElement | number,
    options?: SmoothScrollOptions,
  ) => void;
  isReducedMotion: boolean;
}

const SmoothScrollContext = createContext<SmoothScrollContextValue | null>(
  null,
);

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function SmoothScrollProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const lenisRef = useRef<Lenis | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(
    prefersReducedMotion,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(mq.matches);
    setReducedMotion(mq.matches);

    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    mq.addListener?.(onChange);
    return () => mq.removeListener?.(onChange);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || reducedMotion) {
      lenisRef.current?.destroy();
      lenisRef.current = null;
      return;
    }

    let lenis: Lenis | null = null;
    let rafId = 0;

    try {
      lenis = new Lenis({
        duration: 1.15,
        smoothWheel: true,
        anchors: true,
      });
      lenisRef.current = lenis;

      const raf = (time: number) => {
        lenis?.raf(time);
        rafId = window.requestAnimationFrame(raf);
      };
      rafId = window.requestAnimationFrame(raf);
    } catch {
      lenisRef.current = null;
    }

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      lenis?.destroy();
      lenisRef.current = null;
    };
  }, [reducedMotion]);

  useEffect(() => {
    if (location.hash) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
    } else if (typeof window !== "undefined") {
      try {
        window.scrollTo(0, 0);
      } catch {
        // Ignore jsdom scrollTo unimplemented warnings
      }
    }
  }, [location.pathname, location.hash]);

  const scrollTo = useCallback(
    (
      target: string | HTMLElement | number,
      options?: SmoothScrollOptions,
    ) => {
      const immediate = Boolean(options?.immediate || reducedMotion);
      const offset = options?.offset ?? -12;

      if (lenisRef.current && !immediate) {
        lenisRef.current.scrollTo(target, { offset });
        return;
      }

      if (typeof target === "number") {
        window.scrollTo?.({
          top: target,
          behavior: immediate ? "auto" : "smooth",
        });
        return;
      }

      const el =
        typeof target === "string" ? document.querySelector(target) : target;
      if (el instanceof HTMLElement && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: immediate ? "auto" : "smooth" });
      }
    },
    [reducedMotion],
  );

  const value = useMemo<SmoothScrollContextValue>(
    () => ({
      scrollTo,
      isReducedMotion: reducedMotion,
    }),
    [scrollTo, reducedMotion],
  );

  return (
    <SmoothScrollContext.Provider value={value}>
      {children}
    </SmoothScrollContext.Provider>
  );
}

export function useSmoothScroll(): SmoothScrollContextValue {
  const ctx = useContext(SmoothScrollContext);
  if (!ctx) {
    return {
      scrollTo(target) {
        if (typeof target === "string") {
          const el = document.querySelector(target);
          if (el instanceof HTMLElement) {
            el.scrollIntoView?.({ behavior: "auto" });
          }
        }
      },
      isReducedMotion: false,
    };
  }
  return ctx;
}
