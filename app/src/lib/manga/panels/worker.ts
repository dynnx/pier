import { findPanels, lookSize, type PagePanels } from "./find";

export type PanelRequest = { id: number; blob: Blob };
export type PanelAnswer = { id: number; page: PagePanels | null };

self.onmessage = async ({ data: { id, blob } }: MessageEvent<PanelRequest>) => {
  let page: PagePanels | null = null;
  try {
    const picture = await createImageBitmap(blob);
    const { width, height } = picture;
    const look = lookSize(width, height);
    const canvas = new OffscreenCanvas(look.width, look.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.imageSmoothingQuality = "medium";
      ctx.drawImage(picture, 0, 0, look.width, look.height);
      const { data } = ctx.getImageData(0, 0, look.width, look.height);
      page = { width, height, boxes: findPanels(data, look.width, look.height) };
    }
    picture.close();
  } catch {
    /* the page is shown whole */
  }
  self.postMessage({ id, page } satisfies PanelAnswer);
};
