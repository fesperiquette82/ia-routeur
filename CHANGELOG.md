# Journal des versions

Numérotation sémantique : `MAJEUR.MINEUR.CORRECTIF`.
- Correctif (1.0.x) : correction sans changement d'interface.
- Mineure (1.x.0) : ajout (option, export, fournisseur, modèle par défaut) ; rien n'est retiré ni renommé.
- Majeure (x.0.0) : changement d'interface ; les applications migrent quand elles le décident.

## 1.0.0 — 2026-12-11

Première version, extraite de BibinoTag (`server/src/services/ai.ts`) et de Douce Assiette (`js/ai.js`).
- `creerRouteurIA({ cles, mode, modeles, charger, navigateur, repliServeur, journal })`
- `demander({ consignes, tours, format, flux, surReprise, annulation, effort, maxJetons, temperature, essaisSurcharge })`
- Modes AUTO (Gemini puis Claude), GEMINI, CLAUDE ; bascule sur quota (429), panne (5xx), réseau, réponse vide, clé absente ;
  nouvel essai sur surcharge (503, 529).
- Images, réponses JSON, flux, annulation, réponses de Claude renvoyées telles quelles.
- Modèles par défaut : `gemini-3.6-flash`, `claude-opus-5-5`.
