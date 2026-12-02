import Anthropic from "@anthropic-ai/sdk";
import { buildExtractionJsonSchema, buildExtractionPrompt, type CloudResponse, type EscalationRequest } from "@fastmapper/core";
import { VisionRefusalError, type ScanImage, type VisionProvider, type VisionResult } from "./provider";

/** Models that accept the server-side `fallbacks` parameter. */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]);

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ClaudeVisionOptions {
  /** Default claude-opus-5-5. claude-haiku-5-5 is far cheaper per scan — pick on the eval set. */
  model?: string;
  effort?: Effort;
  client?: Anthropic;
}

/**
 * Claude vision with structured outputs: the JSON schema is generated from the
 * form (field names, nullable values, select-one choice enums), so the reply
 * is always parseable and constrained to valid choice names.
 */
export class ClaudeVisionProvider implements VisionProvider {
  readonly name = "claude";
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly effort: Effort;

  constructor(opts: ClaudeVisionOptions = {}) {
    this.client = opts.client ?? new Anthropic();
    this.model = opts.model ?? process.env.FASTMAPPER_SCAN_MODEL ?? "claude-opus-5-5";
    this.effort = opts.effort ?? (process.env.FASTMAPPER_SCAN_EFFORT as Effort | undefined) ?? "medium";
  }

  async extract(req: EscalationRequest, image: ScanImage): Promise<VisionResult> {
    const useFallbacks = FALLBACK_MODELS.has(this.model);
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      ...(useFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      output_config: {
        effort: this.effort,
        format: { type: "json_schema", schema: buildExtractionJsonSchema(req) },
      },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.data } },
            { type: "text", text: buildExtractionPrompt(req) },
          ],
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      throw new VisionRefusalError(`vision model declined: ${response.stop_details?.category ?? "unspecified"}`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new Error("vision model output truncated (max_tokens)");
    }
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return { result: JSON.parse(text) as CloudResponse, model: response.model };
  }
}
