import { NonConfigure } from "../erreurs.js";

// Mistral Small : accepte les images (étiquettes, photos) et fait partie de l'offre gratuite « Experiment ».
export const MODELE_MISTRAL = "mistral-small-latest";

/** Texte d'un morceau de flux : chaîne simple, ou liste de blocs (modèles qui raisonnent) dont on garde le texte. */
const texteDe = (contenu) => (typeof contenu === "string" ? contenu
  : Array.isArray(contenu) ? contenu.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("") : "");

/** Mistral (La Plateforme), en flux. */
export function fournisseurMistral({ cle, modele = MODELE_MISTRAL, charger }) {
  let Mistral = null;
  return async function demanderMistral(req, { surTexte, annulation }) {
    const apiKey = cle();
    if (!apiKey) throw new NonConfigure("mistral");
    Mistral ??= (await charger()).Mistral;
    const client = new Mistral({ apiKey });
    const messages = [
      ...(req.consignes ? [{ role: "system", content: req.consignes }] : []),
      ...req.tours.map((t) => (t.role === "user" && t.images?.length
        ? { role: "user", content: [
          ...t.images.map((im) => ({ type: "image_url", imageUrl: `data:${im.type};base64,${im.donnees}` })),
          { type: "text", text: t.texte },
        ] }
        : { role: t.role === "user" ? "user" : "assistant", content: t.texte })),
    ];
    const flux = await client.chat.stream({
      model: modele,
      messages,
      ...(req.format === "json" ? { responseFormat: { type: "json_object" } } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    }, annulation ? { fetchOptions: { signal: annulation } } : undefined);
    let fin = null;
    for await (const evenement of flux) {
      const choix = evenement.data?.choices?.[0];
      fin = choix?.finishReason ?? fin;
      const t = texteDe(choix?.delta?.content);
      if (t) surTexte(t);
    }
    return { refuse: false, tronque: fin === "length" || fin === "model_length" };
  };
}
