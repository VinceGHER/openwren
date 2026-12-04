// The mail app speaks the OpenAI chat format; Bedrock's Converse API has its
// own. These two functions translate a request one way and the answer back.
// Only the texts are taken from the request: the model, the answer's length
// and everything else are set by the Worker, never by the caller.

export interface ConverseRequest {
  system?: { text: string }[];
  messages: { role: "user" | "assistant"; content: { text: string }[] }[];
  inferenceConfig: { maxTokens: number };
}

/** The Converse request for an OpenAI chat body, or null when the body is not one this service accepts. */
export function toConverse(body: unknown, maxTokens: number): ConverseRequest | null {
  const messages = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 20) return null;
  const system: { text: string }[] = [];
  const turns: ConverseRequest["messages"] = [];
  for (const message of messages) {
    const { role, content } = (message ?? {}) as { role?: unknown; content?: unknown };
    if (typeof content !== "string" || content.trim() === "") return null;
    if (role === "system") system.push({ text: content });
    else if (role === "user" || role === "assistant") {
      const last = turns[turns.length - 1];
      // Converse wants the roles to alternate; two texts in a row from one side become one turn.
      if (last?.role === role) last.content.push({ text: content });
      else turns.push({ role, content: [{ text: content }] });
    } else return null;
  }
  if (turns.length === 0 || turns[0].role !== "user" || turns[turns.length - 1].role !== "user") return null;
  return { ...(system.length ? { system } : {}), messages: turns, inferenceConfig: { maxTokens } };
}

export interface Answer {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** True when the model stopped because the answer reached its longest length. */
  cut: boolean;
}

/** The text and token counts of a Converse answer, or null when it holds neither. */
export function fromConverse(body: unknown): Answer | null {
  const answer = body as { output?: { message?: { content?: { text?: unknown }[] } }; usage?: { inputTokens?: unknown; outputTokens?: unknown }; stopReason?: unknown } | null;
  const parts = answer?.output?.message?.content;
  if (!Array.isArray(parts)) return null;
  const text = parts.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
  if (text === "") return null;
  return { text, inputTokens: count(answer?.usage?.inputTokens), outputTokens: count(answer?.usage?.outputTokens), cut: answer?.stopReason === "max_tokens" };
}

/** The answer in the OpenAI chat format. */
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
