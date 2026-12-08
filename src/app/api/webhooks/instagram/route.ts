import { createHmac } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { safeEqual } from "@/lib/rate-limit";
import { tratarComentario, tratarMensagem } from "@/lib/engine/instagram";

// Webhook do app "Adone Direct" na Meta.
// URL de callback: https://adoneintelligence.com.br/api/webhooks/instagram
// Token de verificação: o valor de INSTAGRAM_VERIFY_TOKEN.

// Verificação feita pela Meta ao cadastrar o webhook
export async function GET(req: NextRequest) {
    const p = req.nextUrl.searchParams;
    if (p.get("hub.mode") === "subscribe" && safeEqual(p.get("hub.verify_token"), process.env.INSTAGRAM_VERIFY_TOKEN)) {
        return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
    }
    return NextResponse.json({ error: "Não autorizado" }, { status: 403 });
}

function assinaturaValida(corpo: string, assinatura: string | null): boolean {
    const segredo = process.env.INSTAGRAM_APP_SECRET;
    if (!segredo || !assinatura) return false;
    const esperado = "sha256=" + createHmac("sha256", segredo).update(corpo).digest("hex");
    return safeEqual(assinatura, esperado);
}

export async function POST(req: NextRequest) {
    const corpo = await req.text();
    // Sem a assinatura da Meta, qualquer um poderia fazer o perfil mandar mensagens
    if (!assinaturaValida(corpo, req.headers.get("x-hub-signature-256"))) {
        return NextResponse.json({ error: "Assinatura inválida" }, { status: 401 });
    }

    try {
        const body = JSON.parse(corpo);
        const tarefas: Promise<void>[] = [];
        for (const entry of body.entry ?? []) {
            for (const change of entry.changes ?? []) {
                if (change.field === "comments" || change.field === "live_comments") tarefas.push(tratarComentario(change.value ?? {}));
            }
            for (const evento of entry.messaging ?? []) tarefas.push(tratarMensagem(evento));
        }
        const resultados = await Promise.allSettled(tarefas);
        for (const r of resultados) if (r.status === "rejected") console.error("[instagram] erro no webhook", r.reason);
    } catch (err) {
        console.error("[instagram] corpo inválido", err);
    }

    // Sempre 200: a Meta reenvia e acaba desativando webhooks que falham
    return NextResponse.json({ ok: true });
}
