import { useRef, useState, type DragEvent } from "react";
import { FileArchive, Upload } from "lucide-react";
import { api, type ImportResult } from "../api";
import { compactIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export default function WhoopDropzone({
  onImported,
}: {
  onImported: (result?: ImportResult) => Promise<void> | void;
}) {
  const { pushToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);

  async function processFileList(list: FileList | File[]) {
    const selected = Array.from(list);
    if (selected.length === 0) return;

    setUploading(true);
    try {
      const jsonFile = selected.find((file) => file.name.toLowerCase().endsWith(".json"));
      if (jsonFile) {
        const parsed = JSON.parse(await jsonFile.text()) as unknown;
        const result = await api.importAppleHealth(parsed);
        await onImported();
        pushToast(
          `Imported ${result.upserted.physiological_cycles} Apple Health days & ${result.upserted.workouts} workouts`,
          "ok",
        );
        return;
      }

      const zipFile = selected.find((file) => file.name.toLowerCase().endsWith(".zip"));
      const csvFiles = selected.filter((file) => file.name.toLowerCase().endsWith(".csv"));

      const payload: { files?: Array<{ name: string; content: string }>; zipBase64?: string } = {};
      if (zipFile) {
        const buf = await zipFile.arrayBuffer();
        payload.zipBase64 = bufferToBase64(buf);
      }
      if (csvFiles.length > 0) {
        payload.files = await Promise.all(
          csvFiles.map(async (file) => ({ name: file.name, content: await file.text() })),
        );
      }

      if (!payload.zipBase64 && (!payload.files || payload.files.length === 0)) {
        pushToast("Drop WHOOP .csv/.zip files or an Apple Health Auto Export .json file.", "error");
        return;
      }

      const result = await api.uploadWhoop(payload);
      await onImported(result);
      pushToast(
        `Imported ${result.totals.physiological_cycles} nights (${result.files.length} files)`,
        "ok",
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer?.files?.length) {
      void processFileList(event.dataTransfer.files);
    }
  }

  return (
    <div
      className={`whoop-dropzone ${dragActive ? "is-drag-over" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".csv,.zip,.json,application/zip,text/csv,application/json"
        className="sr-only"
        aria-label="Upload WHOOP CSV/ZIP or Apple Health JSON files"
        onChange={(event) => {
          if (event.target.files?.length) {
            void processFileList(event.target.files);
          }
        }}
      />
      <div className="whoop-dropzone-copy">
        <FileArchive {...compactIcon} />
        <div>
          <strong>Drop WHOOP ZIP/CSVs or Apple Health JSON here</strong>
          <p className="muted">
            Supports WHOOP exports (cycles, sleeps, workouts, journal) and Health Auto Export JSON — source-tagged in local SQLite without blending baselines.
          </p>
        </div>
      </div>
      <button
        type="button"
        className="btn compact"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
      >
        <Upload {...compactIcon} />
        {uploading ? "Uploading…" : "Choose files"}
      </button>
    </div>
  );
}
