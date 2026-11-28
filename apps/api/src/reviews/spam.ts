/**
 * Automatic content checks for reviews, which are published without an admin looking first.
 * Deliberately conservative: they stop advertising, contact details and keyboard-mashing, never
 * opinions. A review is never refused for its rating or for being negative.
 *
 * Text is always stored and rendered as plain text (React escapes it), so markup such as
 * `<script>` is harmless; it is not treated as spam here.
 */

// Bare domains only for TLDs that are not everyday words, so "lovely.Me too" (a missing space
// after a full stop) is not mistaken for a link.
const LINK =
  /\b(?:https?:\/\/|www\.)\S+|\bbit\.ly\/|\b[a-z0-9-]{2,}\.co\.in\b|\b[a-z0-9-]{2,}\.(?:com|net|org|xyz|ru|top|shop|store|link|biz|info|online|site|click)\b/i;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
/** 10+ digits, optionally separated: an Indian mobile number or similar */
const PHONE = /(?:\+?\d[\s().-]?){10,}/;
const FLOOD = /(.)\1{9,}/u;

/** Returns a customer-facing reason when the text looks like spam, otherwise null. */
export function reviewSpamReason(title: string, body: string): string | null {
  const all = `${title}\n${body}`;
  if (LINK.test(all)) return 'Please remove links and web addresses from your review.';
  if (EMAIL.test(all)) return 'Please remove e-mail addresses from your review.';
  if (PHONE.test(all)) return 'Please remove phone numbers from your review.';
  if (FLOOD.test(all)) return 'Please remove repeated characters from your review.';
  if (!/\p{L}{2,}/u.test(body)) return 'Please describe your experience in words.';
  const words = body.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length >= 12 && new Set(words).size / words.length < 0.25) {
    return 'Your review repeats the same words many times. Please describe your experience.';
  }
  return null;
}

/** Normalised form used to spot the same text pasted on several products. */
export const normaliseForDuplicateCheck = (body: string) =>
  body
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
