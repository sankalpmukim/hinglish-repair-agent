import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { answerNeed, handleShopTurn, newSession, safeError, summarize, transcriptText, type Session } from "./agent.ts";
import { LEADS, FRIDGE, ISSUES, HISTORY } from "./facts.ts";
import { SCENARIOS } from "./scenarios.ts";
import { hasKey, liveBrain, MODELS, speechToText, textToSpeech, TTS_SPEAKER } from "./sarvam.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PUBLIC = join(ROOT, "public");
const DATA = join(ROOT, "data", "sessions");

// Load .env if present (never printed).
const envPath = join(ROOT, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const sessions = new Map<string, Session>();

async function persist(s: Session) {
  await mkdir(DATA, { recursive: true });
  await writeFile(join(DATA, s.id + ".json"), JSON.stringify({ ...s, summary: summarize(s) }, null, 2));
  await writeFile(join(DATA, s.id + ".txt"), transcriptText(s));
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit = 15 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("request too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson<T>(req: IncomingMessage): Promise<T> {
  const b = await readBody(req, 1024 * 1024);
  return (b.length ? JSON.parse(b.toString("utf8")) : {}) as T;
}

function view(s: Session) {
  return { ...s, summary: summarize(s), openNeeds: s.needs.filter((n) => n.status === "open").length };
}

async function speak(text: string, wantAudio: boolean) {
  if (!wantAudio || !hasKey()) return { audioBase64: null, audioError: null };
  try {
    const a = await textToSpeech(text);
    return { audioBase64: a.audioBase64, audioMime: a.mimeType, audioError: null };
  } catch (err) {
    return { audioBase64: null, audioError: safeError(err) };
  }
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const live = hasKey();

    if (req.method === "GET" && path === "/api/status") {
      return json(res, 200, { live, engine: live ? "sarvam" : "offline", models: MODELS, ttsSpeaker: TTS_SPEAKER, telephony: "none: this app cannot place calls" });
    }
    if (req.method === "GET" && path === "/api/facts") {
      return json(res, 200, { fridge: FRIDGE, issues: ISSUES, history: HISTORY, leads: LEADS });
    }
    if (req.method === "GET" && path === "/api/scenarios") {
      return json(res, 200, SCENARIOS.map((s) => ({ id: s.id, title: s.title, shopName: s.shopName, turns: s.turns.map((t) => t.shop) })));
    }

    if (req.method === "POST" && path === "/api/sessions") {
      const body = await readJson<{ shopName?: string; speak?: boolean; offline?: boolean }>(req);
      const engine = live && !body.offline ? "sarvam" : "offline";
      const s = newSession(randomUUID().slice(0, 8), engine, body.shopName?.trim() || null);
      sessions.set(s.id, s);
      await persist(s);
      return json(res, 200, { session: view(s), opening: s.transcript[0].text, ...(await speak(s.transcript[0].text, body.speak !== false)) });
    }

    const m = path.match(/^\/api\/sessions\/([a-z0-9-]+)(?:\/(text|audio|needs\/([a-z0-9-]+)|transcript))?$/);
    if (m) {
      const s = sessions.get(m[1]);
      if (!s) return json(res, 404, { error: "session not found" });
      if (req.method === "GET" && !m[2]) return json(res, 200, { session: view(s) });
      if (req.method === "GET" && m[2] === "transcript") {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": "attachment; filename=transcript-" + s.id + ".txt" });
        return res.end(transcriptText(s));
      }
      if (req.method === "POST" && m[2] === "text") {
        const body = await readJson<{ text?: string; speak?: boolean }>(req);
        const text = (body.text ?? "").trim();
        if (!text) return json(res, 400, { error: "text is empty" });
        const reply = await handleShopTurn(s, text, "text", s.engine === "sarvam" ? liveBrain : null);
        await persist(s);
        return json(res, 200, { session: view(s), shopText: text, reply: reply.text, replyEngine: reply.engine, guarded: reply.guarded, needsRaised: reply.needsRaised, ...(await speak(reply.text, body.speak !== false)) });
      }
      if (req.method === "POST" && m[2] === "audio") {
        if (!live) return json(res, 409, { error: "Voice input needs SARVAM_API_KEY. Use text mode instead." });
        const audio = await readBody(req);
        const mime = String(req.headers["content-type"] ?? "audio/webm");
        const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "mp4" : mime.includes("wav") ? "wav" : "webm";
        const stt = await speechToText(audio, mime.split(";")[0], "shop." + ext);
        if (!stt.transcript) return json(res, 200, { session: view(s), shopText: "", reply: null, note: "No speech detected." });
        const reply = await handleShopTurn(s, stt.transcript, "voice", s.engine === "sarvam" ? liveBrain : null);
        await persist(s);
        return json(res, 200, { session: view(s), shopText: stt.transcript, language: stt.language, reply: reply.text, replyEngine: reply.engine, guarded: reply.guarded, needsRaised: reply.needsRaised, ...(await speak(reply.text, true)) });
      }
      if (req.method === "POST" && m[3]) {
        const body = await readJson<{ answer?: string; speak?: boolean }>(req);
        const r = answerNeed(s, m[3], body.answer ?? "");
        if (!r.ok) return json(res, 400, { error: r.reason });
        await persist(s);
        return json(res, 200, { session: view(s), reply: r.relay, ...(await speak(r.relay ?? "", body.speak !== false)) });
      }
    }

    if (req.method === "POST" && path === "/api/simulate") {
      const body = await readJson<{ scenarioId?: string; live?: boolean }>(req);
      const scenario = SCENARIOS.find((x) => x.id === body.scenarioId);
      if (!scenario) return json(res, 404, { error: "unknown scenario" });
      const useLive = Boolean(body.live) && live;
      const s = newSession("sim-" + randomUUID().slice(0, 6), useLive ? "sarvam" : "offline", scenario.shopName);
      sessions.set(s.id, s);
      const steps = [];
      for (const t of scenario.turns) {
        const r = await handleShopTurn(s, t.shop, "script", useLive ? liveBrain : null);
        steps.push({ shop: t.shop, agent: r.text, engine: r.engine, guarded: r.guarded, needsRaised: r.needsRaised.map((n) => n.kind) });
      }
      await persist(s);
      return json(res, 200, { session: view(s), steps, summary: summarize(s) });
    }

    // static files
    if (req.method === "GET") {
      const rel = path === "/" ? "/index.html" : path;
      const file = normalize(join(PUBLIC, rel));
      if (!file.startsWith(PUBLIC)) return json(res, 403, { error: "forbidden" });
      try {
        const data = await readFile(file);
        res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
        return res.end(data);
      } catch {
        return json(res, 404, { error: "not found" });
      }
    }
    return json(res, 405, { error: "method not allowed" });
  } catch (err) {
    return json(res, 500, { error: safeError(err) });
  }
});

const PORT = Number(process.env.PORT ?? 8787);
if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  server.listen(PORT, "127.0.0.1", () => {
    console.log("Hinglish repair agent on http://127.0.0.1:" + PORT + "  (engine: " + (hasKey() ? "sarvam live" : "offline, no SARVAM_API_KEY") + ")");
  });
}

export { server };
