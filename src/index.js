// ia-routeur : un seul point d'entrée pour « demander à l'IA », quel que soit le fournisseur.
//
//   AUTO   — Gemini d'abord (son offre gratuite ne coûte rien), Claude seulement si Gemini ne peut pas
//            répondre (quota épuisé, surcharge, panne, pas de clé) ;
//   GEMINI — Gemini seul : jamais payant, échoue quand le quota est épuisé ;
//   CLAUDE — Claude seul.
//
// Interface stable (voir README) : on ajoute des options, on n'en retire ni n'en renomme aucune
// sans changer de version majeure.
import { ErreurIA, NonConfigure, LIBELLES, codeDe, decrireErreur, estAnnulation, estIndisponible, estSurcharge, journalErreur, statutDe } from "./erreurs.js";
import { analyserJson } from "./json.js";
import { dureePause } from "./quota.js";
import { fournisseurClaude, MODELE_CLAUDE } from "./fournisseurs/claude.js";
import { fournisseurGemini, MODELE_GEMINI } from "./fournisseurs/gemini.js";
import { fournisseurMistral, MODELE_MISTRAL } from "./fournisseurs/mistral.js";

export { ErreurIA, NonConfigure, LIBELLES, codeDe, decrireErreur, estIndisponible, estSurcharge, journalErreur, analyserJson };
export const MODELES = Object.freeze({ gemini: MODELE_GEMINI, mistral: MODELE_MISTRAL, claude: MODELE_CLAUDE });
export const MODES = Object.freeze({
  AUTO: Object.freeze({ libelle: "Auto", aide: "Gemini puis Mistral (gratuits) ; Claude (payant) prend le relais quand leurs quotas gratuits sont épuisés.", fournisseurs: ["gemini", "mistral", "claude"] }),
  GEMINI: Object.freeze({ libelle: "Gemini uniquement", aide: "Jamais payant ; s'arrête quand le quota gratuit est épuisé.", fournisseurs: ["gemini"] }),
  CLAUDE: Object.freeze({ libelle: "Claude uniquement", aide: "Payant à l'usage (compte Anthropic), sans plafond quotidien.", fournisseurs: ["claude"] }),
});
export const estMode = (m) => typeof m === "string" && Object.hasOwn(MODES, m);
/** Fournisseurs facturés à l'usage (la clé API Claude n'est pas couverte par un abonnement claude.ai). */
export const PAYANTS = Object.freeze(["claude"]);

const enFonction = (v) => (typeof v === "function" ? v : () => v);
// Pause interrompue dès que la demande est annulée.
const dormir = (ms, signal) => new Promise((r) => {
  if (signal?.aborted) return r();
  const fin = () => { clearTimeout(t); signal?.removeEventListener("abort", fin); r(); };
  const t = setTimeout(fin, ms);
  signal?.addEventListener("abort", fin, { once: true });
});

/**
 * Crée un routeur.
 * @param {object} options
 * @param {{gemini?: string|(() => string), mistral?: string|(() => string), claude?: string|(() => string)}} options.cles  clés API (ou fonctions qui les lisent)
 * @param {string|(() => string|Promise<string>)} [options.mode="AUTO"]  mode, ou fonction qui le lit (ex. réglage de l'utilisateur)
 * @param {{gemini?: string, mistral?: string, claude?: string}} [options.modeles]  modèles à utiliser à la place de MODELES
 * @param {{gemini?: () => Promise<any>, mistral?: () => Promise<any>, claude?: () => Promise<any>}} [options.charger]  chargement des SDK (navigateur sans compilation)
 * @param {boolean} [options.navigateur=false]  appel direct depuis un navigateur (clé de l'utilisateur)
 * @param {boolean} [options.repliServeur=true]  repli de Claude sur un autre modèle en cas de refus (paramètre `fallbacks`)
 * @param {boolean|(() => boolean)} [options.payant=true]  false : aucun fournisseur payant (PAYANTS) n'est jamais appelé, quel que soit le mode
 * @param {boolean} [options.memoireQuota=true]  après un quota épuisé (429), ne plus solliciter ce fournisseur avant l'heure de reprise
 * @param {(message: string) => void} [options.journal]  journal des bascules (ex. console.warn)
 * @param {object} [options.fournisseurs]  implémentations de remplacement (tests)
 */
