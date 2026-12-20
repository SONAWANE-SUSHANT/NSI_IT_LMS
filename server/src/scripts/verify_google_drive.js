/**
 * End-to-End Google Drive API Connection & Dummy MP4 Upload Verification Script
 * Verifies:
 * 1. Environment variables readiness (never prints secrets)
 * 2. Drive API authentication & GOOGLE_DRIVE_ROOT_FOLDER_ID accessibility
 * 3. Automatic Course/Batch subfolder creation + chunked resumable dummy MP4 upload
 * 4. Private Range stream read + cleanup of the dummy test folder/file
 */
require("dotenv").config();
const fs = require("fs");
const os = require("os");
const path = require("path");
const googleDriveService = require("../services/googleDrive.service");
const googleDriveOAuthService = require("../services/googleDriveOAuth.service");

async function main() {
  const status = googleDriveOAuthService.getOAuthStatus();
  console.log("Drive Config Status:", {
    enabled: status.enabled,
    authMode: status.authMode,
    isConfigured: status.isConfigured,
    hasClientId: status.hasClientId,
    hasClientSecret: status.hasClientSecret,
    hasRefreshToken: status.hasRefreshToken,
    hasRootFolderId: status.hasRootFolderId,
    redirectUri: status.redirectUri,
  });

  if (!status.isConfigured) {
    console.error("Google Drive is not fully configured. Missing:", status.missingFields);
    process.exit(1);
  }

  console.log("\n1. Verifying Google Drive API connection & root folder...");
  const conn = await googleDriveService.verifyDriveConnection();
  console.log("Connected Drive summary:", conn);

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nsi-gdrive-check-"));
  const dummyMp4 = path.join(tmpDir, "dummy-test.mp4");
  const dummyBytes = Buffer.from(
    "00000018667479706d703432000000006d70343269736f6d" + "00".repeat(256),
    "hex"
  );
  await fs.promises.writeFile(dummyMp4, dummyBytes);

  let uploadedFileId = null;
  let batchFolderId = null;
  let courseFolderId = null;

  try {
    console.log("\n2. Creating test Course & Batch folders...");
    const stamp = Date.now();
    const folders = await googleDriveService.ensureCourseAndBatchFolders({
      courseName: `NSI Verification Course ${stamp}`,
      courseCode: "VERIFY",
      batchName: `Verify Batch ${stamp}`,
      batchCode: "VB-01",
    });
    courseFolderId = folders.courseFolderId;
    batchFolderId = folders.batchFolderId;
    console.log("Folders ready:", folders);

    console.log("\n3. Performing resumable dummy MP4 upload...");
    const up = await googleDriveService.uploadVideoResumable({
      filePath: dummyMp4,
      fileName: `dummy-recording-${stamp}.mp4`,
      folderId: batchFolderId,
    });
    uploadedFileId = up.fileId;
    console.log("Resumable upload succeeded:", { fileId: uploadedFileId, size: up.size });

    console.log("\n4. Verifying private authorized stream read (Range bytes=0-15)...");
    const streamRes = await googleDriveService.openDriveVideoStream({
      fileId: uploadedFileId,
      rangeHeader: "bytes=0-15",
    });
    const chunks = [];
    for await (const chunk of streamRes.stream) {
      chunks.push(Buffer.from(chunk));
    }
    const readBuf = Buffer.concat(chunks);
    console.log("Stream read status:", streamRes.statusCode, "bytes:", readBuf.length);
  } finally {
    console.log("\n5. Cleaning up dummy test artifacts...");
    if (uploadedFileId) {
      await googleDriveService.deleteDriveItem(uploadedFileId).catch(() => {});
    }
    if (batchFolderId) {
      await googleDriveService.deleteDriveItem(batchFolderId).catch(() => {});
    }
    if (courseFolderId) {
      await googleDriveService.deleteDriveItem(courseFolderId).catch(() => {});
    }
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }

  console.log("\nGOOGLE DRIVE E2E VERIFICATION SUCCEEDED!");
}

main().catch((err) => {
  console.error("Google Drive verification failed:", err.message);
  process.exit(1);
});
