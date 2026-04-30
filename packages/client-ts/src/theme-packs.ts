export type ThemePackTokens = {
  light?: Record<string, string>;
  dark?: Record<string, string>;
};

export type ThemePack = {
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  preview?: string;
  iconUrl?: string;
  bannerUrl?: string;
  tokens?: ThemePackTokens;
  css?: string;
  cssUrl?: string;
};

export type ThemePackIndex = {
  packs: Array<ThemePack>;
};

export const normalizeThemePacks = (index: ThemePackIndex, assetBase: string): Array<ThemePack> => {
  return (index.packs || []).map((pack) => ({
    ...pack,
    iconUrl:
      pack.iconUrl && pack.iconUrl.startsWith("/") && assetBase
        ? `${assetBase}${pack.iconUrl}`
        : pack.iconUrl,
    bannerUrl:
      pack.bannerUrl && pack.bannerUrl.startsWith("/") && assetBase
        ? `${assetBase}${pack.bannerUrl}`
        : pack.bannerUrl,
    cssUrl:
      pack.cssUrl && pack.cssUrl.startsWith("/") && assetBase
        ? `${assetBase}${pack.cssUrl}`
        : pack.cssUrl,
  }));
};
