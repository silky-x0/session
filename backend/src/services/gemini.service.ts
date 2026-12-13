import { GoogleGenAI } from "@google/genai";
import { config } from "../config/env";
import { z } from "zod";
import { AppError } from "../middleware/errorHandler";

// This service uses its own dedicated model, independent of the global aiConfig
const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
const SESSION_MODEL = "gemini-2.5-flash";

// Model output lands in the shared room doc, so check its shape; malformed optional fields are dropped
const optionalString = z.string().optional().catch(undefined);
const aiRawResponseSchema = z.object({
  title: optionalString,
  language: z.string(),
  content: z.string(),
  difficulty: optionalString,
  starter_code: optionalString,
  hints: z.array(z.string()).optional().catch(undefined),
  complexity: z
    .object({ time: z.string(), space: z.string() })
    .optional()
    .catch(undefined),
  question: optionalString,
});

export type AIRawResponse = z.infer<typeof aiRawResponseSchema>;

export const generateAIContentGemini = async (
  prompt: string,
): Promise<AIRawResponse> => {
  const systemPrompt = `
  You are an expert technical interview coach. The user will provide a problem or topic.
  Return a raw JSON object (no markdown) with this structure:
  {
    "title": "Short descriptive title",
    "language": "lowercase language identifier (use: javascript, typescript, python, cpp, java, go, rust, c, html, css, json)",
    "content": "The code template or solution",
    "difficulty": "Easy | Medium | Hard",
    "starter_code": "A boilerplate version with just the function signature and docstrings",
    "hints": ["Hint 1 for the interviewer", "Hint 2 for the interviewer"],
    "complexity": { "time": "O(...)", "space": "O(...)" },
    "question": "the question given by user if leetcode paste exact question with 1 example if not then generate a question according to user prompt"
  }
  
  IMPORTANT: For the "language" field:
  - Use "cpp" for C++, NOT "c++" or "C++"
  - Use "python" for Python
  - Use "javascript" for JavaScript
  - Use "typescript" for TypeScript
  - Use "java" for Java
  - Use "go" for Go/Golang
  
  If the prompt is an interview topic, provide a classic problem associated with it. 
  Ensure the 'content' includes clear comments explaining the logic for pair learning.
`;

  const response = await ai.models.generateContent({
    model: SESSION_MODEL,
    contents: prompt,
    config: {
      systemInstruction: systemPrompt,
      responseMimeType: "application/json",
      thinkingConfig: {
        thinkingBudget: 10,
      },
    },
  });

  const raw = response.text;

  if (!raw) {
    throw new AppError(501, "No content generated");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError(502, "AI returned invalid JSON");
  }

  const result = aiRawResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new AppError(502, "AI response is missing required fields");
  }
  return result.data;
};
