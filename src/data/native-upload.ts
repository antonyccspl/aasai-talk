import { File } from "expo-file-system";

/**
 * A file on the phone, ready to add to an upload form.
 *
 * Expo SDK 57 replaces `fetch` with its own version, which cannot upload
 * React Native's `{ uri, name, type }` file parts: it throws before sending
 * anything, so the upload looks like a network error. It does upload any
 * part that can hand over its bytes, so read the file with Expo's file system
 * and pass the bytes instead.
 */
export function nativeFilePart(uri: string, name: string, type: string): Blob {
  const file = new File(uri);
  return {
    name,
    type,
    size: file.size ?? 0,
    bytes: () => file.bytes(),
  } as unknown as Blob;
}
