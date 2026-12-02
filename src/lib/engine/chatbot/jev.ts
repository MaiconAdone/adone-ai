// Jev (Typesafe): segunda opinião rápida e barata sobre o lead qualificado pela Vick.
// Avalia a conversa com perguntas tipadas e devolve probabilidades; sem chave ou com erro, não atrapalha a Vick.

const BASE_URL = process.env.JEV_BASE_URL?.trim() || "https://api.typesafe.ai/v1";
const MODEL = process.env.JEV_MODEL?.trim() || "jev-preview";

const FIT_LEVELS = ["ruim", "fraco", "médio", "bom", "excelente"];

export interface JevLeadScore {
    score: number; // 0 a 100
    decisor: number; // probabilidade (0 a 1) de a pessoa decidir a compra
    urgencia: string; // alta | media | baixa
    resumo: string;
}

interface JevAnswers {
    answers?: {
        fit?: { score?: number };
        decisor?: { noul?: number };
        urgencia?: { choice?: string };
    };
}

export function jevConfigured(): boolean {
    return Boolean(process.env.TYPESAFE_API_KEY?.trim());
}

export async function scoreLeadWithJev(conversation: string): Promise<JevLeadScore | null> {
    const apiKey = process.env.TYPESAFE_API_KEY?.trim().replace(/^["']|["']$/g, "");
    if (!apiKey) return null;
    try {
        const res = await fetch(`${BASE_URL}/systemone`, {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            signal: AbortSignal.timeout(15_000),
            body: JSON.stringify({
                model: MODEL,
                state: conversation.slice(-6000),
                questions: {
                    fit: {
                        type: "score",
                        instructions: "Quão bom é este lead para um projeto B2B de dados e inteligência artificial da Adone (empresas médias, dor clara, dados disponíveis, orçamento)?",
                        criteria: FIT_LEVELS,
                    },
                    decisor: { type: "noul", instructions: "A pessoa que conversa tem poder de decisão ou influência direta na compra?" },
                    urgencia: {
                        type: "choice",
                        instructions: "Qual a urgência do lead para resolver o problema?",
                        criteria: { alta: "quer resolver em até 3 meses", media: "de 3 a 12 meses", baixa: "sem prazo ou só curiosidade" },
                    },
                },
            }),
        });
        if (!res.ok) {
            console.error(`[Jev] Respondeu ${res.status}`);
            return null;
        }
        const data = (await res.json()) as JevAnswers;
        const fit = data.answers?.fit?.score ?? 0;
        const score = Math.round((fit / (FIT_LEVELS.length - 1)) * 100);
        const decisor = data.answers?.decisor?.noul ?? 0;
        const urgencia = data.answers?.urgencia?.choice ?? "";
        return {
            score,
            decisor,
            urgencia,
            resumo: `${FIT_LEVELS[Math.round(fit)] ?? ""} · decisor ${Math.round(decisor * 100)}% · urgência ${urgencia || "?"}`,
        };
    } catch (err) {
        console.error("[Jev] Falha ao avaliar o lead:", err);
        return null;
    }
}
