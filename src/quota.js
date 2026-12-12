// Mémoire du quota épuisé : après un 429, on ne redemande pas au même fournisseur avant l'heure
// de reprise. Sinon, chaque demande attend le refus avant d'aller au suivant (ou d'échouer).
import { champsQuota } from "./erreurs.js";

const PAUSE_PAR_DEFAUT = 60_000;
const PAUSE_MAX = 25 * 3600_000;

/** Millisecondes jusqu'au prochain minuit, heure du Pacifique (remise à zéro des quotas quotidiens de Gemini). */
export function jusquAMinuitPacifique(maintenant = Date.now()) {
  const parties = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23",
    hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(maintenant)).map((p) => [p.type, Number(p.value)]));
  const ecoule = ((parties.hour * 60 + parties.minute) * 60 + parties.second) * 1000;
  return 86_400_000 - ecoule;
}

/** Durée de la pause après un 429 : délai annoncé par le fournisseur, jusqu'à minuit (Pacifique) pour un quota quotidien. */
export function dureePause(e, maintenant = Date.now()) {
  const champs = champsQuota(e);
  let ms = 0;
  const delai = champs.retryDelay?.map((v) => parseFloat(v)).find((n) => Number.isFinite(n));
  if (delai !== undefined) ms = delai * 1000;
  const entete = Number(e?.headers?.get?.("retry-after"));
  if (Number.isFinite(entete) && entete > 0) ms = Math.max(ms, entete * 1000);
  if (champs.quotaId?.some((q) => /per.?day/i.test(q))) ms = Math.max(ms, jusquAMinuitPacifique(maintenant));
  return Math.min(ms || PAUSE_PAR_DEFAUT, PAUSE_MAX);
}
