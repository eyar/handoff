// The Cloudflare Worker in front of handoffdrop.app. Everything is served from public/ as static assets,
// except /api/shortcut: the iOS Shortcut's permanent address, forwarded to the Supabase function so that
// the backend can move without anyone reinstalling the Shortcut. SUPABASE_FUNCTIONS_URL is in wrangler.toml.
export const SHORTCUT_PATH = "/api/shortcut";

const FORWARDED_HEADERS = ["content-type", "content-length", "x-file-name", "x-room-id", "x-app-host"];

export async function forwardShortcut(request, env) {
  const url = new URL(request.url);
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Tells the function which address the Shortcut used, for the "finish" link it hands back
  headers.set("x-public-endpoint", `${url.origin}${SHORTCUT_PATH}`);

  const hasBody = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  const res = await fetch(`${env.SUPABASE_FUNCTIONS_URL}/shortcut-upload${url.search}`, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    ...(hasBody ? { duplex: "half" } : {}),
  });
  return new Response(res.body, {
    status: res.status,
    headers: {
      "Content-Type": res.headers.get("content-type") || "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === SHORTCUT_PATH) return forwardShortcut(request, env);
    return env.STATIC_ASSETS.fetch(request);
  },
};
