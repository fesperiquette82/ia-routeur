// Les adaptateurs envoient la bonne requête aux SDK (SDK simulés).
import test from "node:test";
import assert from "node:assert/strict";
import { creerRouteurIA } from "../src/index.js";

function fauxAnthropic(capture, { stop = "end_turn" } = {}) {
  class Anthropic {
    constructor(opts) { capture.opts = opts; }
    get messages() { return this.beta.messages; }
    get beta() {
      return { messages: { stream: (params, reqOpts) => {
        capture.params = params; capture.reqOpts = reqOpts;
        const handlers = {};
        return {
          on: (ev, fn) => { handlers[ev] = fn; },
          finalMessage: async () => { handlers.text?.("Bonjour"); return { stop_reason: stop, content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "Bonjour" }] }; },
        };
      } } };
    }
  }
  return async () => ({ default: Anthropic });
}

function fauxGemini(capture, morceaux) {
  class GoogleGenAI {
    constructor(opts) { capture.opts = opts; this.models = { generateContentStream: async (p) => { capture.params = p; return (async function* () { yield* morceaux; })(); } }; }
  }
  return async () => ({ GoogleGenAI });
}

test("Claude : images, réponse précédente renvoyée telle quelle, repli serveur, navigateur", async () => {
  const cap = {};
  const ia = creerRouteurIA({ cles: { claude: "sk-ant-x" }, mode: "CLAUDE", navigateur: true, charger: { claude: fauxAnthropic(cap) } });
  const brutPrecedent = { claude: [{ type: "thinking", thinking: "", signature: "a" }, { type: "text", text: "Avant" }] };
  const r = await ia.demander({
    consignes: "Sois bref.", effort: "medium",
    tours: [
      { role: "user", texte: "Bonjour", images: [{ type: "image/jpeg", donnees: "AAAA" }] },
      { role: "assistant", texte: "Avant", brut: brutPrecedent },
      { role: "user", texte: "Et après ?" },
    ],
  });
  assert.equal(r.texte, "Bonjour");
  assert.equal(cap.opts.apiKey, "sk-ant-x");
  assert.equal(cap.opts.dangerouslyAllowBrowser, true);
  assert.equal(cap.params.model, "claude-opus-5-5");
  assert.equal(cap.params.system, "Sois bref.");
  assert.deepEqual(cap.params.output_config, { effort: "medium" });
  assert.deepEqual(cap.params.thinking, { type: "adaptive" });
  assert.equal(cap.params.fallbacks, "default");
  assert.deepEqual(cap.params.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(cap.params.messages[0].content[0].source.data, "AAAA");
  assert.equal(cap.params.messages[1].content, brutPrecedent.claude);
  assert.equal(r.brut.claude[1].text, "Bonjour");
});

test("Claude : la conversation commence par un tour utilisateur ; refus signalé", async () => {
  const cap = {};
  const ia = creerRouteurIA({ cles: { claude: "k" }, mode: "CLAUDE", repliServeur: false, modeles: { claude: "claude-sonnet-5-5" }, charger: { claude: fauxAnthropic(cap, { stop: "refusal" }) } });
  const r = await ia.demander({ tours: [{ role: "assistant", texte: "Bienvenue" }, { role: "user", texte: "Salut" }] });
  assert.equal(cap.params.messages.length, 1);
  assert.equal(cap.params.model, "claude-sonnet-5-5");
  assert.equal(cap.params.fallbacks, undefined);
  assert.equal(r.refuse, true);
});

test("Gemini : contenu, images, mode JSON, température, fin de flux", async () => {
  const cap = {};
  const morceaux = [{ text: "{\"a\":" }, { text: "1}", candidates: [{ finishReason: "STOP" }] }];
  const ia = creerRouteurIA({ cles: { gemini: "AIza" }, mode: "GEMINI", charger: { gemini: fauxGemini(cap, morceaux) } });
  const r = await ia.demander({ consignes: "JSON seulement", format: "json", temperature: 0.2,
    tours: [{ role: "user", texte: "Lis l'étiquette", images: [{ type: "image/png", donnees: "BBBB" }] }, { role: "assistant", texte: "{}" }, { role: "user", texte: "Encore" }] });
  assert.deepEqual(r.donnees, { a: 1 });
  assert.equal(cap.params.model, "gemini-3.6-flash");
  assert.equal(cap.params.config.systemInstruction, "JSON seulement");
  assert.equal(cap.params.config.responseMimeType, "application/json");
  assert.equal(cap.params.config.temperature, 0.2);
  assert.deepEqual(cap.params.contents[0].parts[0], { inlineData: { mimeType: "image/png", data: "BBBB" } });
  assert.equal(cap.params.contents[1].role, "model");
});

test("Gemini : refus de sécurité et réponse tronquée", async () => {
  const ia = (m) => creerRouteurIA({ cles: { gemini: "k" }, mode: "GEMINI", charger: { gemini: fauxGemini({}, m) } });
  assert.equal((await ia([{ text: "", candidates: [{ finishReason: "SAFETY" }] }]).demander({ tours: [{ role: "user", texte: "x" }] })).refuse, true);
  assert.equal((await ia([{ text: "abc", candidates: [{ finishReason: "MAX_TOKENS" }] }]).demander({ tours: [{ role: "user", texte: "x" }] })).tronque, true);
});
