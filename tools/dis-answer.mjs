// The answer a person gives on a page: they choose there, the page remembers it and copies the exact words for the chat.
// Without scripts the page reads the same and they answer by hand. Nothing is sent anywhere, and nothing in the app changes.

const TEXT = {
  en: {
    remembers: 'What you choose is remembered when you come back to this page.', forgets: 'This window cannot remember what you choose: copy the answer before you close it.',
    answer: 'Your answer', copy: 'Copy answer', copied: 'Copied', paste: 'Paste it in the chat.', select: 'It could not be copied. The answer is selected: press Ctrl+C or ⌘C.',
    palette: {
      how: 'Mark the groups to keep, change their names if you like, and press a colour that means something else to leave it apart. Then copy the answer and paste it in the chat: nothing changes until then.',
      keep: 'Keep group {n}', name: 'Name', named: 'Name of group {n}', apart: 'apart', becomes: 'It will be --{name}', taken: 'Group {n} already has that name', twice: 'Two groups have the same name: change one.', none: 'You are not keeping any group yet.', some: 'You keep {n} of {all}.',
      start: 'Keep these groups of {plan}: ', as: '{n} as {name}', without: ' (apart: {list})', end: '. Leave the others as they are.',
    },
    options: { how: 'Choose one, add what you would change if you like, and copy the answer to paste it in the chat.', words: 'What would you change, or why? (optional)', none: 'You have not chosen yet.', some: 'You chose {key}.', only: 'You have not chosen one, only written.', about: 'About “{question}”: ', pick: 'I choose {key}, “{title}”.' },
  },
  es: {
    remembers: 'Lo que elijas se recuerda cuando vuelvas a esta página.', forgets: 'Esta ventana no puede recordar lo que elijas: copia la respuesta antes de cerrarla.',
    answer: 'Tu respuesta', copy: 'Copiar respuesta', copied: 'Copiada', paste: 'Pégala en el chat.', select: 'No se pudo copiar. La respuesta está seleccionada: pulsa Ctrl+C o ⌘C.',
    palette: {
      how: 'Marca los grupos que quieras conservar, cambia su nombre si quieres y pulsa un color que signifique otra cosa para dejarlo aparte. Después copia la respuesta y pégala en el chat: hasta entonces no cambia nada.',
      keep: 'Conservar el grupo {n}', name: 'Nombre', named: 'Nombre del grupo {n}', apart: 'aparte', becomes: 'Quedará como --{name}', taken: 'El grupo {n} ya tiene ese nombre', twice: 'Dos grupos tienen el mismo nombre: cambia uno.', none: 'Todavía no conservas ningún grupo.', some: 'Conservas {n} de {all}.',
      start: 'Conserva estos grupos de {plan}: ', as: '{n} como {name}', without: ' (aparte: {list})', end: '. Deja los demás como están.',
    },
    options: { how: 'Elige una, añade qué cambiarías si quieres y copia la respuesta para pegarla en el chat.', words: '¿Qué cambiarías, o por qué? (opcional)', none: 'Todavía no has elegido.', some: 'Has elegido la {key}.', only: 'No has elegido ninguna, solo has escrito.', about: 'Sobre «{question}»: ', pick: 'elijo la {key}, «{title}».' },
  },
};

