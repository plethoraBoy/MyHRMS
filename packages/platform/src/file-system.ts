export interface PickedFile {
  name: string;
  mimeType: string;
  size: number;
  bytes: Uint8Array;
}

export interface FileSystemService {
  /** Opens the platform file picker and returns the chosen files' contents. */
  pickFiles(options?: { multiple?: boolean; accept?: string[] }): Promise<PickedFile[]>;
  /** Saves bytes through the platform save dialog/download. Returns false when cancelled. */
  saveFile(name: string, bytes: Uint8Array, mimeType?: string): Promise<boolean>;
}

function readAsBytes(file: File): Promise<Uint8Array> {
  return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

export function createWebFileSystem(): FileSystemService {
  return {
    pickFiles({ multiple = false, accept } = {}) {
      return new Promise((resolve) => {
        if (typeof document === "undefined") return resolve([]);
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = multiple;
        if (accept?.length) input.accept = accept.join(",");
        input.onchange = async () => {
          const files = Array.from(input.files ?? []);
          resolve(
            await Promise.all(
              files.map(async (file) => ({
                name: file.name,
                mimeType: file.type,
                size: file.size,
                bytes: await readAsBytes(file),
              })),
            ),
          );
        };
        input.oncancel = () => resolve([]);
        input.click();
      });
    },
    async saveFile(name, bytes, mimeType = "application/octet-stream") {
      if (typeof document === "undefined") return false;
      const blob = new Blob([bytes as BlobPart], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      URL.revokeObjectURL(url);
      return true;
    },
  };
}
