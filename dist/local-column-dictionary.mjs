const groups = ["ab","cd","efg","hijk","lmno","pq","r","s","tu","vwxyz"];
const pending = new Map();

export async function loadColumnDictionary(names) {
  const letters = new Set(names.flatMap(name => [...name.matchAll(/[a-z]+/g)].map(([word]) => word[0])));
  const selected = groups.filter(group => [...group].some(letter => letters.has(letter)));
  const tables = await Promise.all(selected.map(group => {
    if (!pending.has(group)) {
      const asset = new URL(`./dictionary/en-ko-${group}.mjs?v=1`, import.meta.url);
      pending.set(group, import(asset.href).then(module => module.default).catch(() => {
        pending.delete(group);
        return null;
      }));
    }
    return pending.get(group);
  }));
  const byGroup = new Map(selected.map((group, i) => [group, tables[i]]));
  return {
    incomplete: tables.some(table => !table),
    get(key) {
      const group = groups.find(item => item.includes(key[0] || "!"));
      const table = byGroup.get(group);
      return table && Object.hasOwn(table, key) ? table[key] : undefined;
    },
  };
}

export const translationOptions = { sourceLanguage: "en", targetLanguage: "ko" };
export async function browserTranslationAvailability(api = globalThis.Translator) {
  if (typeof api?.availability !== "function" || typeof api?.create !== "function") return "unavailable";
  try { return await api.availability(translationOptions); }
  catch { return "unavailable"; }
}
