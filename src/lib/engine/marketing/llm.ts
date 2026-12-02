// Chamadas ao Claude para os agentes de marketing, com saída estruturada (Zod).
// Mesmo modelo para estratégia e conteúdo; o esforço de raciocínio varia por tarefa.

import type { z } from "zod/v4";
import { CLAUDE_MODEL, claudeStructured, claudeText, type Effort } from "../ai/claude";

export const STRATEGY_MODEL = CLAUDE_MODEL;
export const CONTENT_MODEL = CLAUDE_MODEL;

interface StructuredRequest<T extends z.ZodType> {
    model?: string;
    effort: Effort;
    system: string;
    prompt: string;
    schema: T;
    name: string;
    maxOutputTokens?: number;
}

// Texto livre (posts, e-mails, calendários) — usado pelo gerador de conteúdo legado
export async function generateText(req: { model?: string; effort?: Effort; system: string; prompt: string }): Promise<string> {
    return claudeText({
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
        effort: req.effort ?? "low",
        maxTokens: 16000,
        label: "Marketing",
    });
}

export async function generateStructured<T extends z.ZodType>(req: StructuredRequest<T>): Promise<z.infer<T>> {
    return claudeStructured({
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
        effort: req.effort,
        // Inclui o raciocínio do modelo: margem folgada para artigos longos
        maxTokens: req.maxOutputTokens ?? 32000,
        schema: req.schema,
        label: `Marketing/${req.name}`,
    });
}
