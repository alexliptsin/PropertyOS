module.exports = function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method unavailable." });
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url || "") || !/^sb_publishable_[\w-]+$/.test(key || "")) {
    return response.status(503).json({ error: "The Preview database connection is unavailable." });
  }
  return response.status(200).json({ url: url.replace(/\/$/, ""), key, providers: [] });
};
