// payant: false (aucun coût) et mémoire du quota épuisé.
import test from "node:test";
import assert from "node:assert/strict";
import { creerRouteurIA, ErreurIA, PAYANTS } from "../src/index.js";
import { dureePause, jusquAMinuitPacifique } from "../src/quota.js";

const tours = [{ role: "user", texte: "carottes" }];
const ok = (texte) => async (req, { surTexte }) => { surTexte(texte); return {}; };
const quota = (message = "HTTP 429") => Object.assign(new Error(message), { status: 429 });
const compteur = (fn) => { const f = async (...a) => { f.appels++; return fn(...a); }; f.appels = 0; return f; };

test("PAYANTS : Claude est payant, Gemini non", () => {
  assert.deepEqual([...PAYANTS], ["claude"]);
});

test("payant: false — Claude n'est jamais appelé en AUTO, même avec une clé", async () => {
  const claude = compteur(ok("payant"));
  const ia = creerRouteurIA({ cles: { gemini: "g", claude: "c" }, payant: false, fournisseurs: { gemini: async () => { throw quota(); }, claude } });
  await assert.rejects(ia.demander({ tours }), (e) => e instanceof ErreurIA && e.code === "quota");
  assert.equal(claude.appels, 0);
  assert.deepEqual(await ia.disponibles(), ["gemini"]);
  assert.deepEqual(ia.statut(), { gemini: true, mistral: false, claude: false });
});

test("payant: false — le mode CLAUDE échoue sans appel", async () => {
  const claude = compteur(ok("payant"));
  const ia = creerRouteurIA({ cles: { claude: "c" }, mode: "CLAUDE", payant: () => false, fournisseurs: { claude } });
  await assert.rejects(ia.demander({ tours }), (e) => e.code === "non_configure" && /payant/.test(e.message));
  assert.equal(claude.appels, 0);
});

test("payant par défaut : comportement inchangé (relais par Claude)", async () => {
  const ia = creerRouteurIA({ cles: { gemini: "g", claude: "c" }, fournisseurs: { gemini: async () => { throw quota(); }, claude: ok("relais") } });
  assert.equal((await ia.demander({ tours })).fournisseur, "claude");
});

test("mémoire du quota : Gemini n'est plus appelé pendant la pause, erreur immédiate avec l'heure de reprise", async () => {
  const gemini = compteur(async () => { throw quota('{"retryDelay": "30s"}'); });
  const ia = creerRouteurIA({ cles: { gemini: "g" }, mode: "GEMINI", fournisseurs: { gemini } });
  const avant = Date.now();
  await assert.rejects(ia.demander({ tours }), (e) => e.code === "quota" && e.reprise >= avant + 29_000);
  await assert.rejects(ia.demander({ tours }), (e) => {
    assert.equal(e.code, "quota");
    assert.equal(e.statut, 429);
    assert.ok(e.reprise >= avant + 29_000 && e.reprise <= Date.now() + 31_000);
    assert.match(e.message, /quota gratuit épuisé.*Retour prévu vers \d\d:\d\d/);
    return true;
  });
  assert.equal(gemini.appels, 1);
});

test("mémoire du quota : en AUTO, relais direct par Claude sans réessayer Gemini", async () => {
  const gemini = compteur(async () => { throw quota(); });
  const journal = [];
  const ia = creerRouteurIA({ cles: { gemini: "g", claude: "c" }, journal: (m) => journal.push(m), fournisseurs: { gemini, claude: ok("relais") } });
  await ia.demander({ tours });
  const r = await ia.demander({ tours });
  assert.equal(r.fournisseur, "claude");
  assert.equal(r.passes[0].code, "quota");
  assert.equal(gemini.appels, 1);
  assert.ok(journal.some((m) => /en pause/.test(m)));
});

test("memoireQuota: false — Gemini est redemandé à chaque fois", async () => {
  const gemini = compteur(async () => { throw quota(); });
  const ia = creerRouteurIA({ cles: { gemini: "g" }, mode: "GEMINI", memoireQuota: false, fournisseurs: { gemini } });
  await assert.rejects(ia.demander({ tours }));
  await assert.rejects(ia.demander({ tours }));
  assert.equal(gemini.appels, 2);
});

test("durée de pause : retryDelay, quota quotidien, en-tête retry-after, défaut", () => {
  const t = Date.UTC(2026, 11, 12, 20, 0, 0); // 12:00 à Los Angeles (UTC-8)
  assert.equal(jusquAMinuitPacifique(t), 12 * 3600_000);
  assert.equal(dureePause(quota('\\"retryDelay\\": \\"41.5s\\"'), t), 41_500);
  assert.equal(dureePause(quota('"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier", "retryDelay": "20s"'), t), 12 * 3600_000);
  assert.equal(dureePause(Object.assign(quota(), { headers: new Headers({ "retry-after": "90" }) }), t), 90_000);
  assert.equal(dureePause(quota(), t), 60_000);
});
