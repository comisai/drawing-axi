// Glyph names to text, after the Adobe Glyph List rules: a name of the form
// uniXXXX or uXXXX[XX], a name from the list of the characters WinAnsiEncoding
// holds, or a Hebrew letter's name. A suffix after a full stop is dropped and
// an underscore joins the parts of a ligature. Other names give no text.

// The glyph names of WinAnsiEncoding's codes 0x20 to 0xFF, in code order; an
// empty entry is a code that encoding leaves out.
const WIN_ANSI_NAMES = [
  'space exclam quotedbl numbersign dollar percent ampersand quotesingle',
  'parenleft parenright asterisk plus comma hyphen period slash',
  'zero one two three four five six seven eight nine colon semicolon less',
  'equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y',
  'Z bracketleft backslash bracketright asciicircum underscore grave a b c d e',
  'f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright',
  'asciitilde - Euro - quotesinglbase florin quotedblbase ellipsis dagger',
  'daggerdbl circumflex perthousand Scaron guilsinglleft OE - Zcaron - -',
  'quoteleft quoteright quotedblleft quotedblright bullet endash emdash tilde',
  'trademark scaron guilsinglright oe - zcaron Ydieresis nbspace exclamdown',
  'cent sterling currency yen brokenbar section dieresis copyright',
  'ordfeminine guillemotleft logicalnot sfthyphen registered macron degree',
  'plusminus twosuperior threesuperior acute mu paragraph periodcentered',
  'cedilla onesuperior ordmasculine guillemotright onequarter onehalf',
  'threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis',
  'Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute',
  'Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde',
  'Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn',
  'germandbls agrave aacute acircumflex atilde adieresis aring ae ccedilla',
  'egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth',
  'ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave',
  'uacute ucircumflex udieresis yacute thorn ydieresis',
]
  .join(' ')
  .split(' ');

// The Hebrew letters alef to tav, U+05D0 to U+05EA, in code order.
const HEBREW_NAMES = [
  'alef bet gimel dalet he vav zayin het tet yod finalkaf kaf lamed finalmem',
  'mem finalnun nun samekh ayin finalpe pe finaltsadi tsadi qof resh shin tav',
]
  .join(' ')
  .split(' ');

const NAMED = new Map<string, string>();
{
  const winAnsi = new TextDecoder('windows-1252');
  WIN_ANSI_NAMES.forEach((name, i) => {
    if (name !== '-') NAMED.set(name, winAnsi.decode(Uint8Array.of(0x20 + i)));
  });
  NAMED.set('minus', '\u2212');
  NAMED.set('fi', 'fi');
  NAMED.set('fl', 'fl');
  NAMED.set('dotlessi', '\u0131');
  HEBREW_NAMES.forEach((name, i) => {
    const letter = String.fromCharCode(0x05d0 + i);
    NAMED.set(name, letter);
    NAMED.set(`${name}hebrew`, letter);
    // The list's numbered names for the same letters.
    NAMED.set(`afii${57664 + i}`, letter);
  });
}

const scalar = (cp: number): string | null =>
  cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)
    ? String.fromCodePoint(cp)
    : null;

function component(name: string): string | null {
  const named = NAMED.get(name);
  if (named !== undefined) return named;
  const uni = /^uni((?:[0-9A-F]{4})+)$/.exec(name);
  if (uni) {
    let out = '';
    for (let i = 0; i < (uni[1] as string).length; i += 4) {
      const ch = scalar(
        Number.parseInt((uni[1] as string).slice(i, i + 4), 16),
      );
      if (ch === null) return null;
      out += ch;
    }
    return out;
  }
  const u = /^u([0-9A-F]{4,6})$/.exec(name);
  if (u) return scalar(Number.parseInt(u[1] as string, 16));
  return null;
}

/** The text a glyph name stands for, or null when the name gives none. */
export function glyphNameText(name: string): string | null {
  const base = name.split('.')[0] as string;
  if (!base) return null;
  let out = '';
  for (const part of base.split('_')) {
    const ch = component(part);
    if (ch === null) return null;
    out += ch;
  }
  return out || null;
}
