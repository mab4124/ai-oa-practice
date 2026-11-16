import { XMLParser } from 'fast-xml-parser';

export interface JUnitCase {
  name: string;
  classname?: string;
  /** Names of the enclosing <testsuite> elements, outermost first. */
  suitePath: string[];
  timeSeconds?: number;
  status: 'passed' | 'failed' | 'skipped';
  /** CTest reports its own status attribute (run, fail, notrun, ...). */
  rawStatus?: string;
  message?: string;
  details?: string;
  systemOut?: string;
}

type XmlNode = Record<string, unknown>;

const ARRAY_TAGS = new Set(['testsuite', 'testcase', 'failure', 'error', 'skipped']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  isArray: (name) => ARRAY_TAGS.has(name),
});

function asNodes(value: unknown): XmlNode[] {
  if (Array.isArray(value)) return value.filter((v): v is XmlNode => typeof v === 'object' && v !== null);
  if (typeof value === 'object' && value !== null) return [value as XmlNode];
  return [];
}

function attr(node: XmlNode, name: string): string | undefined {
  const value = node[`@_${name}`];
  return typeof value === 'string' ? value : undefined;
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const parts = value.map(textOf).filter((v): v is string => v !== undefined);
    return parts.length ? parts.join('\n') : undefined;
  }
  if (typeof value === 'object' && value !== null) {
    const text = (value as XmlNode)['#text'];
    return typeof text === 'string' ? text : undefined;
  }
  return undefined;
}

function firstProblem(node: XmlNode): { message?: string; details?: string } | undefined {
  for (const tag of ['failure', 'error']) {
    const entries = node[tag];
    if (entries === undefined) continue;
    const list = Array.isArray(entries) ? entries : [entries];
    const first = list[0];
    if (first === undefined) continue;
    if (typeof first === 'string') return { details: first };
    if (typeof first === 'object' && first !== null) {
      const problem = first as XmlNode;
      return { message: attr(problem, 'message'), details: textOf(problem) };
    }
    return {};
  }
  return undefined;
}

function readCase(node: XmlNode, suitePath: string[]): JUnitCase {
  const time = Number(attr(node, 'time'));
  const rawStatus = attr(node, 'status');
  const problem = firstProblem(node);
  const skipped = node.skipped !== undefined || rawStatus === 'notrun' || rawStatus === 'disabled';
  let status: JUnitCase['status'] = 'passed';
  if (problem || rawStatus === 'fail') status = 'failed';
  else if (skipped) status = 'skipped';
  return {
    name: attr(node, 'name') ?? '(unnamed test)',
    classname: attr(node, 'classname'),
    suitePath,
    timeSeconds: Number.isFinite(time) ? time : undefined,
    status,
    rawStatus,
    message: problem?.message,
    details: problem?.details,
    systemOut: textOf(node['system-out']),
  };
}

function walk(node: XmlNode, suitePath: string[], out: JUnitCase[]): void {
  for (const testcase of asNodes(node.testcase)) out.push(readCase(testcase, suitePath));
  for (const suite of asNodes(node.testsuite)) {
    const name = attr(suite, 'name');
    walk(suite, name ? [...suitePath, name] : suitePath, out);
  }
}

/**
 * Parse JUnit XML as produced by pytest (xunit2), CTest (--output-junit) and the Node.js
 * test runner. Returns an empty list for unparseable input rather than throwing: a broken
 * report is a test-run problem to surface, not a crash.
 */
export function parseJUnit(xml: string): JUnitCase[] {
  let root: XmlNode;
  try {
    root = parser.parse(xml) as XmlNode;
  } catch {
    return [];
  }
  const out: JUnitCase[] = [];
  for (const top of asNodes(root.testsuites)) walk(top, [], out);
  // CTest and some pytest versions use a bare <testsuite> root. Its name is build
  // metadata rather than a meaningful grouping, so it is not added to the suite path.
  for (const suite of asNodes(root.testsuite)) walk(suite, [], out);
  return out;
}
