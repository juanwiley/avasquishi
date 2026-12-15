// src/lib/admin-auth.js — server only.
// Owner-only API auth: the caller sends its Supabase session token
// (Authorization: Bearer ...), verified server-side; the email must be in
// ADMIN_EMAILS (comma-separated env var; defaults to the owner).
// Same rule as /api/admin/summary. Used by the in-person POS routes.
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const TENANT_ID = process.env.AVASQUISHI_TENANT_ID || "c113bbab-4d77-46c4-a2a8-5f6cbe4bd48f";

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || "jcwiley@gmail.com")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// → { supabase, email } on success, or { error: NextResponse } to return as-is.
export async function requireAdmin(req) {
  const supabase = serviceClient();
  if (!supabase) return { error: NextResponse.json({ error: "Server not configured" }, { status: 500 }) };
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  const { data, error } = await supabase.auth.getUser(token);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (!ADMIN_EMAILS.includes(email)) {
    return { error: NextResponse.json({ error: "This account isn't an admin", email }, { status: 403 }) };
  }
  return { supabase, email };
}
