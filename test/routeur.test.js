import test from "node:test";
import assert from "node:assert/strict";
import { creerRouteurIA, ErreurIA } from "../src/index.js";

const err = (status, message = "HTTP " + status) => Object.assign(new Error(message), { status });
const ok = (texte) => async (req, { surTexte }) => { surTexte(texte); return {}; };
const echec = (status) => async () => { throw err(status); };
const tours = [{ role: "user", texte: "carottes" }];
const routeur = (fournisseurs, extra = {}) => creerRouteurIA({ cles: { gemini: "g", claude: "c" }, fournisseurs, ...extra });

test("Auto : Gemini répond, Claude n'est pas appelé", async () => {
  let appels = 0;
  const r = await routeur({ gemini: ok("recette"), claude: async () => { appels++; return {}; } }).demander({ tours });
  assert.equal(r.fournisseur, "gemini");
  assert.equal(r.texte, "recette");
  assert.deepEqual(r.passes, []);
  assert.equal(appels, 0);
});

test("Auto : quota Gemini épuisé, Claude prend le relais", async () => {
  const journal = [];
  const r = await routeur({ gemini: echec(429), claude: ok("relais") }, { journal: (m) => journal.push(m) }).demander({ tours });
  assert.equal(r.fournisseur, "claude");
  assert.deepEqual(r.passes.map((p) => p.code), ["quota"]);
  assert.match(r.passes[0].message, /quota gratuit/);
  assert.ok(journal.some((m) => /relais par claude/.test(m)));
});

test("Auto : pas de clé Gemini, Claude répond sans bruit", async () => {
  const r = await creerRouteurIA({ cles: { claude: "c" }, fournisseurs: { claude: ok("seul") } }).demander({ tours });
  assert.equal(r.fournisseur, "claude");
});

test("surcharge : un nouvel essai avant le relais", async () => {
  let n = 0;
  const instable = async (req, ctx) => { if (n++ === 0) throw err(529); return ok("2e")(req, ctx); };
  const r = await routeur({ gemini: instable, claude: ok("non") }).demander({ tours });
  assert.equal(r.fournisseur, "gemini");
  assert.equal(n, 2);
});

test("clé refusée : pas de relais", async () => {
  await assert.rejects(routeur({ gemini: echec(401), claude: ok("non") }).demander({ tours }), (e) => e instanceof ErreurIA && e.code === "cle" && e.statut === 401);
});

test("tout échoue : l'erreur principale est celle du premier fournisseur", async () => {
  await assert.rejects(routeur({ gemini: echec(429), claude: echec(500) }).demander({ tours }), (e) => {
    assert.equal(e.code, "quota");
    assert.equal(e.statut, 429);
    assert.equal(e.details.length, 2);
    assert.match(e.message, /Gemini : quota.*Claude : erreur 500/);
    return true;
  });
});

test("mode Gemini seul et mode lu par une fonction asynchrone", async () => {
  await assert.rejects(routeur({ gemini: echec(429), claude: ok("non") }, { mode: async () => "GEMINI" }).demander({ tours }), /quota gratuit/);
  const r = await routeur({ gemini: ok("non"), claude: ok("oui") }, { mode: "CLAUDE" }).demander({ tours });
  assert.equal(r.fournisseur, "claude");
  const inconnu = await routeur({ gemini: ok("g"), claude: ok("c") }, { mode: "N'IMPORTE" }).demander({ tours });
  assert.equal(inconnu.fournisseur, "gemini", "un mode inconnu vaut AUTO");
});

test("échec en cours de réponse : surReprise avant le relais", async () => {
  let reprises = 0;
  const morceaux = [];
  const partiel = async (req, { surTexte }) => { surTexte("début"); throw err(502); };
  const r = await routeur({ gemini: partiel, claude: ok("complet") }).demander({ tours, flux: (m) => morceaux.push(m), surReprise: () => reprises++ });
  assert.equal(reprises, 1);
  assert.equal(r.texte, "complet");
  assert.deepEqual(morceaux, ["début", "complet"]);
});

test("format JSON : réponse entourée de texte", async () => {
  const r = await routeur({ gemini: ok("Voici :\n```json\n{\"vin\": \"Chinon\", \"note\": \"{ok}\"}\n```"), claude: ok("") }).demander({ tours, format: "json" });
  assert.deepEqual(r.donnees, { vin: "Chinon", note: "{ok}" });
});

test("réponse vide : le relais prend la suite", async () => {
  const r = await routeur({ gemini: ok("   "), claude: ok("plein") }).demander({ tours });
  assert.equal(r.fournisseur, "claude");
  assert.equal(r.passes[0].code, "reponse_invalide");
});

test("annulation : erreur « annule », pas de relais", async () => {
  const ctrl = new AbortController();
  const lent = async () => { ctrl.abort(); throw Object.assign(new Error("aborted"), { name: "AbortError" }); };
  await assert.rejects(routeur({ gemini: lent, claude: ok("non") }).demander({ tours, annulation: ctrl.signal }), (e) => e.code === "annule");
});

test("refus : signalé, pas d'erreur", async () => {
  const r = await routeur({ gemini: async () => ({ refuse: true }), claude: ok("non") }).demander({ tours });
  assert.equal(r.refuse, true);
  assert.equal(r.fournisseur, "gemini");
});

test("disponibles() et statut()", async () => {
  const ia = creerRouteurIA({ cles: { gemini: () => "", claude: "c" } });
  assert.deepEqual(await ia.disponibles(), ["claude"]);
  assert.deepEqual(ia.statut(), { gemini: false, mistral: false, claude: true });
  await assert.rejects(ia.demander({}), TypeError);
});

test("format JSON : réponse illisible, le relais prend la suite", async () => {
  let reprises = 0;
  const r = await routeur({ gemini: ok("{\"vin\": \"Chin"), claude: ok("{\"vin\": \"Chinon\"}") }).demander({ tours, format: "json", surReprise: () => reprises++ });
  assert.equal(r.fournisseur, "claude");
  assert.deepEqual(r.donnees, { vin: "Chinon" });
  assert.equal(r.passes[0].code, "reponse_invalide");
  assert.equal(reprises, 1);
});

test("format JSON : illisible partout, erreur reponse_invalide", async () => {
  await assert.rejects(routeur({ gemini: ok("pas de json"), claude: ok("toujours pas") }).demander({ tours, format: "json" }),
    (e) => e instanceof ErreurIA && e.code === "reponse_invalide" && e.details.length === 2);
});

test("délai dépassé (SDK Anthropic) : traité comme une panne réseau, relais", async () => {
  class APIConnectionTimeoutError extends Error {}
  const lent = async () => { throw new APIConnectionTimeoutError("Request timed out."); };
  const r = await routeur({ gemini: lent, claude: ok("relais") }).demander({ tours });
  assert.equal(r.fournisseur, "claude");
  assert.equal(r.passes[0].code, "reseau");
});

test("annulation pendant la pause de surcharge : arrêt immédiat", async () => {
  const ctrl = new AbortController();
  let appels = 0;
  const surcharge = async () => { appels++; setTimeout(() => ctrl.abort(), 20); throw err(503); };
  const debut = Date.now();
  await assert.rejects(routeur({ gemini: surcharge, claude: ok("non") }).demander({ tours, annulation: ctrl.signal }), (e) => e.code === "annule");
  assert.ok(Date.now() - debut < 500, "la pause de 1,2 s n'est pas attendue");
  assert.equal(appels, 1);
});
