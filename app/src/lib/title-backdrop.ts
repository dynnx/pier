import { setTitleArt, titleArt, useTitleArt } from "./title-art";

export const getTitleBackdrop = (metaId: string): string | undefined =>
  titleArt(metaId, "backdrop");
export const setTitleBackdrop = (metaId: string, url: string): boolean =>
  setTitleArt([metaId], "backdrop", url);
export const clearTitleBackdrop = (metaId: string): boolean =>
  setTitleArt([metaId], "backdrop", null);
export const useTitleBackdrop = (metaId: string | undefined): string | undefined =>
  useTitleArt(metaId, "backdrop");