/** Runs in the page. `t` is the text of its kind and language; `about`, what the answer names: the plan or the question. */
function client({ kind, t, about }) {
  const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values[k]);
  const make = (tag, props = {}, ...children) => {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
  };
  const key = `dis ${location.pathname}`;
  let state = {};
  let remembers = true;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && typeof saved === 'object') state = saved;
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    remembers = false; // a window that keeps nothing, or something else under this name
  }
  const main = document.querySelector('main');
  const answer = make('textarea', { id: 'answer', readOnly: true, rows: 3 });
  const box = make('div', { className: 'say', hidden: true }, make('label', { htmlFor: 'answer', textContent: t.answer }), answer);
  const status = make('p', { role: 'status' });
  const copy = make('button', { type: 'button', textContent: t.copy });
  let ready;

  const show = () => {
    const { text, says, wrong } = ready();
    answer.value = text;
    box.hidden = !text;
    copy.disabled = !text || Boolean(wrong);
    copy.textContent = t.copy;
    if (status.textContent !== says) status.textContent = says;
    try {
      if (remembers) localStorage.setItem(key, JSON.stringify(state));
    } catch {
      remembers = false;
      how.textContent = `${t[kind].how} ${t.forgets}`;
    }
  };

  copy.onclick = async () => {
    let done = false;
    try {
      await navigator.clipboard.writeText(answer.value);
      done = true;
    } catch {
      answer.focus();
      answer.select();
      done = document.execCommand('copy');
      if (done) copy.focus();
    }
    if (done) copy.textContent = t.copied;
    status.textContent = done ? t.paste : t.select;
  };

  if (kind === 'palette') {
    const groups = [...document.querySelectorAll('.group')].map((el, i) => {
      const n = i + 1;
      const named = el.querySelector('h3 code').textContent;
      const saved = state[n] ?? {};
      const own = (state[n] = { keep: saved.keep === true, name: typeof saved.name === 'string' ? saved.name : named.slice(2), apart: Array.isArray(saved.apart) ? saved.apart : [] });
      const keep = make('input', { type: 'checkbox', checked: own.keep });
      const row = make('div', { className: 'keep' }, make('label', {}, keep, fill(t.palette.keep, { n })));
      el.append(row);
      const chosen = () => {
        keep.checked = own.keep = true; // naming a group, or taking a colour out of it, is wanting it
        show();
      };
      keep.onchange = () => {
        own.keep = keep.checked;
        show();
      };
      const group = { n, own, name: () => named, note() {} };
      if (!('exists' in el.dataset)) {
        const input = make('input', { type: 'text', value: own.name, spellcheck: false, autocomplete: 'off', autocapitalize: 'off' });
        const note = make('span', { className: 'soft', id: `note-${n}` });
        input.setAttribute('aria-label', fill(t.palette.named, { n }));
        input.setAttribute('aria-describedby', note.id);
        input.oninput = () => {
          own.name = input.value;
          chosen();
        };
        row.append(make('label', {}, t.palette.name, input), note);
        // What a stylesheet accepts, from what a person writes: "Tinta fría" is --tinta-fria.
        group.name = () => {
          const plain = own.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/[^\w-]+/g, '-').replace(/^[^a-z]+|-+$/gi, '').toLowerCase();
          return plain ? `--${plain}` : named;
        };
        group.note = (taken) => {
          const text = taken ? fill(t.palette.taken, { n: taken }) : own.keep && group.name() !== `--${own.name}` ? fill(t.palette.becomes, { name: group.name().slice(2) }) : '';
          if (note.textContent !== text) note.textContent = text;
          input.setAttribute('aria-invalid', String(Boolean(taken)));
        };
      }
      for (const li of el.querySelectorAll('.all li')) {
        const letter = li.dataset.letter;
        const button = make('button', { type: 'button' }, ...li.childNodes);
        button.dataset.apart = t.palette.apart;
        const mark = () => button.setAttribute('aria-pressed', String(own.apart.includes(letter)));
        button.onclick = () => {
          own.apart = own.apart.includes(letter) ? own.apart.filter((x) => x !== letter) : [...own.apart, letter];
          mark();
          chosen();
        };
        li.append(button);
        mark();
      }
      return group;
    });
    ready = () => {
      const kept = groups.filter((g) => g.own.keep);
      const taken = (g) => g.own.keep && kept.find((o) => o.n < g.n && o.name() === g.name())?.n;
      for (const g of groups) g.note(taken(g));
      const wrong = kept.some(taken);
      const letters = (g) => [...document.querySelectorAll('.group')[g.n - 1].querySelectorAll('li')].map((li) => li.dataset.letter).filter((x) => g.own.apart.includes(x)).map((x) => g.n + x);
      const each = kept.map((g) => fill(t.palette.as, { n: g.n, name: g.name() }) + (letters(g).length ? fill(t.palette.without, { list: letters(g).join(', ') }) : ''));
      return { text: kept.length ? fill(t.palette.start, { plan: about }) + each.join('; ') + t.palette.end : '', wrong, says: wrong ? t.palette.twice : kept.length ? fill(t.palette.some, { n: kept.length, all: groups.length }) : t.palette.none };
    };
  } else {
    const sections = [...document.querySelectorAll('.options section')];
    if (typeof state.words !== 'string') state.words = '';
    for (const el of sections) {
      const heading = el.querySelector('h2');
      const input = make('input', { type: 'radio', name: 'choice', checked: state.pick === el.dataset.key });
      heading.append(make('label', {}, input, make('span', {}, ...heading.childNodes)));
      input.onchange = () => {
        state.pick = el.dataset.key;
        show();
      };
      el.querySelector('.sketch').onclick = () => input.click(); // people press the drawing they like
    }
    const words = make('textarea', { id: 'words', rows: 2, value: state.words });
    words.oninput = () => {
      state.words = words.value;
      show();
    };
    main.append(make('div', { className: 'say' }, make('label', { htmlFor: 'words', textContent: t.options.words }), words));
    ready = () => {
      const chosen = sections.find((el) => el.dataset.key === state.pick);
      const said = state.words.trim();
      const pick = chosen && fill(t.options.pick, { key: state.pick, title: chosen.dataset.title });
      return { text: pick || said ? fill(t.options.about, { question: about }) + [pick, said].filter(Boolean).join(' ') : '', says: chosen ? fill(t.options.some, { key: state.pick }) : said ? t.options.only : t.options.none };
    };
  }

  const how = document.querySelector('#how');
  how.textContent = `${t[kind].how} ${remembers ? t.remembers : t.forgets}`;
  main.append(box, make('div', { className: 'send' }, status, copy));
  show();
}

