import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

/** HTML shell for AI OA Practice webviews with a strict content security policy. */
export function webviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri, options: { title: string; scripts: string[]; body: string }): string {
  const nonce = randomBytes(16).toString('base64');
  const media = (file: string): vscode.Uri => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', file));
  const csp = [`default-src 'none'`, `style-src ${webview.cspSource}`, `script-src 'nonce-${nonce}'`, `img-src ${webview.cspSource} data:`, `font-src ${webview.cspSource}`].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${media('common.css')}">
<title>${options.title}</title>
</head>
<body>
${options.body}
<script nonce="${nonce}" src="${media('markdown.js')}"></script>
${options.scripts.map((s) => `<script nonce="${nonce}" src="${media(s)}"></script>`).join('\n')}
</body>
</html>`;
}
