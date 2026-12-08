// Automação do Instagram: quem comenta a palavra-chave recebe o link no direct, se seguir o perfil.
// Fluxo: comentário → resposta privada com o botão "Já sigo" → clique → confere se segue → envia o link.
// A API só libera "segue ou não" depois que a pessoa interage no direct; por isso o botão.

import { LINK_PADRAO, LINKS_POR_POST, PALAVRA_CHAVE, type LinkInstagram } from "@/constants/instagram-links";
import { rateLimit } from "@/lib/rate-limit";

const API_VERSION = "v23.0";
const PAYLOAD_SIGO = "JA_SIGO";
const BOTAO_SIGO = "Já sigo ✅";
const MAX_PENDENTES = 5000;

// Pessoa (id no Instagram) → post que ela comentou, para saber qual link mandar depois do "Já sigo"
const pendentes = new Map<string, string>();
const comentariosVistos = new Set<string>();
const codigoPorMidia = new Map<string, string>();

function host(): string {
    return process.env.INSTAGRAM_GRAPH_HOST || "graph.facebook.com";
}

function token(): string | undefined {
    return process.env.INSTAGRAM_ACCESS_TOKEN;
}

function contaId(): string | undefined {
    return process.env.INSTAGRAM_ACCOUNT_ID;
}

async function graph(path: string, init?: { method?: string; body?: unknown }): Promise<Record<string, unknown> | null> {
    const access = token();
    if (!access) {
        console.error("[instagram] INSTAGRAM_ACCESS_TOKEN não configurado");
        return null;
    }
    const url = `https://${host()}/${API_VERSION}/${path}`;
    const res = await fetch(url, {
        method: init?.method ?? "GET",
        headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
        body: init?.body ? JSON.stringify(init.body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
        console.error(`[instagram] ${init?.method ?? "GET"} ${path} falhou (${res.status})`, JSON.stringify(data).slice(0, 500));
        return null;
    }
    return data;
}

function enviarMensagem(recipient: Record<string, string>, message: Record<string, unknown>) {
    return graph(`${contaId()}/messages`, { method: "POST", body: { recipient, message } });
}

async function codigoDoPost(midiaId: string): Promise<string | null> {
    const cache = codigoPorMidia.get(midiaId);
    if (cache) return cache;
    const data = await graph(`${midiaId}?fields=permalink`);
    const permalink = typeof data?.permalink === "string" ? data.permalink : "";
    const codigo = permalink.match(/\/(?:reel|p|tv)\/([^/?#]+)/)?.[1] ?? null;
    if (codigo) codigoPorMidia.set(midiaId, codigo);
    return codigo;
}

async function linkDoPost(midiaId: string | undefined): Promise<LinkInstagram> {
    if (!midiaId) return LINK_PADRAO;
    const codigo = await codigoDoPost(midiaId);
    return (codigo && LINKS_POR_POST[codigo]) || LINK_PADRAO;
}

async function segueOPerfil(pessoaId: string): Promise<boolean | null> {
    const data = await graph(`${pessoaId}?fields=is_user_follow_business`);
    if (!data || typeof data.is_user_follow_business !== "boolean") return null;
    return data.is_user_follow_business;
}

function lembrar(pessoaId: string, midiaId: string) {
    if (pendentes.size >= MAX_PENDENTES) {
        const maisAntigo = pendentes.keys().next().value;
        if (maisAntigo) pendentes.delete(maisAntigo);
    }
    pendentes.delete(pessoaId);
    pendentes.set(pessoaId, midiaId);
}

interface Comentario {
    id?: string;
    text?: string;
    from?: { id?: string; username?: string };
    media?: { id?: string };
}

export async function tratarComentario(c: Comentario): Promise<void> {
    const pessoaId = c.from?.id;
    const comentarioId = c.id;
    const midiaId = c.media?.id;
    if (!pessoaId || !comentarioId || !midiaId) return;
    if (pessoaId === contaId()) return; // comentário do próprio perfil
    if (!PALAVRA_CHAVE.test(c.text ?? "")) return;
    if (comentariosVistos.has(comentarioId)) return;
    comentariosVistos.add(comentarioId);
    if (comentariosVistos.size > MAX_PENDENTES) comentariosVistos.clear();
    if (!rateLimit(`instagram:${pessoaId}`, 5, 60 * 60 * 1000)) return;

    lembrar(pessoaId, midiaId);

    // Resposta privada: só pode ser enviada uma vez por comentário, em até 7 dias
    await enviarMensagem(
        { comment_id: comentarioId },
        {
            text: `Oi${c.from?.username ? `, @${c.from.username}` : ""}! 👋 O link é exclusivo para quem segue o @adoneintelligence. Já segue? Toque no botão abaixo que eu te mando agora.`,
            quick_replies: [{ content_type: "text", title: BOTAO_SIGO, payload: PAYLOAD_SIGO }],
        },
    );

    // Resposta pública no comentário: mostra para os outros que funciona
    await graph(`${comentarioId}/replies`, { method: "POST", body: { message: "Te chamei no direct! 📩" } });
}

interface EventoMensagem {
    sender?: { id?: string };
    message?: { is_echo?: boolean; text?: string; quick_reply?: { payload?: string } };
    postback?: { payload?: string };
}

export async function tratarMensagem(e: EventoMensagem): Promise<void> {
    const pessoaId = e.sender?.id;
    if (!pessoaId || pessoaId === contaId() || e.message?.is_echo) return;

    const payload = e.message?.quick_reply?.payload ?? e.postback?.payload;
    const texto = e.message?.text ?? "";
    const pediuLink = payload === PAYLOAD_SIGO || /\b(j[aá] sigo|sigo|segui|seguindo)\b/i.test(texto);
    if (!pediuLink || !pendentes.has(pessoaId)) return;
    if (!rateLimit(`instagram-dm:${pessoaId}`, 10, 60 * 60 * 1000)) return;

    const segue = await segueOPerfil(pessoaId);
    if (segue === false) {
        await enviarMensagem(
            { id: pessoaId },
            {
                text: "Ainda não te encontrei entre os seguidores 🤔 Siga o @adoneintelligence e toque no botão de novo.",
                quick_replies: [{ content_type: "text", title: BOTAO_SIGO, payload: PAYLOAD_SIGO }],
            },
        );
        return;
    }

    // segue === null: a API não respondeu; na dúvida, entrega (melhor do que deixar a pessoa sem resposta)
    const link = await linkDoPost(pendentes.get(pessoaId));
    pendentes.delete(pessoaId);
    await enviarMensagem({ id: pessoaId }, { text: `Obrigado por seguir! 🙌 Aqui está: ${link.titulo}\n${link.url}` });
}
