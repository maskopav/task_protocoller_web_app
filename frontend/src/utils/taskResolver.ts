// src/utils/taskResolver.ts
import i18next from "i18next";
import type { TaskInstance } from "../tasks.js";
import { getIllustrationPath } from "./getIllustrationPath.js";

import {
    translateTaskTitle,
    translateTaskName,
    translateTaskInstructions,
    getResolvedParams
  } from "./translations.js";
import { ASSUMED_DEFAULT_LANGUAGE, CUSTOM_SPEECH, resolveCustomSpeech } from "./customSpeech.js";
import { customSpeechInstructions } from "./customSpeechRender.js";

/**
 * The author-written customSpeech task (built for the desktop app) in the browser flow. Title
 * and cards resolve like the desktop's (participant's UI language, then the assumed default
 * language, then the others sorted; title and cards independently), and "{length}" becomes the
 * duration. The title is plain text; the instructions are React elements, so the author's text
 * never goes through i18next or the {{slot}} split. A repetition shows only the repeat notice,
 * as the desktop does.
 */
function customSpeechContent(params: Record<string, any>, repeatIndex: number) {
  const { title, cards } = resolveCustomSpeech(params?.texts, i18next.language, ASSUMED_DEFAULT_LANGUAGE);
  const notice = repeatIndex > 1
    ? String(i18next.t("repetition.notice", { ns: "common" })).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
    : "";
  return {
    title: title || translateTaskName(CUSTOM_SPEECH),
    instructions: customSpeechInstructions(cards, notice, params?.duration),
  };
}

/**
 * Expands all tasks with repeat count and resolves their translations + params.
 */
export function resolveTasks(tasks: TaskInstance[]) {
    const expandedTasks = tasks.flatMap(task => {
      const repeat = task.repeat ?? 1;
      return Array.from({ length: repeat }, (_, i) => ({
        ...task,
        _repeatIndex: i + 1,
        _repeatTotal: repeat,
      }));
    });
  
    return expandedTasks.map(resolveTask);
  }
  
  /**
   * Returns a fully prepared (resolved) task object with all translations and params resolved.
   */
  export function resolveTask(task: TaskInstance | null) {
    if (!task) return null;
  
    const resolvedParams = getResolvedParams(task.category, task.params);
    const repeatIndex = task._repeatIndex ?? 1;
    const custom = task.category === CUSTOM_SPEECH ? customSpeechContent(task.params, repeatIndex) : null;
    const titleBase = custom ? custom.title : translateTaskTitle(task.category, resolvedParams);

    // Build static illustration path
    const illustration = getIllustrationPath(task.category, task.params);

    let baseInstructions = custom ? custom.instructions : translateTaskInstructions(task.category, resolvedParams);
    if (repeatIndex > 1 && !custom) {
      const repetitionNotice = i18next.t("repetition.notice", {
        ns: "common", 
      });
      baseInstructions = `${repetitionNotice} ${baseInstructions}`;
    }
  
    return {
      ...task,
      resolvedParams,
      useVAD: task.useVAD,
      title:
        (task._repeatTotal ?? 1) > 1
          ? `${titleBase} #${task._repeatIndex ?? 1}`
          : titleBase,
      instructions: baseInstructions,
      illustration,
    };
  }