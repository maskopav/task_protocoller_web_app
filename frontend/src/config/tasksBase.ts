// src/config/tasksBase.ts

export type RecordingMode =
  | { mode: "basicStop" }
  | { mode: "countDown"; duration: number }
  | { mode: "delayedStop"; duration: number };

export interface TaskParamDef {
  default: any;
  // `values` now optional because they’ll be dynamically extracted from translations
  values?: string[];
  // Tells the UI to allow multiple values selections
  multiple?: boolean;
}

export interface TaskBase {
  type: "voice" | "camera" | "motoric" | "questionnaire" | "vision" | "cognitive"; 
  recording: RecordingMode;
  params: Record<string, TaskParamDef>;
  useVAD?: boolean; // Voice Activity Detector (Silero model, React version), defaultly as true - waits for participant to speak for start the timer, stops timer if the pause of participant is more than 4 s
  repeat?: number;
  illustration?: string;
}

// canRepeat / canSkip / showIndicator / recordVideo are desktop-app (SHARE) flow flags,
// emitted into the site config by backend/src/utils/extConfig.js. Every "voice"
// task (-> ext VOCAL) should carry recordVideo (default false). Booleans
// render as checkboxes in TaskModal. Kept inline (no helper) because
// scripts/sync-tasks.js eval()s this object literal on its own.

// Define all base tasks here (typed)
export const taskBaseConfig: Record<string, TaskBase> = {
  questionnaire: {
    type: "questionnaire", // This allows us to distinguish it in the UI
    recording: { mode: "basicStop" }, // Placeholder (not used, but required by type)
    params: {
      title: { default: "Questionnaire" },
      description: { default: "" },
      questions: { default: [] }, // Critical: Must be here to accept the array
      canRepeat: { default: true },
      canSkip: { default: false },
    },
  },

  phonation: {
    type: "voice",
    recording: { mode: "basicStop"},
    useVAD: false,
    params: {
      phoneme: { default: "a" },
      repeat: { default: 1 },
      minDuration: { default: 10 },
      maxDuration: { default: 60 },
      recordVideo: { default: false },
      canRepeat: { default: true },
      canSkip: { default: false },
      showIndicator: { default: true },
    },
  },

  syllableRepeating: {
    type: "voice",
    recording: { mode: "countDown", duration: 7 },
    useVAD: false,
    params: {
      syllable: { default: "pataka" },
      repeat: { default: 1 },
      duration: { default: 7 },
      recordVideo: { default: false },
      canRepeat: { default: true },
      canSkip: { default: false },
      showIndicator: { default: true },
    },
  },

  retelling: {
    type: "voice",
    recording: { mode: "delayedStop", duration: 90 },
    params: {
      fairytale: { default: "pussInBoots" },
      repeat: { default: 1 },
      duration: { default: 90 },
      minDuration: { default: 30 },
      maxDuration: { default: 120 },
      recordVideo: { default: false },
      canRepeat: { default: true },
      canSkip: { default: false },
      showIndicator: { default: false },
    },
  },

  reading: {
    type: "voice",
    recording: { mode: "basicStop" },
    params: {
      topic: { default: "northWind" },
      repeat: { default: 1 },
      minDuration: { default: 0 },
      maxDuration: { default: 150 },
      recordVideo: { default: false },
      canRepeat: { default: true },
      canSkip: { default: false },
      showIndicator: { default: false },
    },
  },

  monologue: {
    type: "voice",
    recording: { mode: "delayedStop", duration: 60 },
    params: {
      topic: { default: "free" },
      repeat: { default: 1 },
      duration: { default: 90 },
      minDuration: { default: 30 },
      maxDuration: { default: 120 },
      recordVideo: { default: false },
      canRepeat: { default: true },
      canSkip: { default: false },
      showIndicator: { default: false },
    },
  },

  // Picture handed out on paper; `picture` names the sheet (A, ...).
  pictureDescription: {
    type: "voice",
    recording: { mode: "basicStop" },
    params: {
      picture: { default: "A" },
      repeat: { default: 1 },
      duration: { default: 90 },
      recordVideo: { default: false },
      canRepeat: { default: true },
      canSkip: { default: false },
      showIndicator: { default: false },
    },
  },

  // Author-written speech task: `texts` holds, per protocol language, a title and
  // the instruction cards ({ en: { title, instructions: [html, ...] }, ... }); the
  // card HTML keeps only <strong>, <em> and <br>. Edited in CustomSpeechModal.
  customSpeech: {
    type: "voice",
    recording: { mode: "basicStop" },
    useVAD: false,
    params: {
      texts: { default: {} },
      duration: { default: 30 },
      repeat: { default: 1 },
      recordVideo: { default: false },
      canRepeat: { default: true },
      canSkip: { default: false },
      showIndicator: { default: false },
    },
  },

  d15colour: {
    type: "vision",
    recording: { mode: "basicStop" },
    params: {
      randomize: { default: true },
      repeat: { default: 1 },
      version: { default: "desaturated", values: ["saturated", "desaturated", "demo"] },
      demoTrial: { default: "no", values: ["yes", "no"] },
      showNumbers: { default: "never", values: ["never", "after", "always"] },
      maxDuration: { default: 180 }, 
    },
  },
  
  sdmt: {
    type: "cognitive",
    recording: { mode: "countDown", duration: 90 }, 
    params: {
      duration: { default: 90 }, // Standard SDMT test time
      showKeypad: { default: "duringTest", values: ["always", "duringTest", "never"] },
      symbolOrdering: { 
        default: "fixed_by_run", 
        values: ["random", "fixed_by_run", "static"] 
      },
    },
  },

  // Standard questionnaires: fixed question sets offered as templates in the
  // Available-tasks pool. Defaults stay empty — the real per-language content
  // lives in i18n tasks.json under `<category>.defaultContent` and is injected
  // when the admin adds the task (ProtocolEditor.handleCreateTask).
  rbdsq: {
    type: "questionnaire",
    recording: { mode: "basicStop" },
    params: {
      title: { default: "" },
      description: { default: "" },
      questions: { default: [] },
      canRepeat: { default: true },
      canSkip: { default: false },
    },
  },

  hhies: {
    type: "questionnaire",
    recording: { mode: "basicStop" },
    params: {
      title: { default: "" },
      description: { default: "" },
      questions: { default: [] },
      canRepeat: { default: true },
      canSkip: { default: false },
    },
  },

  feedback: {
    type: "questionnaire",
    recording: { mode: "basicStop" },
    params: {
      title: { default: "" },
      description: { default: "" },
      questions: { default: [] },
      canRepeat: { default: true },
      canSkip: { default: false },
    },
  },
};
