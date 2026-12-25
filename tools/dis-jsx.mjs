// The text a person reads in React code. Only JSX counts: `a > 1 && b < 2` and `Promise<void>` have angle brackets too,
// so the code is read token by token instead of matched line by line. Used by dis-lint.

const WORDS = /\p{L}{2,}/u;
const READ = /^(?:placeholder|title|aria-label|alt)$/;
const NOT_COPY = /^(?:code|pre|kbd|samp|Trans)$/; // code samples, and text the translation library already owns
// After these a `<` opens an element and a `/` a regular expression; after any other word they are operators.
const BEFORE_VALUE = /^(?:return|case|default|do|else|in|of|typeof|void|delete|new|throw|yield|await|instanceof)$/;

/** Visible text between tags, in attributes and in `{'…'}`: [{ text, at }], in the order it is written. */
export function jsxText(source) {
  const out = [];
  const failed = new Set(); // a `<` that opened no element, so an unfinished file is not read again at every level
  const match = (re, i) => {
    re.lastIndex = i;
    return re.exec(source);
  };
  const add = (from, to) => {
    const s = source.slice(from, to);
    const text = s.replace(/&#?\w+;|\s+/g, ' ').trim();
    if (WORDS.test(text)) out.push({ text, at: from + s.search(/\S/) });
  };
  const skip = (i) => match(/(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y, i)[0].length + i;

  /** Reads code from `i` up to the `}` that closes it, or the end. Returns the position after it. */
  function code(i, quiet) {
    let depth = 0;
    let value = false; // whether an expression just ended
    while (i < source.length) {
      i = skip(i);
      const c = source[i];
      if (c === undefined) break;
      if (c === '"' || c === "'") {
        i += match(/(["'])(?:\\[\s\S]|(?!\1)[^\\\n])*\1?/y, i)[0].length;
        value = true;
      } else if (c === '`') {
        for (i++; i < source.length && source[i] !== '`'; ) {
          if (source[i] === '\\') i += 2;
          else if (source.startsWith('${', i)) i = code(i + 2, quiet);
          else i++;
        }
        i++;
        value = true;
      } else if (c === '<' && !value) {
        const end = element(i, quiet);
        value = end > 0;
        i = value ? end : i + 1;
      } else if (c === '/' && !value) {
        i += (match(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/\w*/y, i)?.[0] ?? c).length;
        value = true;
      } else if (/[\w$\u0080-\uffff]/.test(c)) {
        const word = match(/[\w$.\u0080-\uffff]+/y, i)[0];
        i += word.length;
        value = !BEFORE_VALUE.test(word);
      } else {
        if (c === '{') depth++;
        if (c === '}' && depth-- === 0) return i + 1;
        value = c === ')' || c === ']' || c === '}';
        i++;
      }
    }
    return i;
  }

  /** `{…}` where a person may read the result: a lone string is text, anything else is code. */
  function expression(i, quiet, read) {
    const lone = match(/\{\s*(["'`])((?:\\.|(?!\1)[^\\$])*)\1\s*\}/y, i);
    if (!lone) return code(i + 1, quiet);
    const from = i + lone[0].indexOf(lone[1]) + 1;
    if (read) add(from, from + lone[2].length);
    return i + lone[0].length;
  }

  /** Reads the element that starts at `i`. Returns the position after it, or -1 when it is not one. */
  function element(i, quiet) {
    if (failed.has(i)) return -1;
    const known = out.length;
    const end = tag(i, quiet);
    if (end < 0) {
      out.length = known;
      failed.add(i);
    }
    return end;
  }

  function tag(start, quiet) {
    const name = match(/<([A-Za-z_$][\w$.:-]*)?/y, start)[1] ?? '';
    let i = start + 1 + name.length;
    if (name && source[i] === '<') i += match(/<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>/y, i)?.[0].length ?? 0; // <List<Item> …>
    if (match(/\s*(?:,|extends\s)/y, i)) return -1; // a type parameter: <T,>(x: T) => …
    for (;;) {
      i = skip(i);
      if (source.startsWith('/>', i)) return i + 2;
      if (source[i] === '>') break;
      if (source[i] === '{') {
        i = code(i + 1, quiet); // {...props}
        continue;
      }
      const attribute = match(/[A-Za-z_$][\w$:.-]*/y, i)?.[0];
      if (!attribute) return -1;
      i = skip(i + attribute.length);
      if (source[i] !== '=') continue;
      i = skip(i + 1);
      const read = !quiet && READ.test(attribute);
      if (source[i] === '{') i = expression(i, quiet, read);
      else {
        const text = match(/"[^"]*"|'[^']*'/y, i)?.[0];
        if (!text) return -1;
        if (read) add(i + 1, i + text.length - 1);
        i += text.length;
      }
    }
    i++;
    if (!source.includes(`</${name}`, i)) return -1; // a type parameter: <T>(x: T) => …
    const silent = quiet || NOT_COPY.test(name);
    for (;;) {
      const next = match(/[<{]/g, i)?.index ?? -1;
      if (next < 0) return -1;
      if (!silent) add(i, next);
      if (source.startsWith('</', next)) return source.indexOf('>', next) + 1 || -1;
      i = source[next] === '{' ? expression(next, silent, !silent) : element(next, silent);
      if (i < 0) return -1;
    }
  }

  code(0, false);
  return out;
}
