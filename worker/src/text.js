// Tokenizer shared by the data build (passages) and the worker (queries), so
// both sides stem words the same way. Same rules as R/thesis.R.
export const STOPWORDS = new Set(["a", "an", "and", "are", "as", "at", "be", "been", "by", "can", "did", "do", "does",
  "for", "from", "had", "has", "have", "how", "i", "if", "in", "into", "is", "it", "its", "of", "on",
  "or", "so", "such", "than", "that", "the", "their", "them", "then", "there", "these", "they",
  "this", "those", "to", "was", "were", "what", "when", "where", "which", "while", "who", "why",
  "will", "with", "would", "you", "your", "about", "also", "all", "any", "each", "not", "no",
  "thesis", "review", "chapter", "section", "appendix", "tell", "me", "explain", "describe"]);

export function stem(w) {
  w = w.replace(/ies$/, "y");
  if (w.length > 5) w = w.replace(/(ing|ed|es)$/, "");
  if (w.length > 3) w = w.replace(/s$/, "");
  return w;
}

export function tokens(s) {
  return String(s).toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter(w => w.length > 1 && !STOPWORDS.has(w)).map(stem);
}
