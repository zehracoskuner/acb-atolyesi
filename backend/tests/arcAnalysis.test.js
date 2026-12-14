import { afterAll, beforeAll, expect, it, vi } from "vitest";
import express from "express";
import { once } from "node:events";
import aiRouter from "../routes/ai.js";

const { generateContent } = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock("@google/generative-ai", () => ({ GoogleGenerativeAI: class {
  getGenerativeModel() { return { generateContent }; }
} }));
vi.mock("../middlewares/ensureAuth.js", () => ({ default: (req, _res, next) => {
  req.user = { id: "507f1f77bcf86cd799439011" };
  next();
} }));

let server;
let base;
beforeAll(async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  const app = express();
  app.use(express.json());
  app.use("/ai", aiRouter);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
});

it("retires the Gemini character arc route for older clients", async () => {
  const response = await fetch(base + "/ai/plotworld/arc-analysis", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      consent: true,
      character: { name: "Ada" },
      scenes: [{ id: "scene-1", title: "Bekleme", description: "Ada bekler." }],
    }),
  });
  expect(response.status).toBe(410);
  expect(generateContent).not.toHaveBeenCalled();
});
