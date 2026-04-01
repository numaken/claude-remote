import "dotenv/config";
import express from "express";
import { query } from "@anthropic-ai/claude-code";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3456;
const AUTH_TOKEN = process.env.AUTH_TOKEN;

// Allowed working directories (whitelist)
const ALLOWED_DIRS = [
  "/Users/numaken",
];

app.use(express.json());
app.use(express.static(join(__dirname, "public")));

// Auth middleware
function auth(req, res, next) {
  const token =
    req.headers.authorization?.replace("Bearer ", "") ||
    req.query.token;
  if (!AUTH_TOKEN || token !== AUTH_TOKEN) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

// POST /api/run — execute a prompt via Claude Code SDK
app.post("/api/run", auth, async (req, res) => {
  const { prompt, cwd } = req.body;

  if (!prompt) {
    return res.status(400).json({ error: "prompt is required" });
  }

  // Validate cwd against whitelist
  const workDir = cwd || "/Users/numaken";
  const allowed = ALLOWED_DIRS.some((dir) => workDir.startsWith(dir));
  if (!allowed) {
    return res.status(403).json({ error: "Directory not allowed" });
  }

  // Set up SSE for streaming
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  try {
    const response = query({
      prompt,
      options: {
        cwd: workDir,
        allowedTools: [
          "Bash",
          "Read",
          "Write",
          "Edit",
          "Grep",
          "Glob",
          "Agent",
        ],
        permissionMode: "bypassPermissions",
        env: { PATH: process.env.PATH },
      },
    });

    for await (const event of response) {
      // Stream assistant text messages
      if (event.type === "assistant") {
        const textBlocks = event.message?.content?.filter(
          (b) => b.type === "text"
        );
        if (textBlocks?.length) {
          const text = textBlocks.map((b) => b.text).join("\n");
          res.write(`data: ${JSON.stringify({ type: "text", content: text })}\n\n`);
        }
      }

      // Stream result (final message with cost)
      if (event.type === "result") {
        res.write(
          `data: ${JSON.stringify({ type: "done", cost: event.cost_usd, duration: event.duration_ms })}\n\n`
        );
      }
    }
  } catch (err) {
    res.write(
      `data: ${JSON.stringify({ type: "error", content: err.message })}\n\n`
    );
  }

  res.write("data: [DONE]\n\n");
  res.end();
});

// Health check
app.get("/api/health", auth, (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`claude-remote listening on http://localhost:${PORT}`);
});