const STYLE = `
html{scroll-padding-bottom:9rem}
.say{display:grid;gap:6px;margin-top:28px;max-width:68ch}.say[hidden]{display:none}
textarea,input[type=text]{font:inherit;color:inherit;background:var(--ground);border:1px solid var(--soft);padding:8px 10px;min-width:0;min-height:44px}textarea{width:100%;resize:vertical;field-sizing:content;max-height:50vh}
input[type=checkbox],input[type=radio]{width:22px;height:22px;margin:0;flex:none;accent-color:var(--mark)}
.send{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;justify-content:space-between;margin-top:28px;padding:12px 0;background:var(--ground);border-top:1px solid var(--soft)}
.send button{font:inherit;font-weight:600;min-height:44px;padding:8px 18px;border:1px solid var(--text);background:var(--text);color:var(--ground);cursor:pointer}.send button:disabled{background:none;color:var(--soft);border-color:var(--line);cursor:default}
@media(max-height:480px){.send{position:static}}
@media print{.send,.say,.keep{display:none}}`;
const OWN = {
  palette: `
.keep{grid-column:3/-1;min-width:0;display:flex;flex-wrap:wrap;gap:4px 20px;align-items:center;margin-top:6px}.keep label{max-width:100%;display:flex;gap:10px;align-items:center;min-height:44px;cursor:pointer}.keep input[type=text]{font-family:ui-monospace,Consolas,monospace;width:18ch;max-width:100%}.keep label:has([type=text]){flex-wrap:wrap}
.all button{display:flex;align-items:center;gap:6px;min-height:36px;padding:4px 6px;margin-left:-6px;font:inherit;color:inherit;background:none;border:1px solid transparent;cursor:pointer}.all button:hover{border-color:var(--line)}.all button[aria-pressed=true]{border-color:var(--text)}.all button[aria-pressed=true]::after{content:attr(data-apart);font-weight:600}
.keep input[aria-invalid=true]{border-color:var(--alert)}.keep input[aria-invalid=true]{outline-color:var(--alert)}.keep:has([aria-invalid=true]) .soft{color:var(--alert)}`,
  options: `
h2 label{display:flex;gap:10px;align-items:center;min-height:44px;cursor:pointer}.sketch{cursor:pointer}section:has(:checked) .sketch{outline:3px solid var(--mark)}`,
};

/** What a page needs to be answered in it: { style, script } for `shell`. Its explanation is the element `#how`. */
export function answering({ kind, lang, about }) {
  const { palette, options, ...shared } = TEXT[lang];
  const data = JSON.stringify({ kind, about, t: { ...shared, [kind]: { palette, options }[kind] } }).replace(/</g, '\\u003c');
  return { style: STYLE + OWN[kind], script: `(${client})(${data});` };
}
