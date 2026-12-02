import type { FormSchema, RecordValues } from "./form";

/**
 * Build an OpenRosa / ODK XForm instance document from a record so it can be
 * POSTed to ODK Central or KoboToolbox as `xml_submission_file`.
 * Repeats are not yet supported (flat + groups only).
 */

export interface InstanceMeta {
  instanceId: string; // "uuid:..."
  deprecatedId?: string;
  instanceName?: string;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface Node {
  name: string;
  value?: string;
  children: Node[];
}

function child(parent: Node, name: string): Node {
  let n = parent.children.find((c) => c.name === name && c.value === undefined);
  if (!n) {
    n = { name, children: [] };
    parent.children.push(n);
  }
  return n;
}

function render(node: Node, indent: string): string {
  if (node.value !== undefined) return `${indent}<${node.name}>${escapeXml(node.value)}</${node.name}>`;
  if (!node.children.length) return `${indent}<${node.name}/>`;
  const inner = node.children.map((c) => render(c, indent + "  ")).join("\n");
  return `${indent}<${node.name}>\n${inner}\n${indent}</${node.name}>`;
}

export function buildSubmissionXml(form: FormSchema, values: RecordValues, meta: InstanceMeta): string {
  const root: Node = { name: form.rootName, children: [] };
  for (const field of form.fields) {
    if (field.type === "note") continue;
    let parent = root;
    for (const g of field.path) parent = child(parent, g);
    parent.children.push({ name: field.name, value: values[field.name] ?? "", children: [] });
  }
  const metaNode = child(root, "meta");
  metaNode.children.push({ name: "instanceID", value: meta.instanceId, children: [] });
  if (meta.deprecatedId) metaNode.children.push({ name: "deprecatedID", value: meta.deprecatedId, children: [] });
  if (meta.instanceName) metaNode.children.push({ name: "instanceName", value: meta.instanceName, children: [] });

  const body = root.children.map((c) => render(c, "  ")).join("\n");
  const attrs = `id="${escapeXml(form.id)}" version="${escapeXml(form.version)}"`;
  const ns = `xmlns:jr="http://openrosa.org/javarosa" xmlns:orx="http://openrosa.org/xforms"`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${form.rootName} ${attrs} ${ns}>\n${body}\n</${form.rootName}>\n`;
}

/** Format helpers so stored values match XForm data types. */
export const xformValue = {
  date: (d: Date) => d.toISOString().slice(0, 10),
  geopoint: (lat: number, lon: number, alt = 0, acc = 0) => `${lat} ${lon} ${alt} ${acc}`,
  selectMultiple: (names: string[]) => names.join(" "),
};
