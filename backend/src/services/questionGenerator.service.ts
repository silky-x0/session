import {
  patchLiveblocksQuestionSlot,
  seedQuestionTextSlot,
  type PromptType,
} from "./liveblocks.service";
import { generateAIContentGemini } from "./gemini.service";
import { buildFollowUpPrompt } from "./ai/prompts";
import { normalizeLanguage } from "../utils/languageMapper";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const LAST_QUESTION_INDEX = 4;

/**
 * Generates one question slot that is already marked "generating".
 * Pushes the new title onto previousTitles so later slots avoid repeats.
 */
export async function fillQuestionSlot(
  roomId: string,
  index: number,
  originalPrompt: string,
  type: PromptType,
  previousTitles: string[],
): Promise<void> {
  let attempts = 0;

  while (attempts < 3) {
    try {
      const followUpPrompt = buildFollowUpPrompt(type, originalPrompt, previousTitles, index + 1);
      const result = await generateAIContentGemini(followUpPrompt);

      if (result.title) {
          previousTitles.push(result.title);
      }

      await patchLiveblocksQuestionSlot(roomId, index, {
        status: "ready",
        title: result.title,
        difficulty: result.difficulty,
        question: result.question,
        language: normalizeLanguage(result.language),
        hints: result.hints,
        complexity: result.complexity,
        starterCode: result.starter_code,
        fullSolution: result.content,
        version: 1,
      });

      if (result.starter_code || result.content) {
          await seedQuestionTextSlot(roomId, index, result.starter_code || result.content);
      }

      return;
    } catch (err) {
      attempts++;
      if (attempts < 3) {
        await sleep(1000 * 2 ** attempts); // 2s, 4s backoff
      }
    }
  }

  await patchLiveblocksQuestionSlot(roomId, index, { status: "error" });
}

export async function generateRemainingQuestions(
  roomId: string,
  originalPrompt: string,
  type: PromptType,
  previousTitles: string[],
): Promise<void> {
  for (let i = 1; i <= LAST_QUESTION_INDEX; i++) {
    // Mark slot as generating
    await patchLiveblocksQuestionSlot(roomId, i, { status: "generating", version: 0 });
    await fillQuestionSlot(roomId, i, originalPrompt, type, previousTitles);
  }
}
