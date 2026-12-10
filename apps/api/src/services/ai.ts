import { GoogleGenAI } from '@google/genai';
import type { ChunkCitationDTO } from '@virallens/shared';
import { env } from '../config/env.js';

let clientInstance: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  if (!env.GEMINI_API_KEY) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add a free Gemini API key from https://aistudio.google.com/apikey to your environment.'
    );
  }
  if (!clientInstance) {
    clientInstance = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  }
  return clientInstance;
}

export const EMBEDDING_DIMENSIONS = 768;

/**
 * Computes 768-dimensional vector embeddings in batches via Gemini.
 */
export async function embedTexts(
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getAiClient();
  const batchSize = 50;
  const allEmbeddings: number[][] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const response = await ai.models.embedContent({
      model: env.GEMINI_EMBEDDING_MODEL,
      contents: batch,
      config: {
        outputDimensionality: EMBEDDING_DIMENSIONS,
        taskType,
      },
    });

    const vectors = (response.embeddings ?? []).map((e) => e.values ?? []);
    if (vectors.length !== batch.length) {
      throw new Error(
        `Gemini embedContent returned ${vectors.length} embeddings for batch of ${batch.length}`
      );
    }
    allEmbeddings.push(...vectors);
  }

  return allEmbeddings;
}

export interface DocumentBrief {
  summary: string;
  keyTopics: string[];
  suggestedQuestions: string[];
}

/**
 * Generates an overview summary, topic tags, and suggested starter questions
 * when a user uploads an unfamiliar document.
 */
export async function generateDocumentBrief(
  filename: string,
  plainPreview: string
): Promise<DocumentBrief> {
  const fallback: DocumentBrief = {
    summary: `Uploaded document "${filename}". Ready for cited Q&A.`,
    keyTopics: [],
    suggestedQuestions: [
      `What are the key takeaways in ${filename}?`,
      `Are there any dates, deadlines, or figures mentioned in ${filename}?`,
    ],
  };

  if (!env.GEMINI_API_KEY || !plainPreview.trim()) {
    return fallback;
  }

  try {
    const ai = getAiClient();
    const interaction = await ai.interactions.create({
      model: env.GEMINI_BRIEF_MODEL,
      store: false,
      system_instruction:
        'You summarize uploaded documents accurately so unfamiliar readers immediately understand what is inside. Return ONLY valid JSON with keys: "summary" (2-3 crisp sentences), "keyTopics" (array of 3-5 short topic strings), and "suggestedQuestions" (array of 3 concrete questions answerable from the excerpt). Do not wrap in markdown fences.',
      input: `Filename: ${filename}\n\nDocument excerpt:\n${plainPreview.slice(0, 9000)}`,
    });

    const raw = (interaction.output_text ?? '').trim();
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    const parsed = JSON.parse(cleaned) as Partial<DocumentBrief>;
    return {
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : fallback.summary,
      keyTopics: Array.isArray(parsed.keyTopics)
        ? parsed.keyTopics.filter((t): t is string => typeof t === 'string').slice(0, 6)
        : [],
      suggestedQuestions: Array.isArray(parsed.suggestedQuestions)
        ? parsed.suggestedQuestions
            .filter((q): q is string => typeof q === 'string')
            .slice(0, 4)
        : fallback.suggestedQuestions,
    };
  } catch (err) {
    console.warn('[DocumentBrief fallback]', err);
    return fallback;
  }
}

/**
 * Streams a strictly grounded answer citing retrieved chunks [1], [2], ...
 * Instructs the model to abstain with "ABSTAIN:" if evidence is missing.
 */
export async function streamGroundedAnswer(params: {
  question: string;
  citations: ChunkCitationDTO[];
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  onDelta: (text: string) => void;
}): Promise<void> {
  const ai = getAiClient();

  const contextBlock = params.citations
    .map((c) => {
      const meta = [
        `[${c.index}] Document: "${c.documentTitle}" (v${c.versionNumber})`,
        c.pageNumber ? `Page ${c.pageNumber}` : null,
        c.sectionTitle ? `Section: ${c.sectionTitle}` : null,
        c.contentType === 'table' ? 'Format: Markdown Table' : 'Format: Prose',
      ]
        .filter(Boolean)
        .join(' | ');
      return `--- SOURCE ${meta} ---\n${c.content}`;
    })
    .join('\n\n');

  const historyBlock =
    params.history.length > 0
      ? params.history
          .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
          .join('\n')
      : 'None';

  const systemInstruction = [
    'You are ViralLens DocChat, a high-precision document research assistant.',
    'STRICT GROUNDING RULES:',
    '1. Answer ONLY using facts explicitly stated in the provided SOURCE excerpts below. Never use outside knowledge, assumptions, or unstated extrapolation.',
    '2. Cite every factual claim inline using the exact bracketed source number(s), e.g., [1] or [1][3].',
    '3. When a source contains a Markdown table, read the rows and columns carefully and preserve exact numbers, dates, units, and conditions.',
    '4. If the provided sources do NOT contain enough information to answer the user question reliably, DO NOT GUESS. Start your entire response with the exact prefix "ABSTAIN: " followed by a brief, honest explanation of what is missing from the active documents.',
    '5. Keep answers clear, direct, and structured for real-world decision making.',
  ].join('\n');

  const userPrompt = [
    `CONVERSATION HISTORY:\n${historyBlock}`,
    `RETRIEVED SOURCES:\n${contextBlock}`,
    `USER QUESTION:\n${params.question}`,
  ].join('\n\n');

  const stream = await ai.interactions.create({
    model: env.GEMINI_MODEL,
    store: false,
    stream: true,
    system_instruction: systemInstruction,
    input: userPrompt,
  });

  for await (const event of stream) {
    if (event.event_type === 'step.delta' && event.delta?.type === 'text') {
      const text = event.delta.text ?? '';
      if (text) {
        params.onDelta(text);
      }
    }
  }
}
