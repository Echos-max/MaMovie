export function parseConfigJson(text: string): unknown {
  try { return JSON.parse(text); } catch {
    // Some configuration editors emit JSON with comments and trailing commas.
    // Match strings first so URLs and script contents are left intact.
    const clean = text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
      token => token.startsWith('"') ? token : ' ');
    return JSON.parse(clean.replace(/"(?:[^"\\]|\\.)*"|,\s*(?=[}\]])/g,
      token => token.startsWith('"') ? token : ''));
  }
}
