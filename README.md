# PropertyOS tenant portal

Deploy this branch as a standalone Vercel project. Set only SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY using the same Supabase project as the protected PropertyOS Preview. Use the public deployment's /portal.html URL as PROPERTYOS_TENANT_PORTAL_URL in the manager project and add that exact URL to the Supabase Auth redirect allowlist.

The deployment includes the sign-in page and the public Supabase configuration endpoint. Supabase restricts access to authorized rental records.
