const fs = require("fs");
const path = require("path");
const { google } = require("googleapis");
const { getGoogleDriveConfig } = require("../config/googleDrive");

const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive"];
const DEFAULT_ROOT_FOLDER_NAME = "NSI-IT-LMS Recordings";

let driveClientFactoryOverride = null;
let resumableFetchOverride = null;
const folderCreateLocks = new Map();

/**
 * Allows automated tests to inject a mock Drive API adapter without network access.
 */
const setDriveClientFactory = (factory) => {
  driveClientFactoryOverride = factory || null;
};

/**
 * Allows automated tests to inject a mock fetch implementation for resumable chunk uploads.
 */
const setResumableFetch = (fetchFn) => {
  resumableFetchOverride = fetchFn || null;
};

const sanitizeFolderName = (rawName, fallback) => {
  const cleaned = String(rawName || fallback || "Folder")
    .replace(/[\r\n/\\<>:"|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || fallback || "Folder";
};

const escapeDriveQueryLiteral = (value) =>
  String(value || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");

/**
 * Builds an authenticated Google Drive v3 client and auth token provider.
 */
const createDriveAdapter = async () => {
  const config = getGoogleDriveConfig({ requireConfigured: true });

  if (driveClientFactoryOverride) {
    return driveClientFactoryOverride(config);
  }

  let authClient;
  if (config.authMode === "service_account") {
    const authOptions = {
      scopes: DRIVE_SCOPES,
    };
    if (config.serviceAccount.keyFile) {
      authOptions.keyFile = path.resolve(process.cwd(), config.serviceAccount.keyFile);
    } else {
      authOptions.credentials = {
        client_email: config.serviceAccount.email,
        private_key: config.serviceAccount.privateKey,
      };
    }
    const googleAuth = new google.auth.GoogleAuth(authOptions);
    authClient = await googleAuth.getClient();
  } else {
    const oauth2Client = new google.auth.OAuth2(
      config.oauth.clientId,
      config.oauth.clientSecret,
      config.oauth.redirectUri
    );
    oauth2Client.setCredentials({
      refresh_token: config.oauth.refreshToken,
    });
    authClient = oauth2Client;
  }

  const drive = google.drive({ version: "v3", auth: authClient });

  return {
    config,
    drive,
    getAccessToken: async () => {
      const tokenResponse = await authClient.getAccessToken();
      const accessToken =
        typeof tokenResponse === "string" ? tokenResponse : tokenResponse?.token;
      if (!accessToken) {
        throw new Error("Failed to obtain Google Drive access token");
      }
      return accessToken;
    },
  };
};

/**
 * Finds or creates a subfolder under parentId safely (concurrency-serialized per path).
 */
const ensureFolder = async (adapter, { name, parentId = null }) => {
  const folderName = sanitizeFolderName(name, "LMS Recordings");
  const lockKey = `${parentId || "root"}::${folderName}`;

  const existingPromise = folderCreateLocks.get(lockKey);
  if (existingPromise) {
    return existingPromise;
  }

  const task = (async () => {
    const { drive } = adapter;
    const parentClause = parentId
      ? `'${escapeDriveQueryLiteral(parentId)}' in parents and `
      : "";
    const query =
      `${parentClause}name = '${escapeDriveQueryLiteral(folderName)}' ` +
      "and mimeType = 'application/vnd.google-apps.folder' and trashed = false";

    const listRes = await drive.files.list({
      q: query,
      fields: "files(id, name)",
      spaces: "drive",
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
      pageSize: 1,
    });

    const found = listRes?.data?.files?.[0];
    if (found?.id) {
      return found.id;
    }

    const createRes = await drive.files.create({
      requestBody: {
        name: folderName,
        mimeType: "application/vnd.google-apps.folder",
        ...(parentId ? { parents: [parentId] } : {}),
      },
      fields: "id, name",
      supportsAllDrives: true,
    });

    if (!createRes?.data?.id) {
      throw new Error(`Google Drive did not return a folder ID for "${folderName}"`);
    }

    return createRes.data.id;
  })().finally(() => {
    if (folderCreateLocks.get(lockKey) === task) {
      folderCreateLocks.delete(lockKey);
    }
  });

  folderCreateLocks.set(lockKey, task);
  return task;
};

/**
 * Ensures the hierarchy Root -> Course Folder -> Batch Folder exists on Google Drive.
 */
const ensureCourseAndBatchFolders = async ({
  courseName,
  courseCode = "",
  batchName,
  batchCode = "",
}) => {
  const adapter = await createDriveAdapter();
  const rootId =
    adapter.config.rootFolderId ||
    (await ensureFolder(adapter, { name: DEFAULT_ROOT_FOLDER_NAME, parentId: null }));

  const courseLabel = courseCode ? `[${courseCode}] ${courseName || "Course"}` : courseName || "Course";
  const courseFolderId = await ensureFolder(adapter, {
    name: courseLabel,
    parentId: rootId,
  });

  const batchLabel = batchCode ? `[${batchCode}] ${batchName || "Batch"}` : batchName || "Batch";
  const batchFolderId = await ensureFolder(adapter, {
    name: batchLabel,
    parentId: courseFolderId,
  });

  return {
    rootFolderId: rootId,
    courseFolderId,
    batchFolderId,
  };
};

const parseRangeEndOffset = (rangeHeader) => {
  if (!rangeHeader || typeof rangeHeader !== "string") return -1;
  const match = rangeHeader.match(/bytes=0-(\d+)/i);
  return match ? Number(match[1]) : -1;
};

const queryResumableOffset = async (httpFetch, sessionUri, totalBytes, accessToken) => {
  const res = await httpFetch(sessionUri, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Length": "0",
      "Content-Range": `bytes */${totalBytes}`,
    },
  });

  if (res.status === 200 || res.status === 201) {
    const json = await res.json().catch(() => ({}));
    return { completed: true, data: json };
  }

  if (res.status === 308) {
    const rangeHeader = res.headers?.get?.("range") || res.headers?.range || "";
    const lastByte = parseRangeEndOffset(rangeHeader);
    return { completed: false, nextOffset: lastByte >= 0 ? lastByte + 1 : 0 };
  }

  const errText = await res.text().catch(() => "");
  const err = new Error(`Failed to query Google Drive resumable upload status (${res.status}): ${errText}`);
  err.status = res.status;
  throw err;
};

/**
 * Reads an exact byte slice [start, endInclusive] from a local file.
 */
const readFileSlice = async (fileHandle, start, endInclusive) => {
  const length = endInclusive - start + 1;
  const buffer = Buffer.allocUnsafe(length);
  const { bytesRead } = await fileHandle.read(buffer, 0, length, start);
  return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
};

/**
 * Uploads an MP4 recording to a target Google Drive folder using Google Drive v3 resumable uploads.
 * Supports resuming from an existing `sessionUri` after transient interruptions without creating public links.
 */
const uploadVideoResumable = async ({
  filePath,
  fileName,
  folderId,
  mimeType = "video/mp4",
  sessionUri: existingSessionUri = null,
  onSessionUri,
  onProgress,
}) => {
  const adapter = await createDriveAdapter();
  const httpFetch = resumableFetchOverride || globalThis.fetch;
  if (typeof httpFetch !== "function") {
    throw new Error("Fetch API is unavailable for Google Drive resumable upload");
  }

  const stat = await fs.promises.stat(filePath);
  const totalBytes = stat.size;
  if (!totalBytes || totalBytes <= 0) {
    throw new Error("Recorded video file is empty and cannot be uploaded");
  }

  const chunkBytes = adapter.config.chunkBytes || DEFAULT_CHUNK_BYTES;
  let accessToken = await adapter.getAccessToken();
  let sessionUri = existingSessionUri || null;
  let offset = 0;

  if (sessionUri) {
    try {
      const statusCheck = await queryResumableOffset(httpFetch, sessionUri, totalBytes, accessToken);
      if (statusCheck.completed && statusCheck.data?.id) {
        return {
          fileId: statusCheck.data.id,
          folderId,
          size: totalBytes,
          sessionUri,
        };
      }
      offset = statusCheck.nextOffset || 0;
    } catch (resumeErr) {
      // 404/410 means resumable upload session expired; start a fresh session
      if (resumeErr.status === 404 || resumeErr.status === 410) {
        sessionUri = null;
        offset = 0;
      } else {
        throw resumeErr;
      }
    }
  }

  if (!sessionUri) {
    const initRes = await httpFetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,parents,size",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": mimeType,
          "X-Upload-Content-Length": String(totalBytes),
        },
        body: JSON.stringify({
          name: sanitizeFolderName(fileName, `recording-${Date.now()}.mp4`),
          mimeType,
          parents: [folderId],
        }),
      }
    );

    if (!initRes.ok) {
      const errBody = await initRes.text().catch(() => "");
      const initErr = new Error(
        `Failed to initialize Google Drive resumable upload (${initRes.status}): ${errBody}`
      );
      initErr.status = initRes.status;
      throw initErr;
    }

    sessionUri = initRes.headers?.get?.("location") || initRes.headers?.location || null;
    if (!sessionUri) {
      throw new Error("Google Drive did not return a resumable upload Location header");
    }
    if (typeof onSessionUri === "function") {
      await onSessionUri(sessionUri);
    }
  }

  const fileHandle = await fs.promises.open(filePath, "r");
  try {
    while (offset < totalBytes) {
      const end = Math.min(offset + chunkBytes - 1, totalBytes - 1);
      const chunk = await readFileSlice(fileHandle, offset, end);

      let chunkRes = await httpFetch(sessionUri, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": mimeType,
          "Content-Length": String(chunk.length),
          "Content-Range": `bytes ${offset}-${end}/${totalBytes}`,
        },
        body: chunk,
      });

      if (chunkRes.status === 401) {
        accessToken = await adapter.getAccessToken();
        chunkRes = await httpFetch(sessionUri, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": mimeType,
            "Content-Length": String(chunk.length),
            "Content-Range": `bytes ${offset}-${end}/${totalBytes}`,
          },
          body: chunk,
        });
      }

      if (chunkRes.status === 200 || chunkRes.status === 201) {
        const created = await chunkRes.json();
        if (!created?.id) {
          throw new Error("Google Drive upload completed without returning a file ID");
        }
        if (typeof onProgress === "function") {
          onProgress({ uploadedBytes: totalBytes, totalBytes });
        }
        return {
          fileId: created.id,
          folderId,
          size: totalBytes,
          sessionUri,
        };
      }

      if (chunkRes.status === 308) {
        const rangeHeader = chunkRes.headers?.get?.("range") || chunkRes.headers?.range || "";
        const committedEnd = parseRangeEndOffset(rangeHeader);
        offset = committedEnd >= 0 ? committedEnd + 1 : end + 1;
        if (typeof onProgress === "function") {
          onProgress({ uploadedBytes: offset, totalBytes });
        }
        continue;
      }

      const errBody = await chunkRes.text().catch(() => "");
      const chunkErr = new Error(
        `Google Drive chunk upload failed (${chunkRes.status}) at byte ${offset}: ${errBody}`
      );
      chunkErr.status = chunkRes.status;
      chunkErr.sessionUri = sessionUri;
      throw chunkErr;
    }
  } finally {
    await fileHandle.close();
  }

  throw new Error("Google Drive upload loop exited unexpectedly without completion confirmation");
};

