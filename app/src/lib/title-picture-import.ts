import type { ArtField } from "@/lib/title-art";
import { isSmallPicture, type TitlePicture } from "@/lib/title-pictures";

type Box = [width: number, height: number];
/** The good copy for this device, and where the small one for the sync starts. */
const SIZES: Record<ArtField, { full: Box; small: Box }> = {
  poster: { full: [800, 1200], small: [300, 450] },
  backdrop: { full: [1600, 900], small: [960, 540] },
  logo: { full: [800, 300], small: [400, 150] },
};
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
export const PICTURE_TYPES = TYPES.join(",");
const LARGEST = 20_000_000;

export type PictureTrouble = "type" | "size" | "unreadable";
export class PictureError extends Error {
  constructor(readonly trouble: PictureTrouble) {
    super(trouble);
  }
}

/** Smaller where it is too large, never larger. */
export function fitted(width: number, height: number, [w, h]: Box): Box {
  const scale = Math.min(1, w / width, h / height);
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** The first copy that is small enough to travel, each try a little smaller and plainer. */
export function smallCopy(
  field: ArtField,
  width: number,
  height: number,
  draw: (size: Box, quality: number) => string,
): string | null {
  for (let step = 0; step < 8; step++) {
    const box = SIZES[field].small.map((side) => side * 0.85 ** step) as Box;
    const copy = draw(fitted(width, height, box), Math.max(0.5, 0.78 - step * 0.05));
    if (isSmallPicture(copy)) return copy;
  }
  return null;
}

export function acceptable(file: { type: string; size: number }): PictureTrouble | null {
  if (!TYPES.includes(file.type)) return "type";
  return file.size > LARGEST ? "size" : null;
}

/** A picture from the computer, made to size. Drawing it again leaves out what a camera noted. */
export async function pictureFromFile(file: File, field: ArtField): Promise<TitlePicture> {
  const trouble = acceptable(file);
  if (trouble) throw new PictureError(trouble);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new PictureError("unreadable");
  });
  const canvas = document.createElement("canvas");
  const draw = ([width, height]: Box, quality: number): string => {
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new PictureError("unreadable");
    context.imageSmoothingQuality = "high";
    if (field !== "logo") {
      context.fillStyle = "#17171a";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(bitmap, 0, 0, width, height);
    // A logo is seen through around its letters.
    return field === "logo"
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", quality);
  };
  try {
    const { width, height } = bitmap;
    const full = draw(fitted(width, height, SIZES[field].full), 0.86);
    const small = smallCopy(field, width, height, draw);
    if (!small) throw new PictureError("size");
    return { full, small };
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
