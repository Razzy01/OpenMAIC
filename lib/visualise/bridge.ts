/**
 * The message tag shared by a Visualise composition and the app's player. Kept
 * apart from `compile.ts` so the client bundle does not pull in the KaTeX CSS
 * and embedded font the compiler carries.
 */
export const VISUALISE_BRIDGE_SOURCE = 'studyzi-visualise';
