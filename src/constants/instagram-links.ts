// Links enviados no direct para quem comenta a palavra-chave nos posts do @adoneintelligence.
// Chave: código do post/reel, a parte da URL depois de /reel/ ou /p/
// (ex.: instagram.com/reel/DAbC123xyz/ → "DAbC123xyz").

export const PALAVRA_CHAVE = /\badone\b/i;

export interface LinkInstagram {
    titulo: string;
    url: string;
}

export const LINKS_POR_POST: Record<string, LinkInstagram> = {
    // "DAbC123xyz": { titulo: "Skill de PDFs do Claude", url: "https://github.com/anthropics/skills" },
};

// Usado quando o post ainda não está no mapa acima
export const LINK_PADRAO: LinkInstagram = {
    titulo: "Ferramentas de IA da Adone",
    url: "https://adoneintelligence.com.br",
};
