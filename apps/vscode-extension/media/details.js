(function () {
  const vscode = acquireVsCodeApi();
  const md = window.OaPracticeMarkdown;
  const esc = md.escapeHtml;
  const root = document.getElementById('details');

  function minutes(n) {
    return n === 1 ? '1 minute' : n + ' minutes';
  }

  function render(d) {
    const facts = [
      ['Language', esc(d.language)],
      ['Difficulty', '<span class="difficulty ' + esc(d.difficulty) + '">' + esc(d.difficulty) + '</span>'],
      ['Time', 'about ' + minutes(d.estimatedMinutes)],
      ['Category', esc(d.categories.join(', '))],
      ['Files', String(d.fileCount)],
      ['Best score', d.bestScore === undefined ? 'not attempted yet' : d.bestScore + '/100 <span class="muted">(' + d.attempts + ' submitted attempt' + (d.attempts === 1 ? '' : 's') + ')</span>'],
    ];
    let html = '<section class="card">';
    html += '<h2>' + esc(d.title) + (d.imported ? '<span class="badge">imported</span>' : '') + '</h2>';
    html += '<p class="muted">' + esc(d.summary) + '</p>';
    html += '<table class="facts">' + facts.map(function (f) { return '<tr><th>' + f[0] + '</th><td>' + f[1] + '</td></tr>'; }).join('') + '</table>';
    html += '<div class="skills">' + d.skills.map(function (s) { return '<span class="chip">' + esc(s) + '</span>'; }).join('') + '</div>';
    html += '<div class="start-row">';
    html += '<button id="start-practice" title="Untimed, with the AI tutor available">Start Practice</button>';
    html += '<button id="start-timed" class="secondary" title="Countdown, unaided by default">Start Timed</button>';
    html += '<a id="requirements">Open the problem in the Markdown preview</a>';
    html += '</div></section>';
    html += '<section class="problem">' + (d.problem ? md.render(d.problem, []) : '<p class="muted">The problem statement could not be read.</p>') + '</section>';
    root.innerHTML = html;
    document.getElementById('start-practice').addEventListener('click', function () { vscode.postMessage({ type: 'start', mode: 'practice' }); });
    document.getElementById('start-timed').addEventListener('click', function () { vscode.postMessage({ type: 'start', mode: 'timed' }); });
    document.getElementById('requirements').addEventListener('click', function () { vscode.postMessage({ type: 'requirements' }); });
  }

  window.addEventListener('message', function (event) {
    const m = event.data;
    if (m.type === 'details' && m.details) render(m.details);
  });

  vscode.postMessage({ type: 'ready' });
})();
