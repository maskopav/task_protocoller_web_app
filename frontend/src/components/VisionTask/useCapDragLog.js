import { useEffect, useRef } from "react";

// D-15 caps are tap-to-place only, but some participants try to drag them
// (S662: 52 s with nothing placed before the first tap). A drag never fires a
// click, so it used to leave no trace in the logs. This hook reports every
// gesture that starts on a cap and moves at least DRAG_MIN_PX before the
// finger/mouse is released. It only listens: it never calls preventDefault,
// so tapping and scrolling behave exactly as before.
//
// Touch is tracked with touch events, not pointer events: once the browser
// turns a touch into a scroll it fires pointercancel and stops reporting the
// finger, while touchmove/touchend keep coming, so we still learn where the
// finger was lifted.
//
// Expects the board markup to carry data-row / data-slot on each slot and
// data-cap (the cap's colour index) on each cap.

export const DRAG_MIN_PX = 20;   // tap jitter stays well below this
export const MAX_DRAG_LOGS = 20; // per board, so a frantic participant can't flood the log

export function useCapDragLog(onDrag) {
  const onDragRef = useRef(onDrag);
  const gestureRef = useRef(null); // { stop } while a gesture is in progress
  const dragCountRef = useRef(0);

  useEffect(() => { onDragRef.current = onDrag; });

  // Drop the window listeners if the board unmounts mid-gesture.
  useEffect(() => () => gestureRef.current?.stop(), []);

  const begin = (e, x, y, id, isTouch) => {
    if (gestureRef.current) return; // a second finger — keep following the first
    const cap = e.target.closest?.("[data-cap]");
    const fromSlot = cap?.closest("[data-slot]");
    if (!fromSlot) return; // only gestures that start on a cap

    const board = e.currentTarget;
    const startedAt = Date.now();
    let last = { x, y };
    let maxDist = 0;
    const scrolled = new Set();

    // The event's point for *our* finger/pointer, or null if it's another one.
    const pointOf = (ev) => {
      if (!isTouch) return ev.pointerId === id ? ev : null;
      return [...(ev.changedTouches || [])].find((t) => t.identifier === id) || null;
    };
    const onMove = (ev) => {
      const p = pointOf(ev);
      if (!p) return;
      last = { x: p.clientX, y: p.clientY };
      maxDist = Math.max(maxDist, Math.hypot(last.x - x, last.y - y));
    };
    const onScroll = (ev) => {
      scrolled.add(ev.target instanceof Element && ev.target.closest(".d15-tray-section") ? "tray" : "page");
    };

    const finish = () => {
      stop();
      if (maxDist < DRAG_MIN_PX) return; // a tap — the click handler deals with it
      dragCountRef.current += 1;
      if (dragCountRef.current > MAX_DRAG_LOGS) return;

      const under = document.elementFromPoint?.(last.x, last.y) ?? null;
      const toSlot = under?.closest?.("[data-slot]") ?? null;
      onDragRef.current?.({
        capIndex: Number(cap.dataset.cap),
        from: fromSlot.dataset.row,          // "options" (bottom row) | "tray" (top row)
        fromSlot: Number(fromSlot.dataset.slot),
        to: toSlot ? toSlot.dataset.row : under && board.contains(under) ? "board" : "outside",
        toSlot: toSlot ? Number(toSlot.dataset.slot) : null,
        dx: Math.round(last.x - x),          // CSS px; dy < 0 = upwards
        dy: Math.round(last.y - y),
        durationMs: Date.now() - startedAt,
        scrolled: [...scrolled].join("+") || null, // the browser scrolled instead: "page" | "tray"
        dragNo: dragCountRef.current,
      });
    };
    const onEnd = (ev) => {
      if (!pointOf(ev)) return;
      onMove(ev);
      finish();
    };
    // A cancelled touch/pointer may report no usable point — keep the last one.
    const onCancel = (ev) => {
      if (pointOf(ev)) finish();
    };

    const names = isTouch
      ? ["touchmove", "touchend", "touchcancel"]
      : ["pointermove", "pointerup", "pointercancel"];
    const handlers = [onMove, onEnd, onCancel];
    function stop() {
      names.forEach((name, i) => window.removeEventListener(name, handlers[i]));
      window.removeEventListener("scroll", onScroll, true);
      gestureRef.current = null;
    }
    names.forEach((name, i) => window.addEventListener(name, handlers[i], { passive: true }));
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    gestureRef.current = { stop };
  };

  // Spread onto the board element.
  return {
    onTouchStart: (e) => {
      const t = e.changedTouches?.[0];
      if (t) begin(e, t.clientX, t.clientY, t.identifier, true);
    },
    onPointerDown: (e) => {
      if (e.pointerType !== "touch") begin(e, e.clientX, e.clientY, e.pointerId, false);
    },
  };
}
