import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import type { Core } from "../core";
import { PaneControls } from "../shell/pane-slot";
import { codeLanguage, decodeBase64, formatSize, imageMime, looksBinary, viewerKind } from "./viewer-kind";

// Heavy viewers load only when such a file is opened.
const CodeViewer = lazy(() => import("./CodeViewer").then((module) => ({ default: module.CodeViewer })));
const PdfViewer = lazy(() => import("./PdfViewer").then((module) => ({ default: module.PdfViewer })));

/** Text files stop being worth highlighting past this; PDFs and images may be larger (the core caps at 25 MB). */
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

type Loaded = { size: number; bytes?: Uint8Array } | { error: string };

/**
 * Opens any non-note project file read-only: PDF, image, source code, or a "can't preview" card.
 * The bytes come through the core's `files/read`, so it works the same in Electron and a browser.
 */
export function FileViewer({ core, path }: { core?: Core; path: string }) {
  const [loaded, setLoaded] = useState<{ path: string; result: Loaded }>();
  const kind = viewerKind(path);

  useEffect(() => {
    if (!core) return;
    let cancelled = false;
    const maxBytes = kind === "pdf" || kind === "image" ? undefined : MAX_TEXT_BYTES;
    core.call("files/read", { path, maxBytes }).then(
      ({ size, base64 }) =>
        !cancelled && setLoaded({ path, result: { size, bytes: base64 ? decodeBase64(base64) : undefined } }),
      (error: unknown) => !cancelled && setLoaded({ path, result: { error: String(error) } }),
    );
    return () => {
      cancelled = true;
    };
  }, [core, path, kind]);

  if (!loaded || loaded.path !== path) return null;
  const { result } = loaded;
  if ("error" in result) return <p className="document-empty">{result.error}</p>;
  const { size, bytes } = result;
  if (!bytes) return <PreviewCard path={path} size={size} reason="It is too large to preview." />;

  const language = codeLanguage(path);
  let body: ReactNode;
  if (kind === "pdf") body = <PdfViewer bytes={bytes} />;
  else if (kind === "image") body = <ImageViewer bytes={bytes} mime={imageMime(path) ?? ""} name={path} />;
  else if (looksBinary(bytes)) return <PreviewCard path={path} size={size} reason="It is a binary file." />;
  else body = <CodeViewer text={new TextDecoder().decode(bytes)} language={language} />;

  return (
    <div className="file-viewer" data-quote-source={path}>
      <PaneControls>
        <span>{formatSize(size)}</span>
      </PaneControls>
      <Suspense fallback={null}>{body}</Suspense>
    </div>
  );
}

/** An image from its bytes, shown at its natural size (shrunk to fit the pane). */
function ImageViewer({ bytes, mime, name }: { bytes: Uint8Array; mime: string; name: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const objectUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [bytes, mime]);
  return <div className="image-viewer">{url ? <img src={url} alt={name} /> : null}</div>;
}

/** The friendly fallback for a file the app cannot show. */
function PreviewCard({ path, size, reason }: { path: string; size: number; reason: string }) {
  const name = path.split("/").pop() ?? path;
  const type = name.includes(".") ? `${name.split(".").pop()?.toUpperCase()} file` : "File";
  return (
    <div className="preview-card">
      <h3>Can't preview {name}</h3>
      <p>{reason}</p>
      <p className="preview-meta">
        {type} · {formatSize(size)}
      </p>
    </div>
  );
}
