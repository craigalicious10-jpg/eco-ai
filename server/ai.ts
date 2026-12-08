import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { WASTE_CATEGORIES } from '../shared/types';
import { db } from './db';
import { applySafetyPostProcessing, resolveSafeAIModel } from './safety';

export class AIConfigError extends Error {
  missingEnv: string;
  constructor(message: string, missingEnv = 'GEMINI_API_KEY') {
    super(message);
    this.name = 'AIConfigError';
    this.missingEnv = missingEnv;
  }
}

export function getAIModel(): string {
  return resolveSafeAIModel(process.env.AI_MODEL);
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new AIConfigError(
      'GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in Settings > Secrets (or .env) to enable live AI waste analysis and assistant chat.',
      'GEMINI_API_KEY'
    );
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function logAIUsage(userId: string | null, endpoint: string, model: string, status: string, latencyMs: number): void {
  try {
    db.prepare(
      `INSERT INTO ai_usage_log (id, user_id, endpoint, model, status, latency_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(`ai_${crypto.randomUUID()}`, userId, endpoint, model, status, Math.round(latencyMs), new Date().toISOString());
  } catch {
    // Non-fatal logging
  }
}

export const ScanItemZodSchema = z.object({
  name: z.string().min(1),
  category: z.enum(WASTE_CATEGORIES),
  material_detail: z.string().default(''),
  confidence: z.number().min(0).max(1),
  evidence: z.array(z.string()).default([]),
  alternatives: z.array(z.string()).default([]),
  description: z.string().default(''),
  condition_flags: z.array(z.string()).default([]),
  recyclable: z.enum(['yes', 'no', 'conditional']),
  reusable: z.boolean(),
  compostable: z.boolean(),
  environmental_impact: z.string().default(''),
  disposal_steps: z.array(z.string()).default([]),
  preparation_steps: z.array(z.string()).default([]),
  bin_colour_or_stream: z.string().default(''),
  needs_special_handling: z.boolean(),
  take_to_facility_type: z.string().default(''),
  never_mix_with: z.array(z.string()).default([]),
  safety_precautions: z.array(z.string()).default([]),
  recycling_opportunities: z.array(z.string()).default([]),
  reuse_ideas: z.array(z.string()).default([]),
  household_bin_allowed: z.boolean(),
  harms_environment: z.boolean().default(true),
  how_to_protect: z.string().default(''),
  interesting_fact: z.string().default(''),
});

export const ScanResponseZodSchema = z.object({
  image_quality: z.enum(['good', 'fair', 'poor']),
  contains_waste: z.boolean(),
  items: z.array(ScanItemZodSchema),
  overall_notes: z.string().default(''),
  needs_retake: z.boolean(),
  retake_reason: z.string().default(''),
});

export type ValidatedScanResponse = z.infer<typeof ScanResponseZodSchema>;

const SCAN_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    image_quality: { type: Type.STRING, enum: ['good', 'fair', 'poor'] },
    contains_waste: { type: Type.BOOLEAN },
    overall_notes: { type: Type.STRING },
    needs_retake: { type: Type.BOOLEAN },
    retake_reason: { type: Type.STRING },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          category: { type: Type.STRING, enum: [...WASTE_CATEGORIES] },
          material_detail: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
          evidence: { type: Type.ARRAY, items: { type: Type.STRING } },
          alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
          description: { type: Type.STRING },
          condition_flags: { type: Type.ARRAY, items: { type: Type.STRING } },
          recyclable: { type: Type.STRING, enum: ['yes', 'no', 'conditional'] },
          reusable: { type: Type.BOOLEAN },
          compostable: { type: Type.BOOLEAN },
          environmental_impact: { type: Type.STRING },
          disposal_steps: { type: Type.ARRAY, items: { type: Type.STRING } },
          preparation_steps: { type: Type.ARRAY, items: { type: Type.STRING } },
          bin_colour_or_stream: { type: Type.STRING },
          needs_special_handling: { type: Type.BOOLEAN },
          take_to_facility_type: { type: Type.STRING },
          never_mix_with: { type: Type.ARRAY, items: { type: Type.STRING } },
          safety_precautions: { type: Type.ARRAY, items: { type: Type.STRING } },
          recycling_opportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
          reuse_ideas: { type: Type.ARRAY, items: { type: Type.STRING } },
          household_bin_allowed: { type: Type.BOOLEAN },
          harms_environment: { type: Type.BOOLEAN },
          how_to_protect: { type: Type.STRING },
          interesting_fact: { type: Type.STRING },
        },
        required: [
          'name',
          'category',
          'material_detail',
          'confidence',
          'evidence',
          'alternatives',
          'description',
          'condition_flags',
          'recyclable',
          'reusable',
          'compostable',
          'environmental_impact',
          'disposal_steps',
          'preparation_steps',
          'bin_colour_or_stream',
          'needs_special_handling',
          'take_to_facility_type',
          'never_mix_with',
          'safety_precautions',
          'recycling_opportunities',
          'reuse_ideas',
          'household_bin_allowed',
          'harms_environment',
          'how_to_protect',
          'interesting_fact',
        ],
      },
    },
  },
  required: ['image_quality', 'contains_waste', 'items', 'overall_notes', 'needs_retake', 'retake_reason'],
};

function buildScanSystemInstruction(country: string, language: 'en' | 'sw', fewShotHints: string): string {
  const langRule =
    language === 'sw'
      ? 'Write all human-readable descriptions, steps, notes, and impact fields in clear, everyday Swahili (keep enum keys in exact English schema values).'
      : 'Write all human-readable descriptions, steps, notes, and impact fields in simple, everyday English that anyone can quickly understand.';

  return `You are ECO AI's waste-sorting assistant. Primary market context: ${country} (including wet/dry waste separation, plastics, electronics, batteries, organic scraps, glass, paper, and metal).

Follow these mandatory accuracy and simplicity rules:
1. Identify each distinct visible waste item clearly (type of waste in "name", "category", and "material_detail"). If the image is a mixed pile, list key visible items and a simple summary.
2. Separate observation from assumption: list visible clues in "evidence" and set an honest confidence (0.0 to 1.0). If below 0.50 or blurry/occluded, set needs_retake = true with a helpful retake_reason.
3. Explain about the waste clearly:
   - "overall_notes": give a friendly 1-2 sentence overview summarizing what was found in the photo.
   - "description": write a clear 2-3 sentence plain-language explanation about the identified waste—explain what it is, what material it is made from, any visible condition (clean, soiled, damaged, mixed), and why it belongs in its recycling/compost/hazardous stream.
4. Keep disposal and impact guidance simple and practical:
   - "bin_colour_or_stream" and "take_to_facility_type": explain clearly where to dispose of it.
   - "disposal_steps": give 2 to 4 short, easy-to-follow steps.
   - "harms_environment": set true if improper disposal or littering harms soil, water, air, or wildlife; set false only if harmless or biodegradable when handled normally.
   - "environmental_impact": explain in 1-2 plain sentences whether and how it harms the environment.
   - "how_to_protect": explain in 1-2 plain sentences what the user should do to protect the environment (e.g., rinse and recycle, compost, keep out of drains/fire, take batteries to e-waste collection).
   - "interesting_fact": give ONE accurate, engaging, memorable fact about this material or item.
5. Danger first: ANY potential battery, aerosol, chemical container, syringe/sharp, asbestos sheet, or medical/e-waste item MUST be classified in its hazardous/battery/medical/e_waste category with needs_special_handling = true, household_bin_allowed = false, and harms_environment = true. For ordinary household plastics, paper/cardboard, glass, metal cans, textiles, or organic kitchen waste that are safe for normal household recycling or collection bins, set needs_special_handling = false and household_bin_allowed = true.
6. If the image does NOT show waste (e.g. blank wall, selfie, clean scenery), set contains_waste = false, items = [], and explain politely in overall_notes.
7. Never invent specific company names, street addresses, or phone numbers.
8. ${langRule}
${fewShotHints ? `\nRecent verified user corrections to guide accuracy:\n${fewShotHints}` : ''}`;
}

export async function analyzeWasteImages(params: {
  userId: string;
  images: Array<{ buffer: Buffer; mimeType: string }>;
  country: string;
  language: 'en' | 'sw';
}): Promise<ValidatedScanResponse & { items: Array<ReturnType<typeof applySafetyPostProcessing>> }> {
  const ai = getGenAIClient();
  const model = getAIModel();
  const started = Date.now();

  // Pull top recent corrections from scan_feedback for continual accuracy hints
  const recentFeedback = db
    .prepare(
      `SELECT original_category, corrected_category, corrected_name
       FROM scan_feedback ORDER BY created_at DESC LIMIT 6`
    )
    .all() as Array<{ original_category: string; corrected_category: string; corrected_name: string }>;
  const fewShotHints = recentFeedback
    .map((f) => `- Item "${f.corrected_name}" was previously misclassified as "${f.original_category}" -> correct category is "${f.corrected_category}".`)
    .join('\n');

  const imageParts = params.images.map((img) => ({
    inlineData: {
      mimeType: img.mimeType === 'image/heic' ? 'image/jpeg' : img.mimeType,
      data: img.buffer.toString('base64'),
    },
  }));

  const systemInstruction = buildScanSystemInstruction(params.country, params.language, fewShotHints);

  try {
    const runGenerate = () =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            ...imageParts,
            {
              text: `Analyze the uploaded image(s) for waste sorting, safety, preparation, and disposal guidance in ${params.country}. Return strictly valid JSON matching the schema.`,
            },
          ],
        },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: SCAN_RESPONSE_SCHEMA,
        },
      });

    let response;
    try {
      response = await runGenerate();
    } catch (transientErr) {
      const msg = transientErr instanceof Error ? transientErr.message : String(transientErr);
      if (/\b(500|502|503|504|unavailable|timeout|ECONNRESET|fetch failed)\b/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 700));
        response = await runGenerate();
      } else {
        throw transientErr;
      }
    }

    const rawText = (response.text ?? '').trim();
    let parsedJson: unknown;
    let validated: ValidatedScanResponse | null = null;

    try {
      parsedJson = JSON.parse(rawText);
      validated = ScanResponseZodSchema.parse(parsedJson);
    } catch (firstErr) {
      // Retry once with explicit repair instruction
      const repairResp = await ai.models.generateContent({
        model,
        contents: `The previous JSON output failed schema validation with error: ${
          firstErr instanceof Error ? firstErr.message : String(firstErr)
        }.\nRepair this JSON so it strictly matches the required schema and return ONLY valid JSON:\n${rawText}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: SCAN_RESPONSE_SCHEMA,
        },
      });
      const repairedText = (repairResp.text ?? '').trim();
      validated = ScanResponseZodSchema.parse(JSON.parse(repairedText));
    }

    const safeItems = validated.items.map((item) => applySafetyPostProcessing(item));
    logAIUsage(params.userId, 'scan', model, 'success', Date.now() - started);

    return {
      ...validated,
      items: safeItems,
    };
  } catch (err) {
    logAIUsage(params.userId, 'scan', model, 'error', Date.now() - started);
    throw err;
  }
}

