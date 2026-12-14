/**
 * Streaming XML parser for combined.dnd40.xml
 *
 * Handles:
 * - UTF-8 BOM
 * - Single-line 49MB file (SAX streaming, no DOM)
 * - Nested <RulesElement> structure with:
 *   - attributes (name, type, internal-id, source, revision-date)
 *   - <Prereqs>, <print-prereqs>, <Flavor>
 *   - <Category>
 *   - <specific name="X">value</specific>
 *   - <rules> containing <statadd>, <grant>, <select>, <modify>, etc.
 *   - Loose narrative text outside child elements
 *
 * Emits one RulesElementRaw per <RulesElement> via callback.
 */

import { createReadStream } from 'node:fs';
import sax from 'sax';
import type { RulesElementRaw, RuleNode } from '@heroic4e/shared';
import { ELEMENT_TYPE_TO_CATEGORY } from '@heroic4e/shared';

export interface ParseOptions {
  onElement: (element: RulesElementRaw) => void | Promise<void>;
  onError?: (error: Error) => void;
  onProgress?: (bytesRead: number) => void;
}

interface ParserState {
  inRulesElement: boolean;
  inRules: boolean;
  currentTag: string | null;
  currentSpecificName: string | null;
  textBuffer: string;
  rawXmlBuffer: string;

  // Current element being built
  name: string;
  type: string;
  internalId: string;
  source: string;
  revisionDate: string | null;
  prereqs: string | null;
  printPrereqs: string | null;
  flavor: string | null;
  specifics: Record<string, string>;
  rules: RuleNode[];
  categoryRefs: string[];
  narrativeChunks: string[];
  depth: number; // nesting depth within RulesElement
}

function freshState(): ParserState {
  return {
    inRulesElement: false,
    inRules: false,
    currentTag: null,
    currentSpecificName: null,
    textBuffer: '',
    rawXmlBuffer: '',
    name: '',
    type: '',
    internalId: '',
    source: '',
    revisionDate: null,
    prereqs: null,
    printPrereqs: null,
    flavor: null,
    specifics: {},
    rules: [],
    categoryRefs: [],
    narrativeChunks: [],
    depth: 0,
  };
}

// Tags that are known children of RulesElement (text captured into specific fields)
const KNOWN_CHILD_TAGS = new Set([
  'prereqs', 'print-prereqs', 'flavor', 'category', 'specific', 'rules',
]);

// Tags that are children of <rules>
const RULE_CHILD_TAGS = new Set([
  'statadd', 'grant', 'select', 'modify', 'replace', 'textstring', 'drop',
]);

