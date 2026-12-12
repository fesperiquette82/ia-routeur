// src/erreurs.js
var LIBELLES = { gemini: "Gemini", mistral: "Mistral", claude: "Claude" };
var GRATUITS = ["gemini", "mistral"];
var NonConfigure = class extends Error {
  constructor(fournisseur) {
    super(`${LIBELLES[fournisseur] ?? fournisseur} : pas de cl\xE9 API.`);
    this.name = "NonConfigure";
    this.fournisseur = fournisseur;
  }
};
var ErreurIA = class extends Error {
  constructor(message, { code, statut = null, cause, details = [], reprise = null } = {}) {
    super(message, { cause });
    this.name = "ErreurIA";
    this.code = code;
    this.statut = statut;
    this.details = details;
    this.reprise = reprise;
  }
};
var statutDe = (e) => {
  for (const champ of ["status", "statusCode", "statut"]) if (typeof e?.[champ] === "number") return e[champ];
  return null;
};
var estAnnulation = (e) => e?.name === "AbortError" || /abort/i.test(e?.constructor?.name || "");
var estSurcharge = (e) => [503, 529].includes(statutDe(e));
function estIndisponible(e) {
  if (e instanceof NonConfigure || e?.vide || e?.illisible) return true;
  const s = statutDe(e);
  if (s === null) return !estAnnulation(e) && (e instanceof TypeError || /connection|network|fetch|timed? ?out|timeout/i.test(`${e?.name ?? ""} ${e?.constructor?.name ?? ""} ${e?.message ?? ""}`));
  return s === 429 || s >= 500;
}
function codeDe(e) {
  const s = statutDe(e);
  if (e instanceof NonConfigure) return "non_configure";
  if (estAnnulation(e)) return "annule";
  if (s === 429) return "quota";
  if (s === 401 || s === 403 || s === 400 && /api.?key|credential/i.test(e?.message || "")) return "cle";
  if (s === 400 && /credit/i.test(e?.message || "")) return "credit";
  if (estSurcharge(e)) return "surcharge";
  if (e instanceof SyntaxError) return "reponse_invalide";
  if (s !== null && s >= 500) return "panne";
  if (s === null && estIndisponible(e)) return "reseau";
  return "autre";
}
function decrireErreur(fournisseur, e) {
  const nom = LIBELLES[fournisseur] ?? fournisseur;
  switch (codeDe(e)) {
    case "non_configure":
      return `${nom} : pas de cl\xE9 API.`;
    case "annule":
      return "R\xE9ponse interrompue.";
    case "quota": {
      const retour = typeof e?.reprise === "number" ? ` Retour pr\xE9vu vers ${new Date(e.reprise).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}.` : "";
      return (GRATUITS.includes(fournisseur) ? `${nom} : quota gratuit \xE9puis\xE9 pour l'instant.` : `${nom} : trop de demandes ou cr\xE9dit \xE9puis\xE9.`) + retour;
    }
    case "cle":
      return `${nom} : cl\xE9 refus\xE9e, v\xE9rifiez-la.`;
    case "credit":
      return `${nom} : cr\xE9dit API insuffisant.`;
    case "surcharge":
      return `${nom} : surcharg\xE9 pour le moment.`;
    case "reponse_invalide":
      return `${nom} : r\xE9ponse illisible.`;
    case "panne":
      return `${nom} : erreur ${statutDe(e)}.`;
    case "reseau":
      return `${nom} : pas de connexion.`;
    default:
      return `${nom} : ${e?.message || e}`;
  }
}
function champsQuota(e) {
  const brut = e instanceof Error ? e.message : String(e ?? "");
  const champs = {};
  for (const champ of ["quotaMetric", "quotaId", "quotaValue", "retryDelay"]) {
    const valeurs = new Set([...brut.matchAll(new RegExp(`${champ}\\\\?"\\s*:\\s*\\\\?"([^"\\\\]{1,200})`, "g"))].map((m) => m[1]));
    if (valeurs.size) champs[champ] = [...valeurs];
  }
  return champs;
}
function journalErreur(e) {
  if (e instanceof NonConfigure) return "pas de cl\xE9 API";
  const s = statutDe(e);
  const brut = e instanceof Error ? e.message : String(e);
  const quota = Object.entries(champsQuota(e)).map(([champ, v]) => `${champ}=${v.join(",")}`);
  const msg = brut.replace(/\s+/g, " ").trim().slice(0, 700);
  const texte = quota.length ? `[${quota.join(" ")}] ${msg}` : msg;
  return s !== null ? `HTTP ${s} \u2014 ${texte}` : texte;
}

