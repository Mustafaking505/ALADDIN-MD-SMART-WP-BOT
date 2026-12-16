import { useEffect } from "react";

/**
 * Lightweight zero-hang scroll tracker:
 * 1) Updates --scroll-progress on :root using rAF throttling.
 * 2) Reveals .scroll-3d-section smoothly without expensive subtree MutationObservers.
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
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.01, rootMargin: "120px 0px" }
    );

    const revealTimer = window.setTimeout(() => {
      const nodes = document.querySelectorAll<HTMLElement>(".scroll-3d-section");
      nodes.forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < window.innerHeight + 120) {
          el.classList.add("is-in-view");
        } else {
          observer.observe(el);
        }
      });
    }, 16);

    return () => {
      window.clearTimeout(revealTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      observer.disconnect();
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
  el.style.setProperty("--rx", `${(-y * 5.5).toFixed(2)}deg`);
  el.style.setProperty("--ry", `${(x * 6.5).toFixed(2)}deg`);
  el.style.setProperty("--tz", "4px");
}

export function handle3DTiltLeave(e: React.MouseEvent<HTMLElement>) {
  const el = e.currentTarget;
  el.style.setProperty("--rx", "0deg");
  el.style.setProperty("--ry", "0deg");
  el.style.setProperty("--tz", "0px");
}