const ReuseIdeaResponseSchema = z.object({
  ideas: z.array(
    z.object({
      title: z.string(),
      difficulty: z.enum(['easy', 'medium', 'hard']),
      materials: z.array(z.string()),
      tools: z.array(z.string()),
      estimated_time: z.string(),
      steps: z.array(z.string()),
      safety_notes: z.array(z.string()),
    })
  ),
});

export async function generateReuseIdeasForItem(params: {
  userId: string;
  itemName: string;
  category: string;
  materialDetail: string;
  country: string;
  language: 'en' | 'sw';
  imageBuffer?: Buffer;
  imageMime?: string;
}) {
  if (['hazardous', 'medical', 'battery'].includes(params.category)) {
    return {
      ideas: [],
      blockedReason:
        'Reuse and DIY upcycling are disabled for hazardous, medical, and battery items for safety. Follow certified drop-off disposal instead.',
    };
  }

  const ai = getGenAIClient();
  const model = getAIModel();
  const started = Date.now();

  const parts: Array<Record<string, unknown>> = [];
  if (params.imageBuffer && params.imageMime) {
    parts.push({
      inlineData: {
        mimeType: params.imageMime === 'image/heic' ? 'image/jpeg' : params.imageMime,
        data: params.imageBuffer.toString('base64'),
      },
    });
  }
  parts.push({
    text: `Generate 3 practical, safe, realistic reuse or upcycling ideas for "${params.itemName}" (category: ${params.category}, material: ${params.materialDetail}) suitable for households or community makers in ${params.country}. ${
      params.language === 'sw' ? 'Write output text in Swahili.' : 'Write output text in English.'
    }`,
  });

  try {
    const resp = await ai.models.generateContent({
      model,
      contents: { parts: parts as never },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            ideas: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  difficulty: { type: Type.STRING, enum: ['easy', 'medium', 'hard'] },
                  materials: { type: Type.ARRAY, items: { type: Type.STRING } },
                  tools: { type: Type.ARRAY, items: { type: Type.STRING } },
                  estimated_time: { type: Type.STRING },
                  steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                  safety_notes: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['title', 'difficulty', 'materials', 'tools', 'estimated_time', 'steps', 'safety_notes'],
              },
            },
          },
          required: ['ideas'],
        },
      },
    });

    const parsed = ReuseIdeaResponseSchema.parse(JSON.parse((resp.text ?? '{"ideas":[]}').trim()));
    logAIUsage(params.userId, 'reuse_ideas', model, 'success', Date.now() - started);
    return { ideas: parsed.ideas, blockedReason: null };
  } catch (err) {
    logAIUsage(params.userId, 'reuse_ideas', model, 'error', Date.now() - started);
    throw err;
  }
}

