// Capas do blog e imagens dos posts do LinkedIn: geradas em código (next/og), com a identidade da Adone,
// sem IA de imagem. As capas ficam no Google Drive (pasta "Adone — Blog") e o site as entrega por
// /blog/imagem/[id], com cache longo.

import { readFile } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { drive, type drive_v3 } from "@googleapis/drive";
import { auth } from "@googleapis/calendar";

// Cores da logo: grafite, creme e verde-água
const GRAPHITE = "#0A141B";
const CREAM = "#F0EDE6";
const TEAL = "#00C4A0";

let driveClient: drive_v3.Drive | null = null;
let logoDataUrl: Promise<string> | null = null;

function driveApi(): drive_v3.Drive {
    if (!driveClient) {
        const client = new auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
        client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
        driveClient = drive({ version: "v3", auth: client as unknown as drive_v3.Options["auth"] });
    }
    return driveClient;
}

export function imagesConfigured(): boolean {
    return Boolean(process.env.GOOGLE_DRIVE_FOLDER_ID && process.env.GOOGLE_REFRESH_TOKEN);
}

const COVER_WIDTH = 1536;
const COVER_HEIGHT = 1024;

// Símbolo da Adone (versão escura), reduzido para não pesar na renderização
function logo(): Promise<string> {
    logoDataUrl ??= readFile(path.join(process.cwd(), "public", "icons", "logo-dark.png"))
        .then(file => sharp(file).resize(160, 160).png().toBuffer())
        .then(png => `data:image/png;base64,${png.toString("base64")}`);
    return logoDataUrl;
}

interface CardText {
    kicker?: string; // linha pequena acima do título (setor, categoria)
    headline: string;
    highlight?: string; // número em destaque (posts com dado de estudo)
}

async function renderCard({ kicker, headline, highlight }: CardText, width: number, height: number): Promise<Buffer> {
    const scale = width / 1536;
    const title = headline.length > 110 ? `${headline.slice(0, 107).trimEnd()}…` : headline;
    const titleSize = Math.round((title.length > 70 ? 72 : 88) * scale * (highlight ? 0.8 : 1));
    const pad = Math.round(96 * scale);
    const src = await logo();

    const image = new ImageResponse(
        (
            <div style={{ width, height, display: "flex", flexDirection: "column", justifyContent: "space-between", background: CREAM, padding: pad, position: "relative" }}>
                <div style={{ position: "absolute", right: -Math.round(180 * scale), top: -Math.round(180 * scale), width: Math.round(620 * scale), height: Math.round(620 * scale), borderRadius: 9999, border: `${Math.round(48 * scale)}px solid ${TEAL}`, opacity: 0.18, display: "flex" }} />
                <div style={{ display: "flex", flexDirection: "column" }}>
                    <div style={{ display: "flex", width: Math.round(120 * scale), height: Math.round(12 * scale), background: TEAL, borderRadius: 6, marginBottom: Math.round(36 * scale) }} />
                    {kicker ? (
                        <div style={{ display: "flex", fontSize: Math.round(34 * scale), color: GRAPHITE, opacity: 0.65, textTransform: "uppercase", letterSpacing: 3, marginBottom: Math.round(24 * scale) }}>{kicker}</div>
                    ) : null}
                    {highlight ? (
                        <div style={{ display: "flex", fontSize: Math.round(170 * scale), fontWeight: 700, color: TEAL, lineHeight: 1, marginBottom: Math.round(20 * scale) }}>{highlight}</div>
                    ) : null}
                    <div style={{ display: "flex", fontSize: titleSize, fontWeight: 700, color: GRAPHITE, lineHeight: 1.15, maxWidth: Math.round(1080 * scale) }}>{title}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} width={Math.round(72 * scale)} height={Math.round(72 * scale)} alt="" />
                    <div style={{ display: "flex", marginLeft: Math.round(22 * scale), fontSize: Math.round(36 * scale), color: GRAPHITE, fontWeight: 700 }}>Adone Intelligence</div>
                    <div style={{ display: "flex", marginLeft: "auto", fontSize: Math.round(28 * scale), color: GRAPHITE, opacity: 0.6 }}>adoneintelligence.com.br</div>
                </div>
            </div>
        ),
        { width, height },
    );
    return Buffer.from(await image.arrayBuffer());
}

async function saveToDrive(webp: Buffer, slug: string): Promise<string> {
    const { data } = await driveApi().files.create({
        requestBody: {
            name: `${slug}.webp`,
            mimeType: "image/webp",
            parents: [process.env.GOOGLE_DRIVE_FOLDER_ID!],
        },
        media: { mimeType: "image/webp", body: Readable.from(webp) },
        fields: "id",
    });
    if (!data.id) throw new Error("O Drive não devolveu o ID da imagem");
    return data.id;
}

// Gera a capa (1536x1024, webp) com o título do artigo e salva no Drive; devolve o ID do arquivo.
// "headline" permite ao Maicon trocar o texto da capa pelo painel.
export async function createCoverImage(title: string, slug: string, opts: { kicker?: string; headline?: string } = {}): Promise<string> {
    const png = await renderCard({ kicker: opts.kicker, headline: opts.headline?.trim() || title }, COVER_WIDTH, COVER_HEIGHT);
    const webp = await sharp(png).webp({ quality: 85 }).toBuffer();
    return saveToDrive(webp, slug);
}

// Imagem dos posts da página no LinkedIn: mesmo estilo das capas, no formato do feed (1200x627, JPEG)
export async function createLinkedInImage(card: CardText): Promise<Buffer> {
    const png = await renderCard(card, 1200, 627);
    return sharp(png).jpeg({ quality: 90 }).toBuffer();
}

// Imagem enviada pelo Maicon: recortada no formato da capa (3:2) e convertida para webp.
// Decodificar com sharp também garante que o arquivo é mesmo uma imagem.
export async function uploadCoverImage(file: Buffer, slug: string): Promise<string> {
    const webp = await sharp(file, { limitInputPixels: 50_000_000 })
        .rotate()
        .resize(COVER_WIDTH, COVER_HEIGHT, { fit: "cover", position: "attention" })
        .webp({ quality: 82 })
        .toBuffer();
    return saveToDrive(webp, slug);
}

export async function downloadImage(fileId: string): Promise<Buffer> {
    const res = await driveApi().files.get({ fileId, alt: "media" }, { responseType: "arraybuffer" });
    return Buffer.from(res.data as ArrayBuffer);
}
