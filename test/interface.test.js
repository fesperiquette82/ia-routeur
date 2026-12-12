// Contrat de l'interface : ce test échoue si on retire ou renomme un export.
// Ajouter un export est permis (version mineure) ; en retirer un demande une version majeure.
import test from "node:test";
import assert from "node:assert/strict";
import * as ia from "../src/index.js";

const V1 = ["ErreurIA", "LIBELLES", "MODELES", "MODES", "NonConfigure", "analyserJson", "codeDe", "creerRouteurIA", "decrireErreur", "estIndisponible", "estMode", "estSurcharge", "journalErreur"];

const V1_1 = ["PAYANTS"];

test("exports ajoutés en 1.1", () => {
  for (const nom of V1_1) assert.ok(nom in ia, `export manquant : ${nom}`);
});

test("tous les exports de la v1 sont présents", () => {
  for (const nom of V1) assert.ok(nom in ia, `export manquant : ${nom}`);
  assert.deepEqual(Object.keys(ia.MODES), ["AUTO", "GEMINI", "CLAUDE"]);
  assert.deepEqual(Object.keys(ia.creerRouteurIA({ cles: {} })).sort(), ["demander", "disponibles", "statut"]);
});
