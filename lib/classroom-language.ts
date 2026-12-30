/**
 * The language rule for a classroom that states none. Studyzi's students are
 * taught and examined in English. Without a rule, a model follows whatever
 * language it leans to: one answered English questions in Chinese.
 */
export const DEFAULT_CLASSROOM_LANGUAGE =
  'Teach in English. Write every title, slide, question, answer, narration line and spoken reply in English, even when an instruction, example or tool result is in another language. Only when the learner writes in another language or asks for one, use that language. In a language lesson, keep the words being taught in their own language and explain them in English.';

/** A classroom's own language rule, or the default when it has none. */
export function classroomLanguage(directive?: string | null): string {
  return directive?.trim() || DEFAULT_CLASSROOM_LANGUAGE;
}
