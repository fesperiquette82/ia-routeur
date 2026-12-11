import { NonConfigure } from "../erreurs.js";

export const MODELE_CLAUDE = "claude-opus-5-5";

/**
 * Claude, en flux. Les réponses précédentes de Claude (tour.brut) sont renvoyées telles quelles,
 * blocs de réflexion compris, comme l'API le demande.
 */
export function fournisseurClaude({ cle, modele = MODELE_CLAUDE, charger, navigateur = false, repliServeur = true }) {
  let Anthropic = null;
  return async function demanderClaude(req, { surTexte, annulation }) {
    const apiKey = cle();
    if (!apiKey) throw new NonConfigure("claude");
    Anthropic ??= (await charger()).default;
    const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: navigateur });
    const premierUser = req.tours.findIndex((t) => t.role === "user");
    const tours = premierUser === -1 ? req.tours : req.tours.slice(premierUser);
    const params = {
      model: modele,
      max_tokens: req.maxJetons ?? 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: req.effort ?? "low" },
      ...(req.consignes ? { system: req.consignes } : {}),
      messages: tours.map((t) => (t.role === "user"
        ? { role: "user", content: [
          ...(t.images ?? []).map((im) => ({ type: "image", source: { type: "base64", media_type: im.type, data: im.donnees } })),
          { type: "text", text: t.texte },
        ] }
        : { role: "assistant", content: t.brut?.claude ?? t.texte })),
    };
    const api = repliServeur ? client.beta.messages : client.messages;
    const flux = api.stream(repliServeur ? { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : params, { signal: annulation });
    flux.on("text", (d) => surTexte(d));
    const msg = await flux.finalMessage();
    return { refuse: msg.stop_reason === "refusal", tronque: msg.stop_reason === "max_tokens", brut: { claude: msg.content } };
  };
}
