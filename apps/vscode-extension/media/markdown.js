// A deliberately small Markdown renderer for tutor answers and reports.
// Everything is HTML-escaped first; only a fixed set of constructs is turned into markup,
// so model output can never inject HTML or script into the webview.
(function () {
  function escapeHtml(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // file.ext or file.ext:12 -> clickable reference (handled by the host page).
  const FILE_REF = /([\w./-]+\.(?:cpp|cc|cxx|hpp|h|py|js|mjs|cjs|ts|md|toml|json|ya?ml|txt))(?::(\d+))?/g;

  function inline(text, known) {
    let out = escapeHtml(text);
    out = out.replace(/`([^`]+)`/g, function (_m, code) {
      return '<code>' + code + '</code>';
    });
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[\s(])_([^_]+)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
    out = out.replace(FILE_REF, function (match, file, line) {
      if (known && !known.has(file)) return match;
      return '<a data-path="' + file + '"' + (line ? ' data-line="' + line + '"' : '') + '>' + match + '</a>';
    });
    return out;
  }

  function render(markdown, knownFiles) {
    const known = knownFiles ? new Set(knownFiles) : null;
    const lines = String(markdown).replace(/\r/g, '').split('\n');
    const html = [];
    let list = null;
    let paragraph = [];
    const flush = function () {
      if (paragraph.length) html.push('<p>' + inline(paragraph.join(' '), known) + '</p>');
      paragraph = [];
    };
    const closeList = function () {
      if (list) html.push('</' + list + '>');
      list = null;
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fence = /^\s*```(.*)$/.exec(line);
      if (fence) {
        flush();
        closeList();
        const body = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
        html.push('<pre><code>' + escapeHtml(body.join('\n')) + '</code></pre>');
        continue;
      }
      const heading = /^(#{1,4})\s+(.*)$/.exec(line);
      if (heading) {
        flush();
        closeList();
        const level = Math.min(4, heading[1].length + 2);
        html.push('<h' + level + '>' + inline(heading[2], known) + '</h' + level + '>');
        continue;
      }
      const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
      const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (bullet || numbered) {
        flush();
        const kind = bullet ? 'ul' : 'ol';
        if (list !== kind) {
          closeList();
          html.push('<' + kind + '>');
          list = kind;
        }
        html.push('<li>' + inline((bullet || numbered)[1], known) + '</li>');
        continue;
      }
      if (!line.trim()) {
        flush();
        closeList();
        continue;
      }
      closeList();
      paragraph.push(line.trim());
    }
    flush();
    closeList();
    return html.join('\n');
  }

  window.OaPracticeMarkdown = { render: render, escapeHtml: escapeHtml };
})();
