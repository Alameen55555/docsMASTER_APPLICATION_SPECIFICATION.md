import { useEffect } from "react";

const SELECTOR = "table.grid:not(.split-grid)";

function addGrips(table: HTMLTableElement) {
  const heads = Array.from(table.querySelectorAll<HTMLTableCellElement>("thead th"));
  heads.forEach((th) => {
    if (th.querySelector(":scope > .col-grip")) return;
    const grip = document.createElement("span");
    grip.className = "col-grip";
    grip.setAttribute("aria-hidden", "true");
    grip.title = "Drag to resize column";
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Freeze current widths so only the dragged column changes.
      if (table.style.tableLayout !== "fixed") {
        const widths = heads.map((h) => h.getBoundingClientRect().width);
        heads.forEach((h, i) => { h.style.width = `${widths[i]}px`; h.style.minWidth = "0"; });
        table.style.tableLayout = "fixed";
        table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
      }
      const x0 = e.clientX;
      const w0 = th.getBoundingClientRect().width;
      const t0 = table.getBoundingClientRect().width;
      try { grip.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      const move = (ev: PointerEvent) => {
        const w = Math.max(40, w0 + ev.clientX - x0);
        th.style.width = `${w}px`;
        table.style.width = `${t0 + w - w0}px`;
      };
      const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
    });
    th.appendChild(grip);
  });
}

// Adds drag handles to the header cells of every data grid so columns can be resized.
export function useResizableColumns() {
  useEffect(() => {
    const scan = () => document.querySelectorAll<HTMLTableElement>(SELECTOR).forEach(addGrips);
    scan();
    const obs = new MutationObserver(scan);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);
}
