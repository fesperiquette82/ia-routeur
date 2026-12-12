# ia-routeur

Un seul point d'entrée pour « demander à l'IA », partagé par BibinoTag et Douce Assiette.
Gemini d'abord, Mistral ensuite (offres gratuites), Claude en dernier relais (payant). Navigateur et Node, sans dépendance obligatoire.

## Modes

| Mode | Fournisseurs | Usage |
| --- | --- | --- |
| `AUTO` (défaut) | Gemini, puis Mistral, puis Claude | gratuit tant que le quota de Gemini ou de Mistral tient |
| `GEMINI` | Gemini | jamais payant |
| `CLAUDE` | Claude | payant à l'usage, sans plafond |

Règles de bascule :
- **429** (quota épuisé), **5xx**, **réseau**, **réponse vide**, **pas de clé** : on passe au fournisseur suivant ;
- **503 / 529** (surcharge) : nouvel essai après une courte pause, puis le suivant ;
- un fournisseur **sans clé** est ignoré sans bruit (il n'apparaît pas dans `passes`) ;
- **400, 401, 403** (demande ou clé invalide) : arrêt, un autre fournisseur n'y changerait rien.

Quota épuisé (429) : le fournisseur est mis en pause jusqu'à l'heure de reprise (délai annoncé, ou minuit heure du Pacifique
pour un quota quotidien de Gemini). Pendant la pause, il n'est plus sollicité : relais direct en AUTO, erreur immédiate
`quota` sinon, avec `reprise` (heure de reprise). La pause est gardée en mémoire par le routeur (perdue au rechargement de la page).
Désactivable avec `memoireQuota: false`.

Si tout échoue, l'erreur rapportée est la plus parlante : le « quota épuisé » du premier fournisseur plutôt que l'erreur du relais.

## Sans aucun coût : `payant: false`

Un abonnement claude.ai ne couvre pas l'API : une clé API Claude est facturée à l'usage, à part.
Pour être sûr de ne jamais rien payer :

```js
const ia = creerRouteurIA({ cles: { gemini: cleGemini, mistral: cleMistral }, payant: false });
```

- `payant: false` retire les fournisseurs de `PAYANTS` (Claude) de tous les modes, même si une clé Claude traîne quelque part ;
  `statut().claude` vaut alors `false` et le mode `CLAUDE` échoue (code `non_configure`) sans aucun appel.
- La clé Gemini doit venir d'un projet Google Cloud **sans facturation activée** : sinon, son usage est facturé.
- La clé Mistral doit venir de l'offre gratuite **Experiment** de La Plateforme (numéro de téléphone vérifié, sans carte
  bancaire) : les demandes peuvent alors servir à entraîner les modèles de Mistral (désactivable dans ses réglages de données).
- Avec les deux clés, Mistral prend le relais quand le quota de Gemini est épuisé ; `demander` n'échoue qu'une fois les deux épuisés.
- Quand le quota gratuit est épuisé, `demander` échoue (code `quota`, `erreur.reprise` = heure de reprise) jusqu'à sa remise à zéro.

## Interface

```js
import { creerRouteurIA, MODES, ErreurIA } from "ia-routeur";

const ia = creerRouteurIA({
  cles: { gemini: process.env.GEMINI_API_KEY, mistral: process.env.MISTRAL_API_KEY, claude: () => lireCleClaude() }, // texte ou fonction
  mode: () => reglageUtilisateur(),        // "AUTO" | "GEMINI" | "CLAUDE", ou fonction (même asynchrone)
  modeles: { claude: "claude-sonnet-5-5" }, // facultatif : remplace les modèles par défaut (MODELES)
  payant: false,                            // facultatif : jamais de fournisseur payant (défaut : true)
  memoireQuota: true,                       // facultatif : pause après un quota épuisé (défaut : true)
  journal: console.warn,                    // facultatif : bascules et échecs
});

const r = await ia.demander({
  consignes: "Tu es sommelier…",
  tours: [
    { role: "user", texte: "Lis cette étiquette", images: [{ type: "image/jpeg", donnees: base64 }] },
  ],
  format: "json",                  // "texte" (défaut) ou "json" : réponse analysée dans r.donnees
  flux: (morceau) => afficher(morceau), // facultatif : réponse au fil de l'eau
  surReprise: () => effacer(),     // facultatif : un fournisseur a échoué en cours de route, le suivant reprend
  annulation: controleur.signal,   // facultatif
  effort: "low",                   // Claude : low | medium | high | xhigh | max
  maxJetons: 16000,                // Claude : plafond de la réponse, réflexion comprise
  temperature: 0.2,                // Gemini et Mistral
  essaisSurcharge: 1,
});
// r = { texte, donnees, fournisseur: "gemini" | "mistral" | "claude", refuse, tronque, passes: [{ fournisseur, code, message }], brut }
```

Conversation : remettre la réponse dans l'historique avec son `brut`, pour que Claude retrouve ses blocs de réflexion :
`tours.push({ role: "assistant", texte: r.texte, brut: r.brut })`.

Erreurs : `ErreurIA` avec `code` (`quota`, `cle`, `credit`, `surcharge`, `panne`, `reseau`, `reponse_invalide`, `non_configure`, `annule`, `autre`),
`statut` (HTTP), `reprise` (quota épuisé : heure de reprise en ms, sinon `null`), `message` en français, `details` (un élément par fournisseur essayé) et `cause` (erreur d'origine).

Autres exports : `MODES`, `MODELES`, `PAYANTS`, `LIBELLES`, `estMode`, `codeDe`, `decrireErreur`, `estIndisponible`, `estSurcharge`, `journalErreur`, `analyserJson`.

## Installation

### Node (BibinoTag)

```bash
npm install github:fesperiquette82/ia-routeur#v1.1.0 @google/genai @mistralai/mistralai
```

### Navigateur sans compilation (Douce Assiette)

Copier `dist/ia-routeur.mjs` dans `vendor/`, avec les SDK construits pour le navigateur, puis :

```js
import { creerRouteurIA } from "./vendor/ia-routeur.mjs";
const ia = creerRouteurIA({
  cles: { gemini: () => localStorage.getItem("cleGemini"), mistral: () => localStorage.getItem("cleMistral") },
  navigateur: true,
  payant: false,
  charger: { gemini: () => import("./vendor/google-genai.mjs"), mistral: () => import("./vendor/mistral-sdk.mjs") },
});
```

## Stabilité et mises à jour

- L'interface ci-dessus est un contrat : on ajoute, on ne retire ni ne renomme rien sans version majeure.
  `test/interface.test.js` échoue si un export disparaît.
- Chaque version est une étiquette git (`v1.0.0`, `v1.1.0`…) décrite dans `CHANGELOG.md`.
- Dans chaque application, Dependabot ouvre une demande de fusion à chaque nouvelle version ; les tests de
  l'application tournent dessus avant la fusion.

## Développement

```bash
npm test        # tests (fournisseurs simulés, aucun appel réel)
npm run build   # dist/ia-routeur.mjs
```
