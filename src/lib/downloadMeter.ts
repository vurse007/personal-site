/**
 * Works out how long a model's download has left. WebLLM only reports whole
 * files, some of them hundreds of MB, so this counts the bytes as they arrive.
 * It runs in the model's worker, and changes nothing outside it.
 */
const REPORT_MS = 500;
const WINDOW_MS = 8000; // the speed is taken over this long, so it follows the connection

type Shards = { records: { dataPath: string; nbytes: number }[] };

/** Bytes still to come, by the model's own file list. */
async function missing(shardUrl: string): Promise<number> {
  const listUrl = new URL("tensor-cache.json", shardUrl).href;
  const list = await caches.match(listUrl);
  if (!list) throw new Error("No file list");
  const { records }: Shards = await list.json();
  const saved = await Promise.all(records.map((r) => caches.match(new URL(r.dataPath, listUrl).href)));
  return records.reduce((sum, r, i) => (saved[i] ? sum : sum + r.nbytes), 0);
}

/** Calls `report` with the ms left, twice a second, for as long as a download runs. */
export function meterDownloads(report: (msLeft: number) => void) {
  const add = Cache.prototype.add;
  let total: Promise<number> | null = null;
  let received = 0;

  const watch = (bytes: number) => {
    const seen = [{ at: performance.now(), received: 0 }];
    const timer = setInterval(() => {
      const now = performance.now();
      seen.push({ at: now, received });
      while (seen.length > 2 && now - seen[1].at > WINDOW_MS) seen.shift();
      const speed = (received - seen[0].received) / (now - seen[0].at);
      const left = Math.max(0, bytes - received);
      report(left ? left / speed : 0); // Infinity while nothing arrives
      if (!left) clearInterval(timer);
    }, REPORT_MS);
  };

  Cache.prototype.add = async function (this: Cache, info: RequestInfo | URL) {
    const request = new Request(info);
    if (!request.url.endsWith(".bin")) return add.call(this, info);
    if (!total) {
      total = missing(request.url);
      total.then(watch, () => {}); // without the list there is just no estimate
    }
    await total.catch(() => {});
    const response = await fetch(request);
    if (!response.ok || !response.body) throw new TypeError(`Could not fetch ${request.url}`);
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    await this.put(request, new Response(response.body.pipeThrough(counter), { headers: response.headers }));
  };
}
