module.exports = function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method unavailable." });
  }
  const tenantOnly = process.env.PROPERTYOS_TENANT_ONLY === "1";
  if (!tenantOnly && process.env.VERCEL_ENV !== "preview") {
    return response.status(404).json({ error: "Sign-in is enabled on Preview only." });
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url || "") || !/^sb_publishable_[\w-]+$/.test(key || "")) {
    return response.status(503).json({ error: "The Preview database connection is unavailable." });
  }
  const enabled = new Set((process.env.PROPERTYOS_OAUTH_PROVIDERS || "").split(",").map(name => name.trim()));
  const providers = tenantOnly ? [] : ["google", "apple", "facebook"].filter(name => enabled.has(name));
  return response.status(200).json({ url: url.replace(/\/$/, ""), key, providers });
};
