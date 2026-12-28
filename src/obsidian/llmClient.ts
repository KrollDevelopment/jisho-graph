import { requestUrl } from "obsidian";
import type { LlmSettings } from "../core/types";

export interface LlmPreset {
  id: string;
  label: string;
  baseUrl: string;
}

export const LLM_PRESETS: LlmPreset[] = [
  { id: "omlx", label: "oMLX (localhost:8000)", baseUrl: "http://localhost:8000/v1" },
  { id: "ollama", label: "Ollama (localhost:11434)", baseUrl: "http://localhost:11434/v1" },
  { id: "lmstudio", label: "LM Studio (localhost:1234)", baseUrl: "http://localhost:1234/v1" },
];

function buildHeaders(settings: LlmSettings): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (settings.apiKey.trim()) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  }
  return headers;
}

/**
 * Query available models from an OpenAI-compatible server (oMLX, Ollama, LM Studio).
 */
export async function fetchAvailableModels(settings: LlmSettings): Promise<string[]> {
  const baseUrl = settings.baseUrl.replace(/\/+$/, "");
  const res = await requestUrl({
    url: `${baseUrl}/models`,
    method: "GET",
    headers: buildHeaders(settings),
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Model list request failed with HTTP ${res.status}`);
  }

  const json = res.json as { data?: Array<{ id?: string }> } | undefined;
  const ids = (json?.data ?? [])
    .map((item) => item.id?.trim() ?? "")
    .filter(Boolean);
  return Array.from(new Set(ids));
}

/**
 * Send a prompt to the configured OpenAI-compatible chat completion endpoint (defaults to oMLX on localhost:8000).
 */
export async function runChatCompletion(
  settings: LlmSettings,
  userPrompt: string,
  systemPrompt?: string,
): Promise<string> {
  const baseUrl = settings.baseUrl.replace(/\/+$/, "");
  let model = settings.model.trim();

  if (!model) {
    const models = await fetchAvailableModels(settings);
    if (models.length === 0) {
      throw new Error(
        `No model configured and ${baseUrl}/models returned an empty list. Set a model name in Jisho Graph settings.`,
      );
    }
    model = models[0]!;
  }

  const messages: Array<{ role: "system" | "user"; content: string }> = [];
  if (systemPrompt?.trim()) {
    messages.push({ role: "system", content: systemPrompt.trim() });
  }
  messages.push({ role: "user", content: userPrompt });

  const res = await requestUrl({
    url: `${baseUrl}/chat/completions`,
    method: "POST",
    headers: buildHeaders(settings),
    body: JSON.stringify({
      model,
      messages,
      temperature: settings.temperature,
      stream: false,
    }),
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`LLM request failed (HTTP ${res.status}): ${res.text}`);
  }

  const data = res.json as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("LLM response did not contain choices[0].message.content");
  }
  return content.trim();
}
