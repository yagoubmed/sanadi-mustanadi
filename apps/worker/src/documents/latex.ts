/**
 * LaTeX-to-text conversion for translation.
 *
 * The reader translates prose, not markup. Every control sequence is consumed
 * here so a translation unit never contains `\command` tokens: wrappers keep
 * their visible argument, references keep their key in brackets, math symbols
 * become Unicode, and layout-only commands disappear. The original uploaded
 * `.tex`/ZIP project is never rewritten, so its commands stay byte-for-byte
 * unchanged in the LaTeX workspace.
 */

const HEADING_PREFIX: Record<string, string> = {
  chapter: '#',
  section: '##',
  subsection: '###',
  subsubsection: '####',
  paragraph: '#####',
  subparagraph: '######',
};

const TEX_SYMBOLS: Record<string, string> = {
  // Greek letters
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  // Operators and relations
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', ast: '∗', star: '⋆',
  circ: '∘', bullet: '•', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠',
  ne: '≠', approx: '≈', sim: '∼', simeq: '≃', equiv: '≡', propto: '∝',
  infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫',
  oint: '∮', to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', mapsto: '↦',
  uparrow: '↑', downarrow: '↓', forall: '∀', exists: '∃', neg: '¬',
  land: '∧', lor: '∨', cap: '∩', cup: '∪', subset: '⊂', supset: '⊃',
  subseteq: '⊆', supseteq: '⊇', emptyset: '∅', varnothing: '∅', in: '∈',
  notin: '∉', therefore: '∴', because: '∵', ldots: '…', dots: '…', cdots: '⋯',
  prime: '′', degree: '°', angle: '∠', perp: '⊥', parallel: '∥', mid: '∣',
  ell: 'ℓ', hbar: 'ℏ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', wp: '℘',
  imath: 'ı', jmath: 'ȷ', copyright: '©', textcopyright: '©',
  textregistered: '®', texttrademark: '™', dag: '†', ddag: '‡',
  LaTeX: 'LaTeX', TeX: 'TeX', BibTeX: 'BibTeX', XeLaTeX: 'XeLaTeX',
};

const TEX_LETTERS: Record<string, string> = {
  i: 'ı', j: 'ȷ', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å',
  o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ss: 'ß',
};

const TEX_ACCENTS: Record<string, string> = {
  "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303',
  '=': '\u0304', '.': '\u0307', c: '\u0327', k: '\u0328', r: '\u030a',
  u: '\u0306', v: '\u030c', H: '\u030b', b: '\u0331', d: '\u0323',
};

/** Escaped characters and spacing control symbols. */
const TEX_LITERALS: Record<string, string> = {
  '%': '%', '&': '&', '_': '_', '#': '#', '$': '$', '{': '{', '}': '}',
  ' ': ' ', ',': ' ', ';': ' ', ':': ' ', '!': '', '/': '', '-': '', '@': '',
  '\\': '\n',
};

const SPACING_COMMANDS = new Set([
  'quad', 'qquad', 'enspace', 'enskip', 'thinspace', 'negthinspace',
  'nobreakspace', 'space', 'hfill', 'vfill', 'newblock',
]);

/**
 * Commands whose arguments are layout/config only: drop the command and every
 * leading optional/required argument. None of their arguments is prose.
 */
