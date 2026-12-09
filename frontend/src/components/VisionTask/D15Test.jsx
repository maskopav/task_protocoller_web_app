import React, { useState, useEffect, useRef, useContext } from "react";
import { useTranslation, Trans } from "react-i18next";
import { loadAndComputeD15Colors } from "../../utils/munsellUtils";
import InfoTooltip from "../InfoToolTip/InfoToolTip";
import D15DemoMessage from "./D15DemoMessage";
import { D15MechanicsMessage } from "./D15DemoMessage";
import TaskLayout from "../TaskLayout/TaskLayout";
import { ConfirmDialogContext } from "../ConfirmDialog/ConfirmDialogContext";
import { SafeButton } from '../Shared/SafeButton';
import { useActionCooldown } from '../../hooks/useActionCooldown';
import { useCapDragLog } from "./useCapDragLog";
import "./D15Test.css";

// Background colours the D-15 board can be tested against (colour perception
// is sensitive to surrounding contrast/lighting conditions).
const BOARD_BACKGROUNDS = {
  black:     "#000000",
  darkGrey:  "#4d4d4d",
  greyOrig: "#949398",
  grey:      "rgb(211, 211, 211)", // legacy default board colour
  lightGrey: "#f0f0f0",
  white:     "#ffffff",
};

