# Journal des versions

Numérotation sémantique : `MAJEUR.MINEUR.CORRECTIF`.
- Correctif (1.0.x) : correction sans changement d'interface.
- Mineure (1.x.0) : ajout (option, export, fournisseur, modèle par défaut) ; rien n'est retiré ni renommé.
- Majeure (x.0.0) : changement d'interface ; les applications migrent quand elles le décident.

## 1.1.0 — 2026-12-12

Ajouts, sans rien retirer ni renommer.
- Nouveau fournisseur **Mistral** (offre gratuite « Experiment », modèle par défaut `mistral-small-latest`, images et
  mode JSON) : en AUTO, il prend le relais de Gemini avant Claude. Clé `cles.mistral`, SDK `@mistralai/mistralai`
  (dépendance facultative, `charger.mistral` dans le navigateur). Sans clé Mistral, rien ne change.
- Un fournisseur sans clé n'apparaît plus dans `passes` (il est ignoré sans bruit) ; `statut()` renvoie aussi `mistral`.
- Option `payant` (défaut `true`) : `payant: false` garantit qu'aucun fournisseur payant (nouvel export `PAYANTS`,
  aujourd'hui Claude) n'est appelé, quel que soit le mode ; `statut()` le reflète.
- Mémoire du quota épuisé (option `memoireQuota`, défaut `true`) : après un 429, le fournisseur n'est plus sollicité avant
  l'heure de reprise (délai annoncé, ou minuit heure du Pacifique pour un quota quotidien de Gemini). En AUTO, relais direct ;
  sinon, erreur `quota` immédiate.
- `ErreurIA.reprise` : heure de reprise quand le quota est épuisé ; le message indique « Retour prévu vers HH:MM ».

## 1.0.1 — 2026-12-12

Corrections, sans changement d'interface.
- `format: "json"` : une réponse JSON illisible ou tronquée passe au fournisseur suivant (code `reponse_invalide`)
  au lieu d'arrêter la demande.
- Délai de réponse dépassé (ex. `APIConnectionTimeoutError` du SDK Anthropic) : classé `reseau`, donc relais.
- Annulation pendant la pause qui suit une surcharge : prise en compte tout de suite, sans attendre la fin de la pause.

## 1.0.0 — 2026-12-11

Première version, extraite de BibinoTag (`server/src/services/ai.ts`) et de Douce Assiette (`js/ai.js`).
- `creerRouteurIA({ cles, mode, modeles, charger, navigateur, repliServeur, journal })`
- `demander({ consignes, tours, format, flux, surReprise, annulation, effort, maxJetons, temperature, essaisSurcharge })`
- Modes AUTO (Gemini puis Claude), GEMINI, CLAUDE ; bascule sur quota (429), panne (5xx), réseau, réponse vide, clé absente ;
  nouvel essai sur surcharge (503, 529).
- Images, réponses JSON, flux, annulation, réponses de Claude renvoyées telles quelles.
- Modèles par défaut : `gemini-3.6-flash`, `claude-opus-5-5`.
