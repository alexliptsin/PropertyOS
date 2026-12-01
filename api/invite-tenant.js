module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Method unavailable." });
  }
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const adminKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const portal = process.env.PROPERTYOS_TENANT_PORTAL_URL;
  if (process.env.VERCEL_ENV !== "preview" || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) ||
      !key || !adminKey || !/^https:\/\/[a-z0-9.-]+\/(?:tenant\/)?portal\.html$/.test(portal || "")) {
    return response.status(503).json({ error: "Portal invitation email has not been configured." });
  }
  const authorization = request.headers.authorization;
  if (!/^Bearer [\w.-]+$/.test(authorization || "")) {
    return response.status(401).json({ error: "Sign in again before sending an invitation." });
  }
  const { target, tenant } = request.body || {};
  if (typeof target !== "string" || typeof tenant !== "string" || !tenant || tenant.length > 256) {
    return response.status(400).json({ error: "Choose a tenant to invite." });
  }
  try {
    const rpc = name => fetch(url + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: key, Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ target, tenant })
    });
    const status = await rpc("tenant_portal_invite_status");
    if (!status.ok) return response.status(status.status).json({ error: "Unable to check this tenant invitation." });
    const started = await status.json() === "started";
    const prepare = await rpc("prepare_tenant_portal_invite");
    const recipient = await prepare.json();
    if (!prepare.ok) {
      const error = recipient.code === "P0001" ? recipient.message : "Unable to prepare this tenant invitation.";
      return response.status(prepare.status).json({ error });
    }
    const path = started ? "/recover" : "/invite";
    const invite = await fetch(url + "/auth/v1" + path + "?redirect_to=" + encodeURIComponent(portal), {
      method: "POST",
      headers: { apikey: adminKey, Authorization: "Bearer " + adminKey, "Content-Type": "application/json" },
      body: JSON.stringify(started ? { email: recipient } : { email: recipient, data: { portal_invite: { target, tenant } } })
    });
    if (!invite.ok) {
      const detail = await invite.json().catch(() => ({}));
      const error = detail.error_code === "email_exists" || detail.error_code === "user_already_exists"
        ? "This email already has a PropertyOS account. A new-account invitation cannot be sent."
        : "The email provider could not send the invitation. Try again or contact your administrator.";
      return response.status(422).json({ error });
    }
    return response.status(200).json({ email: recipient });
  } catch {
    return response.status(502).json({ error: "The invitation service is unavailable. Try again." });
  }
};
