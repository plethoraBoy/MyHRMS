/**
 * Assessment result helpers shared by the Health Assessments page and the
 * student clinical profile. Values live in the assessment `results` bag with
 * historical key aliases (`height` vs `height_cm`), so reads go through one
 * canonical accessor.
 */

type Results = Record<string, unknown> | null | undefined;

/** First present, non-empty value among `keys`. */
export function resultValue(results: Results, ...keys: string[]): string {
  if (!results) return "";
  for (const key of keys) {
    const value = results[key];
    if (value !== undefined && value !== null && value !== "") return String(value);
  }
  return "";
}

/** "171.00 cm" or "" when the assessment carries no height. */
export function formatHeight(results: Results): string {
  const raw = resultValue(results, "height_cm", "height");
  const value = Number(raw);
  return raw && !Number.isNaN(value) ? `${value.toFixed(2)} cm` : "";
}

/** "62.40 kg" or "" when the assessment carries no weight. */
export function formatWeight(results: Results): string {
  const raw = resultValue(results, "weight_kg", "weight");
  const value = Number(raw);
  return raw && !Number.isNaN(value) ? `${value.toFixed(2)} kg` : "";
}

/** Stored BMI, else derived from height and weight; "" when neither exists. */
export function formatBmi(results: Results): string {
  const stored = resultValue(results, "bmi");
  if (stored && !Number.isNaN(Number(stored))) return Number(stored).toFixed(2);
  const heightCm = Number(resultValue(results, "height_cm", "height"));
  const weightKg = Number(resultValue(results, "weight_kg", "weight"));
  if (heightCm > 0 && weightKg > 0) {
    return (weightKg / (heightCm / 100) ** 2).toFixed(2);
  }
  return "";
}

/** Camp recorded on the assessment, when the results bag carries one. */
export function assessmentCamp(results: Results): string {
  return resultValue(results, "camp_name");
}
