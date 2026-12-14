import { Request, Response } from "express";
import { z } from "zod";
import {
  getQuestionGenerationContext,
  patchLiveblocksQuestionSlot,
  seedLiveblocksRoom,
} from "../services/liveblocks.service";
import { generateAIContentGemini } from "../services/gemini.service";
import { normalizeLanguage } from "../utils/languageMapper";
import { AppError } from "../middleware/errorHandler";
import { PAYLOAD_LIMITS, assertSizeLimit } from "../utils/payloadLimits";
import { classifyPrompt } from "../services/ai/promptClassifier";
import {
  fillQuestionSlot,
  generateRemainingQuestions,
  LAST_QUESTION_INDEX,
} from "../services/questionGenerator.service";

export const createAiSession = async (
  req: Request,
  res: Response
): Promise<void> => {
  const { prompt } = req.body;

  if (!prompt || typeof prompt !== "string") {
    throw new AppError(400, "Prompt is required");
  }

  assertSizeLimit(prompt, PAYLOAD_LIMITS.promptBytes, "prompt");

  let aiResponse;
  let promptType: "problem" | "profile" = "problem";
  
  try {
    const [response, type] = await Promise.all([
      generateAIContentGemini(prompt),
      classifyPrompt(prompt)
    ]);
    aiResponse = response;
    promptType = type;
  } catch (error: any) {
    throw new AppError(500, "Failed to create AI session");
  }

  const normalizedLanguage = normalizeLanguage(aiResponse.language);

  // Generate a random room ID
  const roomId = crypto.randomUUID().slice(0, 8);

  // Seed the Yjs document into Liveblocks cloud
  await seedLiveblocksRoom(roomId, {
    content: aiResponse.content,
    language: normalizedLanguage,
    starterCode: aiResponse.starter_code,
    title: aiResponse.title,
    difficulty: aiResponse.difficulty,
    hints: aiResponse.hints,
    complexity: aiResponse.complexity,
    question: aiResponse.question,
  }, { prompt, promptType });

  // Fire and forget: Q2–Q5 fill in the background while the client joins the room
  generateRemainingQuestions(
    roomId,
    prompt,
    promptType,
    aiResponse.title ? [aiResponse.title] : [],
  ).catch((err) => {
    console.error("Error generating remaining questions:", err);
  });

  res.json({ roomId, promptType });
};

const retryQuestionSchema = z.object({
  roomId: z.string(),
  index: z.number().int().min(1).max(LAST_QUESTION_INDEX),
});

export const retryQuestionController = async (
  req: Request,
  res: Response
): Promise<void> => {
  const parsed = retryQuestionSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, `'roomId' and an integer 'index' between 1 and ${LAST_QUESTION_INDEX} are required`);
  }
  const { roomId, index } = parsed.data;

  const context = await getQuestionGenerationContext(roomId);
  if (!context.origin) {
    throw new AppError(409, "This room has no generation context to retry from");
  }
  if (context.slotStatuses[index] !== "error") {
    throw new AppError(409, "Only a failed question can be retried");
  }

  // Claim the slot before responding so a second retry sees "generating" and gets 409
  await patchLiveblocksQuestionSlot(roomId, index, { status: "generating", version: 0 });

  // Fire and forget
  fillQuestionSlot(
    roomId,
    index,
    context.origin.prompt,
    context.origin.promptType,
    context.readyTitles,
  ).catch((err) => {
    console.error(`Error retrying question ${index} for room ${roomId}:`, err);
  });

  res.status(202).json({ message: "Retry started" });
};
