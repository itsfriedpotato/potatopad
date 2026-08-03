"use client";
import { useEffect } from "react";

export function DocsScrollspy() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".pp-docs");
    if (!root) return;
    const links = Array.from(root.querySelectorAll<HTMLElement>(".pp-nav a[data-id]"));
    const secs = Array.from(root.querySelectorAll<HTMLElement>("section[id]"));
    const content = root.querySelector<HTMLElement>(".pp-content");
    if (!secs.length) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // seed above-the-fold reveal state synchronously, BEFORE .pp-js, so a section already
    // on screen at hydration never flashes out then in (IO's first callback is async).
    if (!reduce) for (const s of secs) {
      if (s.getBoundingClientRect().top < window.innerHeight) s.classList.add("pp-in");
    }
    root.classList.add("pp-js");
    const cleanups: Array<() => void> = [];

    // 1) reveal: threshold 0 + negative bottom margin. A ratio threshold silently never fires
    //    on sections taller than the viewport (the Developers tables).
    if (!reduce) {
      const reveal = new IntersectionObserver(
        (es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add("pp-in"); reveal.unobserve(e.target); } },
        { threshold: 0, rootMargin: "0px 0px -10% 0px" });
      requestAnimationFrame(() => secs.forEach((s) => reveal.observe(s)));
      cleanups.push(() => reveal.disconnect());
    }

    // 2) scrollspy active + "seen" (every folio up to and including the active one)
    const spy = new IntersectionObserver((es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        const id = (e.target as HTMLElement).id;
        let hit = false;
        for (const l of links) {
          const on = l.dataset.id === id;
          l.classList.toggle("active", on);
          l.classList.toggle("seen", !hit);
          if (on) hit = true;
        }
      }
    }, { rootMargin: "-84px 0px -70% 0px", threshold: 0 });
    for (const s of secs) spy.observe(s);
    cleanups.push(() => spy.disconnect());

    // 3) folio progress: fill the nav spine as you descend the CONTENT column
    let ticking = false;
    const draw = () => { ticking = false;
      const box = (content ?? root).getBoundingClientRect();
      const total = box.height - window.innerHeight;
      const p = total > 0 ? Math.min(1, Math.max(0, -box.top / total)) : 0;
      root.style.setProperty("--pp-progress", p.toFixed(4));
    };
    const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(draw); } };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    draw();
    cleanups.push(() => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); });

    // 4) Holder-Rewards live slider: value = creator's share (0 to 45); holders = 50 minus creator
    const slider = root.querySelector<HTMLInputElement>(".pp-modes .pp-slider input[type=range]");
    if (slider) {
      const card = slider.closest<HTMLElement>(".pp-mode");
      const outC = card?.querySelector<HTMLElement>('[data-out="creator"]');
      const outH = card?.querySelector<HTMLElement>('[data-out="holders"]');
      const apply = () => {
        const creator = Math.max(0, Math.min(45, Number(slider.value)));
        const holders = 50 - creator;
        card?.style.setProperty("--pp-fee-creator", creator + "%");
        if (outC) outC.textContent = creator + "%";
        if (outH) outH.textContent = holders + "%";
        slider.setAttribute("aria-valuetext", creator + "% creator, " + holders + "% holders");
      };
      slider.addEventListener("input", apply);
      apply();
      cleanups.push(() => slider.removeEventListener("input", apply));
    }

    return () => { root.classList.remove("pp-js"); cleanups.forEach((fn) => fn()); };
  }, []);
  return null;
}