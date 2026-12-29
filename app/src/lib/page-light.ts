import { useEffect, useId, useState, type RefObject } from "react";
import { LIGHT, pictureLight, SMALL } from "@/lib/ground-color";
import { artworkBytes } from "@/lib/music/appearance";
import type { ThemeGround } from "@/lib/theme-ground";

/* A title's page (a film, a show, a manga, a person) is lit by its own picture. */

const pages = new Map<string, string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** The picture of the title page in front, if one is. */
export const litBy = (): string | undefined => [...pages.values()].at(-1);

export function subscribeLitBy(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePageLight(src: string | undefined | null, shown: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!src || !shown) return;
    pages.set(id, src);
    emit();
    return () => {
      pages.delete(id);
      emit();
    };
  }, [id, src, shown]);
}

/** For a page that isn't told whether it is in front: one that lies under another has no size. */
export function useLaidOut(ref: RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const look = new ResizeObserver(() => setShown(element.offsetWidth > 0));
    look.observe(element);
    return () => look.disconnect();
  }, [ref]);
  return shown;
}

/** A few hundred dots are enough, so the smallest copy will do. */
export const smallCopy = (src: string): string =>
  src
    .replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(original|[wh]\d+)\//i, "$1w300/")
    // Metahub redirects without a CORS header; the host behind it allows reading the pixels.
    .replace(/^https:\/\/images\.metahub\.space\//i, "https://live.metahub.space/");

async function dots(src: string): Promise<Uint8ClampedArray | null> {
  const blob = await artworkBytes(smallCopy(src));
  if (!blob) return null;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SMALL.width;
    canvas.height = SMALL.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, SMALL.width, SMALL.height);
    return context.getImageData(0, 0, SMALL.width, SMALL.height).data;
  } finally {
    bitmap.close();
  }
}

const KEPT = 6;
const made = new Map<string, Promise<string | null>>();

async function make(src: string, ground: ThemeGround): Promise<string | null> {
  try {
    const picture = await dots(src);
    if (!picture) return null;
    const canvas = document.createElement("canvas");
    canvas.width = LIGHT.width;
    canvas.height = LIGHT.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const image = context.createImageData(LIGHT.width, LIGHT.height);
    image.data.set(pictureLight(picture, ground.tones, ground.limit));
    context.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    const ready = new Image();
    ready.src = url;
    await ready.decode().catch(() => {});
    return url;
  } catch {
    return null;
  }
}

/** The address of the finished light, or null when the picture can't be read. */
export function lightFrom(src: string, ground: ThemeGround): Promise<string | null> {
  const key = `${ground.page}|${ground.limit}|${src}`;
  const known = made.get(key);
  if (known) {
    made.delete(key);
    made.set(key, known);
    return known;
  }
  const job = make(src, ground).then((url) => {
    // One that failed, perhaps without internet, is tried again next time.
    if (!url) made.delete(key);
    return url;
  });
  made.set(key, job);
  while (made.size > KEPT) {
    const [oldest, value] = made.entries().next().value!;
    made.delete(oldest);
    void value.then((url) => url && setTimeout(() => URL.revokeObjectURL(url), 5000));
  }
  return job;
}
