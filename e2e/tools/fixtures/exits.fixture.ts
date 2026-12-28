// Run by e2e/tools/run.test.ts: a test file that ends the process that runs it, successfully.
import { test } from "bun:test";

test("exits", () => process.exit(0));
