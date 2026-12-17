// Byte-level progress for asset downloads. `total` is the sum of the sizes known so far: a
// file whose Content-Length has not arrived (or that is content-encoded, where the header
// counts encoded bytes) contributes what it has received, so the figure never overshoots.
export interface DownloadProgress {
  loaded: number;
  total: number;
  files: number;
  filesDone: number;
}

export type ByteReport = (loaded: number, total: number | undefined) => void;

// A browser refuses requests past a few thousand outstanding, which a level's files are; a server
// answers far fewer at once, so those beyond wait here
const MAX_REQUESTS = 256;
let requests = 0;
const waiting: (() => void)[] = [];

/** A file's bytes, with its turn taken among all that are asked for. */
export async function fetchBytes(
  url: string,
  report?: ByteReport,
  fetchFn: typeof fetch = fetch,
): Promise<Uint8Array> {
  if (requests < MAX_REQUESTS) requests++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await requestBytes(url, report, fetchFn);
  } finally {
    // The slot goes straight to the next in line
    const next = waiting.shift();
    if (next) next();
    else requests--;
  }
}

async function requestBytes(
  url: string,
  report: ByteReport | undefined,
  fetchFn: typeof fetch,
): Promise<Uint8Array> {
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }
  if (!report || !response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    report?.(bytes.byteLength, bytes.byteLength);
    return bytes;
  }

  const header = response.headers.get('Content-Length');
  const total = header && !response.headers.get('Content-Encoding') ? Number(header) : undefined;
  report(0, total);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    report(loaded, total);
  }

  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  report(loaded, loaded);
  return bytes;
}

/**
 * Where an asset's bytes come from, whatever holds them (a loose file, a member of a pack):
 * `id` names the content — the key every cache and registration of it uses — and `read`
 * delivers its original bytes.
 */
export interface ByteSource {
  readonly id: string;
  read(report?: ByteReport): Promise<Uint8Array>;
}

/** A file served at its own URL. */
export function urlByteSource(url: string, fetchFn: typeof fetch = fetch): ByteSource {
  return { id: url, read: (report) => fetchBytes(url, report, fetchFn) };
}

/** A source's bytes as JSON (UTF-8). */
export async function readJson<T>(source: ByteSource): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await source.read())) as T;
}

/** Sums the downloads of one load into a single progress figure. */
export class DownloadTally {
  private readonly entries: { loaded: number; total: number | undefined }[] = [];

  constructor(private readonly onChange: (progress: DownloadProgress) => void) {}

  track(): ByteReport {
    const entry = { loaded: 0, total: undefined as number | undefined };
    this.entries.push(entry);
    return (loaded, total) => {
      entry.loaded = loaded;
      entry.total = total;
      this.onChange(this.progress());
    };
  }

  progress(): DownloadProgress {
    let loaded = 0;
    let total = 0;
    let filesDone = 0;
    for (const entry of this.entries) {
      loaded += entry.loaded;
      total += entry.total ?? entry.loaded;
      if (entry.total !== undefined && entry.loaded >= entry.total) filesDone += 1;
    }
    return { loaded, total, files: this.entries.length, filesDone };
  }
}
