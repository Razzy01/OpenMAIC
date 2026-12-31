/**
 * The message tag shared by a Visualise composition and the app's player. Kept
 * apart from `compile.ts` so the client bundle does not pull in the KaTeX CSS
 * and embedded font the compiler carries.
 */
export const VISUALISE_BRIDGE_SOURCE = 'studyzi-visualise';

/**
 * The message the classroom posts to a Visualise scene's frame when the lecture
 * pauses or plays (`{ type, mode }`, mode as the playback engine names it).
 */
export const VISUALISE_PLAYBACK = 'VISUALISE_PLAYBACK';
