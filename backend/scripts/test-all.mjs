import { MongoMemoryReplSet } from "mongodb-memory-server";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Isolated loopback replica sets; never use the application's configured database.
const cwd = fileURLToPath(new URL("../", import.meta.url));
const downloadDir = fileURLToPath(new URL("../node_modules/.cache/mongodb-binaries", import.meta.url));
const mongoVersion = process.env.MONGOMS_VERSION || "7.0.14";
let replica;
try {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: mongoVersion, downloadDir } });
  const env = { ...process.env, NODE_ENV: 'test', CHAPTER_TEST_MONGO_URI: replica.getUri(), BOOK_DB_TEST: '1',
    MONGOMS_DOWNLOAD_DIR: downloadDir, MONGOMS_VERSION: mongoVersion,
    DOTENV_CONFIG_PATH: fileURLToPath(new URL('../tests/fixtures/__no_application_env__', import.meta.url)) };
  delete env.MONGO_URI;
  delete env.RAILWAY_ENVIRONMENT_ID;
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", ...process.argv.slice(2)], {
      cwd, stdio: "inherit", windowsHide: true,
      env,
    });
    child.once("error", reject);
    child.once("exit", code => resolve(code ?? 1));
  });
  process.exitCode = code;
} finally {
  await replica?.stop();
}
