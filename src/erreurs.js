// Classement des erreurs, commun aux deux fournisseurs. Les deux SDK (@google/genai ApiError,
// @anthropic-ai/sdk APIError) portent le statut HTTP en nombre sur `status`.
//   429 : quota épuisé ; inutile d'insister, un autre fournisseur peut prendre le relais.
//   503 (Gemini) / 529 (Claude) : surcharge momentanée ; on réessaie brièvement.
//   autre 5xx ou réseau : panne ; un autre fournisseur peut prendre le relais.
//   400, 401, 403… : demande ou clé invalide ; un autre fournisseur n'y changerait rien.

export const LIBELLES = { gemini: "Gemini", mistral: "Mistral", claude: "Claude" };
const GRATUITS = ["gemini", "mistral"];

/** Levée quand un fournisseur n'a pas de clé : on passe au suivant sans bruit. */
export class NonConfigure extends Error {
  constructor(fournisseur) {
    super(`${LIBELLES[fournisseur] ?? fournisseur} : pas de clé API.`);
    this.name = "NonConfigure";
    this.fournisseur = fournisseur;
  }
}

/** Erreur finale du routeur : aucun fournisseur n'a pu répondre. */
export class ErreurIA extends Error {
  constructor(message, { code, statut = null, cause, details = [], reprise = null } = {}) {
    super(message, { cause });
    this.name = "ErreurIA";
    this.code = code;
    this.statut = statut;
    this.details = details;
    /** Quota épuisé : heure (ms depuis 1970) à partir de laquelle le fournisseur devrait répondre de nouveau. */
    this.reprise = reprise;
  }
}

// Statut HTTP : `status` (Gemini, Claude), `statusCode` (Mistral), `statut` (erreurs du routeur).
export const statutDe = (e) => {
  for (const champ of ["status", "statusCode", "statut"]) if (typeof e?.[champ] === "number") return e[champ];
  return null;
};
export const estAnnulation = (e) => e?.name === "AbortError" || /abort/i.test(e?.constructor?.name || "");
export const estSurcharge = (e) => [503, 529].includes(statutDe(e));

export function estIndisponible(e) {
  if (e instanceof NonConfigure || e?.vide || e?.illisible) return true; // réponse vide ou JSON illisible : un autre fournisseur peut faire mieux
  const s = statutDe(e);
  if (s === null) return !estAnnulation(e) && (e instanceof TypeError || /connection|network|fetch|timed? ?out|timeout/i.test(`${e?.name ?? ""} ${e?.constructor?.name ?? ""} ${e?.message ?? ""}`));
  return s === 429 || s >= 500;
}

/** Code court et stable, pour que les applications réagissent sans lire les messages. */
export function codeDe(e) {
  const s = statutDe(e);
  if (e instanceof NonConfigure) return "non_configure";
  if (estAnnulation(e)) return "annule";
  if (s === 429) return "quota";
  if (s === 401 || s === 403 || (s === 400 && /api.?key|credential/i.test(e?.message || ""))) return "cle";
  if (s === 400 && /credit/i.test(e?.message || "")) return "credit";
  if (estSurcharge(e)) return "surcharge";
  if (e instanceof SyntaxError) return "reponse_invalide";
  if (s !== null && s >= 500) return "panne";
  if (s === null && estIndisponible(e)) return "reseau";
  return "autre";
}

/** Message en français, lisible par l'utilisateur. */
export function decrireErreur(fournisseur, e) {
  const nom = LIBELLES[fournisseur] ?? fournisseur;
  switch (codeDe(e)) {
    case "non_configure": return `${nom} : pas de clé API.`;
    case "annule": return "Réponse interrompue.";
    case "quota": {
      const retour = typeof e?.reprise === "number" ? ` Retour prévu vers ${new Date(e.reprise).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}.` : "";
      return (GRATUITS.includes(fournisseur) ? `${nom} : quota gratuit épuisé pour l'instant.` : `${nom} : trop de demandes ou crédit épuisé.`) + retour;
    }
    case "cle": return `${nom} : clé refusée, vérifiez-la.`;
    case "credit": return `${nom} : crédit API insuffisant.`;
    case "surcharge": return `${nom} : surchargé pour le moment.`;
    case "reponse_invalide": return `${nom} : réponse illisible.`;
    case "panne": return `${nom} : erreur ${statutDe(e)}.`;
    case "reseau": return `${nom} : pas de connexion.`;
    default: return `${nom} : ${e?.message || e}`;
  }
}

/** Champs de quota que Gemini glisse dans le message d'erreur (quotaId, retryDelay…), dédoublonnés. */
export function champsQuota(e) {
  const brut = e instanceof Error ? e.message : String(e ?? "");
  const champs = {};
  for (const champ of ["quotaMetric", "quotaId", "quotaValue", "retryDelay"]) {
    const valeurs = new Set([...brut.matchAll(new RegExp(`${champ}\\\\?"\\s*:\\s*\\\\?"([^"\\\\]{1,200})`, "g"))].map((m) => m[1]));
    if (valeurs.size) champs[champ] = [...valeurs];
  }
  return champs;
}

/** Une ligne pour les journaux : statut et début du message, détails de quota d'abord (Gemini les met tout au bout). */
export function journalErreur(e) {
  if (e instanceof NonConfigure) return "pas de clé API";
  const s = statutDe(e);
  const brut = e instanceof Error ? e.message : String(e);
  const quota = Object.entries(champsQuota(e)).map(([champ, v]) => `${champ}=${v.join(",")}`);
  const msg = brut.replace(/\s+/g, " ").trim().slice(0, 700);
  const texte = quota.length ? `[${quota.join(" ")}] ${msg}` : msg;
  return s !== null ? `HTTP ${s} — ${texte}` : texte;
}
