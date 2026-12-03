// Runs the extension integration tests in a real VS Code instance (@vscode/test-electron).
// The first run downloads a VS Code build into .vscode-test/.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runTests } = require('@vscode/test-electron');

async function main() {
  const extensionDevelopmentPath = path.resolve(__dirname, '..');
  const extensionTestsPath = path.resolve(__dirname, 'suite', 'index.cjs');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-practice-ext-test-'));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-practice-ext-user-'));
  try {
    await runTests({
      version: process.env.VSCODE_TEST_VERSION || 'stable',
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: ['--disable-extensions', '--disable-workspace-trust', `--user-data-dir=${userDataDir}`],
      extensionTestsEnv: { OA_PRACTICE_HOME: dataDir },
    });
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('Extension tests failed:', error);
  process.exit(1);
});
