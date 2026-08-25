import { describe, expect, it } from "vitest";
import { codexProjectsFromGlobalState } from "../../vite.config";

describe("Codex project preview discovery", () => {
  it("uses the Codex desktop project order, expands roots and ignores unavailable paths", () => {
    const state = {
      "project-order": ["project-b", "project-a"],
      "local-projects": {
        "project-a": {
          id: "project-a",
          name: "Alpha",
          rootPaths: ["/workspace/alpha"],
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_100_000,
        },
        "project-b": {
          id: "project-b",
          name: "Beta",
          rootPaths: ["/workspace/beta", "/workspace/missing"],
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_100_000,
        },
      },
    };

    const projects = codexProjectsFromGlobalState(state, (path) => path !== "/workspace/missing");
    expect(projects.map((project) => [project.name, project.workspacePath])).toEqual([
      ["Beta", "/workspace/beta"],
      ["Alpha", "/workspace/alpha"],
    ]);
  });
});
