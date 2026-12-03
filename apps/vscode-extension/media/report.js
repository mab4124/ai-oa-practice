(function () {
  const vscode = acquireVsCodeApi();
  const md = window.OaPracticeMarkdown;
  const root = document.getElementById('report');
  const esc = md.escapeHtml;

  function duration(seconds) {
    const s = Math.max(0, Math.round(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return h ? h + ':' + pad(m) + ':' + pad(r) : pad(m) + ':' + pad(r);
  }

  function render(report, compact, sessionId) {
    if (!report) {
      root.innerHTML = '<p class="muted">' + (sessionId ? 'This session has not been submitted yet.' : 'Open or submit a session to see its assessment report.') + '</p>';
      return;
    }
    const b = report.breakdown;
    const rows = b.categories
      .map(function (c) {
        const pct = c.ratio === undefined ? 0 : Math.round(c.ratio * 100);
        return '<tr><td>' + esc(c.label) + '<div class="bar"><span data-pct="' + pct + '"></span></div>' + (c.note ? '<div class="muted">' + esc(c.note) + '</div>' : '') + '</td><td>' + c.weight + '%</td><td>' + (c.ran ? c.passed + '/' + c.total : 'not run') + '</td><td>' + (c.points === undefined ? '-' : c.points) + '</td></tr>';
      })
      .join('');
    const ai = report.aiUsage;
    let html = '';
    html += '<h2>' + esc(report.challengeTitle) + '</h2>';
    html += '<div><span class="score">' + report.score + '</span>/100<span class="badge ' + (report.passed ? 'pass' : 'fail') + '">' + (report.passed ? 'passed' : 'not passed') + '</span></div>';
    html += '<p class="muted">' + esc(report.sessionType === 'timed' ? 'Timed assessment' : 'Practice') + ' · ' + (report.aiEnabled ? 'AI assistance allowed' : 'unaided') + ' · ' + duration(report.elapsedSeconds) + (report.timeLimitSeconds ? ' of ' + duration(report.timeLimitSeconds) : '') + ' · submitted ' + esc(new Date(report.submittedAt).toLocaleString()) + '</p>';
    html += '<table><tr><th>Category</th><th>Weight</th><th>Result</th><th>Points</th></tr>' + rows + '</table>';
    html += '<h3>Summary</h3><table>';
    html += '<tr><td>Compilation</td><td>' + esc(report.compilation) + '</td></tr>';
    html += '<tr><td>Tests</td><td>' + report.tests.passed + '/' + report.tests.total + ' passed (visible ' + report.visible.passed + '/' + report.visible.total + ', additional ' + report.evaluation.passed + '/' + report.evaluation.total + ')</td></tr>';
    html += '<tr><td>Execution time</td><td>' + (report.executionMs / 1000).toFixed(1) + ' s</td></tr>';
    html += '<tr><td>Changed files</td><td>' + (report.changedFiles.length ? report.changedFiles.map(function (f) { return '<code>' + esc(f) + '</code>'; }).join(' ') : 'none') + ' (+' + report.diffStat.insertions + ' −' + report.diffStat.deletions + ')</td></tr>';
    html += '</table>';
    html += '<h3>Feedback</h3><ul>' + report.feedback.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>';
    if (!compact) {
      if (report.visible.failures.length) {
        html += '<h3>Failing visible tests</h3><ul>' + report.visible.failures.map(function (f) { return '<li><code>' + esc(f.name) + '</code>' + (f.message ? ' — ' + esc(f.message) : '') + '</li>'; }).join('') + '</ul>';
      }
      html += '<h3>Quality checks</h3><ul>' + report.qualityChecks.map(function (c) { return '<li>' + (c.status === 'passed' ? '✓' : c.status === 'failed' ? '✗' : '–') + ' ' + esc(c.label) + (c.detail ? ' — ' + esc(c.detail) : '') + '</li>'; }).join('') + '</ul>';
      html += '<h3>AI assistance</h3><table>';
      html += '<tr><td>Interactions</td><td>' + ai.totalInteractions + '</td></tr>';
      html += '<tr><td>Hints</td><td>' + ai.hintsRequested + ' (highest level ' + ai.highestHintLevel + ')</td></tr>';
      html += '<tr><td>Repository / code explanations</td><td>' + ai.repositoryExplanations + ' / ' + ai.codeExplanations + '</td></tr>';
      html += '<tr><td>Debugging / test failures analysed</td><td>' + ai.debuggingInteractions + ' / ' + ai.testFailuresAnalysed + '</td></tr>';
      html += '<tr><td>Navigation / reviews / questions</td><td>' + ai.navigationQueries + ' / ' + ai.codeReviews + ' / ' + ai.freeformQuestions + '</td></tr>';
      html += '<tr><td>Model</td><td>' + (ai.models.length ? esc(ai.models.join(', ')) : '-') + (ai.totalInferenceMs ? ' (' + (ai.totalInferenceMs / 1000).toFixed(1) + ' s inference)' : '') + '</td></tr>';
      html += '</table><p class="footnote">These counts show how much assistance you used, to help you plan your practice. They are not a measure of ability.</p>';
      if (report.diagnostics) html += '<h3>Compiler output</h3><pre><code>' + esc(report.diagnostics) + '</code></pre>';
      if (report.snapshotRef) html += '<p class="footnote">Submitted state recorded in the workspace at <code>' + esc(report.snapshotRef) + '</code>.</p>';
    } else {
      html += '<p><a id="open-panel">Open the full report</a></p>';
    }
    root.innerHTML = html;
    // Widths are set through the CSSOM: the content security policy forbids inline styles.
    root.querySelectorAll('[data-pct]').forEach(function (el) { el.style.width = el.getAttribute('data-pct') + '%'; });
    const open = document.getElementById('open-panel');
    if (open) open.addEventListener('click', function () { vscode.postMessage({ type: 'openPanel', sessionId: report.sessionId }); });
  }

  window.addEventListener('message', function (event) {
    if (event.data.type === 'report') render(event.data.report, event.data.compact, event.data.sessionId);
  });
  vscode.postMessage({ type: 'ready' });
})();