export function creerRouteurIA(options = {}) {
  const cles = { gemini: enFonction(options.cles?.gemini ?? ""), mistral: enFonction(options.cles?.mistral ?? ""), claude: enFonction(options.cles?.claude ?? "") };
  const lireMode = enFonction(options.mode ?? "AUTO");
  const journal = options.journal ?? (() => {});
  const lirePayant = enFonction(options.payant ?? true);
  const autorise = (nom) => lirePayant() !== false || !PAYANTS.includes(nom);
  const memoireQuota = options.memoireQuota ?? true;
  const reprises = {}; // fournisseur -> heure de reprise (ms) après un quota épuisé
  const fournisseurs = {
    gemini: fournisseurGemini({ cle: cles.gemini, modele: options.modeles?.gemini, charger: options.charger?.gemini ?? (() => import("@google/genai")) }),
    mistral: fournisseurMistral({ cle: cles.mistral, modele: options.modeles?.mistral, charger: options.charger?.mistral ?? (() => import("@mistralai/mistralai")) }),
    claude: fournisseurClaude({ cle: cles.claude, modele: options.modeles?.claude, charger: options.charger?.claude ?? (() => import("@anthropic-ai/sdk")),
      navigateur: options.navigateur ?? false, repliServeur: options.repliServeur ?? true }),
    ...options.fournisseurs,
  };

  async function ordre() {
    const m = await lireMode();
    return MODES[estMode(m) ? m : "AUTO"].fournisseurs.filter(autorise);
  }

  /**
   * Pose une question. Renvoie { texte, donnees, fournisseur, refuse, tronque, passes, brut }.
   * @param {object} req
   * @param {string} [req.consignes]  consignes système
   * @param {{role: "user"|"assistant", texte: string, images?: {type: string, donnees: string}[], brut?: object}[]} req.tours
   * @param {"texte"|"json"} [req.format="texte"]  "json" : la réponse est analysée dans `donnees`
   * @param {(morceau: string) => void} [req.flux]  reçoit la réponse au fil de l'eau
   * @param {() => void} [req.surReprise]  le fournisseur a échoué en cours de route ; le suivant reprend de zéro
   * @param {AbortSignal} [req.annulation]
   * @param {"low"|"medium"|"high"|"xhigh"|"max"} [req.effort="low"]  Claude seulement
   * @param {number} [req.maxJetons=16000]  Claude seulement (réflexion comprise)
   * @param {number} [req.temperature]  Gemini seulement
   * @param {number} [req.essaisSurcharge=1]  nouveaux essais par fournisseur quand il est surchargé
   */
  async function demander(req) {
    if (!Array.isArray(req?.tours) || !req.tours.length) throw new TypeError("demander : `tours` est obligatoire.");
    const liste = await ordre();
    if (!liste.length) {
      throw new ErreurIA("Ce mode n'utilise que des fournisseurs payants, désactivés ici (payant: false).", { code: "non_configure" });
    }
    const passes = [];
    const echecs = [];
    for (const [i, nom] of liste.entries()) {
      const dernier = i === liste.length - 1;
      for (let essai = 1; ; essai++) {
        let texte = "";
        try {
          if (reprises[nom] > Date.now()) {
            // Quota épuisé récemment : inutile d'attendre un nouveau refus.
            throw Object.assign(new Error(`${nom} : quota épuisé, en pause.`), { status: 429, reprise: reprises[nom], enPause: true });
          }
          const r = await fournisseurs[nom](req, { annulation: req.annulation, surTexte: (d) => { texte += d; req.flux?.(d); } });
          if (!texte.trim() && !r.refuse) throw Object.assign(new SyntaxError("Réponse vide."), { vide: true });
          let donnees;
          if (req.format === "json" && !r.refuse) {
            // JSON illisible ou tronqué : un autre fournisseur peut faire mieux.
            try { donnees = analyserJson(texte); } catch (x) { throw Object.assign(x, { illisible: true }); }
          }
          if (passes.length) journal(`ia-routeur : réponse de ${nom} après ${passes.map((p) => p.fournisseur).join(", ")}`);
          return { texte, donnees, fournisseur: nom, refuse: Boolean(r.refuse), tronque: Boolean(r.tronque), passes, brut: r.brut };
        } catch (e) {
          if (texte) req.surReprise?.();
          if (memoireQuota && statutDe(e) === 429 && !e?.enPause) {
            reprises[nom] = Date.now() + dureePause(e);
            try { e.reprise = reprises[nom]; } catch { /* erreur gelée : tant pis pour l'heure dans le message */ }
          }
          if (estAnnulation(e) || req.annulation?.aborted) throw new ErreurIA("Réponse interrompue.", { code: "annule", cause: e });
          if (essai <= (req.essaisSurcharge ?? 1) && estSurcharge(e)) {
            journal(`ia-routeur : ${nom} surchargé, nouvel essai (${essai})`);
            await dormir(1200 * essai, req.annulation);
            if (req.annulation?.aborted) throw new ErreurIA("Réponse interrompue.", { code: "annule", cause: e });
            continue;
          }
          const message = decrireErreur(nom, e);
          const suivant = liste.slice(i + 1).find((n) => cles[n]?.()) ?? liste[i + 1]; // premier suivant qui a une clé
          if (!dernier && estIndisponible(e)) {
            if (e?.enPause) journal(`ia-routeur : ${nom} en pause (quota épuisé), relais par ${suivant}`);
            else if (!(e instanceof NonConfigure)) journal(`ia-routeur : ${nom} indisponible (${journalErreur(e)}), relais par ${suivant}`);
            // Un fournisseur sans clé n'est pas une « passe » : on l'ignore sans bruit.
            if (!(e instanceof NonConfigure)) passes.push({ fournisseur: nom, code: codeDe(e), message });
            echecs.push(e);
            break;
          }
          // Plus rien à essayer : l'échec le plus parlant est celui d'un fournisseur précédent
          // (« quota épuisé ») plutôt que l'erreur du relais, qui est seulement journalisée.
          const avant = echecs.find((x) => !(x instanceof NonConfigure));
          const principal = avant ?? e;
          if (avant) journal(`ia-routeur : ${nom} a échoué aussi (${journalErreur(e)})`);
          const details = [...passes, { fournisseur: nom, code: codeDe(e), message }];
          throw new ErreurIA(details.filter((d) => d.code !== "non_configure" || details.length === 1).map((d) => d.message).join(" ") || message,
            { code: codeDe(principal), statut: statutDe(principal), cause: principal, details,
              reprise: typeof principal?.reprise === "number" ? principal.reprise : null });
        }
      }
    }
    throw new ErreurIA("Aucun moteur IA disponible.", { code: "non_configure" });
  }

  /** Fournisseurs qui ont une clé, dans l'ordre du mode courant. */
  async function disponibles() {
    return (await ordre()).filter((n) => Boolean(cles[n]?.()));
  }

  /** Quels fournisseurs sont utilisables : clé présente et, pour un payant, autorisé (pour l'écran de réglages). */
  const statut = () => Object.fromEntries(["gemini", "mistral", "claude"].map((n) => [n, autorise(n) && Boolean(cles[n]())]));

  return Object.freeze({ demander, disponibles, statut });
}
