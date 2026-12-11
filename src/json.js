// Une réponse devrait être un objet JSON nu, mais Claude (sans mode JSON ici) l'entoure parfois
// d'un bloc ```json ou d'une phrase. On prend le premier bloc {...} équilibré.
export function extraireJson(texte) {
  const debut = texte.indexOf("{");
  if (debut === -1) throw new SyntaxError("Aucun JSON trouvé dans la réponse.");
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
  throw new SyntaxError("JSON incomplet dans la réponse.");
}

export function analyserJson(texte) {
  try { return JSON.parse(texte); } catch { return extraireJson(texte); }
}
