// Cria a aba "Instagram" (código do vídeo → link enviado no direct) na planilha da Adone.
// Uso: node --env-file=.env.local scripts/instagram-links-sheet.mjs
// Opcional, para cadastrar um vídeo: ... scripts/instagram-links-sheet.mjs ADN-001 "Título" https://link

import { auth } from "@googleapis/calendar";
import { sheets } from "@googleapis/sheets";

const TITLE = "Instagram";
const HEADERS = ["Código", "Título", "Link", "Criado em"];

const client = new auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
const api = sheets({ version: "v4", auth: client });
const spreadsheetId = process.env.GOOGLE_SHEET_ID;

const { data } = await api.spreadsheets.get({ spreadsheetId, fields: "sheets.properties" });
if (!data.sheets?.some(s => s.properties?.title === TITLE)) {
    await api.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: [{ addSheet: { properties: { title: TITLE, gridProperties: { frozenRowCount: 1 } } } }] },
    });
    await api.spreadsheets.values.update({
        spreadsheetId, range: `${TITLE}!A1`, valueInputOption: "RAW", requestBody: { values: [HEADERS] },
    });
    console.log(`Aba "${TITLE}" criada`);
} else {
    console.log(`Aba "${TITLE}" já existe`);
}

const [codigo, titulo, link] = process.argv.slice(2);
if (codigo && link) {
    await api.spreadsheets.values.append({
        spreadsheetId, range: `${TITLE}!A1`, valueInputOption: "RAW", insertDataOption: "INSERT_ROWS",
        requestBody: { values: [[codigo, titulo ?? "", link, new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })]] },
    });
    console.log(`Cadastrado: ${codigo} → ${link}`);
}
console.log(`https://docs.google.com/spreadsheets/d/${spreadsheetId}`);
