import { useEffect } from "react";

/**
 * High-FPS compositor-only 3D scroll engine:
 * 1) Updates --scroll-y and --scroll-progress on :root via requestAnimationFrame.
 * 2) Observes .scroll-3d-section elements and toggles .is-in-view smoothly as user scrolls.
 */
export function useGlobalScroll3D(viewKey: string): void {
  useEffect(() => {
    const root = document.documentElement;
    let rafId = 0;

    const updateScrollVars = () => {
      rafId = 0;
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      const docHeight = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const progress = Math.min(1, Math.max(0, scrollY / docHeight));
      root.style.setProperty("--scroll-y", `${scrollY.toFixed(1)}px`);
      root.style.setProperty("--scroll-progress", progress.toFixed(4));
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateScrollVars);
      }
    };

    updateScrollVars();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-in-view");
          }
        }
      },
      { threshold: 0.06, rootMargin: "40px 0px -20px 0px" }
    );

    let scanRaf = 0;
    const scanTargets = () => {
      scanRaf = 0;
      const nodes = document.querySelectorAll<HTMLElement>(".scroll-3d-section:not(.is-in-view)");
      nodes.forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < window.innerHeight * 0.96) {
          el.classList.add("is-in-view");
        } else {
          observer.observe(el);
        }
      });
    };

    const initTimer = window.setTimeout(scanTargets, 24);
    const mutationObserver = new MutationObserver(() => {
      if (!scanRaf) {
        scanRaf = window.requestAnimationFrame(scanTargets);
      }
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true });

    return () => {
      window.clearTimeout(initTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (scanRaf) window.cancelAnimationFrame(scanRaf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      observer.disconnect();
      mutationObserver.disconnect();
    };
  }, [viewKey]);
}

export function handle3DTiltMove(e: React.MouseEvent<HTMLElement>) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const el = e.currentTarget;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = (e.clientX - rect.left) / rect.width - 0.5;
  const y = (e.clientY - rect.top) / rect.height - 0.5;
  el.style.setProperty("--rx", `${(-y * 10.5).toFixed(2)}deg`);
  el.style.setProperty("--ry", `${(x * 11.5).toFixed(2)}deg`);
  el.style.setProperty("--tz", "12px");
}

export function handle3DTiltLeave(e: React.MouseEvent<HTMLElement>) {
  const el = e.currentTarget;
  el.style.setProperty("--rx", "0deg");
  el.style.setProperty("--ry", "0deg");
  el.style.setProperty("--tz", "0px");
}