export async function moderateReportPhoto(
  userId: string,
  imageBuffer: Buffer,
  mimeType: string,
  description: string
): Promise<{ flag: 'clean' | 'needs_review' | 'inappropriate'; note: string }> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return { flag: 'needs_review', note: 'AI moderation unavailable (GEMINI_API_KEY unset); queued for human moderator review.' };
  }

  const ai = getGenAIClient();
  const model = getAIModel();
  const started = Date.now();
  try {
    const resp = await ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType === 'image/heic' ? 'image/jpeg' : mimeType,
              data: imageBuffer.toString('base64'),
            },
          },
          {
            text: `Inspect this pollution report photo and description ("${description.slice(0, 300)}"). Does it depict an environmental/waste/pollution scene or is it spam/inappropriate/unrelated? Respond in JSON.`,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            flag: { type: Type.STRING, enum: ['clean', 'needs_review', 'inappropriate'] },
            note: { type: Type.STRING },
          },
          required: ['flag', 'note'],
        },
      },
    });
    const result = z
      .object({
        flag: z.enum(['clean', 'needs_review', 'inappropriate']),
        note: z.string(),
      })
      .parse(JSON.parse((resp.text ?? '{}').trim()));
    logAIUsage(userId, 'moderate_report', model, 'success', Date.now() - started);
    return result;
  } catch {
    logAIUsage(userId, 'moderate_report', model, 'error', Date.now() - started);
    return { flag: 'needs_review', note: 'Automatic photo check could not complete; flagged for moderator verification.' };
  }
}

