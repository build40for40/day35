const API = "/day35/api";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

export default {
  async fetch(request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const route = pathname.startsWith(API) ? pathname.slice(API.length) || "/" : null;

    if (request.method === "GET" && route === "/health") return json({ ok: true });

    return json({ error: "Not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