const DROP_COMMANDS = new Set([
  'documentclass', 'usepackage', 'RequirePackage', 'PassOptionsToPackage',
  'newcommand', 'renewcommand', 'providecommand', 'DeclareMathOperator',
  'def', 'gdef', 'edef', 'xdef', 'let', 'newenvironment', 'renewenvironment',
  'setlength', 'addtolength', 'setcounter', 'addtocounter', 'settowidth',
  'settoheight', 'settodepth', 'geometry', 'hypersetup', 'pagestyle',
  'thispagestyle', 'pagenumbering', 'graphicspath', 'includeonly',
  'bibliographystyle', 'bibliography', 'addbibresource', 'printbibliography',
  'vspace', 'hspace', 'vskip', 'hskip', 'kern', 'mkern', 'mskip',
  'rule', 'hline', 'toprule', 'midrule', 'bottomrule', 'cline', 'cmidrule',
  'noindent', 'indent', 'centering', 'raggedright', 'raggedleft',
  'linespread', 'baselineskip', 'maketitle', 'tableofcontents',
  'listoffigures', 'listoftables', 'appendix', 'clearpage', 'cleardoublepage',
  'newpage', 'pagebreak', 'nopagebreak', 'linebreak', 'nolinebreak',
  'smallskip', 'medskip', 'bigskip', 'vfil', 'hfil', 'vss', 'hss',
  'small', 'footnotesize', 'scriptsize', 'normalsize', 'large', 'Large',
  'LARGE', 'huge', 'Huge', 'tiny', 'bfseries', 'itshape', 'ttfamily',
  'rmfamily', 'sffamily', 'mdseries', 'upshape', 'slshape', 'scshape',
  'em', 'bf', 'it', 'tt', 'rm', 'sf', 'sl', 'sc', 'cal', 'selectlanguage',
  'setmainlanguage', 'setotherlanguages', 'setdefaultlanguage',
  'title', 'author', 'date', 'thanks', 'email', 'affiliation', 'institute',
  'today', 'and', 'maketitle', 'nocite', 'label', 'footnotemark',
  'footnotetext', 'index', 'glossary', 'input', 'include', 'subfile', 'import',
  'subimport', 'includeonly', 'phantom', 'hphantom', 'vphantom',
  'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl',
  'Bigr', 'biggl', 'biggr', 'Biggl', 'Biggr', 'displaystyle', 'textstyle',
  'scriptstyle', 'scriptscriptstyle', 'limits', 'nolimits', 'nonumber',
  'notag', 'allowdisplaybreaks', 'hrule', 'vrule',
]);

/** Drop only the command, keep no arguments (used for math layout switches). */
const SILENT_COMMANDS = new Set([
  'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl',
  'Bigr', 'biggl', 'biggr', 'Biggl', 'Biggr', 'displaystyle', 'textstyle',
  'scriptstyle', 'scriptscriptstyle', 'limits', 'nolimits', '!',
]);

function readCommand(input: string, start: number): { name: string; end: number } {
  // input[start] is a backslash.
  let index = start + 1;
  const first = input[index] ?? '';
  if (!/[A-Za-z@]/.test(first)) {
    return { name: first, end: Math.min(input.length, index + 1) };
  }
  while (index < input.length && /[A-Za-z@]/.test(input[index]!)) index += 1;
  let name = input.slice(start + 1, index);
  if (input[index] === '*') {
    index += 1;
    name += '*';
  }
  return { name: name.replace(/\*$/, ''), end: index };
}

function skipSpaces(input: string, start: number): number {
  let index = start;
  while (index < input.length && /\s/.test(input[index]!)) index += 1;
  return index;
}

function readGroup(input: string, start: number): { content: string; end: number } | null {
  if (input[start] !== '{') return null;
  let depth = 0;
  for (let index = start; index < input.length; index += 1) {
    const char = input[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return { content: input.slice(start + 1, index), end: index + 1 };
    }
  }
  return null;
}

function skipOptionalArguments(input: string, start: number): number {
  let index = start;
  for (;;) {
    index = skipSpaces(input, index);
    if (input[index] !== '[') return index;
    let depth = 0;
    for (; index < input.length; index += 1) {
      const char = input[index];
      if (char === '\\') {
        index += 1;
        continue;
      }
      if (char === '[') depth += 1;
      else if (char === ']') {
        depth -= 1;
        if (depth === 0) {
          index += 1;
          break;
        }
      }
    }
  }
}

function readOptionalArgument(input: string, start: number): { content: string; end: number } | null {
  const index = skipSpaces(input, start);
  if (input[index] !== '[') return null;
  let depth = 0;
  for (let cursor = index; cursor < input.length; cursor += 1) {
    const char = input[cursor];
    if (char === '\\') {
      cursor += 1;
      continue;
    }
    if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return { content: input.slice(index + 1, cursor), end: cursor + 1 };
    }
  }
  return null;
}

