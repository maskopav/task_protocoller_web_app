import React, { useMemo, useEffect, useLayoutEffect, useContext, useRef, useState } from 'react';
import { useSDMTLogic } from '../../hooks/useSDMTLogic';
import { useTranslation, Trans } from "react-i18next";
import { NextTaskButton } from '../Recorder/NextTaskButton';
import { ConfirmDialogContext } from '../ConfirmDialog/ConfirmDialogContext';
import AudioGuidePlayer from "../AudioGuidePlayer/AudioGuidePlayer";
import { buildAudioGuidePath } from "../../utils/getAudioGuidePath";
import InfoTooltip from '../InfoToolTip/InfoToolTip';
import SDMTDemoMessage from './SDMTDemoMessage';
import TaskLayout from '../TaskLayout/TaskLayout';
import { SafeButton } from '../Shared/SafeButton';
import { useActionCooldown } from '../../hooks/useActionCooldown';
import './SDMTTask.css';

const SYMBOL_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const symbolSrc = (id) => `${import.meta.env.VITE_APP_BASE_PATH}assets/sdmt/sdmt${id}.svg`;

// Resolves once the image is downloaded and decoded, so it paints instantly when shown.
const preloadImage = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(resolve);
    img.onerror = reject;
    img.src = src;
});

// Where a tap that missed the number buttons landed. Keypad taps are the only
// ones the result records, so without this a participant tapping the symbol
// key looks the same in the data as one who stopped tapping.
const describeMissedTap = (el) => {
    const keyItem = el.closest('.sdmt-key-item');
    if (keyItem) return { area: 'reference_key', keyDigit: Number(keyItem.dataset.digit) };
    if (el.closest('.sdmt-active-symbol-container')) return { area: 'symbol' };
    if (el.closest('.sdmt-keypad')) return { area: 'keypad_gap' };
    return { area: 'other' };
};