/**
 * Opens an authorized private media stream (with HTTP Range support) from Google Drive.
 */
const openDriveVideoStream = async ({ fileId, rangeHeader = null }) => {
  const adapter = await createDriveAdapter();
  const { drive } = adapter;

  const metaRes = await drive.files.get({
    fileId,
    fields: "id, name, mimeType, size",
    supportsAllDrives: true,
  });

  const fileSize = Number(metaRes?.data?.size || 0);
  const mimeType = metaRes?.data?.mimeType || "video/mp4";

  const mediaRes = await drive.files.get(
    {
      fileId,
      alt: "media",
      supportsAllDrives: true,
    },
    {
      responseType: "stream",
      headers: rangeHeader ? { Range: rangeHeader } : undefined,
    }
  );

  const normalizedHeaders = {};
  if (mediaRes.headers && typeof mediaRes.headers.entries === "function") {
    for (const [k, v] of mediaRes.headers.entries()) {
      normalizedHeaders[String(k).toLowerCase()] = v;
    }
  } else if (mediaRes.headers && typeof mediaRes.headers === "object") {
    for (const [k, v] of Object.entries(mediaRes.headers)) {
      normalizedHeaders[String(k).toLowerCase()] = v;
    }
  }

  return {
    stream: mediaRes.data,
    statusCode: mediaRes.status || (rangeHeader ? 206 : 200),
    headers: normalizedHeaders,
    fileSize,
    mimeType,
  };
};

