import { Platform } from "react-native";
import { supabasePublishableKey, supabaseUrl } from "./supabase-config";

const maxDocumentSize = 10 * 1024 * 1024;
const allowedTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function documentTypeFromName(name: string) {
  const extension = name.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "pdf":
      return "application/pdf";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    default:
      return null;
  }
}

function normalizeMimeType(value?: string | null) {
  const mimeType = value?.split(";")[0].trim().toLowerCase();
  if (mimeType === "image/jpg") return "image/jpeg";
  if (mimeType === "application/x-pdf") return "application/pdf";
  return mimeType || null;
}

export async function uploadHostVerificationDocument(
  idToken: string,
  kind: "aadhaar" | "pan",
  asset: Pick<
    import("expo-document-picker").DocumentPickerAsset,
    "uri" | "name" | "mimeType" | "size" | "file"
  >,
) {
  if (typeof asset.size === "number" && asset.size > maxDocumentSize) {
    throw new Error("This document is larger than 10 MB. Choose a smaller file.");
  }

  // React Native uploads local files directly from their URI; reading them
  // into a Blob first can drop the MIME type. The server identifies the real
  // type from the file contents.
  const nativeUpload = Platform.OS !== "web" && !asset.file;
  let sourceBlob: Blob | null = null;
  if (asset.file) {
    sourceBlob = asset.file;
  } else if (!nativeUpload) {
    const response = await fetch(asset.uri);
    if (!response.ok) throw new Error("The selected document could not be read.");
    sourceBlob = await response.blob();
  }
  if (sourceBlob && sourceBlob.size > maxDocumentSize) {
    throw new Error("This document is larger than 10 MB. Choose a smaller file.");
  }

  const declaredTypes = [asset.mimeType, sourceBlob?.type]
    .map(normalizeMimeType)
    .filter((type): type is string => type !== null);
  const contentType = declaredTypes.find((type) => allowedTypes.has(type)) ||
    (declaredTypes.every((type) => type === "application/octet-stream")
      ? documentTypeFromName(asset.name)
      : null);
  if (!contentType) {
    throw new Error("Unsupported file type. Choose a JPG, PNG, WEBP, or PDF.");
  }

  const form = new FormData();
  form.append("kind", kind);
  if (nativeUpload || !sourceBlob) {
    form.append("file", { uri: asset.uri, name: asset.name, type: contentType } as unknown as Blob);
  } else {
    const blob = sourceBlob.type === contentType
      ? sourceBlob
      : new Blob([sourceBlob], { type: contentType });
    form.append("file", blob, asset.name);
  }
  const response = await fetch(`${supabaseUrl}/functions/v1/host-documents`, {
    method: "POST",
    headers: {
      apikey: supabasePublishableKey,
      Authorization: `Bearer ${idToken}`,
    },
    body: form,
  });
  const data = await response.json();
  if (!response.ok || typeof data.path !== "string") {
    throw new Error(data.error || "Unable to upload the verification document.");
  }
  return {
    name: typeof data.name === "string" ? data.name : asset.name,
    path: data.path,
  };
}
