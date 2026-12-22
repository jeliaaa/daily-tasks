// One-time sign-in that lets the app store attachments in the company Google Drive.
// Usage: npm run google:auth
// Reads GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET from .env.local, opens a Google
// sign-in link, and writes GOOGLE_REFRESH_TOKEN back into .env.local.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const ACCOUNT = process.env.GOOGLE_DRIVE_ACCOUNT || "info@th.com.ge";
const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = process.env;
if (!id || !secret) throw new Error("Put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.local first");

const state = randomBytes(16).toString("hex");
const verifier = randomBytes(32).toString("base64url");
let redirect;

async function exchange(code) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: id,
      client_secret: secret,
      redirect_uri: redirect,
      code_verifier: verifier,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`Google refused the code: ${await res.text()}`);
  const tokens = await res.json();

  const about = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!about.ok) throw new Error(`Drive API check failed (is the Drive API enabled?): ${await about.text()}`);
  const email = (await about.json()).user.emailAddress;
  if (email.toLowerCase() !== ACCOUNT.toLowerCase()) {
    throw new Error(`You signed in as ${email}. Run this again and pick ${ACCOUNT}.`);
  }

  const path = ".env.local";
  const lines = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((l) => !l.startsWith("GOOGLE_REFRESH_TOKEN="));
  while (lines.at(-1) === "") lines.pop();
  writeFileSync(path, [...lines, `GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`, ""].join("\n"));
  return email;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, redirect);
  if (url.searchParams.get("state") !== state) return res.writeHead(404).end();
  let message;
  try {
    const code = url.searchParams.get("code");
    if (!code) throw new Error(`Sign-in was cancelled (${url.searchParams.get("error")})`);
    message = `Connected ${await exchange(code)}. GOOGLE_REFRESH_TOKEN is now in .env.local.`;
  } catch (e) {
    message = e.message;
    process.exitCode = 1;
  }
  console.log(message);
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" }).end(message);
  server.close();
});

server.listen(0, "127.0.0.1", () => {
  redirect = `http://127.0.0.1:${server.address().port}`;
  const params = new URLSearchParams({
    client_id: id,
    redirect_uri: redirect,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/drive.file",
    access_type: "offline",
    prompt: "consent",
    login_hint: ACCOUNT,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  console.log(`Open this link and sign in as ${ACCOUNT}:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?${params}\n`);
});