function skipCommandArguments(input: string, start: number): number {
  let index = skipOptionalArguments(input, start);
  for (;;) {
    const next = skipSpaces(input, index);
    if (input[next] !== '{') return index;
    const group = readGroup(input, next);
    if (!group) return index;
    index = group.end;
  }
}

function skipGroups(input: string, start: number, count: number): number {
  let index = skipOptionalArguments(input, start);
  for (let consumed = 0; consumed < count; consumed += 1) {
    index = skipSpaces(input, index);
    if (input[index] !== '{') return index;
    const group = readGroup(input, index);
    if (!group) return index;
    index = group.end;
  }
  return index;
}

function keepLastGroup(input: string, start: number, totalGroups: number): { text: string; end: number } {
  let index = skipOptionalArguments(input, start);
  let last = '';
  let found = 0;
  for (let cursor = 0; cursor < totalGroups; cursor += 1) {
    const next = skipSpaces(input, index);
    if (input[next] !== '{') break;
    const group = readGroup(input, next);
    if (!group) break;
    last = convertLatex(group.content, 'prose');
    index = group.end;
    found += 1;
  }
  return { text: found ? last : '', end: index };
}

function findMathEnd(input: string, start: number, delimiter: string): number {
  for (let index = start; index < input.length; index += 1) {
    const char = input[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (input.startsWith(delimiter, index)) return index;
  }
  return -1;
}

function applyAccent(base: string, mark: string): string {
  if (!base) return '';
  return `${base}${mark}`.normalize('NFC');
}

/**
 * Converts one TeX fragment to text. `mode` changes how alignment and line
 * breaks are rendered, but both modes guarantee that no `\command` survives.
 */
export function convertLatex(input: string, mode: 'prose' | 'math' = 'prose'): string {
  let output = '';
  let index = 0;
  while (index < input.length) {
    const char = input[index]!;

    if (char === '%') {
      // Unescaped percent starts a comment; escaped `\%` is handled below.
      const newline = input.indexOf('\n', index);
      index = newline === -1 ? input.length : newline + 1;
      continue;
    }

    if (char === '\\') {
      // \( ... \), \[ ... \] math delimiters.
      const delimiter = input[index + 1];
      if (delimiter === '(' || delimiter === '[') {
        const closing = delimiter === '(' ? '\\)' : '\\]';
        const end = findMathEnd(input, index + 2, closing);
        if (end === -1) {
          index += 2;
          continue;
        }
        output += ` ${convertLatex(input.slice(index + 2, end), 'math')} `;
        index = end + 2;
        continue;
      }

      const command = readCommand(input, index);
      index = command.end;
      const name = command.name;

      if (name === '\\') {
        index = skipOptionalArguments(input, index);
        output += '\n';
        continue;
      }
      if (name === 'newline' || name === 'linebreak' || name === 'par') {
        output += '\n';
        continue;
      }
      if (name === 'pagebreak' || name === 'newpage' || name === 'clearpage' || name === 'cleardoublepage') {
        output += '\n\n';
        continue;
      }
      if (name === 'item') {
        const label = readOptionalArgument(input, index);
        if (label) index = label.end;
        output += '\n- ';
        if (label?.content.trim()) output += `${convertLatex(label.content, 'prose')}: `;
        continue;
      }
      if (name === 'begin' || name === 'end') {
        let cursor = skipSpaces(input, index);
        let environment = '';
        if (input[cursor] === '{') {
          const group = readGroup(input, cursor);
          if (group) {
            environment = group.content.trim();
            cursor = group.end;
          }
        }
        if (name === 'begin') {
          cursor = skipOptionalArguments(input, cursor);
          if (environment === 'otherlanguage' || environment === 'otherlanguage*') cursor = skipGroups(input, cursor, 1);
          if (environment === 'thebibliography' || environment === 'multicols' || environment === 'minipage') cursor = skipGroups(input, cursor, 1);
          if (environment === 'tabularx' || environment === 'wrapfigure' || environment === 'wraptable' || environment === 'tabulary') cursor = skipGroups(input, cursor, 2);
          if (environment === 'tabular' || environment === 'longtable' || environment === 'array') cursor = skipGroups(input, cursor, 1);
        }
        output += '\n';
        index = cursor;
        continue;
      }
      if (HEADING_PREFIX[name]) {
        const groupStart = skipOptionalArguments(input, index);
        const group = readGroup(input, groupStart);
        if (group) {
          output += `\n${HEADING_PREFIX[name]} ${convertLatex(group.content, 'prose')}\n`;
          index = group.end;
        } else {
          output += '\n';
        }
        continue;
      }
      if (name === 'caption') {
        const groupStart = skipOptionalArguments(input, index);
        const group = readGroup(input, groupStart);
        if (group) {
          output += `\n${convertLatex(group.content, 'prose')}\n`;
          index = group.end;
        }
        continue;
      }
      if (name === 'includegraphics') {
        const groupStart = skipOptionalArguments(input, index);
        const group = readGroup(input, groupStart);
        if (group) {
          output += `\n\n![](texasset-missing:${group.content.trim()})\n\n`;
          index = group.end;
        }
        continue;
      }
      if (['cite', 'citep', 'citet', 'citealp', 'citeauthor', 'citeyear', 'parencite', 'textcite', 'autocite', 'footcite'].includes(name)) {
        const groupStart = skipOptionalArguments(input, index);
        const group = readGroup(input, groupStart);
        if (group) {
          output += `[${group.content.replace(/\s+/g, ' ').trim()}]`;
          index = group.end;
        }
        continue;
      }
      if (['ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'nameref', 'vref'].includes(name)) {
        const groupStart = skipOptionalArguments(input, index);
        const group = readGroup(input, groupStart);
        if (group) {
          output += `[${group.content.trim()}]`;
          index = group.end;
        }
        continue;
      }
      if (name === 'url' || name === 'path' || name === 'nolinkurl') {
        const group = readGroup(input, skipSpaces(input, index));
        if (group) {
          output += ` ${group.content.trim()} `;
          index = group.end;
        }
        continue;
      }
      if (name === 'href') {
        const urlGroup = readGroup(input, skipSpaces(input, index));
        if (urlGroup) {
          const textGroup = readGroup(input, skipSpaces(input, urlGroup.end));
          if (textGroup) {
            const label = convertLatex(textGroup.content, 'prose');
            const url = urlGroup.content.trim();
            output += ` ${label}${url && url !== label ? ` (${url})` : ''} `;
            index = textGroup.end;
          } else {
            output += ` ${urlGroup.content.trim()} `;
            index = urlGroup.end;
          }
        }
        continue;
      }
      if (name === 'footnote' || name === 'footnotetext' || name === 'marginpar') {
        const group = readGroup(input, skipSpaces(input, index));
        if (group) {
          output += ` (${convertLatex(group.content, 'prose')}) `;
          index = group.end;
        }
        continue;
      }
      if (TEX_ACCENTS[name] !== undefined) {
        const next = skipSpaces(input, index);
        if (input[next] === '{') {
          const group = readGroup(input, next);
          if (group) {
            output += applyAccent(convertLatex(group.content, 'prose'), TEX_ACCENTS[name]!);
            index = group.end;
            continue;
          }
        } else if (next < input.length && input[next] !== '\\') {
          output += applyAccent(input[next]!, TEX_ACCENTS[name]!);
          index = next + 1;
          continue;
        } else if (next < input.length && input[next] === '\\') {
          const letter = readCommand(input, next);
          const base = TEX_LETTERS[letter.name] ?? TEX_SYMBOLS[letter.name] ?? '';
          if (base) {
            output += applyAccent(base, TEX_ACCENTS[name]!);
            index = letter.end;
            continue;
          }
        }
        // A bare accent such as `\~` is a non-breaking space.
        output += ' ';
        continue;
      }
      if (TEX_LETTERS[name]) {
        output += TEX_LETTERS[name];
        continue;
      }
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        const numerator = readGroup(input, skipSpaces(input, index));
        if (!numerator) {
          output += ' ';
          continue;
        }
        const denominator = readGroup(input, skipSpaces(input, numerator.end));
        if (!denominator) {
          output += `(${convertLatex(numerator.content, 'math')})`;
          index = numerator.end;
          continue;
        }
        output += `(${convertLatex(numerator.content, 'math')})/(${convertLatex(denominator.content, 'math')})`;
        index = denominator.end;
        continue;
      }
      if (name === 'sqrt') {
        let cursor = skipOptionalArguments(input, index);
        const group = readGroup(input, cursor);
        if (group) {
          output += `√(${convertLatex(group.content, 'math')})`;
          index = group.end;
        }
        continue;
      }
      if (name === 'SI' || name === 'si' || name === 'qty' || name === 'num' || name === 'unit') {
        let cursor = skipOptionalArguments(input, index);
        const parts: string[] = [];
        for (;;) {
          const next = skipSpaces(input, cursor);
          if (input[next] !== '{') break;
          const group = readGroup(input, next);
          if (!group) break;
          parts.push(convertLatex(group.content, 'prose'));
          cursor = group.end;
        }
        output += ` ${parts.join(' ')} `;
        index = cursor;
        continue;
      }
      if (name === 'ang') {
        const group = readGroup(input, skipSpaces(input, index));
        if (group) {
          output += `${convertLatex(group.content, 'math')}°`;
          index = group.end;
        }
        continue;
      }
      if (name === 'multicolumn' || name === 'multirow') {
        const kept = keepLastGroup(input, index, 3);
        output += ` ${kept.text} `;
        index = kept.end;
        continue;
      }
      if (name === 'parbox' || name === 'makebox' || name === 'framebox' || name === 'resizebox') {
        const kept = keepLastGroup(input, index, name === 'resizebox' ? 3 : 2);
        output += ` ${kept.text} `;
        index = kept.end;
        continue;
      }
      if (name === 'scalebox' || name === 'raisebox' || name === 'textcolor' || name === 'colorbox') {
        const kept = keepLastGroup(input, index, 2);
        output += ` ${kept.text} `;
        index = kept.end;
        continue;
      }
      if (name === 'fcolorbox') {
        const kept = keepLastGroup(input, index, 3);
        output += ` ${kept.text} `;
        index = kept.end;
        continue;
      }
      if (name === 'bibitem') {
        index = skipGroups(input, index, 1);
        output += '\n- ';
        continue;
      }
      if (TEX_SYMBOLS[name]) {
        output += TEX_SYMBOLS[name];
        continue;
      }
      if (SPACING_COMMANDS.has(name)) {
        output += ' ';
        continue;
      }
      if (TEX_LITERALS[name] !== undefined) {
        output += TEX_LITERALS[name];
        continue;
      }
      if (SILENT_COMMANDS.has(name)) {
        continue;
      }
      if (DROP_COMMANDS.has(name)) {
        index = skipCommandArguments(input, index);
        if (name === 'and') output += ' ';
        else if (name === 'newpage' || name === 'clearpage' || name === 'par') output += '\n';
        continue;
      }
      // Unknown macro: remove the control sequence, keep any prose arguments.
      index = skipOptionalArguments(input, index);
      let kept = '';
      for (;;) {
        const next = skipSpaces(input, index);
        if (input[next] !== '{') break;
        const group = readGroup(input, next);
        if (!group) break;
        kept += ` ${convertLatex(group.content, mode)}`;
        index = group.end;
      }
      output += kept || ' ';
      continue;
    }

    if (char === '{' || char === '}') {
      index += 1;
      continue;
    }

    if (char === '$') {
      const display = input[index + 1] === '$';
      const delimiter = display ? '$$' : '$';
      const start = index + (display ? 2 : 1);
      const end = findMathEnd(input, start, delimiter);
      if (end === -1) {
        index += display ? 2 : 1;
        continue;
      }
      output += ` ${convertLatex(input.slice(start, end), 'math')} `;
      index = end + delimiter.length;
      continue;
    }

    if (char === '~') {
      output += ' ';
      index += 1;
      continue;
    }

    if (mode === 'prose' && char === '-' && input[index + 1] === '-') {
      if (input[index + 2] === '-') {
        output += '—';
        index += 3;
      } else {
        output += '–';
        index += 2;
      }
      continue;
    }

    if (mode === 'math' && char === '&') {
      output += ' ';
      index += 1;
      continue;
    }

    output += char;
    index += 1;
  }
  return output;
}

/**
 * Converts TeX source into reader markdown. Existing `texasset:` image markers
 * and verbatim/code blocks are protected first so their bytes are never parsed
 * as commands, then all remaining LaTeX markup is removed from the prose.
 */
export function texToMarkdown(tex: string): string {
  const protectedBlocks: string[] = [];
  const protect = (value: string): string => {
    const token = `\u0000SANADI${protectedBlocks.length}\u0000`;
    protectedBlocks.push(value);
    return token;
  };

  let source = tex.replace(/\r\n?/g, '\n');

  // Verbatim/code environments become non-translatable fenced code blocks.
  source = source.replace(
    /\\begin\{(verbatim\*?|Verbatim|lstlisting|minted)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?([\s\S]*?)\\end\{\1\}/g,
    (_match, _environment: string, body: string) => {
      const fence = '~~~';
      const content = body.replace(/^\n+|\n+$/g, '');
      return `\n\n${protect(`${fence}\n${content}\n${fence}`)}\n\n`;
    },
  );

  // Inline verbatim, e.g. \verb|\foo|, becomes inline code.
  source = source.replace(/\\verb\*?([^A-Za-z\s])?([\s\S]*?)\1/g, (_match, delimiter: string | undefined, body: string) => {
    if (!delimiter) return body;
    return protect(`\`${body}\``);
  });

  // Protect image markers already produced by ZIP figure extraction.
  source = source.replace(/!\[[^\]]*\]\([^)]*\)/g, (marker) => protect(marker));

  // Display equations stay equations (and stay out of translation) while their
  // commands are converted to readable symbols. Inline math inside a sentence
  // is handled by convertLatex below.
  const displayMath = (body: string): string => {
    const content = convertLatex(body, 'math').replace(/\s+/g, ' ').trim();
    return content ? `\n\n${protect(`$$ ${content} $$`)}\n\n` : '\n\n';
  };
  source = source.replace(
    /\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?)\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{\1\}/g,
    (_match, _environment: string, body: string) => displayMath(body),
  );
  source = source.replace(/(^|\n)[ \t]*\$\$([\s\S]*?)\$\$[ \t]*(?=\n|$)/g, (_match, lead: string, body: string) => `${lead}${displayMath(body)}`);
  source = source.replace(/(^|\n)[ \t]*\\\[([\s\S]*?)\\\][ \t]*(?=\n|$)/g, (_match, lead: string, body: string) => `${lead}${displayMath(body)}`);
  source = source.replace(/(^|\n)[ \t]*\$(?!\$)([^$\n]*?)\$[ \t]*(?=\n|$)/g, (_match, lead: string, body: string) => `${lead}${displayMath(body)}`);

  const converted = convertLatex(source, 'prose')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}(?=- )/g, '\n')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return converted.replace(/\u0000SANADI(\d+)\u0000/g, (_match, index: string) => protectedBlocks[Number(index)] ?? '');
}

/** Last-resort guard for translations that still echo a TeX command. */
export function containsLatexCommand(text: string): boolean {
  return /\\(?:[A-Za-z@]+|[,;:!%&#_$])/.test(text);
}

/**
 * Removes control sequences from already-translated text without treating the
 * prose as a TeX document (a literal `%` must not swallow the rest of a line).
 */
export function stripResidualLatex(text: string): string {
  return text
    .replace(/\\[A-Za-z@]+\*?(?:\[[^\]]*\])?/g, ' ')
    .replace(/\\([,;:!%&#_$])/g, '$1')
    .replace(/[{}]/g, ' ')
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
}
