import { NonConfigure } from "../erreurs.js";

export const MODELE_GEMINI = "gemini-3.6-flash";
const REFUS = ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"];

export function fournisseurGemini({ cle, modele = MODELE_GEMINI, charger }) {
  let sdk = null;
  return async function demanderGemini(req, { surTexte, annulation }) {
    const apiKey = cle();
    if (!apiKey) throw new NonConfigure("gemini");
    sdk ??= await charger();
    const ai = new sdk.GoogleGenAI({ apiKey });
    const flux = await ai.models.generateContentStream({
      model: modele,
      contents: req.tours.map((t) => ({
        role: t.role === "user" ? "user" : "model",
        parts: [...(t.images ?? []).map((im) => ({ inlineData: { mimeType: im.type, data: im.donnees } })), { text: t.texte }],
      })),
      config: {
        ...(req.consignes ? { systemInstruction: req.consignes } : {}),
        ...(req.format === "json" ? { responseMimeType: "application/json" } : {}),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(annulation ? { abortSignal: annulation } : {}),
      },
    });
    let fin = null;
    let bloque = false;
    for await (const morceau of flux) {
      if (morceau.promptFeedback?.blockReason) bloque = true;
      fin = morceau.candidates?.[0]?.finishReason ?? fin;
      const t = morceau.text;
      if (t) surTexte(t);
    }
    return { refuse: bloque || REFUS.includes(fin), tronque: fin === "MAX_TOKENS" };
  };
}
