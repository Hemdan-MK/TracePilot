import { describe, expect, it } from "vitest";
import { indexRepositorySnapshot } from "../src/index.js";

describe("repository-index", () => {
  it("excludes generated files, binaries, gitignore matches, and likely secrets while keeping provenance", () => {
    const commitSha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
    const result = indexRepositorySnapshot({
      commitSha,
      maxChunkLines: 3,
      files: [
        {
          path: ".gitignore",
          content: "*.local.log\nscratch/\n",
          sizeBytes: 21,
        },
        {
          path: "src/app.ts",
          content: ["line1", "line2", "line3", "line4", "line5"].join("\n"),
          sizeBytes: 29,
        },
        {
          path: ".env",
          content: "SECRET=123456",
          sizeBytes: 13,
        },
        {
          path: "src/leaked.ts",
          content: "const key = 'ghp_1234567890abcdef1234';",
          sizeBytes: 39,
        },
        {
          path: "node_modules/pkg/index.js",
          content: "module.exports = {};",
          sizeBytes: 20,
        },
        {
          path: "debug.local.log",
          content: "ignored",
          sizeBytes: 7,
        },
        {
          path: "logo.png",
          content: "\u0000PNG",
          sizeBytes: 4,
        },
      ],
    });

    const byPath = new Map(result.files.map((f) => [f.path, f]));
    expect(byPath.get(".env")?.excludedReason).toBe("secret_file_pattern");
    expect(byPath.get("src/leaked.ts")?.excludedReason).toBe("likely_secret");
    expect(byPath.get("node_modules/pkg/index.js")?.excludedReason).toBe(
      "excluded_directory",
    );
    expect(byPath.get("debug.local.log")?.excludedReason).toBe("gitignore");
    expect(byPath.get("logo.png")?.excludedReason).toBe("binary_file");
    expect(byPath.get("src/app.ts")?.excludedReason).toBeNull();

    const appChunks = result.chunks.filter((c) => c.filePath === "src/app.ts");
    expect(appChunks).toHaveLength(2);
    expect(appChunks[0]).toMatchObject({
      filePath: "src/app.ts",
      commitSha,
      chunkIndex: 0,
      startLine: 1,
      endLine: 3,
      content: "line1\nline2\nline3",
    });
    expect(appChunks[1]).toMatchObject({
      filePath: "src/app.ts",
      commitSha,
      chunkIndex: 1,
      startLine: 4,
      endLine: 5,
      content: "line4\nline5",
    });
  });
});
