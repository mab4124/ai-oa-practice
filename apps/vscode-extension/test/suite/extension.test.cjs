const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8'));

describe('AI OA Practice extension', function () {
  let api;
  let practice;

  before(async function () {
    const extension = vscode.extensions.getExtension('oa-practice.ai-oa-practice');
    assert.ok(extension, 'the extension is installed in the test host');
    api = await extension.activate();
    assert.ok(api, 'activate() returned the test API');
  });

  it('activates and discovers every built-in challenge', function () {
    const root = path.join(api.core.assetsDir, 'challenges');
    const manifests = fs.readdirSync(root).flatMap((language) =>
      fs.statSync(path.join(root, language)).isDirectory()
        ? fs.readdirSync(path.join(root, language)).filter((id) => fs.existsSync(path.join(root, language, id, 'challenge.yaml')))
        : [],
    );
    assert.ok(manifests.length >= 6, 'at least the six original challenges ship');
    assert.equal(api.challengeCount(), manifests.length);
  });

  it('contributes a Get Started walkthrough whose steps all have content', async function () {
    const [walkthrough] = manifest.contributes.walkthroughs;
    assert.equal(walkthrough.id, 'oaPractice.getStarted');
    for (const step of walkthrough.steps) {
      const media = path.resolve(__dirname, '..', '..', step.media.markdown);
      assert.ok(fs.existsSync(media), `${step.media.markdown} exists`);
      for (const [, command] of step.description.matchAll(/\(command:([\w.]+)/g)) {
        if (command.startsWith('oa-practice.') && !command.endsWith('.focus')) {
          assert.ok(manifest.contributes.commands.some((c) => c.command === command), `${command} is contributed`);
        }
      }
    }
    await vscode.commands.executeCommand('oaPractice.getStarted');
  });

  it('registers every contributed command', async function () {
    const registered = new Set(await vscode.commands.getCommands(true));
    for (const command of manifest.contributes.commands) {
      assert.ok(registered.has(command.command), `${command.command} is registered`);
    }
  });

  it('contributes an Activity Bar container with five views', async function () {
    const views = manifest.contributes.views['oa-practice'].map((v) => v.id);
    assert.deepEqual(views, ['oaPractice.challenges', 'oaPractice.session', 'oaPractice.tutor', 'oaPractice.results', 'oaPractice.history']);
    for (const id of views) await vscode.commands.executeCommand(`${id}.focus`);
  });

  it('shows a challenge details page with metadata and the problem statement', async function () {
    const details = await vscode.commands.executeCommand('oaPractice.showChallengeDetails', 'cachebox-cache-invalidation');
    assert.ok(details, 'the details model was returned');
    assert.equal(details.id, 'cachebox-cache-invalidation');
    assert.equal(details.difficulty, 'medium');
    assert.ok(details.fileCount > 0);
    assert.ok(details.skills.length > 0);
    assert.match(details.problem, /CacheBox/);
    assert.equal(api.challengeDetailsShown(), 'cachebox-cache-invalidation');
    // The same panel is reused for the next challenge.
    await vscode.commands.executeCommand('oaPractice.showChallengeDetails', 'rateguard-rate-limiting');
    assert.equal(api.challengeDetailsShown(), 'rateguard-rate-limiting');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(api.challengeDetailsShown(), undefined);
  });

  it('creates a practice session with an isolated workspace', async function () {
    practice = await vscode.commands.executeCommand('oaPractice.startPractice', 'cachebox-cache-invalidation', { open: false });
    assert.ok(practice, 'a session was returned');
    assert.equal(practice.type, 'practice');
    assert.ok(fs.existsSync(path.join(practice.workspacePath, 'cachebox', 'cache.py')));
    assert.ok(!fs.existsSync(path.join(practice.workspacePath, 'evaluation')));
    api.setSession(practice);
    assert.equal(api.currentSession().id, practice.id);
  });

  it('shows the session in the status bar', async function () {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.match(api.statusBarText(), /AI OA Practice \| CacheBox \| practice/);
  });

  it('shows the countdown for a timed assessment and keeps AI off by default', async function () {
    const timed = await vscode.commands.executeCommand('oaPractice.startTimed', 'rateguard-rate-limiting', { open: false, minutes: 30, aiEnabled: false });
    assert.equal(timed.aiEnabled, false);
    api.setSession(timed);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.match(api.statusBarText(), /RateGuard \| (29|30):\d\d remaining/);
    // Far from the 10- and 5-minute marks, no warning has been recorded yet.
    assert.deepEqual(api.timerWarningsShown(timed.id), []);
    api.setSession(practice);
  });

  it('shows a Docker warning in the status bar only while Docker is unavailable', async function () {
    const status = await vscode.commands.executeCommand('oaPractice.checkDocker');
    assert.equal(typeof status.available, 'boolean');
    if (status.available) {
      assert.equal(api.dockerStatusText(), '');
    } else {
      assert.match(api.dockerStatusText(), /Docker not (found|running|responding) · Retry/);
      // Without Docker a test run stops before starting a container and reports nothing.
      assert.equal(await vscode.commands.executeCommand('oaPractice.runTests'), undefined);
    }
  });

  it('runs the doctor checks', async function () {
    const report = await vscode.commands.executeCommand('oaPractice.doctor');
    assert.ok(report.checks.some((c) => c.id === 'git' && c.status === 'ok'));
    assert.ok(report.checks.some((c) => c.id === 'challenges' && c.status === 'ok'));
  });

  it('offers a fix for every failed or warning doctor check', async function () {
    const report = await vscode.commands.executeCommand('oaPractice.doctor');
    const items = api.doctorFixItems(report);
    const problems = report.checks.filter((c) => c.status !== 'ok');
    assert.equal(items.filter((i) => i.separator).length, problems.length);
    // Each problem's separator is followed by its fixes, ending with Retry.
    const groups = [];
    for (const item of items) {
      if (item.separator) groups.push([]);
      else groups.at(-1).push(item.action);
    }
    for (const fixes of groups) {
      assert.ok(fixes.length >= 1);
      assert.equal(fixes.at(-1), 'retry');
    }
    // A made-up report with every kind of problem maps to the expected actions.
    const synthetic = {
      coreReady: true,
      executionReady: false,
      aiReady: false,
      checks: [
        { id: 'docker', label: 'Docker engine', status: 'error', detail: 'The docker command was not found.', fixes: ['open-docker-download', 'retry'] },
        { id: 'image-cpp', label: 'Execution image (cpp)', status: 'warning', detail: 'not built', fixes: ['build-images'] },
        { id: 'ollama-model', label: 'AI model', status: 'warning', detail: '2 installed, none selected', fixes: ['select-model'] },
      ],
    };
    const actions = api.doctorFixItems(synthetic).filter((i) => !i.separator).map((i) => i.action);
    assert.deepEqual(actions, ['open-docker-download', 'retry', 'build-images', 'retry', 'select-model', 'retry']);
  });

  it('shows the hint ladder with the first level available and the rest locked', async function () {
    api.setSession(practice);
    const steps = api.tutorHintSteps();
    assert.deepEqual(steps.map((s) => s.level), [1, 2, 3, 4]);
    assert.deepEqual(steps.map((s) => s.state), ['available', 'locked', 'locked', 'locked']);
    assert.equal(steps[0].name, 'Conceptual hint');
  });

  it('keeps working when Ollama is unavailable', async function () {
    const status = await api.core.aiStatus();
    // Whether or not Ollama runs on this machine, the call must not throw.
    assert.equal(typeof status.reachable, 'boolean');
    await vscode.commands.executeCommand('oaPractice.tutor.focus');
  });

  it('runs the visible tests in Docker and reports results', async function () {
    const docker = await api.core.docker.status();
    if (!docker.available) this.skip();
    const result = await vscode.commands.executeCommand('oaPractice.runTests');
    assert.ok(result, 'a result was returned');
    assert.notEqual(result.status, 'infrastructure-error', result.infrastructureMessage);
    assert.equal(result.total, 16);
    assert.ok(result.failed > 0, 'the starter still has its defects');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.match(api.statusBarText(), new RegExp(`${result.passed}/${result.total}`));
  });

  it('resets the workspace without touching the original challenge', async function () {
    const file = path.join(practice.workspacePath, 'cachebox', 'cache.py');
    fs.writeFileSync(file, '# broken\n');
    await api.core.resetSession(practice.id);
    assert.match(fs.readFileSync(file, 'utf8'), /class Cache/);
  });
});