export async function streamAssistantChat(params: {
  userId: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  message: string;
  image?: { buffer: Buffer; mimeType: string };
  scanContextSummary?: string;
  country: string;
  language: 'en' | 'sw';
  onChunk: (text: string) => void;
}): Promise<string> {
  const ai = getGenAIClient();
  const model = getAIModel();
  const started = Date.now();

  const systemInstruction = `You are ECO AI Assistant, a practical environmental, waste management, recycling, composting, and circular economy guide focused on ${params.country}.
Rules:
1. Give clear, step-by-step, plain-language answers. Prioritize safety when discussing batteries, electronics, chemicals, smoke, or medical waste.
2. Stay strictly on environmental, waste sorting, recycling, composting, pollution reporting, and sustainability topics. If the user asks about unrelated subjects (coding homework, politics, entertainment, medical diagnosis), politely redirect them back to waste and environmental topics.
3. Never invent specific local addresses, phone numbers, or organizations. If asked where to take waste, recommend checking official county waste collection points or NEMA-licensed recyclers.
4. ${params.language === 'sw' ? 'Reply in clear Swahili unless the user explicitly writes in English and asks for English.' : 'Reply in clear English (or Swahili if the user writes in Swahili).'}
${params.scanContextSummary ? `\nCurrent attached waste scan context:\n${params.scanContextSummary}` : ''}`;

  const conversationContents = [
    ...params.history.slice(-10).map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content }],
    })),
    {
      role: 'user',
      parts: [
        ...(params.image
          ? [
              {
                inlineData: {
                  mimeType: params.image.mimeType === 'image/heic' ? 'image/jpeg' : params.image.mimeType,
                  data: params.image.buffer.toString('base64'),
                },
              },
            ]
          : []),
        { text: params.message },
      ],
    },
  ];

  try {
    const stream = await ai.models.generateContentStream({
      model,
      contents: conversationContents as never,
      config: { systemInstruction },
    });

    let fullText = '';
    for await (const chunk of stream) {
      const piece = chunk.text ?? '';
      if (piece) {
        fullText += piece;
        params.onChunk(piece);
      }
    }
    logAIUsage(params.userId, 'chat_stream', model, 'success', Date.now() - started);
    return fullText;
  } catch (err) {
    logAIUsage(params.userId, 'chat_stream', model, 'error', Date.now() - started);
    throw err;
  }
}
