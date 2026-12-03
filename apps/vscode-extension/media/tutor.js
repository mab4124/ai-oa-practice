(function () {
  const vscode = acquireVsCodeApi();
  const md = window.OaPracticeMarkdown;
  const log = document.getElementById('log');
  const status = document.getElementById('status');
  const input = document.getElementById('input');
  const form = document.getElementById('ask');
  const send = document.getElementById('send');
  const cancel = document.getElementById('cancel');
  const hints = document.getElementById('hints');
  const buttons = Array.from(document.querySelectorAll('[data-action]'));
  const streaming = new Map();
  let enabled = false;
  let steps = [];
  let busy = false;

  const STATE_TEXT = { used: 'used - ask again', available: 'available', locked: 'locked' };

  // One button per hint level. Locked levels stay disabled until the level below is used.
  function renderHints() {
    hints.innerHTML = '';
    steps.forEach(function (step) {
      const button = document.createElement('button');
      button.className = 'hint-step ' + step.state;
      button.setAttribute('data-level', String(step.level));
      button.setAttribute('data-state', step.state);
      button.textContent = (step.state === 'used' ? '✓ ' : step.state === 'locked' ? '🔒 ' : '') + step.level + ' · ' + step.name;
      button.title = 'Hint level ' + step.level + ': ' + step.name + ' (' + STATE_TEXT[step.state] + ')';
      button.setAttribute('aria-label', button.title);
      button.disabled = busy || !enabled || step.state === 'locked';
      hints.appendChild(button);
    });
    hints.hidden = steps.length === 0;
    hints.previousElementSibling.hidden = steps.length === 0;
  }

  function setBusy(value) {
    busy = value;
    send.disabled = busy || !enabled;
    cancel.hidden = !busy;
    buttons.forEach(function (b) {
      b.disabled = busy || !enabled;
    });
    renderHints();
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
      steps = m.hints || [];
      setBusy(streaming.size > 0);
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
  hints.addEventListener('click', function (event) {
    const button = event.target.closest('button[data-level]');
    if (!button || button.disabled) return;
    vscode.postMessage({ type: 'hint', level: Number(button.getAttribute('data-level')) });
  });
  cancel.addEventListener('click', function () { vscode.postMessage({ type: 'cancel' }); });
  document.getElementById('clear').addEventListener('click', function () {
    log.innerHTML = '';
    vscode.postMessage({ type: 'clear' });
  });

  vscode.postMessage({ type: 'ready' });
})();
