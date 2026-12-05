// One place that talks to the AI (Google Gemini, free key from Google AI Studio), called straight from the browser.
// Only the text you pass in is sent. The key is the user's own and is stored encrypted in the data file.
export const AI_MODEL = 'gemini-2.5-flash';
export async function askAI(key, system, user, { max = 800, json = false } = {}) {
  if (!key) throw new Error('Add your free Gemini key in Settings › Price settings first.');
  const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { maxOutputTokens: max, temperature: 0.2, thinkingConfig: { thinkingBudget: 0 }, ...(json ? { responseMimeType: 'application/json' } : {}) } };
  let r; try { r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + AI_MODEL + ':generateContent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) }); }
  catch { throw new Error('Could not reach the AI service. Check your internet connection.'); }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(r.status === 400 || r.status === 401 || r.status === 403 ? 'The Gemini key was not accepted. Check it in Settings › Price settings.' : r.status === 429 ? 'The free Gemini limit was reached for now. Try again in a minute.' : (j && j.error && j.error.message) || 'AI service error ' + r.status);
  const c = j && j.candidates && j.candidates[0], text = c && c.content && Array.isArray(c.content.parts) ? c.content.parts.map(p => p.text || '').join('\n').trim() : '';
  if (!text) throw new Error('The AI service sent an empty answer.');
  return text;
}