// src/json.js
function extraireJson(texte) {
  const debut = texte.indexOf("{");
  if (debut === -1) throw new SyntaxError("Aucun JSON trouv\xE9 dans la r\xE9ponse.");
  let profondeur = 0;
  let dansChaine = false;
  let echappe = false;
  for (let i = debut; i < texte.length; i++) {
    const c = texte[i];
    if (dansChaine) {
      if (echappe) echappe = false;
      else if (c === "\\") echappe = true;
      else if (c === '"') dansChaine = false;
      continue;
    }
    if (c === '"') dansChaine = true;
    else if (c === "{") profondeur++;
    else if (c === "}" && --profondeur === 0) return JSON.parse(texte.slice(debut, i + 1));
  }
  throw new SyntaxError("JSON incomplet dans la r\xE9ponse.");
}
function analyserJson(texte) {
  try {
    return JSON.parse(texte);
  } catch {
    return extraireJson(texte);
  }
}

// src/quota.js
var PAUSE_PAR_DEFAUT = 6e4;
var PAUSE_MAX = 25 * 36e5;
function jusquAMinuitPacifique(maintenant = Date.now()) {
  const parties = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hourCycle: "h23",
    hour: "numeric",
    minute: "numeric",
    second: "numeric"
  }).formatToParts(new Date(maintenant)).map((p) => [p.type, Number(p.value)]));
  const ecoule = ((parties.hour * 60 + parties.minute) * 60 + parties.second) * 1e3;
  return 864e5 - ecoule;
}
function dureePause(e, maintenant = Date.now()) {
  const champs = champsQuota(e);
  let ms = 0;
  const delai = champs.retryDelay?.map((v) => parseFloat(v)).find((n) => Number.isFinite(n));
  if (delai !== void 0) ms = delai * 1e3;
  const entete = Number(e?.headers?.get?.("retry-after"));
  if (Number.isFinite(entete) && entete > 0) ms = Math.max(ms, entete * 1e3);
  if (champs.quotaId?.some((q) => /per.?day/i.test(q))) ms = Math.max(ms, jusquAMinuitPacifique(maintenant));
  return Math.min(ms || PAUSE_PAR_DEFAUT, PAUSE_MAX);
}

// src/fournisseurs/claude.js
var MODELE_CLAUDE = "claude-opus-5-5";
function fournisseurClaude({ cle, modele = MODELE_CLAUDE, charger, navigateur = false, repliServeur = true }) {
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
      max_tokens: req.maxJetons ?? 16e3,
      thinking: { type: "adaptive" },
      output_config: { effort: req.effort ?? "low" },
      ...req.consignes ? { system: req.consignes } : {},
      messages: tours.map((t) => t.role === "user" ? { role: "user", content: [
        ...(t.images ?? []).map((im) => ({ type: "image", source: { type: "base64", media_type: im.type, data: im.donnees } })),
        { type: "text", text: t.texte }
      ] } : { role: "assistant", content: t.brut?.claude ?? t.texte })
    };
    const api = repliServeur ? client.beta.messages : client.messages;
    const flux = api.stream(repliServeur ? { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : params, { signal: annulation });
    flux.on("text", (d) => surTexte(d));
    const msg = await flux.finalMessage();
    return { refuse: msg.stop_reason === "refusal", tronque: msg.stop_reason === "max_tokens", brut: { claude: msg.content } };
  };
}

// src/fournisseurs/gemini.js
var MODELE_GEMINI = "gemini-3.6-flash";
var REFUS = ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"];
function fournisseurGemini({ cle, modele = MODELE_GEMINI, charger }) {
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
        parts: [...(t.images ?? []).map((im) => ({ inlineData: { mimeType: im.type, data: im.donnees } })), { text: t.texte }]
      })),
      config: {
        ...req.consignes ? { systemInstruction: req.consignes } : {},
        ...req.format === "json" ? { responseMimeType: "application/json" } : {},
        ...req.temperature !== void 0 ? { temperature: req.temperature } : {},
        ...annulation ? { abortSignal: annulation } : {}
      }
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

