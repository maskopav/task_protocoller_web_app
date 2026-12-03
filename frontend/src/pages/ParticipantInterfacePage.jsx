// src/pages/ParticipantInterfacePage.jsx
import React, { useState, useContext, useMemo, useEffect, useLayoutEffect, useRef, useCallback, Suspense, lazy } from "react";
import { useTranslation, Trans } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { usePreventNavigation } from "../hooks/usePreventNavigation";
import { ProtocolContext } from "../context/ProtocolContext";
import { createTask } from "../tasks";
import { resolveTasks, resolveTask } from "../utils/taskResolver";
import { Recorder } from "../components/Recorder/Recorder";
import Questionnaire from "../components/Questionnaire/Questionnaire";
import CompletionScreen from "../components/CompletionScreen/CompletionScreen";
import { ModuleCompletionOverlay } from "../components/ModuleCompletionOverlay/ModuleCompletionOverlay";
import { InfoPage, ConsentPage } from "../components/IntroComponents/IntroComponents";
import Identifiers from "../components/Identifiers/Identifiers";
import MicCheck from "../components/Recorder/MicCheck";
import WelcomeScreen from "../components/WelcomeScreen/WelcomeScreen";
import DeviceCheckScreen from "../components/DeviceCheck/DeviceCheckScreen";
import { detectDevice } from "../utils/deviceDetection";
import VolumeCheck from "../components/VolumeCheck/VolumeCheck";
import AudioGuideIntro from "../components/AudioGuideIntro/AudioGuideIntro";
import BookingStep from "../components/Booking/BookingStep";
import SDMTTask from "../components/SDMTTask/SDMTTask";
import SmellTestTask from "../components/SmellTestTask/SmellTestTask";
import { smellHowToSeen } from "../components/SmellTestTask/smellHowToSeen";
import { trackProgress } from "../api/sessions";
import { saveTaskResult } from "../api/taskResults";
import { getTaskProgressDisplay, checkCompletionOverlay } from "../utils/progressTracker";
import { ConfirmDialogContext } from "../components/ConfirmDialog/ConfirmDialogContext";
import { useWakeLock } from "../hooks/useWakeLock";
import "./Pages.css";
import { logger, setLogContext } from "../utils/frontendLogger";
import { saveRecordingLocally, getPendingRecordingsForSession } from '../utils/offlineStorage';
import { uploadInBackground, uploadWithoutLocalCopy, uploadUntilSaved, flushPendingRecordings } from '../utils/recordingUploadQueue';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { getAudioGuidePath, getTaskCompletionAudioPath, getTopicAudioPath, buildAudioGuidePath } from '../utils/getAudioGuidePath';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { TaskAudioProvider } from '../context/TaskAudioContext';
import AudioGuidePlayer from '../components/AudioGuidePlayer/AudioGuidePlayer';
import { preloadVadAssets } from '../utils/vadPreload';

// Lazy-loaded: pulls in colorjs.io (D-15 colour-vision test), so sessions
// whose protocol has no vision task never fetch/parse it.
const VisionTaskWrapper = lazy(() => import("../components/VisionTask/VisionTaskWrapper"));

const TRANSITION_LOCK_MS = 350
const LOCAL_FETCH_TIMEOUT_MS = 15000
// navigator.onLine stays true on a slow/degraded connection (it only reflects
// whether there's a network interface at all), so the reconnect-triggered
// flush below never fires for that case. This periodic pass is what actually
// catches recordings left in IDB after fetchWithTimeout aborts one.
const PENDING_UPLOAD_RETRY_MS = 20_000;


