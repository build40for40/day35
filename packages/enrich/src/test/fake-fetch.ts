import { zstdDecompressSync } from "node:zlib";

export interface Recorded {
  url: string;
  headers: Headers;
  body: unknown;
}

export function fakeFetch(responses: (Response | ((body: unknown) => Response))[]) {
  const calls: Recorded[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(input), headers, body: readBody(init?.body, headers) });
    const next = responses.shift();
    if (next === undefined) throw new Error(`Unexpected request to ${String(input)}`);
    return typeof next === "function" ? next(calls.at(-1)!.body) : next;
  };
  return { fetch, calls };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function readBody(body: RequestInit["body"], headers: Headers): unknown {
  if (body === undefined || body === null) return null;
  if (typeof body === "string") return JSON.parse(body);
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
    const bytes = new Uint8Array(body);
    const text = headers.get("content-encoding") === "zstd" ? zstdDecompressSync(bytes) : bytes;
    return JSON.parse(new TextDecoder().decode(text));
  }
  throw new Error("Unreadable request body in test");
}
