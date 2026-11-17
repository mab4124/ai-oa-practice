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

/** A node in fast-xml-parser's order-preserving output: { tagName: children, ':@': attributes }. */
type OrderedNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  preserveOrder: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  // Reporters escape newlines in failure messages as numeric references (&#10;), which
  // the parser only decodes with this option.
  htmlEntities: true,
});

function tagOf(node: OrderedNode): string | undefined {
  return Object.keys(node).find((key) => key !== ':@');
}

function childrenOf(node: OrderedNode): OrderedNode[] {
  const tag = tagOf(node);
  const value = tag ? node[tag] : undefined;
  return Array.isArray(value) ? (value as OrderedNode[]) : [];
}

function attributesOf(node: OrderedNode): Record<string, string> {
  const attrs = node[':@'];
  return typeof attrs === 'object' && attrs !== null ? (attrs as Record<string, string>) : {};
}

function textOf(nodes: OrderedNode[]): string {
  let out = '';
  for (const node of nodes) {
    const text = node['#text'];
    if (typeof text === 'string' || typeof text === 'number') out += String(text);
    else if (tagOf(node)) out += textOf(childrenOf(node));
  }
  return out;
}

function readCase(node: OrderedNode, suitePath: string[]): JUnitCase {
  const attrs = attributesOf(node);
  const children = childrenOf(node);
  const time = Number(attrs.time);
  const rawStatus = attrs.status;
  const problem = children.find((c) => tagOf(c) === 'failure' || tagOf(c) === 'error');
  const skipped = children.some((c) => tagOf(c) === 'skipped') || rawStatus === 'notrun' || rawStatus === 'disabled';
  const systemOut = children.find((c) => tagOf(c) === 'system-out');
  let status: JUnitCase['status'] = 'passed';
  if (problem || rawStatus === 'fail') status = 'failed';
  else if (skipped) status = 'skipped';
  const details = problem ? textOf(childrenOf(problem)) : undefined;
  return {
    name: attrs.name ?? '(unnamed test)',
    classname: attrs.classname,
    suitePath,
    timeSeconds: Number.isFinite(time) ? time : undefined,
    status,
    rawStatus,
    message: problem ? attributesOf(problem).message : undefined,
    details: details || undefined,
    systemOut: systemOut ? textOf(childrenOf(systemOut)) : undefined,
  };
}

function walk(nodes: OrderedNode[], suitePath: string[], out: JUnitCase[], isRoot: boolean): void {
  for (const node of nodes) {
    const tag = tagOf(node);
    if (tag === 'testcase') {
      out.push(readCase(node, suitePath));
    } else if (tag === 'testsuites') {
      walk(childrenOf(node), suitePath, out, false);
    } else if (tag === 'testsuite') {
      // A bare <testsuite> root (CTest, some pytest versions) carries build metadata as its
      // name rather than a meaningful grouping, so it is not added to the suite path.
      const name = attributesOf(node).name;
      walk(childrenOf(node), !isRoot && name ? [...suitePath, name] : suitePath, out, false);
    }
  }
}

/**
 * Parse JUnit XML as produced by pytest (xunit2), CTest (--output-junit) and the Node.js
 * test runner, preserving document order. Returns an empty list for unparseable input
 * rather than throwing: a broken report is a test-run problem to surface, not a crash.
 */
export function parseJUnit(xml: string): JUnitCase[] {
  let root: OrderedNode[];
  try {
    root = parser.parse(xml) as OrderedNode[];
  } catch {
    return [];
  }
  if (!Array.isArray(root)) return [];
  const out: JUnitCase[] = [];
  walk(root, [], out, true);
  return out;
}
