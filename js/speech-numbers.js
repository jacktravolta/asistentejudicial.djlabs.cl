// Speech number engine — prepares text for the browser speech synthesizer.
//
// The screen needs digits ("$1.000"); the voice needs words ("mil pesos").
// This module rewrites ONLY the text that is handed to the voice
// (SpeechSynthesisUtterance), so the visible text and the /tts quote (which is
// charged over the real text) stay exactly as they are.
//
// Chilean conventions are used: the dot is the thousands separator and the
// comma is the decimal separator, so "$1.234.567,89" is read as "un millón
// doscientos treinta y cuatro mil quinientos sesenta y siete pesos con
// ochenta y nueve centavos". A dot followed by EXACTLY three digits is a
// thousands separator ("21.719" is 21719); any other dot is read as a decimal
// separator ("3.14" is 3.14).
//
// The standard apocopes are applied before "mil" and "millones": 100.000 is
// "cien mil" and 21.000 is "veintiún mil".
//
// Plain decimals are spoken as words ("3.14" -> "tres coma catorce"); when the
// decimal part starts with a zero the leading zero is preserved and every
// digit is spoken separately ("0.05" -> "cero coma cero cinco").
//
// No dependencies and no bundler: a plain ES module.

const ONES = [
  'cero', 'uno', 'dos', 'tres', 'cuatro',
  'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce',
  'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve',
];

