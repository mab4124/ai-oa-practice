(function () {
  const vscode = acquireVsCodeApi();
  const md = window.RepoJudgeMarkdown;
  const log = document.getElementById('log');
  const status = document.getElementById('status');
  const input = document.getElementById('input');
  const form = document.getElementById('ask');
  const send = document.getElementById('send');
  const cancel = document.getElementById('cancel');
  const hintButton = document.getElementById('hint-button');
  const buttons = Array.from(document.querySelectorAll('[data-action]'));
  const streaming = new Map();
  let enabled = false;

  function setBusy(busy) {
    send.disabled = busy || !enabled;
    cancel.hidden = !busy;
    buttons.forEach(function (b) {
      b.disabled = busy || !enabled;
    });
  }

  function add(kind, html) {
    const div = document.createElement('div');
    div.className = 'message ' + kind;
    div.innerHTML = html;
    log.appendChild(div);
    div.scrollIntoView({ block: 'end' });
    return div;
  }

  window.addEventListener('message', function (event) {
    const m = event.data;
    if (m.type === 'state') {
      enabled = m.enabled;
      const parts = [];
      if (m.session) parts.push('<strong>' + md.escapeHtml(m.session) + '</strong>');
      if (m.model) parts.push('model ' + md.escapeHtml(m.model));
      let html = parts.join(' · ');
      if (m.reason) html += '<div class="warn">' + md.escapeHtml(m.reason) + '</div>';
      if (m.enabled && !m.model) html += '<div><a id="select-model">Select an Ollama model</a> · <a id="setup">Setup guide</a></div>';
      status.innerHTML = html;
      const select = document.getElementById('select-model');
      if (select) select.addEventListener('click', function () { vscode.postMessage({ type: 'selectModel' }); });
      const setup = document.getElementById('setup');
      if (setup) setup.addEventListener('click', function () { vscode.postMessage({ type: 'setup' }); });
      if (m.nextHint) {
        hintButton.textContent = 'Hint ' + m.nextHint + '/4';
        hintButton.title = 'Next: ' + m.hintNames[m.nextHint];
      } else {
        hintButton.textContent = 'Hints used';
      }
      setBusy(false);
      if (!m.nextHint) hintButton.disabled = true;
    } else if (m.type === 'user') {
      add('user', md.escapeHtml(m.label));
    } else if (m.type === 'start') {
      const div = add('assistant typing', '');
      streaming.set(m.id, { div: div, text: '' });
      setBusy(true);
    } else if (m.type === 'token') {
      const entry = streaming.get(m.id);
      if (!entry) return;
      entry.text += m.text;
      entry.div.innerHTML = md.render(entry.text);
    } else if (m.type === 'final') {
      const entry = streaming.get(m.id);
      const div = entry ? entry.div : add('assistant', '');
      div.classList.remove('typing');
      // Replace the streamed draft with the validated answer.
      div.innerHTML = md.render(m.content, m.references.map(function (r) { return r.path; })) + '<div class="meta">' + md.escapeHtml(m.meta) + '</div>';
      streaming.delete(m.id);
      setBusy(false);
    } else if (m.type === 'error') {
      const entry = streaming.get(m.id);
      if (entry) entry.div.remove();
      streaming.delete(m.id);
      add('error', md.escapeHtml(m.message));
      setBusy(false);
    }
  });

  log.addEventListener('click', function (event) {
    const link = event.target.closest('a[data-path]');
    if (!link) return;
    vscode.postMessage({ type: 'open', path: link.getAttribute('data-path'), line: Number(link.getAttribute('data-line')) || undefined });
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    vscode.postMessage({ type: 'ask', text: text });
    input.value = '';
  });
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  buttons.forEach(function (button) {
    button.addEventListener('click', function () {
      vscode.postMessage({ type: 'action', action: button.getAttribute('data-action') });
    });
  });
  cancel.addEventListener('click', function () { vscode.postMessage({ type: 'cancel' }); });
  document.getElementById('clear').addEventListener('click', function () {
    log.innerHTML = '';
    vscode.postMessage({ type: 'clear' });
  });

  vscode.postMessage({ type: 'ready' });
})();