export default function ParticipantInterfacePage() {
  const { i18n, t } = useTranslation(["tasks", "common", "admin"]);
  const navigate = useNavigate();
  const location = useLocation();
  const { confirm, isDialogOpen } = useContext(ConfirmDialogContext);
  const originalTasks = location.state?.originalTasks;
  const previewRandomized = location.state?.previewRandomized;
  const { selectedProtocol, setSelectedProtocol } = useContext(ProtocolContext);
  const startingTaskIndex = parseInt(location.state?.startingTaskIndex || 0, 10);
  const isResumed = location.state?.isResumed || false;
  const smellEvents = location.state?.smellEvents;

  const [isTransitioning, setIsTransitioning] = useState(false);
  const [taskIndex, setTaskIndex] = useState(startingTaskIndex);
  const [langReady, setLangReady] = useState(false);
  const [isRecordingActive, setIsRecordingActive] = useState(false);
  // True while a getUserMedia() call is in flight (native permission dialog
  // may be up). Combined with isRecordingActive below so the header audio
  // guide pauses/hides for this window too — no way to detect the dialog
  // itself, so we suppress audio for the whole request instead.
  const [isAwaitingPermission, setIsAwaitingPermission] = useState(false);
  const generalGuideRef = useRef(null);
  const topicGuideRef = useRef(null);
  const stopAudioGuides = useCallback(() => {
    generalGuideRef.current?.stop();
    topicGuideRef.current?.stop();
  }, []);

  const [audioPhase, setAudioPhase] = useState('instructions'); // 'instructions' | 'completed'
  // Set by the Recorder when the just-finished take was the last allowed one
  // (Try Again exhausted) — selects the completion clip without the retry offer.
  const [isFinalAttempt, setIsFinalAttempt] = useState(false);
  const [playTrigger, setPlayTrigger] = useState(0);
  const [pendingAudio, setPendingAudio] = useState(false);
  // Which guide clip the mic_check task currently needs: 'permission' while
  // MicCheck is on its permission-explanation intro screen, 'calibration'
  // once it's actually running the noise/counting recording. Reported by
  // MicCheck itself via onPhaseChange, since only it knows its sub-phase.
  const [micCheckGuideStage, setMicCheckGuideStage] = useState(null);

  // Which guide clip the smell test's current screen needs (smell = get-ready
  // screen, smell_howto_<n> = how-to step n as the video reaches it, null on
  // the scent screens), reported by SmellTestTask. Tagged with its task so a
  // following smell task never inherits it — and so the same clip name in a
  // new task still counts as a change.
  const [smellGuide, setSmellGuide] = useState(null); // { taskIndex, clip }
  const playedSmellClips = useRef(new Set());

  // For dynamic tasks (dynamic_monologue, everyday, etc.): which topic is
  // currently active, reported up by Recorder via onTopicChange.
  const [topicState, setTopicState] = useState({ index: 0, topic: null });
  // Only a Recorder ever clears topicState, so a non-Recorder task (SDMT,
  // questionnaire, ...) following a dynamic one would inherit its topic — and
  // once its general clip ended, hand off to a nonexistent `${category}_${topic}`
  // clip whose load error hides the guide icon. Reset during render (not in an
  // effect) so it lands before the new Recorder's own onTopicChange effect.
  const [topicTaskIndex, setTopicTaskIndex] = useState(taskIndex);
  if (topicTaskIndex !== taskIndex) {
    setTopicTaskIndex(taskIndex);
    setTopicState({ index: 0, topic: null });
  }
  // 'general' = the task-level instructions clip plays; 'topic' = we've moved
  // on to per-topic clips and the general one should no longer show/play.
  const [guideStage, setGuideStage] = useState('general');
  const [topicPlayTrigger, setTopicPlayTrigger] = useState(0);
  const [storyPlayTrigger, setStoryPlayTrigger] = useState(0);
  const playedMicCheckStages = useRef(new Set());

  const { requestWakeLock, releaseWakeLock } = useWakeLock();
  const networkStatus = useNetworkStatus();

  useEffect(() => {
    if (startingTaskIndex > 0) {
      setTaskIndex(startingTaskIndex);
    }
  }, [startingTaskIndex]);

  // Add state for the completionoverlay
  const [showPraise, setShowPraise] = useState(false);
  const [completedCategory, setCompletedCategory] = useState(null);

  // Tracks recordings sitting in IDB that have not yet reached the server.
  // Drives the "still uploading" banner on the CompletionScreen.
  const [pendingUploadCount, setPendingUploadCount] = useState(null);
  const completionAckedRef = useRef(false);
  const completionInFlightRef = useRef(false);

  const [isUploading, setIsUploading] = useState(false);
  const isUploadingRef = useRef(false);

  // Add a Ref to track the last logged task 
  // We initialize it to -1 so that index 0 is always logged the first time.
  const lastLoggedIndex = useRef(-1);

  const [recorderPhase, setRecorderPhase] = useState(null);
  // True while the camera-permission-denied screen is showing (reported by the
  // Recorder). Selects the camera_permission_denied guide clip, mirroring how
  // MicCheck's 'permission_denied' stage does for the microphone.
  const [cameraDenied, setCameraDenied] = useState(false);
  // In case the user confirmed "continue without camera": all remaining
  // recordVideo tasks run audio-only and camera-type tasks are skipped.
  // In-memory only, intentionally NOT persisted: on refresh/resume the
  // participant sees the permission screen again.
  const [videoDeclined, setVideoDeclined] = useState(false);
  const playedRecorderPhases = useRef(new Set());

  const testingMode = location.state?.testingMode ?? false;
  const editingMode = location.state?.editingMode ?? false;
  const protocolData = location.state?.protocol || selectedProtocol;  
  const randomStrategy = protocolData?.randomization?.strategy || 'none';
  const moduleSettings = protocolData?.randomization?.moduleSettings || {};
  // Extract language info to know if we should show the button
  const availableLanguages = protocolData?.available_languages || [];
  const hasMultipleLanguages = availableLanguages.length > 1;
  const accessToken = location.state?.token;
  const sessionId = location.state?.sessionId;

  // Smartphone check (utils/deviceDetection.js), logged on every page open.
  // On a computer or tablet, DeviceCheckScreen stands in for the first task
  // until the participant answers that they are on a smartphone after all
  // (remembered for this tab).
  const [device] = useState(detectDevice);
  const deviceKey = `deviceConfirmed:${sessionId}`;
  const [deviceConfirmed, setDeviceConfirmed] = useState(() => !!sessionStorage.getItem(deviceKey));
  const askDevice = device.kind !== "phone" && !deviceConfirmed && !testingMode && !editingMode;

  // Restore protocol in context
  useEffect(() => {
    if (protocolData && !selectedProtocol) {
      setSelectedProtocol(protocolData);
    }
  }, [protocolData, selectedProtocol, setSelectedProtocol]);

  // Handle language switching
  useEffect(() => {
    if (!protocolData) return;
    const protocolLang = protocolData.language || "en";
    const prevLang = i18n.language;

    setLangReady(false);
    if (protocolLang !== prevLang) {
      i18n.changeLanguage(protocolLang).then(() => setLangReady(true));
    } else {
      setLangReady(true);
    }

    return () => {
      i18n.changeLanguage(prevLang);
    };
  }, [protocolData, i18n]);

  // Show welcome-back dialog once on mount if this is a resumed session plus log if language was just switched
  useEffect(() => {
    if (isResumed) {
      logInteraction("is_resumed");
      confirm({
        infoOnly: true,
        title: <Trans i18nKey="resumedSession.title"></Trans>,
        message: <Trans i18nKey="resumedSession.message"></Trans>,
        confirmText: <Trans i18nKey="resumedSession.continue"></Trans>,
      });
    }

    if (sessionStorage.getItem("justSwitchedLanguage") === "true") {
      logInteraction("language_switched", { lang: protocolData?.language || "unknown" });
      sessionStorage.removeItem("justSwitchedLanguage"); 
    }

    // Last: the Fieldwork view looks for is_resumed among the first events of a return
    logInteraction("device_check", { ...device, alreadyConfirmed: deviceConfirmed });
  }, []); 


  // Generate runtime tasks + inject Questionnaire if present from the selected protocol
  const runtimeTasks = useMemo(() => {
    if (!selectedProtocol) return [];

    const introSteps = [];

    // Same 0/1-from-MariaDB handling as useAudioGuide below.
    const audioGuideEnabled = selectedProtocol.use_audio_guide ?? true;

    // Volume Check is only relevant if the audio guide will play, or if the
    // protocol includes a task whose scoring depends on recorded loudness.
    const VOLUME_SENSITIVE_CATEGORIES = ["retelling", "syllableRepeating", "phonation"];
    const needsVolumeCheck = audioGuideEnabled ||
      (selectedProtocol.tasks ?? []).some(t => VOLUME_SENSITIVE_CATEGORIES.includes(t.category));

    // Add Welcome screen — only when there's no language selector before the
    // Volume Check. Its "Next" tap is what lets the browser autoplay the
    // Volume Check audio (autoplay is blocked until the user interacts).
    // Based on the protocol (not on whether the selector was actually shown),
    // so the step list stays identical when a session is resumed.
    const hasLanguageSelector = (selectedProtocol.available_languages?.length ?? 0) > 1;
    if (needsVolumeCheck && !hasLanguageSelector) {
      introSteps.push({
        type: "welcome",
        category: "welcome",
        isSystemTask: true
      });
    }

    // Add Volume Check — first thing shown, right after the language switcher
    if (needsVolumeCheck) {
      introSteps.push({
        type: "volume_check",
        category: "volume_check",
        isSystemTask: true
      });
    }

    // Add Audio Guide Intro — only when the protocol uses the audio guide.
    if (audioGuideEnabled) {
      introSteps.push({
        type: "audio_guide_intro",
        category: "audio_guide_intro",
        isSystemTask: true
      });
    }

    // Helper to find content by type in the global_contents array
    const findGlobalContent = (type) => {
      return selectedProtocol.global_contents?.find(c => c.type === type)?.html;
    };

    // Add Info Page (check root field OR new array)
    const infoHtml = selectedProtocol.info_text || findGlobalContent('info');
    if (infoHtml) {
      introSteps.push({
        type: "info",
        content: infoHtml,
        category: "info",
        isSystemTask: true
      });
    }

    // Add Instructions Page
    const instructionsHtml = selectedProtocol.instructions_text || findGlobalContent('instructions');
    if (instructionsHtml) {
      introSteps.push({
        type: "instructions",
        content: instructionsHtml,
        category: "instructions",
        isSystemTask: true
      });
    }

    // Add Consent Page (check root field OR new array)
    const consentHtml = selectedProtocol.consent_text || findGlobalContent('consent');
    if (consentHtml) {
      introSteps.push({
        type: "consent",
        content: consentHtml,
        category: "consent",
        isSystemTask: true
      });
    }

    // Add Identifiers
    if (selectedProtocol.required_identifiers && selectedProtocol.required_identifiers.length > 0) {
      introSteps.push({
        type: "identifiers",
        category: "identifiers",
        isSystemTask: true 
      });
    }

    // Prepare Tasks
    const configured = selectedProtocol.tasks ?? [];

    // We explicitly attach protocolTaskId here so it persists through resolution
    const rawVoiceTasks = configured.map((t) => ({
      ...createTask(t.category, t),
      protocolTaskId: t.protocol_task_id 
    }));
    const resolvedVoiceTasks = resolveTasks(rawVoiceTasks);

    // Check if there are any voice/camera tasks that require the microphone
    const requiresMic = resolvedVoiceTasks.some(t => t.type === 'voice' || t.type === 'camera');

    let finalTasks = [...introSteps];
    
    // Inject the calibration/setup step if a mic is needed
    if (requiresMic) {
      finalTasks.push({ 
        type: "mic_check", 
        category: "audio_setup", 
        title: "Microphone Setup",
        isSystemTask: true
      });
    }

    finalTasks = [...finalTasks, ...resolvedVoiceTasks];

    // Follow-up appointment booking — always the very last step, after
    // every real task, since it's gated on the protocol actually being
    // complete (see backend's GET /sessions/:id/booking-link, which
    // requires sessions.completed_at to be set).
    if (selectedProtocol.enable_followup_booking) {
      finalTasks.push({
        type: "followup_booking",
        category: "followup_booking",
        isSystemTask: true
      });
    }

    return finalTasks;
  }, [selectedProtocol, i18n.language]);

  // Warm the VAD model/WASM assets as early as the protocol is known to need
  // them at all -- as soon as runtimeTasks resolves, not when the participant
  // actually reaches a VAD task's Recorder. This lets the download overlap
  // with consent/instructions/mic_check instead of only the current task's
  // own dead time (see Recorder.jsx's own preloadVadAssets() call, which
  // still covers the case where the participant jumps straight to a later
  // task via startingTaskIndex).
  useEffect(() => {
    if (runtimeTasks.some((t) => t.useVAD)) {
      preloadVadAssets();
    }
  }, [runtimeTasks]);

  const isSessionActive = taskIndex < runtimeTasks.length && !testingMode && !editingMode;

  // Protect the page from accidental reloads/closes
  usePreventNavigation(isSessionActive);

  // Manage screen wake lock for the whole session
  useEffect(() => {
    if (isSessionActive) {
      // Request the lock when a live session is ongoing
      requestWakeLock();
    } else {
      // Release it if the session ends (e.g., they reach the CompletionScreen)
      releaseWakeLock();
    }

    // Cleanup function: Release the lock if the component unmounts unexpectedly
    return () => {
      releaseWakeLock();
    };
  }, [isSessionActive, requestWakeLock, releaseWakeLock]);

  // When the network comes back mid-session, retry every recording that is still
  // sitting in IDB as 'pending'.
  useEffect(() => {
    if (networkStatus === 'offline' || !sessionId) return;
    flushPendingRecordings(sessionId);
  }, [networkStatus, sessionId]);

  // Backstop for a connection that is slow but never actually reports
  // 'offline': the reconnect effect above won't refire, so poll for anything
  // left in IDB (e.g. a recording whose upload hit fetchWithTimeout) too.
  useEffect(() => {
    if (!isSessionActive || !sessionId) return;
    const interval = setInterval(() => flushPendingRecordings(sessionId), PENDING_UPLOAD_RETRY_MS);
    return () => clearInterval(interval);
  }, [isSessionActive, sessionId]);

  // Poll IDB while the CompletionScreen is visible so the participant sees live
  // upload status and we know when it is safe to clear the localStorage token.
  const isOnCompletionScreen = taskIndex >= runtimeTasks.length && runtimeTasks.length > 0;
  useEffect(() => {
    if (!isOnCompletionScreen || !sessionId) return;

    async function checkPending() {
      try {
        // Actively retry, not just observe -- otherwise a recording that hit
        // fetchWithTimeout on a slow connection would sit in IDB until an
        // actual online/offline event fires, potentially stalling completion.
        if (navigator.onLine) await flushPendingRecordings(sessionId);

        const pending = await getPendingRecordingsForSession(sessionId);
        setPendingUploadCount(pending.length);

        if (pending.length === 0) {
          if (!completionAckedRef.current && !completionInFlightRef.current) {
            completionInFlightRef.current = true;
            try {
              await trackProgress(sessionId, null, true);
              completionAckedRef.current = true;
              logger.info("[Completion] All recordings uploaded, session marked complete");
            } catch (err) {
              logger.error(`[Completion] Failed to mark session complete, will retry: ${err.message}`);
            } finally {
              completionInFlightRef.current = false;
            }
          }

          // All data is on the server — safe to drop the token now.
          localStorage.removeItem("neuroSHARE_tokenId");
        }
      } catch (err) {
        logger.warn(`[Completion] Error reading IDB: ${err.message}`);
        // Silently ignore IDB read errors here; data is not lost.
      }
    }

    checkPending();                              // Check immediately on mount/change
    const interval = setInterval(checkPending, 3_000); // Then every 3 s
    return () => clearInterval(interval);
  }, [isOnCompletionScreen, sessionId, networkStatus]); // Re-run when network returns


  //  Central Logger Helper 
  const logInteraction = (action, extra = {}) => {
    if (!sessionId) return;
    
    const currentTask = runtimeTasks[taskIndex];
    
    // Simplified, flat event data structure
    const eventData = {
      action: action,
      taskIndex: taskIndex + 1, // Human readable 1-based UI position
      taskName: currentTask?.type || "unknown", // "info", "consent", "mic_check", "syllableRepeating", etc.
      
      // Send the ID for real tasks, but send strict 'null' for system pages
      protocolTaskId: currentTask?.isSystemTask ? null : (currentTask?.protocolTaskId || null),
      
      ...extra // Allows attaching snr_score, duration, etc.
    };
    
    trackProgress(sessionId, eventData);
  };

  // The smell test saves its result after every rated scent (completed:
  // false), so a drop-out's answers reach task_results too. Each save
  // overwrites the last one; chained so they land in order.
  const smellSaveChain = useRef(Promise.resolve());
  const saveSmellProgress = (answers) => {
    if (testingMode || editingMode || !sessionId) return;
    const currentTask = runtimeTasks[taskIndex];
    const result = {
      sessionId,
      protocolTaskId: currentTask.protocolTaskId,
      repeatIndex: currentTask._repeatIndex || 1,
      replace: true,
      payload: { taskType: "smell", timestamp: new Date().toISOString(), completed: false, answers },
    };
    smellSaveChain.current = smellSaveChain.current
      .then(() => saveTaskResult(result))
      .catch((err) => logger.warn(`[Smell] Partial result not saved: ${err.message}`));
  };

  // Log "Task Open" on index change
  useEffect(() => {
    if (runtimeTasks[taskIndex] && lastLoggedIndex.current !== taskIndex) {
      logInteraction("task_opened");
      lastLoggedIndex.current = taskIndex;
    }
  }, [taskIndex, runtimeTasks]);

  // Tag every frontend log entry with the session and current task, so a
  // system_log.txt line can be matched to its recording. A layout effect, not
  // a plain effect: child effects run before parent effects, so with useEffect
  // the new task's mount logs (e.g. Recorder's "recorder_mounted") would still
  // carry the previous task's context. All layout effects finish before any
  // passive effect runs.
  useLayoutEffect(() => {
    const currentTask = runtimeTasks[taskIndex];
    setLogContext({
      sessionId,
      taskIndex: taskIndex + 1, // same 1-based numbering as trackProgress
      taskType: currentTask?.type,
      protocolTaskId: currentTask?.isSystemTask ? undefined : currentTask?.protocolTaskId,
    });
  }, [sessionId, taskIndex, runtimeTasks]);

  // --- Handle missing state (Refresh fallback) ---
  // --- Stale State / Refresh Detection ---
  // We use useState with an initializer function so this check runs EXACTLY ONCE on mount.
  // This prevents infinite loops when the component re-renders during normal use.
  const [isStaleRefresh] = useState(() => {
    const currentLoad = location.state?.loadTimestamp;
    const lastLoad = sessionStorage.getItem("lastLoadTimestamp");
    return currentLoad && currentLoad.toString() === lastLoad;
  });

  const needsRedirect = !protocolData || isStaleRefresh;

  useEffect(() => {
    if (needsRedirect) {
      const savedToken = localStorage.getItem("neuroSHARE_tokenId");
      
      console.log(`[DEBUG - Page] State lost or stale refresh detected! Routing to Loader...`);
      logger.warn("State lost or stale refresh detected. Routing to Loader.", { 
        hasSavedToken: !!savedToken,
        currentLoadTimestamp: location.state?.loadTimestamp
      });

      if (savedToken) {
        // Force the app back to the Loader to fetch the single source of truth
        navigate("/participant/" + savedToken, { replace: true, state: {} });
      } else {
        navigate('/not-found', { replace: true });
      }
    } else if (location.state?.loadTimestamp) {
      // Fresh load from the Loader — lock in the stamp!
      sessionStorage.setItem("lastLoadTimestamp", location.state.loadTimestamp.toString());
    }
  }, [needsRedirect, location.state?.loadTimestamp, navigate]);

  // Define your tasks and audio hook FIRST
  const rawTask = runtimeTasks[taskIndex];
  // Not on the Welcome screen (its tap comes first) nor the booking step
  const showDeviceCheck = askDevice && !!rawTask && !["welcome", "followup_booking"].includes(rawTask.type);

  // Whether this is the first "vision" task the participant reaches this session —
  // VisionTaskWrapper uses it to only ask the screen/environment setup checklist once.
  const isFirstVisionTask = useMemo(() => (
    !runtimeTasks.slice(0, taskIndex).some((t) => t.type === 'vision')
  ), [runtimeTasks, taskIndex]);

  // Whether another vision task (e.g. the next D-15 version) still follows this
  // one — VisionTaskWrapper uses it to show a "well done, one more to go" dialog
  // instead of silently jumping to the next task.
  const hasMoreVisionTasks = useMemo(() => (
    runtimeTasks.slice(taskIndex + 1).some((t) => t.type === 'vision')
  ), [runtimeTasks, taskIndex]);

  // Marking the session completed once every real task is done (before the
  // optional follow-up booking step) is handled inside BookingStep itself,
  // awaited before it fetches its booking link — not here. A sibling effect
  // on this parent would race BookingStep's own mount effect (React fires a
  // child's effects before its parent's in the same commit) and could lose.

  const { currentTask, isReadingTask, isRetellingTask } = useMemo(() => {
    let task = null;
    let isReading = false;
    let isRetelling = false;

    if (rawTask && !['welcome', 'info', 'instructions', 'consent', 'mic_check', 'identifiers', 'volume_check', 'audio_guide_intro', 'followup_booking'].includes(rawTask.type)) {
       task = resolveTask(rawTask, t);
       isReading = task?.category === 'reading';
       isRetelling = task?.category === 'retelling';
    }
    
    return { currentTask: task, isReadingTask: isReading, isRetellingTask: isRetelling };
  }, [rawTask, t]);

  // A task uses the camera-permission/calibration flow if it's a camera task OR a
  // voice task with recordVideo on (retelling with video, etc.). recordVideo is
  // stored as the string "true"/"false", matching Recorder.jsx's own check.
  const isVideoTask = !videoDeclined && (currentTask?.type === 'camera'
    || currentTask?.resolvedParams?.recordVideo === 'true');

  // --- Retrieve audio guide state (on/off) ---
  // MariaDB returns BOOLEAN as 0/1 — `?? true` only covers the missing case, !! normalizes the rest
  const useAudioGuide = !!(protocolData?.use_audio_guide ?? true);

  const audioSrc = useMemo(() => {
    if (!rawTask || !useAudioGuide) return null;

    // Vision tasks (VisionTaskWrapper) own their audio guides internally across
    // the setup / trial / test sub-steps. Keep the page-level general guide
    // silent so it doesn't play on top of the wrapper's own clips.
    if (rawTask.type === 'vision') return null;

    // Welcome screen has no guide clip — it exists to collect the first tap.
    if (rawTask.type === 'welcome') return null;

    if (rawTask.type === 'smell') {
      return smellGuide?.taskIndex === taskIndex && smellGuide.clip
        ? buildAudioGuidePath(i18n.language, smellGuide.clip)
        : null;
    }

    // All questionnaire categories (generic + standard ones like rbdsq/hhies)
    // share the same audio guide clip, since their content
    // is dynamic and can't be pre-recorded per task.
    let taskName = rawTask.type === 'questionnaire' ? 'questionnaire' : rawTask.category;

    if (rawTask.type === 'mic_check' && micCheckGuideStage) {
      const micCheckAudioMap = {
        'permission': 'mic_permission',
        'permission_denied': 'mic_permission_denied',
        'calibration': 'audio_setup',
        'success': 'mic_success',
        'failed': 'mic_failed',      // General background noise
        'failed_again': 'mic_failed_again',
        'muted': 'mic_muted',
        'warning': 'mic_warning'
      };
      taskName = micCheckAudioMap[micCheckGuideStage] || 'audio_setup';
    } else if (!videoDeclined && currentTask?.params?.recordVideo === 'true') {
      if (cameraDenied) {
        taskName = 'camera_permission_denied';
      } else if (recorderPhase === 'PERMISSION') {
        taskName = 'camera_permission';
      } else if (['GENERAL_INFO', 'SETUP', 'CALIBRATE'].includes(recorderPhase)) {
        // Pre-calibration info screen (clip keeps playing through calibration)
        taskName = `${taskName}_precalibration`;
      } else if (recorderPhase === 'RECORDING') {
        // Post-calibration instructions screen + the task itself
        taskName = `${taskName}_postcalibration`;
      }
    }
    const repeatIndex = currentTask?._repeatIndex || 1; 
    const taskParams = currentTask?.params || {};

    return getAudioGuidePath(
      taskName,
      taskParams, 
      repeatIndex,
      i18n.language
    );
  }, [rawTask, currentTask, i18n.language, useAudioGuide, micCheckGuideStage, recorderPhase, cameraDenied, videoDeclined, smellGuide, taskIndex]);

  // New task opened -> if audio guide on, switch to instructions and force a play
  useEffect(() => {
    playedMicCheckStages.current.clear();
    playedRecorderPhases.current.clear();
    setAudioPhase('instructions');
    setGuideStage('general');
    if (rawTask?.type === 'mic_check') {
      setMicCheckGuideStage(null);
    } else if (isVideoTask) {
      setRecorderPhase(null);
      setCameraDenied(false);
    } else {
      setPendingAudio(true);
    }
  }, [taskIndex]);

  useEffect(() => {
    if (isVideoTask && recorderPhase) {
      // Three guide clips: 'permission' (camera prompt), 'general_info' (the
      // pre-calibration screen — SETUP/CALIBRATE are grouped with it so the
      // clip isn't retriggered during calibration), and 'instructions' (the
      // post-calibration screen, phase RECORDING).
      const audioStage =
        recorderPhase === 'PERMISSION' ? 'permission' :
        recorderPhase === 'RECORDING' ? 'instructions' :
        'general_info';

      if (!playedRecorderPhases.current.has(audioStage)) {
        if (audioStage === 'permission') {
          // Add a slight delay. If permission is already granted, it will skip this phase instantly
          // and we avoid flashing the permission audio.
          const timer = setTimeout(() => {
            setAudioPhase('instructions');
            setGuideStage('general');
            setPendingAudio(true);
            playedRecorderPhases.current.add(audioStage);
          }, 300);
          return () => clearTimeout(timer);
        } else {
          setAudioPhase('instructions');
          setGuideStage('general');
          setPendingAudio(true);
          playedRecorderPhases.current.add(audioStage);
        }
      }
    }
  }, [recorderPhase, currentTask]);

  // Play the camera permission-denied guide the moment that screen appears
  // (recorderPhase doesn't change on denial, so the effect above won't fire).
  useEffect(() => {
    if (isVideoTask && cameraDenied) {
      setAudioPhase('instructions');
      setGuideStage('general');
      setPendingAudio(true);
    }
  }, [isVideoTask, cameraDenied]);

  // Fires the right guide clip each time MicCheck moves between its
  // permission-gate and calibration-recording sub-stages.
  useEffect(() => {
    if (micCheckGuideStage) {
      setAudioPhase('instructions');
      // If we haven't played this specific stage yet, trigger autoplay
      if (!playedMicCheckStages.current.has(micCheckGuideStage)) {
        setPendingAudio(true);
        playedMicCheckStages.current.add(micCheckGuideStage);
      } else {
        // If it's a retry/repeat, don't trigger play. The icon will just be visible.
        setPendingAudio(false); 
      }
    }
  }, [micCheckGuideStage]);

  // Each smell-test clip autoplays the first time its screen / how-to step
  // comes up. The how-to video loops; its later passes stay silent (the guide
  // button still replays the step on screen).
  useEffect(() => {
    if (!smellGuide?.clip) return;
    const key = `${smellGuide.taskIndex}:${smellGuide.clip}`;
    if (playedSmellClips.current.has(key)) return;
    playedSmellClips.current.add(key);
    setAudioPhase('instructions');
    setGuideStage('general');
    setPendingAudio(true);
  }, [smellGuide]);

  // Watch the audio queue and the dialog state
  useEffect(() => {
    if (pendingAudio) {
      // Short delay gives child components (like SDMT) time to mount and open their dialogs
      const timer = setTimeout(() => {
        if (!isDialogOpen) {
          setPlayTrigger(t => t + 1);
          setPendingAudio(false); // Audio triggered, clear the queue
        }
      }, 50);
      
      return () => clearTimeout(timer);
    }
  }, [pendingAudio, isDialogOpen]);

  // Once camera access is declined, camera-only tasks cannot run — record them
  // as skipped and advance. handleTaskComplete is hoisted; its isUploadingRef
  // guard prevents double-fires, and proceedToNext handles end-of-protocol.
  useEffect(() => {
    if (videoDeclined && currentTask?.type === 'camera') {
      logInteraction('camera_task_auto_skipped');
      handleTaskComplete({ skipped: true, reason: 'camera_access_declined' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoDeclined, taskIndex, currentTask?.type]);

  // Per-task completion clip (header player). Null when the audio guide is off —
  // the success ding is played instead, see handleRecorderAudioEvent.
  const taskCompletedAudioSrc = useMemo(
    () => useAudioGuide ? getTaskCompletionAudioPath(i18n.language, isFinalAttempt) : null,
    [i18n.language, useAudioGuide, isFinalAttempt]
  );

  // Participant confirmed "continue without camera" — from the permission-denied
  // screen, a face-model load failure, or giving up on calibration (see `reason`).
  // Plain function (not useCallback) so logInteraction is never stale.
  const handleDeclineVideo = (reason = 'permission_denied') => {
    // Event lands in sessions.progress; the backend additionally flips
    // sessions.camera_declined when it sees this action.
    logInteraction('camera_access_declined', { reason });
    setVideoDeclined(true);
    setCameraDenied(false);          // stop the camera_permission_denied guide clip
    setAudioPhase('instructions');   // queue the task's normal instruction clip,
    setGuideStage('general');        // mirroring the cameraDenied effect above
    setPendingAudio(true);
  };

  // Reported by Recorder via onTopicChange whenever the active dynamic-task topic changes.
  const handleTopicChange = useCallback((index, topic) => {
    setTopicState({ index, topic });

    if (index > 0) {
       setGuideStage('topic');
    }
  }, []);

  // Split instruction pack (monologue tasks): the participant pressed
  // "See the topic" — hand the audio guide off to the per-topic clip.
  const handleTopicReveal = useCallback(() => {
    stopAudioGuides(); // cut the screen-1 clip mid-word if still playing
    if (topicState.topic == null && rawTask?.params?.topic) {
      // monologue: single topic, Recorder never reports one — use the raw id string
      setTopicState({ index: 0, topic: rawTask.params.topic });
    }
    setGuideStage('topic');
    setTopicPlayTrigger(t => t + 1);
  }, [rawTask, topicState.topic, stopAudioGuides]);

  // Per-topic guide clip for the currently active topic, e.g. dynamic_monologue_family.m4a
  const topicAudioSrc = useMemo(() => {
    if (!rawTask || !useAudioGuide || topicState.topic == null) return null;

    let topicIdentifier = topicState.topic;

    // If the topic is a resolved object, we need the original string ID (e.g., 'everyday')
    if (typeof topicState.topic === 'object') {
      // First try to see if the resolved object kept the id
      if (topicState.topic.id) {
        topicIdentifier = topicState.topic.id;
      } 
      // Fallback: look up the original string array from currentTask.params using the current index
      else if (currentTask?.params) {
        const originalArray = Object.values(currentTask.params).find(val => Array.isArray(val));
        if (originalArray && originalArray[topicState.index]) {
          topicIdentifier = originalArray[topicState.index];
        }
      }
    }

    return getTopicAudioPath(rawTask.category, topicIdentifier, i18n.language);
  }, [rawTask, useAudioGuide, topicState.topic, topicState.index, currentTask, i18n.language]);

  // Called when the general instructions clip finishes (or fails to load) —
  // hands off to the per-topic clip for whichever topic is active.
  const handleGeneralGuideEnded = useCallback(() => {
    // For video tasks the story only chains after the POST-calibration
    // instructions clip
    if (currentTask?.params?.recordVideo === 'true' && recorderPhase !== 'RECORDING') {
      return;
    }

    // Only hand off to the per-topic clip if there's actually a topic to play.
    // Split-pack tasks (instructionsTopic) are excluded: their topic clip must
    // wait for the "See the topic" button (handleTopicReveal), never auto-play.
    if (guideStage === 'general' && topicState.topic != null && !currentTask?.instructionsTopic) {
      setGuideStage('topic');
      setTopicPlayTrigger(t => t + 1);
      return;
    }
    if (isRetellingTask && useAudioGuide) {
      setStoryPlayTrigger(t => t + 1);
    }
  }, [currentTask, recorderPhase, guideStage, topicState, isRetellingTask, useAudioGuide]);

  // If there's no general clip to play at all for this task (feature off, or
  // no file for this task/param combo), skip straight to the topic clip
  // instead of waiting forever for an 'ended' event that will never fire.
  useEffect(() => {
    // Prevent this fallback from triggering the story before the
    // post-calibration instructions screen of a video task
    if (currentTask?.params?.recordVideo === 'true' && recorderPhase !== 'RECORDING') {
        return;
    }

    if (isRetellingTask && useAudioGuide && guideStage === 'general' &&
        !audioSrc && topicState.topic == null) {
      setStoryPlayTrigger(t => t + 1);
    }
  }, [isRetellingTask, useAudioGuide, guideStage, audioSrc, topicState.topic, currentTask, recorderPhase]);

  // Once we've handed off to per-topic clips, re-trigger playback every time
  // the topic actually changes (e.g. the participant switches topics mid-task).
  useEffect(() => {
    if (guideStage === 'topic') {
      setTopicPlayTrigger(t => t + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicState.index]);

  const handleRecorderAudioEvent = useCallback((eventType, meta = {}) => {
    if (eventType === 'completed') {
      if (useAudioGuide) {
        setIsFinalAttempt(!!meta.isFinalAttempt); // picks task_completed_final over task_completed
        setAudioPhase('completed');
        setPlayTrigger(t => t + 1);   // force play of the task_completed clip
      } else {
        // No spoken guide → play the same success ding as the completion screens
        const audio = new Audio(`${import.meta.env.VITE_APP_BASE_PATH}audio/sounds/success_sound.m4a`);
        audio.play().catch(e => console.log("Audio play blocked", e));
      }
    } else if (eventType === 'retry') {
      setAudioPhase('instructions'); // src reverts, but playTrigger stays the same → no autoplay
      setGuideStage('general');
    }
  }, [useAudioGuide]);

  // Only one of these is non-null at a time: the general clip while guideStage
  // is 'general', the matching topic clip once we've handed off to 'topic',
  // and the "completed" clip always wins once the recording is done.
  const headerGeneralAudioSrc = audioPhase === 'completed'
    ? taskCompletedAudioSrc
    : (guideStage === 'general' ? audioSrc : null);

  const headerTopicAudioSrc = audioPhase === 'completed'
    ? null
    : (guideStage === 'topic' ? topicAudioSrc : null);

  // --- Early returns ---
  if (needsRedirect) {
    return <div className="app-container"><p>{t("loading", "Loading…")}</p></div>;
  }
  if (!langReady) {
    return <div className="app-container"><p>{t("loading", "Loading translations…")}</p></div>;
  }

  async function handleTaskComplete(data, isAttempt = false) {
    if (isTransitioning) return; // ignore rapid double submits
    setIsTransitioning(true);

    if (!isAttempt) {
      if (isUploadingRef.current) {
        setIsTransitioning(false); 
        return;
      }
      isUploadingRef.current = true;
      setIsUploading(true);
    }
    try {
      const currentTaskObj = runtimeTasks[taskIndex];
      const isSystemTask = ['welcome', 'info', 'instructions', 'consent', 'identifiers', 'volume_check', 'audio_guide_intro', 'followup_booking'].includes(currentTaskObj.type);
      const isMicCheck = currentTaskObj.type === 'mic_check';
    
      if (testingMode || editingMode || !sessionId) {
        if (!isAttempt) proceedToNext();
        return;
      }
   
      let blob = null;
      if (data?.audioBlob) {
        blob = data.audioBlob;
      } else if (data?.audioURL) {
        const response = await fetchWithTimeout(data.audioURL, {}, LOCAL_FETCH_TIMEOUT_MS);
        blob = await response.blob();
      }
   
      const paramValue  = currentTaskObj.params?.[0] || '';
      const repeatIndex = currentTaskObj._repeatIndex || 1;
      
      const recordingId = `${sessionId}_task${taskIndex}${isAttempt ? `_attempt_${Date.now()}` : ''}`;
      // Extract videoData from the incoming data object if it exists
      const videoData = data.videoData || null;

   
      const uploadMeta = {
        token: accessToken,
        sessionId,
        taskIndex,
        protocolTaskId: currentTaskObj.protocolTaskId ?? null,
        taskCategory: currentTaskObj.category,
        taskOrder: taskIndex + 1,
        // audioDuration = real length of the saved audio; recordingTime (UI
        // timer) is 0 for countDown tasks such as syllableRepeating.
        duration: data?.audioDuration || data?.recordingTime || data?.duration || 0,
        taskParam: paramValue,
        repeatIndex,
        timeStamp: data?.timestamp || Date.now(),
        snrScore: data?.snrScore || null,
        speechSegments: data?.speechSegments || null,
        // Where the file was cut and its clock anchors (audioTiming.js)
        audioTiming: data?.audioTiming || null,
        videoData: videoData,
        payload: (!blob && !isSystemTask && !isMicCheck) || (isMicCheck && !blob) ? data : null, 
        attemptNumber: data?.attemptNumber,
        progressAction: isAttempt    ? 'mic_check_attempt_saved'
              : isSystemTask ? `${currentTaskObj.type}_completed`
              : isMicCheck   ? 'mic_check_completed'
              : 'task_saved',
        isBlob: !!blob,
        isSystemTask: isSystemTask,
        isMicCheck: isMicCheck,
        isAttemptOnly: isAttempt,
        // Replaces the partial result saved after each scent (saveSmellProgress)
        replaceResult: currentTaskObj.type === 'smell',
      };

      if (isSystemTask) {
        // Volume check carries real answer data worth keeping — attach it so
        // the backend can set the volume_check_result flag on the session.
        const extra = currentTaskObj.type === 'volume_check'
          ? { correct: data?.correct, selectedNumber: data?.selectedNumber, targetNumber: data?.targetNumber }
          : {};
        logInteraction(`${currentTaskObj.type}_completed`, extra);
        if (!isAttempt) proceedToNext();
        return;
      }
   
      let savedLocally = false;
      try {
        await saveRecordingLocally(recordingId, blob, uploadMeta);
        savedLocally = true;
      } catch (err) {
        // e.g. iOS Safari refusing to store a Blob in IndexedDB (session 640
        // lost every recording this way). No local copy now -- upload below.
        logger.error("Local save failed, uploading directly", err, {
          taskIndex, isAttempt, recordingId, errorName: err?.name, errorMessage: err?.message,
        });
      }

      if (savedLocally) {
        // Not awaited: the blob is already safe in IDB above, and
        // uploadInBackground swallows its own errors (keeping the record in IDB
        // for flushPendingRecordings to retry) -- so a slow/stalled connection
        // can no longer block the participant from moving to the next task.
        if (navigator.onLine) {
          uploadInBackground(recordingId, blob, uploadMeta, sessionId, taskIndex);
        }
      } else if (isAttempt) {
        // A failed mic-check attempt: one try, never block -- MicCheck may be
        // showing its own dialog, and only one dialog can be open at a time.
        uploadWithoutLocalCopy(blob, uploadMeta, sessionId, taskIndex).catch((err) =>
          logger.error("Direct upload of mic-check attempt failed", err, { taskIndex }));
      } else {
        // No local copy, so the participant cannot move on until the data is
        // on the server: every failure shows a "Try again" dialog and retries.
        await uploadUntilSaved(blob, uploadMeta, sessionId, taskIndex, () => confirm({
          infoOnly: true,
          title: t("completion.saveFailedTitle", { ns: "common" }),
          message: t("completion.saveFailedMessage", { ns: "common" }),
          confirmText: t("completion.saveFailedRetry", { ns: "common" }),
        }));
      }

      if (!isAttempt) {
        proceedToNext();
      }

    } catch (err) {
      console.error('handleTaskComplete error:', err);
      logger.error("Task save error", err, { 
        taskIndex, 
        isAttempt, 
        taskType: runtimeTasks[taskIndex]?.type 
      });
      if (!isAttempt) proceedToNext();
    } finally {
      if (!isAttempt) {
        isUploadingRef.current = false;
        setIsUploading(false);
      }
      // ALWAYS release the transition lock, no matter which path was taken
      setTimeout(() => setIsTransitioning(false), TRANSITION_LOCK_MS);
    }

    function proceedToNext() {
      if (taskIndex + 1 >= runtimeTasks.length) {
        setTaskIndex((i) => i + 1); 
        return;
      }
      const { showOverlay, category } = checkCompletionOverlay(runtimeTasks, taskIndex, randomStrategy);
      if (showOverlay) {
        setCompletedCategory(category);
        setShowPraise(true);
      } else {
        setTaskIndex((i) => i + 1);
      }
    }
  }

  function handleBack() {
    if (location.state?.returnTo === "dashboard") {
      navigate(`/admin/projects/${protocolData.projectId}/protocols`);
      return;
    }
  
    // default → return to editor
    navigate(`/admin/projects/${protocolData.projectId}/protocols/${protocolData.id}`, {
      state: { 
        protocol: protocolData, 
        originalTasks, 
        previewRandomized,
        testingMode, 
        editingMode
      },
    });
  }

  const handleSkip = () => setTaskIndex((i) => Math.min(i + 1, runtimeTasks.length));

  const renderCurrentTask = () => {
    if (!rawTask) {
      // Token removal is handled by the polling effect once IDB is confirmed empty —
      // do NOT remove it here, or a refresh mid-upload breaks the self-heal path.
      return (
        <CompletionScreen
          testingMode={testingMode}
          onBack={handleBack}
          pendingUploadCount={pendingUploadCount}
          networkStatus={networkStatus}
          audioGuideEnabled={useAudioGuide}
        />
      );
    }

    if (showDeviceCheck) {
      return (
        <DeviceCheckScreen
          kind={device.kind}
          token={accessToken}
          onAnswer={(onPhone) => {
            logInteraction("device_check_answered", { kind: device.kind, onPhone });
            if (!onPhone) return; // the screen shows the QR code instead
            sessionStorage.setItem(deviceKey, device.kind);
            setDeviceConfirmed(true);
          }}
        />
      );
    }
    
    // Render Follow-up Booking (always the last step, when enabled)
    if (rawTask.type === "followup_booking") {
      return (
        <BookingStep sessionId={sessionId} testingMode={testingMode} onComplete={() => handleTaskComplete({})} />
      );
    }

    // Render Welcome screen
    if (rawTask.type === "welcome") {
      return (
        <WelcomeScreen onComplete={(data) => handleTaskComplete(data)} />
      );
    }

    // Render Volume Check
    if (rawTask.type === "volume_check") {
      return (
        <VolumeCheck onComplete={(data) => handleTaskComplete(data)} />
      );
    }

    // Render Audio Guide Intro
    if (rawTask.type === "audio_guide_intro" && useAudioGuide) {
      return (
        <AudioGuideIntro onComplete={(data) => handleTaskComplete(data)} />
      );
    }

    // Render Info Page
    if (rawTask.type === "info" || rawTask.type === "instructions") {
      return <InfoPage content={rawTask.content} onNext={() => handleTaskComplete({ type: rawTask.type })} />;
    }

    // Render Consent Page
    if (rawTask.type === "consent") {
      return <ConsentPage content={rawTask.content} onNext={() => handleTaskComplete({ type: 'consent' })} />;
    }

    // Render Identifiers Page
    if (rawTask.type === "identifiers") {
      return (
        <Identifiers 
          requiredIdentifiers={selectedProtocol.required_identifiers} 
          onNext={() => handleTaskComplete({ type: 'identifiers' })} 
          sessionId={sessionId}
          token={accessToken}
        />
      );
    }

    // Render the Mic Check component
    if (rawTask.type === "mic_check") {
      return (
        <MicCheck 
          onNext={(data) => handleTaskComplete(data, false)} 
          onSaveAttempt={(data) => handleTaskComplete(data, true)} 
          sessionId={sessionId} 
          token={accessToken} 
          onLogEvent={logInteraction}
          onPhaseChange={(phase, errorType) => { // <-- Receive errorType
            const phaseMap = {
              'intro': 'permission',
              'noise': 'calibration',
              'noise-success': 'success',
              'noise-failed': errorType === 'muted' ? 'muted' : 'failed',
              'noise-failed-again': 'failed_again',
              'warning': 'warning'
            };
            // The warning screen doubles as the permission-denied screen; give
            // the latter its own guide clip (mic_permission_denied).
            const mappedStage = phase === 'warning' && errorType === 'PERMISSION_DENIED'
              ? 'permission_denied'
              : phaseMap[phase];
            if (mappedStage && mappedStage !== micCheckGuideStage) {
              setMicCheckGuideStage(mappedStage);
            }
          }}
          isUploading={isUploading}
          onPermissionPending={setIsAwaitingPermission}
          onRecordingStateChange={setIsRecordingActive}
        />
      );
    }

    // Camera declined → this task is about to be auto-skipped by the effect
    // above; don't mount the Recorder at all (no mic prompt, no phase events).
    if (videoDeclined && currentTask.type === 'camera') {
      return <p>{t("loading", "Loading…")}</p>;
    }

    // Render Voice Task
    if (currentTask.type === "voice" || currentTask.type === 'camera')
      return (
        <Recorder
          key={`${taskIndex}-${videoDeclined}`}
          title={currentTask.title}
          instructions={currentTask.instructions}
          instructionsPreCalibration={currentTask.instructionsPreCalibration}
          instructionsPostCalibration={currentTask.instructionsPostCalibration}
          instructionsActive={currentTask.instructionsActive}
          instructionsTopic={currentTask.instructionsTopic}
          onTopicReveal={handleTopicReveal}
          completedInstructions={t("completion.taskCompletedInstructions", { ns: "common" })}
          audioExample={currentTask.illustration}
          mode={currentTask.recording.mode}
          duration={currentTask.recording.duration}
          taskParams={currentTask.resolvedParams}
          recordVideo={videoDeclined ? 'false' : (currentTask.resolvedParams?.recordVideo || false)}
          onNextTask={handleTaskComplete}
          onLogEvent={logInteraction}
          useVAD={currentTask.useVAD}
          hideTitle={isReadingTask}
          onRecordingStateChange={setIsRecordingActive}
          showMicIcon={isReadingTask ? true : undefined}
          onAudioEvent={handleRecorderAudioEvent}
          isUploading={isUploading}
          onPermissionPending={setIsAwaitingPermission}
          onTopicChange={handleTopicChange}
          onPhaseChange={(phase) => {
            if (phase === 'RECORDING_READY') {
              setRecorderPhase('RECORDING');
              setAudioPhase('instructions');
              setGuideStage('general');
              setPlayTrigger(t => t + 1); 
              playedRecorderPhases.current.add('instructions');
            } else {
              setRecorderPhase(phase);
            }
          }}
          onCameraPermissionDenied={setCameraDenied}
          onDeclineVideo={handleDeclineVideo}
          autoPlayStoryTrigger={storyPlayTrigger}
          onBeforeRecordingStart={stopAudioGuides}
          onExamplePlay={stopAudioGuides}
          onPlaybackStart={stopAudioGuides}
          disableStart={isTransitioning}
          audioGuideEnabled={useAudioGuide}
        />
      );
    // Render Questionnaire
    if (currentTask.type === "questionnaire") {
      // Construct the data object expected by your Questionnaire component
      const questionnaireData = {
        title: currentTask.title,
        instructions: currentTask.description || currentTask.instructions,
        questions: currentTask.resolvedParams.questions
      };

      return (
        <Questionnaire
          key={taskIndex}
          data={questionnaireData}
          onNextTask={handleTaskComplete}
          // Pass logging helper to track answer clicks
          onLogAnswer={(qId, value) => logInteraction("answer_clicked", { questionId: qId, value })}
          isUploading={isUploading}
        />
      );
    }

    // Render vision task
    if (currentTask.type === "vision") {
      return (
        <Suspense fallback={null}>
          <VisionTaskWrapper
            key={taskIndex}
            task={currentTask}
            onNextTask={handleTaskComplete}
            // Goes to both sessions.progress (per-session) and the frontend
            // log view (session/task come from setLogContext above).
            onLogEvent={(action, extra) => {
              logInteraction(action, extra);
              logger.info(action, extra);
            }}
            isUploading={isUploading}
            audioGuideEnabled={useAudioGuide}
            isFirstVisionTask={isFirstVisionTask}
            hasMoreVisionTasks={hasMoreVisionTasks}
          />
        </Suspense>
      );
    }

    if (currentTask.type === "cognitive") {
      return (
        <SDMTTask
          key={taskIndex}
          taskParams={currentTask.params}
          onComplete={handleTaskComplete}
          isUploading={isUploading}
          onTaskActiveChange={setIsRecordingActive}
          onAudioEvent={handleRecorderAudioEvent}
          onLogEvent={logInteraction}
          audioGuideEnabled={useAudioGuide}
        />
      );
    }

    // Render Smell Test (instructions screen, then scent picker + rating sheet per question)
    if (currentTask.type === "smell") {
      return (
        <SmellTestTask
          key={taskIndex}
          task={currentTask}
          howToSeen={smellHowToSeen(smellEvents, taskIndex + 1, currentTask.protocolTaskId)}
          onNextTask={handleTaskComplete}
          onLogAnswer={(qId, value) => logInteraction("answer_clicked", { questionId: qId, value })}
          onLogEvent={logInteraction}
          onSaveProgress={saveSmellProgress}
          onGuideClip={(clip) => setSmellGuide({ taskIndex, clip })}
          isUploading={isUploading}
        />
      );
    }

    return <p>Unknown task type: {currentTask.type}</p>;
  };

  const progressDisplay = getTaskProgressDisplay(runtimeTasks, taskIndex, randomStrategy, t);


  return (
    <div className="app-container">
      {showPraise && (
        <ModuleCompletionOverlay 
          category={completedCategory} 
          onComplete={() => {
            setShowPraise(false);
            setTaskIndex((i) => i + 1); // Move to next module
          }} 
        />
      )}
      <div className="task-wrapper">
        <div className="top-controls-participant">
          <div className="top-left-controls">
            {testingMode && (
              <button className="btn-back" onClick={handleBack}>
                ← {t("buttons.back", { ns: "common" })}
              </button>
            )}
          </div>

          <div className="top-center-controls">
            {testingMode && randomStrategy !== 'none' && (
              <div className="testing-mode-badge">
                🎲 {t("protocolEditor.testingBadge.randomization", { ns: "admin" })}: {t(`protocolEditor.testingBadge.strategies.${randomStrategy}`, { ns: "admin" })}
                {randomStrategy === 'module' && (
                  <span className="badge-subtext">
                    ({t("protocolEditor.testingBadge.blocks", { ns: "admin" })}: {moduleSettings.shuffleBlocks ? t("protocolEditor.testingBadge.on", { ns: "admin" }) : t("protocolEditor.testingBadge.off", { ns: "admin" })} | {t("protocolEditor.testingBadge.within", { ns: "admin" })}: {moduleSettings.shuffleWithin ? t("protocolEditor.testingBadge.on", { ns: "admin" }) : t("protocolEditor.testingBadge.off", { ns: "admin" })})
                  </span>
                )}
              </div>
            )}
          </div>

          {/* RIGHT SIDE: Skip Button */}
          <div className="top-right-controls">
            
            {taskIndex < runtimeTasks.length && testingMode && (
              <button className="btn-skip" onClick={handleSkip}>
                {t("buttons.skip", { ns: "common" })} →
              </button>
            )}
          </div>
        </div>

        <div className="task-card">
          <div className="task-header-row">
            
            <div className="task-header-left">
              {hasMultipleLanguages && taskIndex === 0 && (
                <button 
                  className="btn-lang" 
                  onClick={() => {
                    logInteraction("language_change_clicked");
                    // Redirect back to the loader, and pass the force flag!
                    navigate(`/participant/${accessToken}`, { 
                      replace: true, 
                      state: { forceLanguageSelector: true } 
                    });
                  }}
                >
                  ← {t("languageSelector.change", "Back")}
                </button>
              )}
            </div>

            <div className="task-header-center">
              {taskIndex < runtimeTasks.length && progressDisplay && !(isReadingTask && isRecordingActive) && (
                <div className="task-progress task-progress-inline">
                  {progressDisplay.label} {progressDisplay.current} / {progressDisplay.total}
                </div>
              )}
            </div>
            <div className="task-header-right">
              <AudioGuidePlayer
                ref={generalGuideRef}
                src={headerGeneralAudioSrc}
                playTrigger={playTrigger}
                isRecordingActive={isRecordingActive || isAwaitingPermission || isDialogOpen || showDeviceCheck}
                onEnded={handleGeneralGuideEnded}
                playOnMount={false}
              />
              <AudioGuidePlayer
                ref={topicGuideRef}
                src={headerTopicAudioSrc}
                playTrigger={topicPlayTrigger}
                isRecordingActive={isRecordingActive || isAwaitingPermission || isDialogOpen || showDeviceCheck}
                playOnMount={false}
              />
            </div>

          </div>

          <TaskAudioProvider src={audioSrc}>
            {/* Task Content */}
            {renderCurrentTask()}
          </TaskAudioProvider>
        </div>
      </div>
    </div>
  );
}