/**
 * Loads all visual sticker assets from the 6 sticker collections
 * (CAT, CHIBI, DOG, everydaylife, food, KAWAII), excluding SYSTEM and
 * Hero sky assets (sun.png / moon.png).
 */

export type StickerCollectionId = "CAT" | "CHIBI" | "DOG" | "everydaylife" | "food" | "KAWAII";

export const MAX_STICKERS = 6;

export interface StickerAsset {
  id: string;
  collection: StickerCollectionId;
  fileName: string;
  label: string;
  src: string;
}

export const STICKER_COLLECTIONS: { id: StickerCollectionId; label: string }[] = [
  { id: "CAT", label: "CAT" },
  { id: "CHIBI", label: "CHIBI" },
  { id: "DOG", label: "DOG" },
  { id: "everydaylife", label: "Everyday Life" },
  { id: "food", label: "Food" },
  { id: "KAWAII", label: "KAWAII" },
];

const COLLECTION_ORDER = new Map<string, number>(STICKER_COLLECTIONS.map((c, i) => [c.id, i]));

const CAT_TRANSPARENT_GLOB = import.meta.glob<string>("../assets/stickers/cat/*.png", {
  eager: true,
  import: "default",
});

const DOG_TRANSPARENT_GLOB = import.meta.glob<string>("../assets/stickers/dog/*.png", {
  eager: true,
  import: "default",
});

const RAW_GLOB = import.meta.glob<string>("../../IMAGE/STICKER BACKGROUND/{CHIBI,everydaylife,food,KAWAII}/*.{png,webp}", {
  eager: true,
  import: "default",
});

function formatStickerLabel(fileName: string) {
  return fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function fromTransparentGlob(glob: Record<string, string>, collection: StickerCollectionId): StickerAsset[] {
  return Object.entries(glob).map(([path, src]) => {
    const fileName = path.split("/").pop() ?? "";
    return {
      id: `${collection}/${fileName}`,
      collection,
      fileName,
      label: formatStickerLabel(fileName),
      src,
    };
  });
}

const CAT_STICKERS = fromTransparentGlob(CAT_TRANSPARENT_GLOB, "CAT");
const DOG_STICKERS = fromTransparentGlob(DOG_TRANSPARENT_GLOB, "DOG");

const FOLDER_STICKERS: StickerAsset[] = Object.entries(RAW_GLOB)
  .map(([path, src]): StickerAsset | null => {
    const parts = path.split("/");
    const fileName = parts[parts.length - 1] ?? "";
    const folder = parts[parts.length - 2] ?? "";
    if (!fileName || folder === "CAT" || folder === "DOG" || !COLLECTION_ORDER.has(folder)) return null;
    if (/^(sun|moon)\.png$/i.test(fileName)) return null;
    return {
      id: `${folder}/${fileName}`,
      collection: folder as StickerCollectionId,
      fileName,
      label: formatStickerLabel(fileName),
      src,
    };
  })
  .filter((x): x is StickerAsset => x !== null);

export const STICKERS: StickerAsset[] = [...CAT_STICKERS, ...DOG_STICKERS, ...FOLDER_STICKERS].sort((a, b) => {
  const ca = COLLECTION_ORDER.get(a.collection) ?? 99;
  const cb = COLLECTION_ORDER.get(b.collection) ?? 99;
  if (ca !== cb) return ca - cb;
  return a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: "base" });
});

export const STICKERS_BY_ID = new Map<string, StickerAsset>(STICKERS.map((s) => [s.id, s]));

export const ALL_STICKER_IDS = STICKERS.map((s) => s.id);

export const DEFAULT_STARTER_STICKERS = STICKER_COLLECTIONS.map(
  (c) => STICKERS.find((s) => s.collection === c.id)?.id,
)
  .filter((id): id is string => Boolean(id))
  .slice(0, MAX_STICKERS);