export default function D15Test({ task, onNextTask, audioPlayer, onStopAudio, onLogEvent, audioGuideEnabled = true }) {
  const { t } = useTranslation("tasks", "common");
  const { confirm } = useContext(ConfirmDialogContext);

  const [d15Colors, setD15Colors] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  // Colour data (realColor.dat + colorjs.io chunk) failed to load — the board
  // is empty, so offer a retry and let Next submit an explicit "load_failed".
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [showFillHint, setShowFillHint] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [startTime, setStartTime] = useState(null);
  const [events, setEvents] = useState([]);
  const [tray, setTray] = useState([]);
  const [shuffledCaps, setShuffledCaps] = useState([]);
  const [justFilled, triggerFillCooldown] = useActionCooldown(500);

  const trayRef = useRef(null);
  const timeoutRef   = useRef(null);

  // Mirrors of tray/events for use inside the async timeout (avoids stale closure)
  const latestTrayRef   = useRef(tray);
  const latestEventsRef = useRef(events);

  const version    = task?.params?.version   || "desaturated";
  const randomize  = task?.params?.randomize ?? true;
  const showNumbers = task?.params?.showNumbers || "never";
  const maxDuration  = task?.params?.maxDuration ?? null;

  // DEV ONLY — live background switcher for eyeballing contrast during dev.
  // Disabled for now; defaulting to grey. Uncomment to re-enable switching.
  // const [devBackgroundOverride, setDevBackgroundOverride] = useState(null);
  // const boardBackgroundKey = devBackgroundOverride || task?.params?.background;
  // const boardBackground = BOARD_BACKGROUNDS[boardBackgroundKey] || BOARD_BACKGROUNDS.grey;
  const boardBackground = BOARD_BACKGROUNDS.greyOrig;

  useEffect(() => { latestTrayRef.current   = tray;   }, [tray]);
  useEffect(() => { latestEventsRef.current = events; }, [events]);

  // ── Fetch and compute colours on mount ──────────────────────────────
  useEffect(() => {
    async function initColors() {
      let colors;

      if (version === "demo") {
        colors = [
          "#dba68e",
          "#b08775",
          "#84685B",
          "#594942",
          "#2d2a28",
        ];
      } else {
        const targetValue  = version === "saturated" ? 5 : 8;
        const targetChroma = version === "saturated" ? 4 : 2;
        colors = await loadAndComputeD15Colors(
          `${import.meta.env.VITE_APP_BASE_PATH}assets/vision/realColor.dat`,
          targetValue,
          targetChroma,
        );
      }

      if (!colors?.length) {
        onLogEvent?.("d15_colors_load_failed", { version, attempt: loadAttempt + 1 });
        setLoadError(true);
        setIsLoading(false);
        return;
      }

      setLoadError(false);
      setD15Colors(colors);

      const initialTray = Array(colors.length).fill(null);
      initialTray[0] = colors[0];
      setTray(initialTray);

      const remaining = colors.slice(1);
      setShuffledCaps(randomize ? remaining.sort(() => Math.random() - 0.5) : remaining);

      setIsLoading(false);
      setStartTime(Date.now());
    }
    setIsLoading(true);
    initColors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, randomize, loadAttempt]);

  // ── Auto-scroll so the first empty tray slot stays visible ──────────
  useEffect(() => {
    if (!trayRef.current || isLoading) return;

    const firstEmptyIndex = tray.indexOf(null);
    if (firstEmptyIndex === -1) return;

    const container  = trayRef.current;
    const targetSlot = container.children[firstEmptyIndex];
    if (!targetSlot) return;

    const PEEK          = 65;  // px of the first empty slot peeking past the right edge
    const containerRect = container.getBoundingClientRect();
    const slotRect      = targetSlot.getBoundingClientRect();

    // Target: slot's LEFT edge sits PEEK px before the container's right edge
    // → fills the view with placed caps; only a sliver of the next empty slot peeks in
    const delta = slotRect.left - (containerRect.right - PEEK);

    if (Math.abs(delta) > 4) {            // ignore sub-pixel jitter
      container.scrollTo({
        left: Math.max(0, container.scrollLeft + delta),  // clamp: can't scroll before start
        behavior: "smooth",
      });
    }
  }, [tray, isLoading]);

  // ── maxDuration timeout ──────────────────────────────────────────────
  useEffect(() => {
    if (!maxDuration || !startTime) return;

    timeoutRef.current = setTimeout(async () => {
      onLogEvent?.("vision_dialog_shown", { dialog: "timeout" });
      const shouldSkip = await confirm({
        title:       t("d15colour.timeoutTitle"),
        message:     t("d15colour.timeoutText"),
        confirmText: t("d15colour.timeoutSubmit"),
        cancelText:  t("d15colour.timeoutContinue"),
        infoOnly: false,
      });
      onLogEvent?.("vision_dialog_dismissed", {
        dialog: "timeout",
        choice: shouldSkip ? "submit" : "keep_going",
      });

      if (shouldSkip) {
        const currentTray   = latestTrayRef.current;
        const currentEvents = latestEventsRef.current;
        const endTime       = Date.now();
        onNextTask({
          result: currentTray.map(c => d15Colors.indexOf(c)),
          events: currentEvents,
          completionStatus: "timed_out",
          metrics: {
            totalDurationMs: endTime - startTime,
            totalMoves:  currentEvents.filter(e => e.action === "place").length,
            totalUndos:  currentEvents.filter(e => e.action === "undo").length,
            totalResets: currentEvents.filter(e => e.action === "reset").length,
          },
          timestamp: new Date(endTime).toISOString(),
        });
      }
      // "Keep going" → promise resolves false, we do nothing
    }, maxDuration * 1000);

    return () => clearTimeout(timeoutRef.current);
  }, [startTime, maxDuration]); // intentionally omit tray/events — using refs instead

  // ── Interaction handlers ─────────────────────────────────────────────
  const handleSelect = (color) => {
    if (isSubmitted || tray.includes(color)) return;

    const firstEmpty = tray.indexOf(null);
    if (firstEmpty === -1) return;

    setEvents(prev => [...prev, {
      action: "place",
      capIndex: d15Colors.indexOf(color),
      timestampMs: Date.now() - startTime,
    }]);

    const newTray = [...tray];
    newTray[firstEmpty] = color;
    setTray(newTray);
  };

  const handleUndo = (color, index) => {
    if (isSubmitted || index === 0) return;

    setEvents(prev => [...prev, {
      action: "undo",
      capIndex: d15Colors.indexOf(color),
      timestampMs: Date.now() - startTime,
    }]);

    const newTray = [...tray];
    newTray[index] = null;
    setTray(newTray);
  };

  const handleReset = () => {
    setEvents(prev => [...prev, { action: "reset", timestampMs: Date.now() - startTime }]);

    const resetTray = Array(d15Colors.length).fill(null);
    resetTray[0] = d15Colors[0];
    setTray(resetTray);

    const remaining = d15Colors.slice(1);
    setShuffledCaps(randomize ? [...remaining].sort(() => Math.random() - 0.5) : remaining);
  };

  const handleDone = () => {
    if (loadError) {
      clearTimeout(timeoutRef.current);
      onNextTask({
        result: [],
        events: [],
        completionStatus: "load_failed",
        metrics: { totalDurationMs: 0, totalMoves: 0, totalUndos: 0, totalResets: 0 },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    // Styled disabled but still clickable, so the tap can explain itself.
    if (!isTrayFull) {
      setShowFillHint(true);
      onLogEvent?.("d15_next_blocked", {
        version,
        filledSlots: tray.filter(Boolean).length,
        totalSlots: tray.length,
      });
      return;
    }

    if (onStopAudio) {
      onStopAudio(); 
    }

    if (showNumbers === "after" && !isSubmitted) {
      setIsSubmitted(true);
      return;
    }
    clearTimeout(timeoutRef.current);  

    const endTime = Date.now();
    onNextTask({
      result:  tray.map(c => d15Colors.indexOf(c)),
      events,
      completionStatus: "completed", 
      metrics: {
        totalDurationMs: endTime - startTime,
        totalMoves:  events.filter(e => e.action === "place").length,
        totalUndos:  events.filter(e => e.action === "undo").length,
        totalResets: events.filter(e => e.action === "reset").length,
      },
      timestamp: new Date(endTime).toISOString(),
    });
  };

  // ── Derived display values ───────────────────────────────────────────
  // An empty tray (still loading / failed load) is NOT full.
  const isTrayFull     = tray.length > 0 && !tray.includes(null);

  // Next flips from disabled to enabled the instant the last cap lands —
  // guard against the same tap landing on it.
  useEffect(() => {
      if (isTrayFull) {
          triggerFillCooldown();
      }
  }, [isTrayFull, triggerFillCooldown]);

  const displayNumbers = showNumbers === "always" || (showNumbers === "after" && isSubmitted);
  const getCapLabel    = (color) => d15Colors.indexOf(color);

  // Caps can only be tapped, not dragged — log drag attempts, which otherwise
  // leave no trace (see useCapDragLog).
  const dragHandlers = useCapDragLog((drag) => onLogEvent?.("d15_drag", { version, ...drag }));

  // DEV ONLY — disabled for now; uncomment together with the state above to re-enable.
  // const devBackgroundSwitcher =
  //   <div style={{ display: "flex", gap: 8, justifyContent: "center", margin: "0 0 8px" }}>
  //     {Object.entries(BOARD_BACKGROUNDS).map(([key, color]) => (
  //       <button
  //         key={key}
  //         type="button"
  //         title={key}
  //         onClick={() => setDevBackgroundOverride(key)}
  //         style={{
  //           width: 24,
  //           height: 24,
  //           borderRadius: "50%",
  //           backgroundColor: color,
  //           cursor: "pointer",
  //           border: boardBackgroundKey === key ? "2px solid #2563eb" : "1px solid #999",
  //           padding: 0,
  //         }}
  //       />
  //     ))}
  //   </div>;

  // ── Slot content ─────────────────────────────────────────────────────
  const boardContent = loadError ? (
    <div className="d15-load-error">
      <p>{t("d15colour.loadError")}</p>
      <SafeButton className="btn-secondary" onClick={() => setLoadAttempt((n) => n + 1)}>
        {t("d15colour.retry")}
      </SafeButton>
    </div>
  ) : (
    <div className="d15-board" style={{ backgroundColor: boardBackground }} {...dragHandlers}>
      <div className="d15-tray-section">
        <div className="d15-tray-container" ref={trayRef}>
          {tray.map((capColor, index) => (
            <div
              key={`tray-slot-${index}`}
              className={`d15-tray-slot ${index === 0 ? "reference-slot" : ""}`}
              data-row="tray"
              data-slot={index}
              onClick={() => capColor && handleUndo(capColor, index)}
            >
              {capColor && (
                <div className="d15-cap" style={{ backgroundColor: capColor }} data-cap={getCapLabel(capColor)}>
                  {displayNumbers && (
                    <span className="d15-cap-label">{getCapLabel(capColor)}</span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="d15-options-section">
        <div className="d15-tray-container options-tray">
          {shuffledCaps.map((color, index) => {
            const isPlaced = tray.includes(color);
            return (
              <div key={`option-slot-${index}`} className="d15-tray-slot option-slot" data-row="options" data-slot={index}>
                {!isPlaced && (
                  <SafeButton
                    className="d15-cap selectable-cap"
                    style={{ backgroundColor: color }}
                    data-cap={getCapLabel(color)}
                    onClick={() => handleSelect(color)}
                    aria-label="Select color"
                    disabled={isSubmitted}
                  >
                    {displayNumbers && (
                      <span className="d15-cap-label">{getCapLabel(color)}</span>
                    )}
                  </SafeButton>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  const controlsContent = (
    <>
      {/* {!isSubmitted && (
        <SafeButton className="btn-secondary" onClick={handleReset}>
          {t("buttons.reset", { ns: "common" })}
        </SafeButton>
      )} */}
      {showFillHint && !isTrayFull && !loadError && (
        <div className="d15-hint">{t("d15colour.fillAllFirst")}</div>
      )}
      <SafeButton
          className={`btn-next ${isTrayFull || loadError ? "" : "is-disabled"}`}
          aria-disabled={!isTrayFull && !loadError}
          onClick={handleDone}
          disabled={isLoading || justFilled}
      >
          {t("buttons.next", { ns: "common" })}
      </SafeButton>
    </>
  );

  // ── Render ───────────────────────────────────────────────────────────
  return (
    <TaskLayout
      className="d15-container"
      title={t("d15colour.title")}
      tooltip={
        <div className="d15-header-tools">
          {audioPlayer}
          <InfoTooltip
            title={t("d15colour.demoTitle")}
            text={<D15MechanicsMessage />}
          />
        </div>
      }
      instructions={<Trans t={t} i18nKey="d15colour.mainInstructionsText" components={{ br: <br /> }} />}
      controls={controlsContent}
    >
      {/* {devBackgroundSwitcher} */}
      {boardContent}
    </TaskLayout>
  );
}
