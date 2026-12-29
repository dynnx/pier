import type { Ears, EarsEvent } from "./made";
import { cutAudio, type MediaSource } from "./native";
import { SOUND_RATE, decodeSound, talkingSpans } from "./sound-check";
import type { Span, Timed } from "./sound-match";

/**
 * The two ways Pier hears a stretch of a film for sound-check.ts. Both read the stream a second
 * time, as Subling's made subtitles and cards do; nothing is played and nothing goes elsewhere.
 */

const HEAR_TIMEOUT_MS = 120_000;
/** Sound cuts are at most a minute (src-tauri/src/subling.rs). */
const CUT_SEC = 45;

let lastId = Date.now() + 5_000_000;

/**
 * Words with their times from this computer's speech recognition (made.ts's ears). Null when it
 * can't, or its speech files are not here yet: nothing is downloaded for this on its own.
 */
export async function hearWords(
  ears: Ears,
  job: { media: MediaSource; audioIndex: number; language: string; base: number },
  from: number,
  to: number,
): Promise<Timed[] | null> {
  const check = await ears.check(job.language).catch(() => null);
  if (!check?.ok || !check.installed) return null;
  const id = ++lastId;
  const words: Timed[] = [];
  const video = (stream: number) => stream - job.base;
  return await new Promise<Timed[] | null>((done) => {
    let finished = false;
    const finish = (result: Timed[] | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ears.stop(id);
      done(result);
    };
    const timer = setTimeout(() => finish(words.length ? words : null), HEAR_TIMEOUT_MS);
    const tell = (event: EarsEvent) => {
      switch (event.type) {
        case "words":
          if (!event.final) return;
          for (const [text, a, b] of event.words)
            words.push({ text, start: video(a), end: video(b) });
          if (video(event.to) >= to) finish(words);
          return;
        case "read":
          // Read past the end: the last words follow at once.
          return;
        case "done":
          return finish(words);
        case "failed":
          return finish(words.length ? words : null);
        default:
          return;
      }
    };
    ears
      .start(
        {
          id,
          media: job.media,
          audioIndex: job.audioIndex,
          language: job.language,
          live: false,
          start: from,
          allow: to - from + 2,
        },
        tell,
      )
      .catch(() => finish(null));
  });
}

/** Where someone talks, from plain cuts of the sound (no speech recognition needed). */
export async function hearTalking(
  media: MediaSource,
  audioIndex: number,
  from: number,
  to: number,
): Promise<Span[] | null> {
  const spans: Span[] = [];
  for (let at = from; at < to - 1; at += CUT_SEC) {
    const end = Math.min(to, at + CUT_SEC);
    const sound = await cutAudio(media, at, end, audioIndex).catch(() => null);
    if (!sound) return null;
    const samples = await decodeSound(sound).catch(() => null);
    if (!samples) return null;
    spans.push(...talkingSpans(samples, SOUND_RATE, at));
  }
  return spans;
}
