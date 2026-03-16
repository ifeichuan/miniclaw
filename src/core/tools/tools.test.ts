import { test, expect, describe } from "bun:test";
import { createBashTool } from "./bash.ts";
import { createReadTool } from "./read.ts";
import { createWriteTool } from "./write.ts";
import { createEditTool } from "./edit.ts";
import { createGlobTool } from "./glob.ts";
import { createGrepTool } from "./grep.ts";
import { rm, mkdir, writeFile } from "node:fs/promises";

const TEST_DIR = "/tmp/miniclaw-test-tools";

describe("Bash Tool", () => {
  test("executes simple command", async () => {
    const tool = createBashTool("/tmp");
    const result = await tool.execute("test", { command: "echo hello" });

    expect(result.content[0]?.type).toBe("text");
    expect((result.content[0] as any).text).toContain("hello");
    expect((result.content[0] as any).text).toContain("Exit code: 0");
  });

  test("captures stderr", async () => {
    const tool = createBashTool("/tmp");
    const result = await tool.execute("test", { command: "echo error >&2" });

    expect((result.content[0] as any).text).toContain("[stderr]");
    expect((result.content[0] as any).text).toContain("error");
  });

  test("handles command failure", async () => {
    const tool = createBashTool("/tmp");
    const result = await tool.execute("test", { command: "exit 1" });

    expect((result.content[0] as any).text).toContain("Exit code: 1");
  });
});

describe("Read Tool", () => {
  test("reads file with line numbers", async () => {
    await mkdir(TEST_DIR, { recursive: true });
    const testFile = `${TEST_DIR}/test.txt`;
    await writeFile(testFile, "line1\nline2\nline3");

    const tool = createReadTool();
    const result = await tool.execute("test", { file_path: testFile });

    expect((result.content[0] as any).text).toContain("1│line1");
    expect((result.content[0] as any).text).toContain("2│line2");
    expect((result.content[0] as any).text).toContain("3│line3");

    await rm(testFile);
  });

  test("handles non-existent file", async () => {
    const tool = createReadTool();
    const result = await tool.execute("test", { file_path: "/nonexistent" });

    expect((result.content[0] as any).text).toContain("not found");
  });
});

describe("Write Tool", () => {
  test("creates new file", async () => {
    await mkdir(TEST_DIR, { recursive: true });
    const testFile = `${TEST_DIR}/write-test.txt`;

    const tool = createWriteTool();
    const result = await tool.execute("test", {
      file_path: testFile,
      content: "test content",
    });

    expect((result.content[0] as any).text).toContain("Successfully wrote");

    const file = Bun.file(testFile);
    expect(await file.text()).toBe("test content");

    await rm(testFile);
  });
});

describe("Edit Tool", () => {
  test("replaces exact string", async () => {
    await mkdir(TEST_DIR, { recursive: true });
    const testFile = `${TEST_DIR}/edit-test.txt`;
    await writeFile(testFile, "hello world");

    const tool = createEditTool();
    const result = await tool.execute("test", {
      file_path: testFile,
      old_string: "world",
      new_string: "universe",
    });

    expect((result.content[0] as any).text).toContain("Successfully edited");

    const file = Bun.file(testFile);
    expect(await file.text()).toBe("hello universe");

    await rm(testFile);
  });

  test("fails when old_string not found", async () => {
    await mkdir(TEST_DIR, { recursive: true });
    const testFile = `${TEST_DIR}/edit-test2.txt`;
    await writeFile(testFile, "hello world");

    const tool = createEditTool();
    const result = await tool.execute("test", {
      file_path: testFile,
      old_string: "nonexistent",
      new_string: "replacement",
    });

    expect((result.content[0] as any).text).toContain("not found");

    await rm(testFile);
  });
});

describe("Glob Tool", () => {
  test("finds matching files", async () => {
    await mkdir(`${TEST_DIR}/glob`, { recursive: true });
    await writeFile(`${TEST_DIR}/glob/test1.ts`, "");
    await writeFile(`${TEST_DIR}/glob/test2.ts`, "");
    await writeFile(`${TEST_DIR}/glob/test.js`, "");

    const tool = createGlobTool(TEST_DIR);
    const result = await tool.execute("test", { pattern: "glob/*.ts" });

    const text = (result.content[0] as any).text;
    expect(text).toContain("test1.ts");
    expect(text).toContain("test2.ts");
    expect(text).not.toContain("test.js");

    await rm(`${TEST_DIR}/glob`, { recursive: true });
  });
});

describe("Grep Tool", () => {
  test("searches file contents", async () => {
    await mkdir(`${TEST_DIR}/grep`, { recursive: true });
    await writeFile(`${TEST_DIR}/grep/file1.txt`, "hello world\nfoo bar");
    await writeFile(`${TEST_DIR}/grep/file2.txt`, "hello universe");

    const tool = createGrepTool(TEST_DIR);
    const result = await tool.execute("test", {
      pattern: "hello",
      path: `${TEST_DIR}/grep`,
    });

    const text = (result.content[0] as any).text;
    expect(text).toContain("file1.txt");
    expect(text).toContain("file2.txt");
    expect(text).toContain("hello");

    await rm(`${TEST_DIR}/grep`, { recursive: true });
  });
});
