import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { Plugin } from "vite";

interface PreviewCodexProject {
  id: string;
  name: string;
  workspacePath: string;
  createdAt: string;
  updatedAt: string;
}

interface CodexDesktopProject {
  id?: unknown;
  name?: unknown;
  rootPaths?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function projectTimestamp(value: unknown): string {
  const parsed = typeof value === "number" || typeof value === "string" ? new Date(value) : new Date();
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}

export function codexProjectsFromGlobalState(
  value: unknown,
  pathExists: (path: string) => boolean = (path) => existsSync(path),
): PreviewCodexProject[] {
  if (!value || typeof value !== "object") return [];
  const state = value as Record<string, unknown>;
  const projects = state["local-projects"];
  if (!projects || typeof projects !== "object" || Array.isArray(projects)) return [];
  const records = projects as Record<string, CodexDesktopProject>;
  const requestedOrder = Array.isArray(state["project-order"])
    ? state["project-order"].filter((id): id is string => typeof id === "string")
    : [];
  const orderedIds = [...requestedOrder, ...Object.keys(records).filter((id) => !requestedOrder.includes(id))];
  const seenPaths = new Set<string>();
  const result: PreviewCodexProject[] = [];

  for (const id of orderedIds) {
    const project = records[id];
    if (!project) continue;
    const rootPaths = Array.isArray(project.rootPaths)
      ? project.rootPaths.filter((path): path is string => typeof path === "string" && path.trim().length > 0)
      : [];
    const existingRoots = rootPaths.filter((path) => pathExists(path));
    existingRoots.forEach((workspacePath, index) => {
      if (seenPaths.has(workspacePath)) return;
      seenPaths.add(workspacePath);
      const baseName = typeof project.name === "string" && project.name.trim()
        ? project.name.trim()
        : basename(workspacePath);
      result.push({
        id: `codex-desktop:${typeof project.id === "string" ? project.id : id}:${index}`,
        name: existingRoots.length > 1 ? `${baseName} · ${basename(workspacePath)}` : baseName,
        workspacePath,
        createdAt: projectTimestamp(project.createdAt),
        updatedAt: projectTimestamp(project.updatedAt),
      });
    });
  }
  return result;
}

function codexProjectPreviewPlugin(): Plugin {
  return {
    name: "xinmo-codex-project-preview",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.method !== "GET" || request.url?.split("?", 1)[0] !== "/__xinmo/codex-projects") {
          next();
          return;
        }
        try {
          const codexHome = process.env.CODEX_HOME || join(homedir(), ".codex");
          const globalState = JSON.parse(readFileSync(join(codexHome, ".codex-global-state.json"), "utf8"));
          response.statusCode = 200;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify(codexProjectsFromGlobalState(globalState)));
        } catch {
          response.statusCode = 200;
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.end("[]");
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), codexProjectPreviewPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: "127.0.0.1",
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13",
    minify: process.env.TAURI_ENV_DEBUG ? false : "esbuild",
    sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
  },
});