const TEENS = [
  'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco',
  'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];

const TENS = {
  30: 'treinta',
  40: 'cuarenta',
  50: 'cincuenta',
  60: 'sesenta',
  70: 'setenta',
  80: 'ochenta',
  90: 'noventa',
};

const HUNDREDS = {
  100: 'ciento',
  200: 'doscientos',
  300: 'trescientos',
  400: 'cuatrocientos',
  500: 'quinientos',
  600: 'seiscientos',
  700: 'setecientos',
  800: 'ochocientos',
  900: 'novecientos',
};

// Currency symbol/code -> spoken noun.
const CURRENCY_NOUNS = {
  '$': 'pesos',
  'CLP': 'pesos',
  'US$': 'dólares',
  'USD': 'dólares',
  '€': 'euros',
  'EUR': 'euros',
};

// A currency code or name that FOLLOWS an amount in the source text. It is
// consumed, so the voice says the currency once ("$1.000 CLP" -> "mil pesos")
// instead of reading the code letter by letter.
const TRAILING_CURRENCY_RE = /^\s*(?:pesos?|d[oó]lares?|euros?|US\$|CLP|USD|EUR)(?!\w)/i;

// A spoken number that ends with a scale noun needs the connector "de"
// before the currency ("un millón de pesos", "dos millones de euros").
const SCALE_NOUN_RE = /(millón|millones|billón|billones)$/;

// Amounts: the symbol (or code) is required, the number may be negative.
const MONEY_RE = /((?:US\$|USD|CLP|€|EUR|\$))\s*(-?\d[\d.,]*)/gi;
const PERCENT_RE = /(\d+(?:[.,]\d+)*)\s?%/g;
// A number glued to letters (or to a currency symbol) is never touched.
const PLAIN_RE = /(?<![\w$])-?\d+(?:[.,]\d+)*(?![\w])/g;

// Patterns that must survive untouched: URLs, IPv4 addresses, dates and times.
const PROTECTED_PATTERNS = [
  /https?:\/\/\S+/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/g,
  /\b\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b/g,
  /\b\d{1,2}:\d{2}\b/g,
];

/** Words for a number below 1000. */
function wordsUnder1000(value) {
  if (value < 100) {
    if (value < 20) return ONES[value];
    if (value === 20) return 'veinte';
    if (value < 30) return TEENS[value - 21];
    const tens = TENS[Math.floor(value / 10) * 10];
    const unit = value % 10;
    return unit === 0 ? tens : `${tens} y ${ONES[unit]}`;
  }
  const hundreds = Math.floor(value / 100) * 100;
  const rest = value % 100;
  const head = HUNDREDS[hundreds];
  return rest === 0 ? head : `${head} ${wordsUnder1000(rest)}`;
}

/**
 * Applies the standard apocope before "mil" and "millones".
 *
 * A group that IS 100 becomes "cien" ("cien mil", "cien millones"), and a
 * trailing "uno" becomes "un" ("veintiún mil", "ciento un millones"). Inside a
 * group ("ciento uno") only the last word is affected.
 *
 * @param {string} words
 * @returns {string}
 */
function apocopate(words) {
  if (words === 'ciento') {
    return 'cien';
  }
  if (words.endsWith('veintiuno')) {
    return words.slice(0, -'veintiuno'.length) + 'veintiún';
  }
  if (words.endsWith('uno')) {
    return words.slice(0, -'uno'.length) + 'un';
  }
  return words;
}

/**
 * Words for a whole amount of millions.
 *
 * 1 -> "un millón"; 2 -> "dos millones"; 1000 -> "mil millones";
 * 2000 -> "dos mil millones"; 1500 -> "mil quinientos millones".
 */
function millionsWords(totalMillions) {
  if (totalMillions === 1) return 'un millón';
  const thousands = Math.floor(totalMillions / 1000);
  const rest = totalMillions % 1000;
  const parts = [];
  if (thousands > 0) {
    parts.push(thousands === 1 ? 'mil' : `${apocopate(wordsUnder1000(thousands))} mil`);
  }
  if (rest > 0) parts.push(apocopate(wordsUnder1000(rest)));
  return `${parts.join(' ')} millones`;
}

/** Words for a non-negative integer. */
function integerWords(value) {
  const amount = Math.floor(Math.abs(value));
  if (amount === 0) return ONES[0];

  const parts = [];
  let rest = amount;

  if (rest >= 1e12) {
    const trillions = Math.floor(rest / 1e12);
    rest %= 1e12;
    parts.push(trillions === 1 ? 'un billón' : `${apocopate(wordsUnder1000(trillions))} billones`);
  }
  if (rest >= 1e6) {
    const millions = Math.floor(rest / 1e6);
    rest %= 1e6;
    parts.push(millionsWords(millions));
  }
  if (rest >= 1000) {
    const thousands = Math.floor(rest / 1000);
    rest %= 1000;
    parts.push(thousands === 1 ? 'mil' : `${apocopate(wordsUnder1000(thousands))} mil`);
  }
  if (rest > 0) parts.push(wordsUnder1000(rest));

  return parts.join(' ');
}

/**
 * Chilean parsing of a numeric token.
 *
 * The comma is the decimal separator. Without a comma, a dot followed by
 * exactly three digits is a thousands separator; any other dot is a decimal
 * separator ("1.234.567" -> 1234567, "3.14" -> 3.14).
 *
 * @returns {{negative: boolean, integer: number, decimals: string|null}|null}
 */
function parseChileanNumber(raw) {
  if (typeof raw !== 'string') return null;
  let source = raw.trim();
  if (!source) return null;

  let negative = false;
  if (/^[+-]/.test(source)) {
    negative = source[0] === '-';
    source = source.slice(1).trim();
  }
  if (!/^\d[\d.,]*$/.test(source)) return null;

  let integerPart = '';
  let decimals = null;

  const commaIndex = source.lastIndexOf(',');
  if (commaIndex !== -1) {
    integerPart = source.slice(0, commaIndex).replace(/\./g, '');
    decimals = source.slice(commaIndex + 1).replace(/\D/g, '');
  } else {
    const groups = source.split('.');
    if (groups.length === 1) {
      integerPart = groups[0];
    } else if (groups.slice(1).every((group) => group.length === 3)) {
      // Thousands format: 1.000 / 1.234.567
      integerPart = groups.join('');
    } else {
      // Decimal separator: 3.14
      decimals = groups[groups.length - 1].replace(/\D/g, '');
      integerPart = groups.slice(0, -1).join('');
    }
  }

  integerPart = integerPart.replace(/\D/g, '');
  if (!integerPart) integerPart = '0';

  return {
    negative,
    integer: Number(integerPart),
    decimals: decimals === null ? null : decimals,
  };
}

/** Fractional digits of a JS number, without trailing zeros ("0.05" -> "05"). */
function fractionDigits(value) {
  const fixed = value.toFixed(6);
  const fraction = fixed.split('.')[1] || '';
  return fraction.replace(/0+$/, '');
}

/**
 * Words for a decimal part.
 *
 * A leading zero is preserved and every digit is spoken separately
 * ("05" -> "cero cinco"); otherwise the part is read as a number
 * ("14" -> "catorce", "50" -> "cincuenta").
 */
function decimalWords(decimals) {
  const digits = String(decimals).replace(/\D/g, '');
  if (!digits) return ONES[0];
  if (/^0\d/.test(digits)) {
    return [...digits].map((digit) => ONES[Number(digit)]).join(' ');
  }
  if (digits.length > 15) {
    return [...digits].map((digit) => ONES[Number(digit)]).join(' ');
  }
  return integerWords(Number(digits));
}

/**
 * A number in Chilean Spanish words.
 *
 * @param {number|string} value
 * @returns {string} the words, or '' when the value is not a number
 */
export function numberToSpanishWords(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    const negative = value < 0;
    const absolute = Math.abs(value);
    const integer = Math.floor(absolute);
    const fraction = fractionDigits(absolute);
    let words = integerWords(integer);
    if (fraction) words += ` coma ${decimalWords(fraction)}`;
    return negative ? `menos ${words}` : words;
  }

  if (typeof value !== 'string') return '';
  const parsed = parseChileanNumber(value);
  if (!parsed) return '';

  let words = integerWords(parsed.integer);
  if (parsed.decimals) words += ` coma ${decimalWords(parsed.decimals)}`;
  return parsed.negative ? `menos ${words}` : words;
}

