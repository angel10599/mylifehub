import assert from "node:assert/strict";
import { emptyState } from "../src/data/mock";
import {
  MAX_SINGLE_FILE_BYTES,
  MAX_USER_STORAGE_BYTES,
  MAX_ENCODED_PAYLOAD_CHARS,
  StorageQuotaError,
  canFitUpload,
  decodedLengthOfPayload,
  extractMimeType,
  fileIdFromRef,
  formatFileSize,
  formatQuotaSummary,
  imageBytes,
  isBase64Image,
  isFileRef,
  isStorableImage,
  migrationFileId,
  payloadFingerprint,
  storedDataFingerprint,
  toFileRef,
  validateBackupImages,
} from "../src/data/storageQuota";
import {
  clearAllData,
  deleteUploadedFile,
  exportData,
  getState,
  getStorageState,
  importData,
  remove,
  resetToSample,
  resolveImageSrc,
  saveItemImage,
  upsert,
} from "../src/data/store";
import type { Goal, SavingsGoal, WishItem } from "../src/data/types";

/** File signatures ("magic bytes") of the supported image types. */
const IMAGE_SIGNATURES: Record<"jpeg" | "png" | "gif" | "webp", number[]> = {
  jpeg: [0xff, 0xd8, 0xff, 0xe0],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  gif: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  webp: [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
};
/** A data URL whose image is exactly `bytes` bytes (all sizes are actual image bytes). */
function makeBase64Image(bytes: number, mime: "jpeg" | "png" | "gif" | "webp" = "jpeg"): string {
  const buf = Buffer.alloc(bytes, 0x41);
  Buffer.from(IMAGE_SIGNATURES[mime]).copy(buf, 0, 0, Math.min(bytes, IMAGE_SIGNATURES[mime].length));
  return `data:image/${mime};base64,` + buf.toString("base64");
}

export async function runAllStorageQuotaTests() {
  // 1. Formatting and byte calculation
  assert.equal(formatQuotaSummary(0), "0 MiB / 5 MiB");
  assert.equal(formatQuotaSummary(Math.round(2.4 * 1024 * 1024)), "2.4 MiB / 5 MiB");
  assert.equal(formatQuotaSummary(MAX_USER_STORAGE_BYTES), "5 MiB / 5 MiB");
  assert.equal(formatFileSize(500), "500 B");
  assert.equal(formatFileSize(15 * 1024), "15 KiB");
  assert.equal(formatFileSize(MAX_SINGLE_FILE_BYTES), "732 KiB");
  assert.equal(formatFileSize(2 * 1024 * 1024), "2.00 MiB");

  const sampleImg = makeBase64Image(1024, "png");
  // Sizes are actual image bytes, not the length of the base64 text (about 4/3 of it).
  assert.equal(imageBytes(sampleImg), 1024);
  assert.ok(sampleImg.length > 1024 * 1.33);
  assert.equal(decodedLengthOfPayload("AAAA"), 3);
  assert.equal(decodedLengthOfPayload("AAA="), 2);
  assert.equal(decodedLengthOfPayload("AA=="), 1);
  assert.equal(imageBytes(makeBase64Image(MAX_SINGLE_FILE_BYTES)), 750_000);
  assert.equal(makeBase64Image(MAX_SINGLE_FILE_BYTES).split(",")[1].length, MAX_ENCODED_PAYLOAD_CHARS);
  assert.equal(isStorableImage(sampleImg), true);
  assert.equal(isStorableImage("data:image/png;base64,AAA"), false); // not padded to a multiple of 4
  assert.equal(isStorableImage("data:image/png;base64,AA=A"), false); // padding in the middle
  // The content must be an image of the declared type (file signature / "magic bytes").
  for (const mime of ["jpeg", "png", "gif", "webp"] as const) {
    assert.equal(isStorableImage(makeBase64Image(2_000, mime)), true, `valid ${mime}`);
  }
  const textPayload = Buffer.from("plain text, not an image at all".padEnd(300, ".")).toString("base64");
  assert.equal(isStorableImage(`data:image/png;base64,${textPayload}`), false, "text labelled PNG");
  assert.equal(isStorableImage(`data:image/jpeg;base64,${textPayload}`), false, "text labelled JPEG");
  const swapMime = (dataUrl: string, mime: string) => dataUrl.replace(/^data:image\/[a-z]+;/, `data:image/${mime};`);
  assert.equal(isStorableImage(swapMime(makeBase64Image(2_000, "png"), "jpeg")), false, "PNG labelled JPEG");
  assert.equal(isStorableImage(swapMime(makeBase64Image(2_000, "jpeg"), "png")), false, "JPEG labelled PNG");
  assert.equal(isStorableImage(swapMime(makeBase64Image(2_000, "gif"), "webp")), false, "GIF labelled WebP");
  assert.equal(isStorableImage(swapMime(makeBase64Image(2_000, "webp"), "gif")), false, "WebP labelled GIF");
  const wave = Buffer.alloc(300, 0);
  wave.write("RIFF\0\0\0\0WAVEfmt ", "latin1");
  assert.equal(isStorableImage(`data:image/webp;base64,${wave.toString("base64")}`), false, "RIFF audio labelled WebP");
  assert.equal(isStorableImage(swapMime(makeBase64Image(2_000, "jpeg"), "jpg")), true, "image/jpg is read as JPEG");
  // Fingerprints notice any change of a stored image's content, and match for both stored forms.
  const fpImg = makeBase64Image(3_000, "png");
  const fpPayload = fpImg.split(",")[1];
  assert.equal(payloadFingerprint(fpPayload), payloadFingerprint(fpPayload));
  assert.equal(storedDataFingerprint(fpImg), payloadFingerprint(fpPayload));
  assert.equal(storedDataFingerprint(fpPayload), payloadFingerprint(fpPayload));
  const oneCharChanged = fpPayload.slice(0, 100) + (fpPayload[100] === "A" ? "B" : "A") + fpPayload.slice(101);
  assert.notEqual(payloadFingerprint(oneCharChanged), payloadFingerprint(fpPayload));
  assert.notEqual(payloadFingerprint(makeBase64Image(3_000, "jpeg").split(",")[1]), payloadFingerprint(fpPayload));
  // A backup holding a mislabelled or non-image picture is refused before anything changes.
  const badBackup = validateBackupImages({ savings: [{ image: `data:image/png;base64,${textPayload}` }], wishlist: [], goals: [] } as never);
  assert.equal(badBackup.ok, false);
  // Migration file ids are stable per record (so an interrupted migration reuses its file) and valid.
  assert.equal(migrationFileId("savings", "s 1/x"), migrationFileId("savings", "s 1/x"));
  assert.notEqual(migrationFileId("savings", "s1"), migrationFileId("goals", "s1"));
  assert.match(migrationFileId("wishlist", "a".repeat(200)), /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(isBase64Image(sampleImg), true);
  assert.equal(extractMimeType(sampleImg), "image/png");
  assert.equal(isBase64Image("https://example.com/a.jpg"), false);
  assert.equal(isFileRef(toFileRef("img_123")), true);
  assert.equal(fileIdFromRef(toFileRef("img_123")), "img_123");
  assert.equal(isFileRef("file:bad/path"), false);

  // 2. Boundary checks for canFitUpload
  assert.equal(canFitUpload(MAX_USER_STORAGE_BYTES - 500_000, 500_000).ok, true);
  assert.equal(canFitUpload(MAX_USER_STORAGE_BYTES - 500_000, 500_001).ok, false);
  // In-place replacement of a 600 KB file when near the 5 MB ceiling succeeds
  assert.equal(canFitUpload(MAX_USER_STORAGE_BYTES - 100_000, 700_000, 600_000).ok, true);
  // Single file exceeding MAX_SINGLE_FILE_BYTES is rejected even if quota has room
  assert.equal(canFitUpload(0, MAX_SINGLE_FILE_BYTES + 1).ok, false);

  // 3. Backup image validation
  const okBackup = {
    ...emptyState(),
    savings: [{ id: "s1", name: "Trip", target: 100, color: "#000", icon: "plane", history: [], achieved: false, createdAt: new Date().toISOString(), image: makeBase64Image(400_000) }],
    wishlist: [{ id: "w1", name: "Item", price: 10, category: "other", priority: "low", purchased: false, createdAt: new Date().toISOString(), image: makeBase64Image(400_000) }],
    goals: [],
  };
  assert.equal(validateBackupImages(okBackup).ok, true);

  const tooBigTotalBackup = {
    ...emptyState(),
    savings: Array.from({ length: 8 }, (_, i) => ({
      id: `s_${i}`,
      name: `Goal ${i}`,
      target: 100,
      color: "#000",
      icon: "plane",
      history: [],
      achieved: false,
      createdAt: new Date().toISOString(),
      image: makeBase64Image(700_000),
    })),
    wishlist: [],
    goals: [],
  };
  const rejectedTotal = validateBackupImages(tooBigTotalBackup);
  assert.equal(rejectedTotal.ok, false);
  assert.ok(rejectedTotal.error?.includes("exceeds"));

  const tooBigSingleBackup = {
    ...emptyState(),
    savings: [],
    wishlist: [],
    goals: [
      {
        id: "g_big",
        title: "Huge",
        category: "personal" as const,
        startDate: "2026-12-01",
        milestones: [],
        manualProgress: 0,
        status: "active" as const,
        createdAt: new Date().toISOString(),
        image: makeBase64Image(MAX_SINGLE_FILE_BYTES + 100),
      },
    ],
  };
  assert.equal(validateBackupImages(tooBigSingleBackup).ok, false);

  // 4. End-to-end store lifecycle in local mode
  await clearAllData();
  assert.equal(getStorageState().quota.usedBytes, 0);
  assert.equal(getStorageState().quota.fileCount, 0);

  // Cancelled upload: saveItemImage is never called, so usedBytes remains 0
  assert.equal(getStorageState().quota.usedBytes, 0);

  // Create savings goal with image
  const imgA = makeBase64Image(500_000);
  const savingsId = "sav_test_1";
  const refA = await saveItemImage({
    parentKind: "savings",
    parentId: savingsId,
    prevImage: undefined,
    nextImage: imgA,
    label: "Laptop fund",
  });
  assert.ok(refA && isFileRef(refA));
  assert.equal(resolveImageSrc(refA), imgA);
  assert.equal(getStorageState().quota.usedBytes, 500_000);
  assert.equal(getStorageState().quota.fileCount, 1);

  const savGoal: SavingsGoal = {
    id: savingsId,
    name: "Laptop fund",
    target: 1000,
    image: refA,
    color: "#9a86e6",
    icon: "laptop",
    history: [],
    achieved: false,
    createdAt: new Date().toISOString(),
  };
  upsert("savings", savGoal);

  // Create wishlist item with image
  const imgB = makeBase64Image(600_000);
  const wishId = "wish_test_1";
  const refB = await saveItemImage({
    parentKind: "wishlist",
    parentId: wishId,
    prevImage: undefined,
    nextImage: imgB,
    label: "Camera",
  });
  assert.ok(refB && isFileRef(refB));
  assert.equal(getStorageState().quota.usedBytes, 1_100_000);
  assert.equal(getStorageState().quota.fileCount, 2);

  const wishItem: WishItem = {
    id: wishId,
    name: "Camera",
    price: 500,
    image: refB,
    category: "electronics",
    priority: "medium",
    purchased: false,
    createdAt: new Date().toISOString(),
  };
  upsert("wishlist", wishItem);

  // Replace savings image (500 KB -> 300 KB): total becomes 900 KB, fileCount stays 2
  const imgA2 = makeBase64Image(300_000);
  const refA2 = await saveItemImage({
    parentKind: "savings",
    parentId: savingsId,
    prevImage: refA,
    nextImage: imgA2,
    label: "Laptop fund",
  });
  assert.equal(refA2, refA);
  assert.equal(resolveImageSrc(refA2), imgA2);
  assert.equal(getStorageState().quota.usedBytes, 900_000);
  assert.equal(getStorageState().quota.fileCount, 2);

  // Fill remaining space close to 5 MiB across goals, then verify quota rejection
  const goalRefs: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const gId = `goal_fill_${i}`;
    const refG = await saveItemImage({
      parentKind: "goals",
      parentId: gId,
      prevImage: undefined,
      nextImage: makeBase64Image(740_000),
      label: `Goal ${i}`,
    });
    assert.ok(refG);
    goalRefs.push(refG);
    const goal: Goal = {
      id: gId,
      title: `Goal ${i}`,
      category: "personal",
      startDate: "2026-12-01",
      milestones: [],
      manualProgress: 0,
      status: "active",
      image: refG,
      createdAt: new Date().toISOString(),
    };
    upsert("goals", goal);
  }
  // Used = 900_000 + 5 * 740_000 = 4_600_000 (free = 642_880)
  assert.equal(getStorageState().quota.usedBytes, 4_600_000);

  // Attempting to add another 700_000 byte image throws StorageQuotaError and does NOT change usedBytes
  await assert.rejects(
    async () =>
      saveItemImage({
        parentKind: "goals",
        parentId: "goal_overflow",
        prevImage: undefined,
        nextImage: makeBase64Image(700_000),
        label: "Too much",
      }),
    (err: unknown) => err instanceof StorageQuotaError && err.code === "quota-exceeded",
  );
  assert.equal(getStorageState().quota.usedBytes, 4_600_000);

  // Deleting an item restores space so the 700 KB upload now succeeds
  remove("wishlist", wishId);
  // Wait a microtask for async deletion cleanup
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(getStorageState().quota.usedBytes, 4_000_000);

  const refOverflowNowOk = await saveItemImage({
    parentKind: "goals",
    parentId: "goal_now_ok",
    prevImage: undefined,
    nextImage: makeBase64Image(700_000),
    label: "Now fits",
  });
  assert.ok(refOverflowNowOk);
  assert.equal(getStorageState().quota.usedBytes, 4_700_000);

  // Deleting a file directly via Settings action detaches parent image and restores space
  const savingsFileId = fileIdFromRef(refA2)!;
  await deleteUploadedFile(savingsFileId);
  assert.equal(getStorageState().quota.usedBytes, 4_400_000);
  assert.equal(getState().savings.find((s) => s.id === savingsId)?.image, undefined);

  // Export embeds resolved base64 images rather than opaque `file:` refs
  const exportedJson = exportData();
  const parsedExport = JSON.parse(exportedJson);
  assert.ok(parsedExport.goals.some((g: Goal) => isBase64Image(g.image)));

  // Rejecting an over-quota backup preserves existing workspace data untouched
  const beforeCount = getState().goals.length;
  const errMsg = await importData(JSON.stringify(tooBigTotalBackup));
  assert.ok(errMsg && errMsg.includes("exceeds"));
  assert.equal(getState().goals.length, beforeCount);
  assert.equal(getStorageState().quota.usedBytes, 4_400_000);

  // Valid backup import restores images and accounts their bytes
  const restoreErr = await importData(exportedJson);
  assert.equal(restoreErr, null);
  assert.equal(getStorageState().quota.usedBytes, 5 * 740_000);
  assert.equal(getStorageState().quota.fileCount, 5);

  // clearAllData and resetToSample clear all files back to 0
  await clearAllData();
  assert.equal(getStorageState().quota.usedBytes, 0);
  assert.equal(getStorageState().quota.fileCount, 0);

  await saveItemImage({
    parentKind: "savings",
    parentId: "tmp_reset",
    prevImage: undefined,
    nextImage: makeBase64Image(200_000),
    label: "Temp",
  });
  assert.equal(getStorageState().quota.usedBytes, 200_000);
  await resetToSample();
  assert.equal(getStorageState().quota.usedBytes, 0);
  assert.equal(getStorageState().quota.fileCount, 0);

  console.log("PASS: All storage quota unit & store lifecycle assertions succeeded");
}
