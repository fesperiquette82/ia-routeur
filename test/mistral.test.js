// Mistral : relais gratuit entre Gemini et Claude (SDK simulé).
import test from "node:test";
import assert from "node:assert/strict";
import { creerRouteurIA, ErreurIA, MODELES, PAYANTS, codeDe } from "../src/index.js";

const tours = [{ role: "user", texte: "carottes" }];
const ok = (texte) => async (req, { surTexte }) => { surTexte(texte); return {}; };
const err = (champ, statut, message = `HTTP ${statut}`) => Object.assign(new Error(message), { [champ]: statut });

function fauxMistral(capture, evenements) {
  class Mistral {
    constructor(opts) { capture.opts = opts; this.chat = { stream: async (p, o) => { capture.params = p; capture.options = o; return (async function* () { yield* evenements; })(); } }; }
  }
  return async () => ({ Mistral });
}
const ev = (content, finishReason = null) => ({ data: { choices: [{ delta: { content }, finishReason }] } });

test("Mistral est gratuit, entre Gemini et Claude en AUTO", () => {
  assert.equal(MODELES.mistral, "mistral-small-latest");
  assert.ok(!PAYANTS.includes("mistral"));
});

test("AUTO : quota Gemini épuisé, Mistral prend le relais avant Claude", async () => {
  let claude = 0;
  const ia = creerRouteurIA({ cles: { gemini: "g", mistral: "m", claude: "c" },
    fournisseurs: { gemini: async () => { throw err("status", 429); }, mistral: ok("gratuit"), claude: async () => { claude++; return {}; } } });
  const r = await ia.demander({ tours });
  assert.equal(r.fournisseur, "mistral");
  assert.deepEqual(r.passes.map((p) => p.fournisseur), ["gemini"]);
  assert.equal(claude, 0);
});

test("payant: false : Gemini puis Mistral épuisés, erreur quota sans appeler Claude", async () => {
  let claude = 0;
  const ia = creerRouteurIA({ cles: { gemini: "g", mistral: "m", claude: "c" }, payant: false,
    fournisseurs: { gemini: async () => { throw err("status", 429); }, mistral: async () => { throw err("statusCode", 429); }, claude: async () => { claude++; return {}; } } });
  await assert.rejects(ia.demander({ tours }), (e) => {
    assert.ok(e instanceof ErreurIA);
    assert.equal(e.code, "quota");
    assert.match(e.message, /Gemini : quota gratuit.*Mistral : quota gratuit/);
    return true;
  });
  assert.equal(claude, 0);
});

test("sans clé Mistral : ignoré sans bruit, Claude relaie comme avant", async () => {
  const journal = [];
  const r = await creerRouteurIA({ cles: { gemini: "g", claude: "c" }, journal: (m) => journal.push(m),
    fournisseurs: { gemini: async () => { throw err("status", 429); }, claude: ok("relais") } }).demander({ tours });
  assert.equal(r.fournisseur, "claude");
  assert.deepEqual(r.passes.map((p) => p.fournisseur), ["gemini"]);
  assert.ok(journal.some((m) => /relais par claude/.test(m)));
});

test("erreurs du SDK Mistral : statusCode et classes d'erreur reconnus", () => {
  assert.equal(codeDe(err("statusCode", 429)), "quota");
  assert.equal(codeDe(err("statusCode", 401)), "cle");
  assert.equal(codeDe(err("statusCode", 503)), "surcharge");
  class RequestAbortedError extends Error {}
  class RequestTimeoutError extends Error {}
  class ConnectionError extends Error {}
  assert.equal(codeDe(new RequestAbortedError("Request aborted by client")), "annule");
  assert.equal(codeDe(new RequestTimeoutError("Request timed out")), "reseau");
  assert.equal(codeDe(new ConnectionError("Unable to make request")), "reseau");
});

test("adaptateur Mistral : consignes, images, JSON, annulation, fin de flux", async () => {
  const cap = {};
  const ctrl = new AbortController();
  const ia = creerRouteurIA({ cles: { mistral: "mk" }, mode: "AUTO", charger: { mistral: fauxMistral(cap, [ev("{\"a\":"), ev([{ type: "thinking", thinking: [] }, { type: "text", text: "1}" }], "stop")]) } });
  const r = await ia.demander({ consignes: "JSON seulement", format: "json", temperature: 0.3, annulation: ctrl.signal,
    tours: [{ role: "user", texte: "Lis", images: [{ type: "image/jpeg", donnees: "CCCC" }] }, { role: "assistant", texte: "{}" }, { role: "user", texte: "Encore" }] });
  assert.equal(r.fournisseur, "mistral");
  assert.deepEqual(r.donnees, { a: 1 });
  assert.equal(r.tronque, false);
  assert.equal(cap.opts.apiKey, "mk");
  assert.equal(cap.params.model, "mistral-small-latest");
  assert.deepEqual(cap.params.messages[0], { role: "system", content: "JSON seulement" });
  assert.deepEqual(cap.params.messages[1].content[0], { type: "image_url", imageUrl: "data:image/jpeg;base64,CCCC" });
  assert.deepEqual(cap.params.messages[2], { role: "assistant", content: "{}" });
  assert.deepEqual(cap.params.responseFormat, { type: "json_object" });
  assert.equal(cap.params.temperature, 0.3);
  assert.equal(cap.options.fetchOptions.signal, ctrl.signal);
});

test("adaptateur Mistral : réponse tronquée", async () => {
  const ia = creerRouteurIA({ cles: { mistral: "mk" }, charger: { mistral: fauxMistral({}, [ev("abc", "length")]) } });
  assert.equal((await ia.demander({ tours })).tronque, true);
});