/** Currency noun for a symbol or code ("$" -> "pesos", "EUR" -> "euros"). */
function currencyNoun(symbol) {
  return CURRENCY_NOUNS[symbol.toUpperCase()] || CURRENCY_NOUNS[symbol] || '';
}

/**
 * The spoken noun of a currency code or name ("CLP" -> "pesos", "dólares" ->
 * "dólares").
 *
 * @param {string} token
 * @returns {string} the noun, or '' when the token is not a currency
 */
function trailingCurrencyNoun(token) {
  const normalized = String(token || '').trim().toLowerCase();
  if (normalized === 'clp' || normalized === 'peso' || normalized === 'pesos') {
    return 'pesos';
  }
  if (normalized === 'us$' || normalized === 'usd'
    || normalized === 'dolar' || normalized === 'dolares'
    || normalized === 'dólar' || normalized === 'dólares') {
    return 'dólares';
  }
  if (normalized === 'eur' || normalized === 'euro' || normalized === 'euros') {
    return 'euros';
  }
  return '';
}

/**
 * Finds the currency code or name that follows an amount.
 *
 * @param {string} text
 * @param {number} from  the index right after the amount
 * @returns {{noun: string, token: string, isCode: boolean, end: number}|null}
 */
function matchTrailingCurrency(text, from) {
  const match = text.slice(from).match(TRAILING_CURRENCY_RE);
  if (!match) {
    return null;
  }
  const token = match[0].trim();
  const noun = trailingCurrencyNoun(token);
  if (!noun) {
    return null;
  }
  return {
    noun,
    token,
    // A code has no spoken form of its own: it becomes its noun. A name is
    // already the noun and stays as it is written.
    isCode: /^(?:us\$|clp|usd|eur)$/i.test(token),
    end: from + match[0].length,
  };
}

/**
 * Applies the apocope before a noun ("cien pesos", "veintiún pesos").
 *
 * @param {string} words
 * @returns {string}
 */
function apocopateBeforeNoun(words) {
  if (words.endsWith('ciento')) {
    return words.slice(0, -'ciento'.length) + 'cien';
  }
  return apocopate(words);
}

/**
 * Words for a money amount, including the currency noun.
 *
 * @param {string} symbol
 * @param {string} amount
 * @param {string} [nounOverride]  the noun spoken instead of the symbol's one
 * @returns {string}
 */
function moneyWords(symbol, amount, nounOverride) {
  const noun = nounOverride || currencyNoun(symbol);
  const parsed = parseChileanNumber(amount);
  if (!parsed || !noun) return '';

  let integer = integerWords(parsed.integer);
  if (parsed.negative) integer = `menos ${integer}`;
  // Before the currency noun the number takes the apocope ("cien pesos").
  integer = apocopateBeforeNoun(integer);
  // "un millón de pesos" / "dos millones de pesos".
  if (SCALE_NOUN_RE.test(integer)) integer += ' de';

  if (parsed.decimals) {
    return `${integer} ${noun} con ${decimalWords(parsed.decimals)} centavos`;
  }
  return `${integer} ${noun}`;
}