const SDMTTask = ({ taskParams, onComplete, isUploading, onTaskActiveChange, onAudioEvent, onLogEvent, audioGuideEnabled = true }) => {
    const { t, i18n } = useTranslation("tasks", "common");
    const { confirm } = useContext(ConfirmDialogContext);
    const [justFinished, triggerFinishCooldown] = useActionCooldown(500);
    const demoShownRef = useRef(false);
    const audioCtxRef = useRef(null);
    // 'loading' | 'ready' | 'error' — Start (and with it the timer + recording)
    // stays blocked until every symbol image is available.
    const [assetsStatus, setAssetsStatus] = useState('loading');
    const [preloadAttempt, setPreloadAttempt] = useState(0);

    const rawDuration  = Array.isArray(taskParams?.duration)       ? taskParams.duration[0]       : taskParams?.duration;
    const rawKeypad    = Array.isArray(taskParams?.showKeypad)      ? taskParams.showKeypad[0]     : taskParams?.showKeypad;
    const rawOrdering  = Array.isArray(taskParams?.symbolOrdering)  ? taskParams.symbolOrdering[0] : taskParams?.symbolOrdering;

    const duration       = Number(rawDuration) || 90;
    const keypadSetting  = String(rawKeypad ?? 'always').toLowerCase();
    const symbolOrdering = rawOrdering || 'fixed_by_run';
    const repeatIndex    = taskParams?.repeatIndex || 1;

    const {
        gameState,
        timeLeft,
        currentSymbol,
        isSymbolVisible,
        referenceMap,
        results,
        startGame,
        handleTap,
        resetGame,
    } = useSDMTLogic(duration, symbolOrdering, repeatIndex);

    useEffect(() => {
        if (gameState === 'stats') {
            triggerFinishCooldown();
        }
    }, [gameState, triggerFinishCooldown]);

    useEffect(() => {
        if (onTaskActiveChange) {
            // Tells the parent: true when playing, false when in instructions/stats
            onTaskActiveChange(gameState === 'playing');
        }
        
        // Notify the parent page to change the audio track phase
        if (onAudioEvent) {
            if (gameState === 'stats') {
                onAudioEvent('completed');
            } else if (gameState === 'instructions') {
                onAudioEvent('retry');
            }
        }
    }, [gameState, onTaskActiveChange, onAudioEvent]);

    // ── Log taps outside the number buttons while the test runs ─────────
    useEffect(() => {
        if (gameState !== 'playing' || !onLogEvent) return;
        const handlePointerDown = (e) => {
            if (!(e.target instanceof Element) || e.target.closest('.sdmt-keypad-btn')) return;
            // null during the 200 ms blank between symbols, when nothing is on screen
            const shownSymbol = isSymbolVisible ? currentSymbol : null;
            onLogEvent('sdmt_off_keypad_tap', { ...describeMissedTap(e.target), shownSymbol });
        };
        document.addEventListener('pointerdown', handlePointerDown);
        return () => document.removeEventListener('pointerdown', handlePointerDown);
    }, [gameState, isSymbolVisible, currentSymbol, onLogEvent]);

    // ── Preload all symbol images (key table + displayed symbol use the same set)
    useEffect(() => {
        let cancelled = false;
        setAssetsStatus('loading');
        Promise.all(SYMBOL_IDS.map((id) => preloadImage(symbolSrc(id)))).then(
            () => { if (!cancelled) setAssetsStatus('ready'); },
            () => { if (!cancelled) setAssetsStatus('error'); }
        );
        return () => { cancelled = true; };
    }, [preloadAttempt]);

    // ── Show demo dialog once on mount ────────────────────────────────
    useLayoutEffect(() => {
        const showDemoDialog = async () => {
            if (!demoShownRef.current && gameState === 'instructions') {
                demoShownRef.current = true;
                await confirm({
                    title:    t("sdmt.demoTitle"),
                    headerRight: (
                        <AudioGuidePlayer
                            src={audioGuideEnabled ? buildAudioGuidePath(i18n.language, "sdmt_instructions") : null}
                            playTrigger={`sdmt-demo-${Date.now()}`}
                            isRecordingActive={false}
                        />
                    ),
                    message:  <SDMTDemoMessage />,
                    infoOnly: true,
                    confirmText: t("buttons.ok", { ns: "common" })
                });
            }
        };
        showDemoDialog();
    }, [gameState, confirm, t, audioGuideEnabled, i18n.language]);

    const playTapSound = () => {
        try {
            if (!audioCtxRef.current) {
                audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
            }
            const ctx = audioCtxRef.current;
            if (ctx.state === 'suspended') ctx.resume();

            const osc  = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.type = 'sine';
            osc.frequency.setValueAtTime(700, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(280, ctx.currentTime + 0.07);

            gain.gain.setValueAtTime(0.22, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);

            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.09);
        } catch { /* silently ignore if AudioContext unavailable */ }
    };

    // ── Derived values ────────────────────────────────────────────────
    const shouldShowKeypad =
        !keypadSetting.includes('never') &&
        !(keypadSetting.includes('during') && gameState !== 'playing');

    const instructionConfig = useMemo(() => {
        if (gameState === 'stats')   return { key: "completion.taskCompletedInstructions", ns: "common" };
        if (gameState === 'playing') return { key: "sdmt.instructionsActive",    ns: "tasks" };
        return                              { key: "sdmt.instructions",          ns: "tasks" };
    }, [gameState]);

    // ── Sub-renderers ─────────────────────────────────────────────────
    const renderReferenceKey = () => (
        <div className="sdmt-reference-key">
            {referenceMap.map((symbolId, index) => {
                const digit = index + 1;
                return (
                    <div key={`key-${digit}`} className="sdmt-key-item" data-digit={digit}>
                        <img
                            src={symbolSrc(symbolId)}
                            alt={`Symbol ${symbolId}`}
                            className="sdmt-key-img"
                        />
                        <div className="sdmt-key-number">{digit}</div>
                    </div>
                );
            })}
        </div>
    );

    const renderKeypad = () => {
        if (!shouldShowKeypad) return null;
        return (
            <div className="sdmt-keypad">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                    <button
                        key={`btn-${num}`}
                        className="sdmt-keypad-btn"
                        onClick={() => { 
                            playTapSound(); 
                            handleTap(num); 
                        }}
                    >
                        {num}
                    </button>
                ))}
            </div>
        );
    };

    // ── Slot content ──────────────────────────────────────────────────
    const mainContent = (
        <>
            {gameState === 'playing' && renderReferenceKey()}

            <div className="sdmt-center-area">
                {gameState === 'playing' && (
                    <div className="sdmt-active-symbol-container">
                        {isSymbolVisible && currentSymbol ? (
                            <img
                                src={symbolSrc(currentSymbol)}
                                alt="Current Symbol"
                                className="sdmt-active-symbol fade-scale-in"
                            />
                        ) : (
                            <div className="sdmt-symbol-placeholder" />
                        )}
                    </div>
                )}
            </div>

            {gameState !== 'stats' && renderKeypad()}
        </>
    );

    const controlsContent = (
        <>
            {gameState === 'instructions' && assetsStatus === 'error' && (
                <SafeButton className="btn-start" onClick={() => setPreloadAttempt((n) => n + 1)}>
                    {t("sdmt.retryLoading")}
                </SafeButton>
            )}

            {gameState === 'instructions' && assetsStatus !== 'error' && (
                <SafeButton 
                    className="btn-start" 
                    disabled={assetsStatus !== 'ready'}
                    onClick={() => {
                        // Initialize AND actively resume audio context to unlock it on iOS/Safari
                        if (!audioCtxRef.current) {
                            audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
                        }
                        if (audioCtxRef.current.state === 'suspended') {
                            audioCtxRef.current.resume();
                        }
                        startGame();
                    }}
                >
                    {assetsStatus === 'ready' ? t("sdmt.start") : t("sdmt.loadingSymbols")}
                </SafeButton>
            )}

            {gameState === 'playing' && (
                <div className="sdmt-timer">
                    <span>{timeLeft}s</span>
                </div>
            )}

            {gameState === 'stats' && (
                <>
                    <SafeButton className="btn-repeat" onClick={resetGame} disabled={justFinished}>
                        {t("buttons.repeat", { ns: "common" })}
                    </SafeButton>
                    <NextTaskButton 
                        onClick={() => onComplete({
                        result: results,
                        timestamp: new Date().toISOString()
                        })} 
                        isLoading={isUploading}
                        disabled={isUploading || justFinished}
                    />
                </>
            )}
        </>
    );

    // ── Render ────────────────────────────────────────────────────────
    return (
        <TaskLayout
            className="sdmt-container"
            title={t("sdmt.title")}
            tooltip={
                gameState !== 'playing' && (
                    <InfoTooltip
                        title={t("sdmt.demoTitle")}
                        text={<SDMTDemoMessage />}
                    />
                )
            }
            showSpacer={gameState !== 'playing'}
            instructions={
                <Trans
                    t={t}
                    i18nKey={instructionConfig.key}
                    ns={instructionConfig.ns}
                    values={{ duration }}
                />
            }
            instructionsClassName={`sdmt-instructions${gameState === 'playing' ? ' no-title' : ''}`}
            mainClassName="sdmt-main-interface"
            controlsClassName="sdmt-bottom-controls"
            controls={controlsContent}
        >
            {mainContent}
        </TaskLayout>
    );
};

export default SDMTTask;