/**
 * Verifies Google Drive API authentication and optional root folder accessibility.
 */
const verifyDriveConnection = async () => {
  const adapter = await createDriveAdapter();
  const { drive, config } = adapter;

  const aboutRes = await drive.about.get({
    fields: "user(displayName,emailAddress)",
  });

  let rootFolder = null;
  if (config.rootFolderId) {
    const folderRes = await drive.files.get({
      fileId: config.rootFolderId,
      fields: "id, name, mimeType, trashed",
      supportsAllDrives: true,
    });
    const folder = folderRes?.data;
    if (!folder || folder.trashed || folder.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error("Configured GOOGLE_DRIVE_ROOT_FOLDER_ID is not an active Google Drive folder");
    }
    rootFolder = { id: folder.id, name: folder.name };
  }

  return {
    connected: true,
    authMode: config.authMode,
    accountDisplayName: aboutRes?.data?.user?.displayName || null,
    accountEmail: aboutRes?.data?.user?.emailAddress || null,
    rootFolder,
  };
};

/**
 * Deletes a file or folder by ID (used for cleaning up temporary verification artifacts).
 */
const deleteDriveItem = async (fileId) => {
  if (!fileId) return;
  const adapter = await createDriveAdapter();
  await adapter.drive.files.delete({
    fileId,
    supportsAllDrives: true,
  });
};

module.exports = {
  DRIVE_SCOPES,
  setDriveClientFactory,
  setResumableFetch,
  ensureCourseAndBatchFolders,
  uploadVideoResumable,
  openDriveVideoStream,
  verifyDriveConnection,
  deleteDriveItem,
  sanitizeFolderName,
};