/** Replaces the money amounts, consuming the currency that follows them. */
function replaceMoney(text) {
  let out = '';
  let last = 0;
  let match = MONEY_RE.exec(text);

  while (match !== null) {
    const [full, symbol, amount] = match;
    out += text.slice(last, match.index);
    last = match.index + full.length;

    // The currency can be named again right after the amount ("$1.000 CLP",
    // "$1.000 pesos", "$1.000 USD"). It is consumed so the voice does not
    // read it twice; when it CONTRADICTS the symbol, the explicit trailing
    // currency is the one that is spoken.
    const trailing = matchTrailingCurrency(text, last);
    const symbolNoun = currencyNoun(symbol);
    const noun = trailing && trailing.noun !== symbolNoun ? trailing.noun : symbolNoun;

    const words = moneyWords(symbol, amount, noun);
    out += words || full;
    if (trailing) {
      last = trailing.end;
    }

    MONEY_RE.lastIndex = last;
    match = MONEY_RE.exec(text);
  }
  MONEY_RE.lastIndex = 0;

  return out + text.slice(last);
}

/** Replaces the percentages ("15%" -> "quince por ciento"). */
function replacePercentages(text) {
  let out = '';
  let last = 0;
  let match = PERCENT_RE.exec(text);

  while (match !== null) {
    const [full, amount] = match;
    out += text.slice(last, match.index);
    last = match.index + full.length;

    const words = numberToSpanishWords(amount);
    if (!words) {
      out += full;
    } else {
      // The percentage already names its unit: a trailing currency adds
      // nothing and is dropped ("20% CLP" -> "veinte por ciento").
      const trailing = matchTrailingCurrency(text, last);
      out += `${words} por ciento`;
      if (trailing) {
        last = trailing.end;
      }
    }

    PERCENT_RE.lastIndex = last;
    match = PERCENT_RE.exec(text);
  }
  PERCENT_RE.lastIndex = 0;

  return out + text.slice(last);
}

/** Replaces the plain numbers ("21.719" -> "veintiún mil setecientos diecinueve"). */
function replacePlainNumbers(text) {
  let out = '';
  let last = 0;
  let match = PLAIN_RE.exec(text);

  while (match !== null) {
    const [full] = match;
    out += text.slice(last, match.index);
    last = match.index + full.length;

    const words = numberToSpanishWords(full);
    if (!words) {
      out += full;
    } else {
      // The currency that follows the number is spoken once: a code becomes
      // its noun ("100 USD" -> "cien dólares") and a name stays as it is
      // written ("50 euros" -> "cincuenta euros"). Before it, the number
      // takes the apocope ("cien", "veintiún").
      const trailing = matchTrailingCurrency(text, last);
      if (trailing) {
        const spoken = apocopateBeforeNoun(words);
        // "un millón de pesos" / "dos millones de euros": a scale noun needs
        // the connector before the currency. "mil pesos" does not ("mil" is
        // not a noun on its own).
        const connector = SCALE_NOUN_RE.test(spoken) ? ' de' : '';
        out += trailing.isCode
          ? spoken + connector + ' ' + trailing.noun
          : spoken + connector + text.slice(last, trailing.end);
        last = trailing.end;
      } else {
        out += words;
      }
    }

    PLAIN_RE.lastIndex = last;
    match = PLAIN_RE.exec(text);
  }
  PLAIN_RE.lastIndex = 0;

  return out + text.slice(last);
}

/** Protects the patterns that must survive untouched. */
function protect(text, store) {
  let out = text;
  for (const pattern of PROTECTED_PATTERNS) {
    out = out.replace(pattern, (match) => {
      const token = `\uE000p${store.length}\uE001`;
      store.push(match);
      return token;
    });
  }
  return out;
}

/** Restores the protected patterns. */
function restore(text, store) {
  return text.replace(/\uE000p(\d+)\uE001/g, (match, index) => {
    const original = store[Number(index)];
    return original === undefined ? match : original;
  });
}

/**
 * The same text, prepared to be spoken.
 *
 * Numbers, decimals, percentages and currencies become words; the surrounding
 * words and punctuation stay untouched. URLs, IPv4 addresses, dates and times
 * are protected and restored as they were.
 *
 * @param {string} text
 * @returns {string}
 */
export function speakableText(text) {
  if (typeof text !== 'string' || text.trim() === '') return text;

  const store = [];
  let out = protect(text, store);
  out = replaceMoney(out);
  out = replacePercentages(out);
  out = replacePlainNumbers(out);
  out = restore(out, store);
  // La voz nunca lee una URL entera: se sustituye por "enlace", que el
  // usuario puede pinchar en la pantalla. Así el locutor no deletrea
  // direcciones largas.
  out = out.replace(/https?:\/\/\S+/gi, 'enlace');
  return out;
}