export async function parseXmlFile(
  filePath: string,
  options: ParseOptions,
): Promise<{ totalElements: number; totalBytes: number }> {
  return new Promise((resolve, reject) => {
    const parser = sax.createStream(/*strict*/ true, {
      trim: false,
      normalize: false,
      xmlns: false,
    });

    let state = freshState();
    let totalElements = 0;
    let totalBytes = 0;
    let pendingPromise: Promise<void> | null = null;

    // Reconstruct raw XML for preservation
    function appendRaw(text: string) {
      if (state.inRulesElement) {
        state.rawXmlBuffer += text;
      }
    }

    parser.on('opentag', (node: sax.Tag) => {
      const tagName = node.name;
      const attrs = node.attributes as Record<string, string>;

      if (tagName === 'RulesElement') {
        state = freshState();
        state.inRulesElement = true;
        state.name = attrs.name || '';
        state.type = attrs.type || '';
        state.internalId = attrs['internal-id'] || '';
        state.source = attrs.source || '';
        state.revisionDate = attrs['revision-date'] || null;

        // Start raw XML capture
        const attrStr = Object.entries(attrs)
          .map(([k, v]) => `${k}="${escapeXml(v)}"`)
          .join(' ');
        state.rawXmlBuffer = `<RulesElement ${attrStr}>`;
        state.depth = 0;
        return;
      }

      if (!state.inRulesElement) return;

      state.depth++;
      appendRaw(`<${tagName}${formatAttrs(attrs)}${node.isSelfClosing ? ' /' : ''}>`);

      const lower = tagName.toLowerCase();

      if (lower === 'rules') {
        state.inRules = true;
        state.currentTag = 'rules';
        return;
      }

      if (state.inRules && RULE_CHILD_TAGS.has(tagName)) {
        state.rules.push({
          tag: tagName as RuleNode['tag'],
          attrs: { ...attrs },
        });
        return;
      }

      if (lower === 'specific') {
        state.currentSpecificName = attrs.name || null;
        state.textBuffer = '';
        state.currentTag = 'specific';
        return;
      }

      if (lower === 'prereqs') {
        state.textBuffer = '';
        state.currentTag = 'prereqs';
        return;
      }
      if (lower === 'print-prereqs') {
        state.textBuffer = '';
        state.currentTag = 'print-prereqs';
        return;
      }
      if (lower === 'flavor') {
        state.textBuffer = '';
        state.currentTag = 'flavor';
        return;
      }
      if (lower === 'category') {
        state.textBuffer = '';
        state.currentTag = 'category';
        return;
      }

      // Unknown child tag — part of narrative content
      state.currentTag = tagName;
      state.textBuffer = '';
    });

    parser.on('text', (text: string) => {
      if (!state.inRulesElement) return;

      appendRaw(escapeXml(text));

      if (state.currentTag) {
        state.textBuffer += text;
      } else {
        // Text directly inside RulesElement (not in any child tag) = narrative
        const trimmed = text.trim();
        if (trimmed) {
          state.narrativeChunks.push(text);
        }
      }
    });

    parser.on('cdata', (text: string) => {
      if (!state.inRulesElement) return;
      appendRaw(`<![CDATA[${text}]]>`);
      if (state.currentTag) {
        state.textBuffer += text;
      }
    });

    parser.on('closetag', (tagName: string) => {
      if (tagName === 'RulesElement' && state.inRulesElement) {
        state.rawXmlBuffer += '</RulesElement>';

        const category = ELEMENT_TYPE_TO_CATEGORY[state.type] || 'unknown';

        const element: RulesElementRaw = {
          internalId: state.internalId,
          name: state.name,
          type: state.type,
          source: state.source,
          revisionDate: state.revisionDate,
          category,
          prereqs: state.prereqs?.trim() || null,
          printPrereqs: state.printPrereqs?.trim() || null,
          flavor: state.flavor?.trim() || null,
          specifics: state.specifics,
          rules: state.rules,
          categoryRefs: state.categoryRefs,
          narrativeText: state.narrativeChunks.join('').trim() || null,
          rawXml: state.rawXmlBuffer,
        };

        totalElements++;
        const result = options.onElement(element);
        if (result && typeof result.then === 'function') {
          pendingPromise = result;
        }

        state.inRulesElement = false;
        return;
      }

      if (!state.inRulesElement) return;

      appendRaw(`</${tagName}>`);
      state.depth--;

      const lower = tagName.toLowerCase();

      if (lower === 'rules') {
        state.inRules = false;
        state.currentTag = null;
        return;
      }

      if (state.inRules && RULE_CHILD_TAGS.has(tagName)) {
        return;
      }

      if (lower === 'specific' && state.currentTag === 'specific') {
        if (state.currentSpecificName) {
          // CB data legitimately repeats specific names (two Property lines
          // on an item, two Requirement lines on a stance attack, augment
          // sections). Plain assignment silently dropped every earlier
          // occurrence — 984 elements lost stat lines (migration 023
          // restored them; this keeps re-imports from regressing).
          //  - Property: merge newline-joined (single-field consumers:
          //    display, item-effect parsers).
          //  - Anything else: space-prefix until free, CB's own convention
          //    for continuation lines (' Hit'), which the client renders.
          const name = state.currentSpecificName;
          const value = state.textBuffer.trim();
          if (state.specifics[name] !== undefined && state.specifics[name] !== value && value) {
            if (name.trim() === 'Property') {
              state.specifics[name] = `${state.specifics[name]}\n${value}`;
            } else {
              let key = ` ${name}`;
              while (state.specifics[key] !== undefined && state.specifics[key] !== value) key = ` ${key}`;
              state.specifics[key] = value;
            }
          } else if (state.specifics[name] === undefined) {
            state.specifics[name] = value;
          }
        }
        state.currentSpecificName = null;
        state.currentTag = null;
        state.textBuffer = '';
        return;
      }

      if (lower === 'prereqs' && state.currentTag === 'prereqs') {
        state.prereqs = state.textBuffer;
        state.currentTag = null;
        state.textBuffer = '';
        return;
      }
      if (lower === 'print-prereqs' && state.currentTag === 'print-prereqs') {
        state.printPrereqs = state.textBuffer;
        state.currentTag = null;
        state.textBuffer = '';
        return;
      }
      if (lower === 'flavor' && state.currentTag === 'flavor') {
        state.flavor = state.textBuffer;
        state.currentTag = null;
        state.textBuffer = '';
        return;
      }
      if (lower === 'category' && state.currentTag === 'category') {
        const refs = state.textBuffer.trim().split(',').map(s => s.trim()).filter(Boolean);
        state.categoryRefs.push(...refs);
        state.currentTag = null;
        state.textBuffer = '';
        return;
      }

      // Close of an unknown child tag — collect its text as narrative
      if (state.currentTag && !KNOWN_CHILD_TAGS.has(lower) && !state.inRules) {
        if (state.textBuffer.trim()) {
          state.narrativeChunks.push(state.textBuffer);
        }
        state.currentTag = null;
        state.textBuffer = '';
      }
    });

    parser.on('error', (err: Error) => {
      if (options.onError) {
        options.onError(err);
      }
      // SAX recovers from errors if we resume
      (parser as any)._parser.error = null;
      (parser as any)._parser.resume();
    });

    parser.on('end', () => {
      if (pendingPromise) {
        pendingPromise.then(() => resolve({ totalElements, totalBytes }));
      } else {
        resolve({ totalElements, totalBytes });
      }
    });

    // Stream the file through the parser
    const stream = createReadStream(filePath, { encoding: 'utf-8' });
    stream.on('data', (chunk: string | Buffer) => {
      const str = typeof chunk === 'string' ? chunk : chunk.toString('utf-8');
      totalBytes += Buffer.byteLength(str, 'utf-8');
      if (options.onProgress) {
        options.onProgress(totalBytes);
      }
    });
    stream.on('error', reject);
    stream.pipe(parser);
  });
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatAttrs(attrs: Record<string, string>): string {
  const parts = Object.entries(attrs).map(([k, v]) => ` ${k}="${escapeXml(v)}"`);
  return parts.join('');
}
