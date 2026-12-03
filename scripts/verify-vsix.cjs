// Verify the packaged VSIX in a clean VS Code environment:
//   1. install it with the VS Code CLI into an empty extensions directory and profile,
//   2. confirm VS Code lists it, and
//   3. run the extension integration tests against the packaged files (not the sources).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } = require('@vscode/test-electron');

const root = path.resolve(__dirname, '..');
const { version } = require(path.join(root, 'apps', 'vscode-extension', 'package.json'));
const vsix = path.join(root, `ai-oa-practice-${version}.vsix`);

async function main() {
  if (!fs.existsSync(vsix)) throw new Error(`${vsix} not found. Run "npm run package" first.`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-practice-vsix-'));
  const extensionsDir = path.join(tmp, 'extensions');
  const userDataDir = path.join(tmp, 'user');
  try {
    const executable = await downloadAndUnzipVSCode(process.env.VSCODE_TEST_VERSION || 'stable');
    const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(executable);
    const common = [...cliArgs, `--extensions-dir=${extensionsDir}`, `--user-data-dir=${userDataDir}`];
    const shell = process.platform === 'win32';
    const quote = (a) => (shell && /\s/.test(a) ? `"${a}"` : a);

    const install = spawnSync(quote(cli), [...common, '--install-extension', vsix].map(quote), { encoding: 'utf8', shell });
    process.stdout.write(install.stdout);
    if (install.status !== 0) throw new Error(`Installing the VSIX failed:\n${install.stderr}`);

    const list = spawnSync(quote(cli), [...common, '--list-extensions', '--show-versions'].map(quote), { encoding: 'utf8', shell });
    if (!list.stdout.includes(`oa-practice.ai-oa-practice@${version}`)) throw new Error(`VS Code does not list the extension:\n${list.stdout}\n${list.stderr}`);
    console.log(`Installed in a clean profile: oa-practice.ai-oa-practice@${version}`);

    const installed = fs.readdirSync(extensionsDir).find((d) => d.startsWith('oa-practice.ai-oa-practice-'));
    if (!installed) throw new Error('The installed extension folder was not found.');
    const extensionPath = path.join(extensionsDir, installed);
    for (const required of ['dist/extension.js', 'dist/node-sqlite3-wasm.wasm', 'bundled/challenges', 'bundled/docker', 'media/tutor.js']) {
      if (!fs.existsSync(path.join(extensionPath, required))) throw new Error(`The installed extension is missing ${required}.`);
    }

    const dataDir = path.join(tmp, 'data');
    await runTests({
      vscodeExecutablePath: executable,
      extensionDevelopmentPath: extensionPath,
      extensionTestsPath: path.join(root, 'apps', 'vscode-extension', 'test', 'suite', 'index.cjs'),
      launchArgs: ['--disable-extensions', '--disable-workspace-trust', `--user-data-dir=${path.join(tmp, 'test-user')}`],
      extensionTestsEnv: { OA_PRACTICE_HOME: dataDir },
    });
    console.log('The packaged extension passed the integration tests.');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