// src/fournisseurs/mistral.js
var MODELE_MISTRAL = "mistral-small-latest";
var texteDe = (contenu) => typeof contenu === "string" ? contenu : Array.isArray(contenu) ? contenu.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("") : "";
function fournisseurMistral({ cle, modele = MODELE_MISTRAL, charger }) {
  let Mistral = null;
  return async function demanderMistral(req, { surTexte, annulation }) {
    const apiKey = cle();
    if (!apiKey) throw new NonConfigure("mistral");
    Mistral ??= (await charger()).Mistral;
    const client = new Mistral({ apiKey });
    const messages = [
      ...req.consignes ? [{ role: "system", content: req.consignes }] : [],
      ...req.tours.map((t) => t.role === "user" && t.images?.length ? { role: "user", content: [
        ...t.images.map((im) => ({ type: "image_url", imageUrl: `data:${im.type};base64,${im.donnees}` })),
        { type: "text", text: t.texte }
      ] } : { role: t.role === "user" ? "user" : "assistant", content: t.texte })
    ];
    const flux = await client.chat.stream({
      model: modele,
      messages,
      ...req.format === "json" ? { responseFormat: { type: "json_object" } } : {},
      ...req.temperature !== void 0 ? { temperature: req.temperature } : {}
    }, annulation ? { fetchOptions: { signal: annulation } } : void 0);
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

// src/index.js
var MODELES = Object.freeze({ gemini: MODELE_GEMINI, mistral: MODELE_MISTRAL, claude: MODELE_CLAUDE });
var MODES = Object.freeze({
  AUTO: Object.freeze({ libelle: "Auto", aide: "Gemini puis Mistral (gratuits) ; Claude (payant) prend le relais quand leurs quotas gratuits sont \xE9puis\xE9s.", fournisseurs: ["gemini", "mistral", "claude"] }),
  GEMINI: Object.freeze({ libelle: "Gemini uniquement", aide: "Jamais payant ; s'arr\xEAte quand le quota gratuit est \xE9puis\xE9.", fournisseurs: ["gemini"] }),
  CLAUDE: Object.freeze({ libelle: "Claude uniquement", aide: "Payant \xE0 l'usage (compte Anthropic), sans plafond quotidien.", fournisseurs: ["claude"] })
});
var estMode = (m) => typeof m === "string" && Object.hasOwn(MODES, m);
var PAYANTS = Object.freeze(["claude"]);
var enFonction = (v) => typeof v === "function" ? v : () => v;
var dormir = (ms, signal) => new Promise((r) => {
  if (signal?.aborted) return r();
  const fin = () => {
    clearTimeout(t);
    signal?.removeEventListener("abort", fin);
    r();
  };
  const t = setTimeout(fin, ms);
  signal?.addEventListener("abort", fin, { once: true });
});
function creerRouteurIA(options = {}) {
  const cles = { gemini: enFonction(options.cles?.gemini ?? ""), mistral: enFonction(options.cles?.mistral ?? ""), claude: enFonction(options.cles?.claude ?? "") };
  const lireMode = enFonction(options.mode ?? "AUTO");
  const journal = options.journal ?? (() => {
  });
  const lirePayant = enFonction(options.payant ?? true);
  const autorise = (nom) => lirePayant() !== false || !PAYANTS.includes(nom);
  const memoireQuota = options.memoireQuota ?? true;
  const reprises = {};
  const fournisseurs = {
    gemini: fournisseurGemini({ cle: cles.gemini, modele: options.modeles?.gemini, charger: options.charger?.gemini ?? (() => import("@google/genai")) }),
    mistral: fournisseurMistral({ cle: cles.mistral, modele: options.modeles?.mistral, charger: options.charger?.mistral ?? (() => import("@mistralai/mistralai")) }),
    claude: fournisseurClaude({
      cle: cles.claude,
      modele: options.modeles?.claude,
      charger: options.charger?.claude ?? (() => import("@anthropic-ai/sdk")),
      navigateur: options.navigateur ?? false,
      repliServeur: options.repliServeur ?? true
    }),
    ...options.fournisseurs
  };
  async function ordre() {
    const m = await lireMode();
    return MODES[estMode(m) ? m : "AUTO"].fournisseurs.filter(autorise);
  }
  async function demander(req) {
    if (!Array.isArray(req?.tours) || !req.tours.length) throw new TypeError("demander : `tours` est obligatoire.");
    const liste = await ordre();
    if (!liste.length) {
      throw new ErreurIA("Ce mode n'utilise que des fournisseurs payants, d\xE9sactiv\xE9s ici (payant: false).", { code: "non_configure" });
    }
    const passes = [];
    const echecs = [];
    for (const [i, nom] of liste.entries()) {
      const dernier = i === liste.length - 1;
      for (let essai = 1; ; essai++) {
        let texte = "";
        try {
          if (reprises[nom] > Date.now()) {
            throw Object.assign(new Error(`${nom} : quota \xE9puis\xE9, en pause.`), { status: 429, reprise: reprises[nom], enPause: true });
          }
          const r = await fournisseurs[nom](req, { annulation: req.annulation, surTexte: (d) => {
            texte += d;
            req.flux?.(d);
          } });
          if (!texte.trim() && !r.refuse) throw Object.assign(new SyntaxError("R\xE9ponse vide."), { vide: true });
          let donnees;
          if (req.format === "json" && !r.refuse) {
            try {
              donnees = analyserJson(texte);
            } catch (x) {
              throw Object.assign(x, { illisible: true });
            }
          }
          if (passes.length) journal(`ia-routeur : r\xE9ponse de ${nom} apr\xE8s ${passes.map((p) => p.fournisseur).join(", ")}`);
          return { texte, donnees, fournisseur: nom, refuse: Boolean(r.refuse), tronque: Boolean(r.tronque), passes, brut: r.brut };
        } catch (e) {
          if (texte) req.surReprise?.();
          if (memoireQuota && statutDe(e) === 429 && !e?.enPause) {
            reprises[nom] = Date.now() + dureePause(e);
            try {
              e.reprise = reprises[nom];
            } catch {
            }
          }
          if (estAnnulation(e) || req.annulation?.aborted) throw new ErreurIA("R\xE9ponse interrompue.", { code: "annule", cause: e });
          if (essai <= (req.essaisSurcharge ?? 1) && estSurcharge(e)) {
            journal(`ia-routeur : ${nom} surcharg\xE9, nouvel essai (${essai})`);
            await dormir(1200 * essai, req.annulation);
            if (req.annulation?.aborted) throw new ErreurIA("R\xE9ponse interrompue.", { code: "annule", cause: e });
            continue;
          }
          const message = decrireErreur(nom, e);
          const suivant = liste.slice(i + 1).find((n) => cles[n]?.()) ?? liste[i + 1];
          if (!dernier && estIndisponible(e)) {
            if (e?.enPause) journal(`ia-routeur : ${nom} en pause (quota \xE9puis\xE9), relais par ${suivant}`);
            else if (!(e instanceof NonConfigure)) journal(`ia-routeur : ${nom} indisponible (${journalErreur(e)}), relais par ${suivant}`);
            if (!(e instanceof NonConfigure)) passes.push({ fournisseur: nom, code: codeDe(e), message });
            echecs.push(e);
            break;
          }
          const avant = echecs.find((x) => !(x instanceof NonConfigure));
          const principal = avant ?? e;
          if (avant) journal(`ia-routeur : ${nom} a \xE9chou\xE9 aussi (${journalErreur(e)})`);
          const details = [...passes, { fournisseur: nom, code: codeDe(e), message }];
          throw new ErreurIA(
            details.filter((d) => d.code !== "non_configure" || details.length === 1).map((d) => d.message).join(" ") || message,
            {
              code: codeDe(principal),
              statut: statutDe(principal),
              cause: principal,
              details,
              reprise: typeof principal?.reprise === "number" ? principal.reprise : null
            }
          );
        }
      }
    }
    throw new ErreurIA("Aucun moteur IA disponible.", { code: "non_configure" });
  }
  async function disponibles() {
    return (await ordre()).filter((n) => Boolean(cles[n]?.()));
  }
  const statut = () => Object.fromEntries(["gemini", "mistral", "claude"].map((n) => [n, autorise(n) && Boolean(cles[n]())]));
  return Object.freeze({ demander, disponibles, statut });
}
export {
  ErreurIA,
  LIBELLES,
  MODELES,
  MODES,
  NonConfigure,
  PAYANTS,
  analyserJson,
  codeDe,
  creerRouteurIA,
  decrireErreur,
  estIndisponible,
  estMode,
  estSurcharge,
  journalErreur
};
