/**
 * The teacher's "Show me visually" offer.
 *
 * When the classroom director hands the turn back with `cue_user` and the
 * student asks to see an idea, or seems stuck on one a picture would explain,
 * it may name a `visualiseTopic`. That travels to the classroom as one more reply chip, so it
 * reuses the existing cue_user event, buffer and persistence unchanged: the chip
 * label carries a marker the UI recognises, shows as "Show me visually", and
 * instead of sending a message makes a video scene after the current slide
 * (the step-by-step board where videos are not switched on).
 *
 * Every consumer bounds a chip label to 60 characters, so the topic is cut to
 * fit after the marker.
 */

/** U+2063 (invisible separator) keeps the marker out of anything a model would write. */
const OFFER_PREFIX = `${String.fromCharCode(0x2063)}visualise:`;
const MAX_LABEL = 60;

export function encodeVisualiseOffer(topic: string): string | undefined {
  const clean = topic
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL - OFFER_PREFIX.length)
    .trim();
  return clean ? `${OFFER_PREFIX}${clean}` : undefined;
}

export function isVisualiseOffer(label: string): boolean {
  return label.startsWith(OFFER_PREFIX);
}

/** The topic of an offer chip, or `undefined` for an ordinary reply. */
export function parseVisualiseOffer(label: string): string | undefined {
  if (!isVisualiseOffer(label)) return undefined;
  return label.slice(OFFER_PREFIX.length).trim() || undefined;
}
