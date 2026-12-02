// Cliente único do Claude (Anthropic) para todos os agentes do site: Vick, marketing e LinkedIn.
// Usa streaming (evita timeout em respostas longas), raciocínio adaptativo e fallback do servidor
// quando o modelo principal recusa um pedido.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod/v4";

export const CLAUDE_MODEL = process.env.CLAUDE_MODEL?.trim() || "claude-opus-5-5";

export type Effort = "low" | "medium" | "high";

export interface ClaudeMessage {
    role: "user" | "assistant";
    content: string;
}

export class AIConfigError extends Error {}

let client: Anthropic | null = null;

// Criado sob demanda para o build não exigir a chave
export function getClaude(): Anthropic {
    if (!client) {
        // Tolera espaços, quebras de linha e aspas coladas junto ao valor no painel de hospedagem
        const apiKey = process.env.ANTHROPIC_API_KEY?.trim().replace(/^["']|["']$/g, "");
        if (!apiKey) throw new AIConfigError("ANTHROPIC_API_KEY ausente");
        client = new Anthropic({ apiKey });
    }
    return client;
}

interface BaseRequest {
    system: string;
    messages: ClaudeMessage[];
    effort?: Effort;
    maxTokens?: number;
    webSearch?: boolean;
    label?: string; // prefixo do log de consumo
}

function baseParams(req: BaseRequest) {
    return {
        model: CLAUDE_MODEL,
        max_tokens: req.maxTokens ?? 16000,
        system: req.system,
        messages: req.messages,
        thinking: { type: "adaptive" as const },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default" as const,
        ...(req.webSearch ? { tools: [{ type: "web_search_20260209" as const, name: "web_search" as const, max_uses: 5 }] } : {}),
    };
}

function checkStop(message: { stop_reason: string | null; usage: { input_tokens: number; output_tokens: number } }, label?: string) {
    console.log(`[${label ?? "Claude"}] ${CLAUDE_MODEL}: ${message.usage.input_tokens} tokens de entrada, ${message.usage.output_tokens} de saída`);
    if (message.stop_reason === "refusal") throw new Error("O modelo recusou o pedido");
    if (message.stop_reason === "max_tokens") throw new Error("Resposta incompleta (limite de tokens)");
}

function textOf(content: Array<{ type: string }>): string {
    return content
        .filter((b): b is { type: "text"; text: string } => b.type === "text")
        .map(b => b.text)
        .join("")
        .trim();
}

export async function claudeText(req: BaseRequest): Promise<string> {
    const message = await getClaude().beta.messages
        .stream({ ...baseParams(req), output_config: { effort: req.effort ?? "low" } })
        .finalMessage();
    checkStop(message, req.label);
    return textOf(message.content);
}

export async function claudeStructured<T extends z.ZodType>(req: BaseRequest & { schema: T }): Promise<z.infer<T>> {
    const message = await getClaude().beta.messages
        .stream({
            ...baseParams(req),
            output_config: { effort: req.effort ?? "low", format: betaZodOutputFormat(req.schema) },
        })
        .finalMessage();
    checkStop(message, req.label);
    if (message.parsed_output == null) throw new Error("Resposta sem o formato estruturado esperado");
    return message.parsed_output as z.infer<T>;
}
