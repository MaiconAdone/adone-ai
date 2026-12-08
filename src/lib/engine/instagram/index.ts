// Automação do Instagram: quem comenta a palavra-chave recebe o link no direct, se seguir o perfil.
// Fluxo: comentário → resposta privada com o botão "Já sigo" → clique → confere se segue → envia o link.
// A API só libera "segue ou não" depois que a pessoa interage no direct; por isso o botão.

import { LINK_PADRAO, LINKS_POR_POST, PALAVRA_CHAVE, type LinkInstagram } from "@/constants/instagram-links";
import { rateLimit } from "@/lib/rate-limit";
import { isGoogleConfigured } from "@/lib/engine/agenda/google";
import { sendOwnerEmail } from "@/lib/engine/agenda/notifications";
import { ensureSheet, readSheet } from "@/lib/engine/marketing/workspace";

// Aba da planilha da Adone com o link de cada vídeo. O código (ex.: ADN-001) vai na legenda do reel;
// também aceita o código da URL do reel (instagram.com/reel/<código>/).
export const LINKS_SHEET = "Instagram";
export const LINKS_HEADERS = ["Código", "Título", "Link", "Criado em"] as const;
const CODIGO_LEGENDA = /\bADN-?(\d{1,5})\b/gi;
const CACHE_PLANILHA_MS = 2 * 60 * 1000;

const API_VERSION = "v23.0";
const PAYLOAD_SIGO = "JA_SIGO";
const BOTAO_SIGO = "Já sigo ✅";
const MAX_PENDENTES = 5000;

// Pessoa (id no Instagram) → post que ela comentou, para saber qual link mandar depois do "Já sigo"
const pendentes = new Map<string, string>();
const comentariosVistos = new Set<string>();
const midias = new Map<string, { codigos: string[] }>();
const semLinkAvisado = new Set<string>();
let planilha: { em: number; links: Map<string, LinkInstagram> } | null = null;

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

export function normalizarCodigo(codigo: string): string {
    const adn = codigo.trim().match(/^ADN-?(\d{1,5})$/i);
    return adn ? `ADN-${adn[1].padStart(3, "0")}` : codigo.trim();
}

// Códigos do post: os "ADN-001" da legenda e o código da URL
async function codigosDoPost(midiaId: string): Promise<string[]> {
    const cache = midias.get(midiaId);
    if (cache) return cache.codigos;
    const data = await graph(`${midiaId}?fields=permalink,caption`);
    if (!data) return [];
    const legenda = typeof data.caption === "string" ? data.caption : "";
    const permalink = typeof data.permalink === "string" ? data.permalink : "";
    const codigos = [...legenda.matchAll(CODIGO_LEGENDA)].map(m => normalizarCodigo(m[0]));
    const daUrl = permalink.match(/\/(?:reel|p|tv)\/([^/?#]+)/)?.[1];
    if (daUrl) codigos.push(daUrl);
    midias.set(midiaId, { codigos });
    return codigos;
}

async function linksDaPlanilha(): Promise<Map<string, LinkInstagram>> {
    if (planilha && Date.now() - planilha.em < CACHE_PLANILHA_MS) return planilha.links;
    const links = new Map<string, LinkInstagram>();
    if (isGoogleConfigured()) {
        try {
            await ensureSheet(LINKS_SHEET, LINKS_HEADERS);
            for (const row of await readSheet(LINKS_SHEET)) {
                const codigo = row["Código"]?.trim();
                const url = row["Link"]?.trim();
                if (codigo && /^https?:\/\//i.test(url ?? "")) {
                    links.set(normalizarCodigo(codigo).toLowerCase(), { titulo: row["Título"]?.trim() || "Link", url: url! });
                }
            }
        } catch (err) {
            console.error("[instagram] erro ao ler a planilha de links", err);
            if (planilha) return planilha.links;
        }
    }
    planilha = { em: Date.now(), links };
    return links;
}

async function linkDoPost(midiaId: string | undefined): Promise<LinkInstagram> {
    if (!midiaId) return LINK_PADRAO;
    const codigos = await codigosDoPost(midiaId);
    const daPlanilha = await linksDaPlanilha();
    for (const codigo of codigos) {
        const link = daPlanilha.get(codigo.toLowerCase()) ?? LINKS_POR_POST[codigo];
        if (link) return link;
    }
    // Post sem link cadastrado: entrega o site e avisa o Maicon uma vez por post
    if (!semLinkAvisado.has(midiaId)) {
        semLinkAvisado.add(midiaId);
        sendOwnerEmail(
            "Instagram: reel sem link cadastrado",
            `Alguém pediu o link num post sem link na aba "${LINKS_SHEET}" da planilha.
Códigos encontrados: ${codigos.join(", ") || "nenhum"}
Foi enviado o link padrão (${LINK_PADRAO.url}).`,
        ).catch(err => console.error("[instagram] erro ao avisar por e-mail", err));
    }
    return LINK_PADRAO;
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
