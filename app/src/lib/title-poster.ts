import { setTitleArt, titleArt, useTitleArt } from "./title-art";

export const getTitlePoster = (metaId: string): string | undefined => titleArt(metaId, "poster");
export const setTitlePoster = (metaId: string, url: string): boolean =>
  setTitleArt([metaId], "poster", url);
export const clearTitlePoster = (metaId: string): boolean => setTitleArt([metaId], "poster", null);
export const useTitlePoster = (metaId: string | undefined): string | undefined =>
  useTitleArt(metaId, "poster");
