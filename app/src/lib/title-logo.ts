import { setTitleArt, titleArt, useTitleArt } from "./title-art";

export const getTitleLogo = (metaId: string): string | undefined => titleArt(metaId, "logo");
export const setTitleLogo = (metaId: string, url: string): boolean =>
  setTitleArt([metaId], "logo", url);
export const clearTitleLogo = (metaId: string): boolean => setTitleArt([metaId], "logo", null);
export const useTitleLogo = (metaId: string | undefined): string | undefined =>
  useTitleArt(metaId, "logo");
