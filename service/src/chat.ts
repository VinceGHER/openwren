// The mail app speaks the OpenAI chat format, and so does the model service.
// The request is still taken apart and built again here: only the texts are
// kept, so the model, the answer's length and where it may run are set by
// this Worker, never by the caller.

export interface Chat {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  maxTokens: number;
}

/** The texts of an OpenAI chat body, or null when the body is not one this service accepts. */
export function readChat(body: unknown, maxTokens: number): Chat | null {
  const given = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(given) || given.length === 0 || given.length > 20) return null;
  const messages: Chat["messages"] = [];
  for (const message of given) {
    const { role, content } = (message ?? {}) as { role?: unknown; content?: unknown };
    if (typeof content !== "string" || content.trim() === "") return null;
    if (role !== "system" && role !== "user" && role !== "assistant") return null;
    messages.push({ role, content });
  }
  const turns = messages.filter((message) => message.role !== "system");
  // A question to answer: it starts and ends with the user.
  if (turns.length === 0 || turns[0].role !== "user" || turns[turns.length - 1].role !== "user") return null;
  return { messages, maxTokens };
}

/**
 * The most text one request may carry, in bytes of UTF-8: a little more than the largest
 * request the mail app builds (eight messages of a conversation, the mail being written and
 * the memory). In English that is about 18,000 tokens. A token is never shorter than one byte,
 * so whatever the language a request stays far under 100,000 tokens, above which the model is
 * billed at several times its price for the whole request.
 */
export const PROMPT_BYTES = 72_000;

/** The size of a request's texts, in bytes of UTF-8. */
export function promptBytes(chat: Chat): number {
  const encoder = new TextEncoder();
  return chat.messages.reduce((sum, message) => sum + encoder.encode(message.content).length, 0);
}

/**
 * What an answer counts for against an account's limits: its input tokens, plus each output
 * token as many times as an output token costs more than an input one. The limits then follow
 * what a request costs, whatever its share of input and output.
 */
export function weighed(answer: { inputTokens: number; outputTokens: number }, outputWeight: number): number {
  return answer.inputTokens + Math.ceil(answer.outputTokens * outputWeight);
}

export interface Answer {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** True when the model stopped because the answer reached its longest length. */
  cut: boolean;
}

/**
 * The text and token counts of the model's answer, or null when it holds no text.
 * Tokens the server did not count are estimated from the lengths, so usage is never counted as nothing.
 */
export function readAnswer(body: unknown, chat: Chat): Answer | null {
  const answer = body as { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[]; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } } | null;
  const text = answer?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || text === "") return null;
  const estimate = (chars: number) => Math.ceil(chars / 4);
  const count = (value: unknown, chars: number) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : estimate(chars));
  const sent = chat.messages.reduce((sum, message) => sum + message.content.length, 0);
  return { text, inputTokens: count(answer?.usage?.prompt_tokens, sent), outputTokens: count(answer?.usage?.completion_tokens, text.length), cut: answer?.choices?.[0]?.finish_reason === "length" };
}

/** The answer in the OpenAI chat format, with nothing of the model service's own answer but the text and the counts. */
export function toOpenAi(answer: Answer, model: string, created: number) {
  return {
    id: `chatcmpl-${crypto.randomUUID()}`,
    object: "chat.completion",
    created,
    model,
    choices: [{ index: 0, message: { role: "assistant", content: answer.text }, finish_reason: answer.cut ? "length" : "stop" }],
    usage: { prompt_tokens: answer.inputTokens, completion_tokens: answer.outputTokens, total_tokens: answer.inputTokens + answer.outputTokens },
  };
}
