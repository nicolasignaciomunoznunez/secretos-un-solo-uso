// Caracteres que una terminal interpreta como órdenes, o que cambian el orden en que se lee el texto.
// Se dejan pasar el salto de línea (también \r\n) y la tabulación.
// eslint-disable-next-line no-control-regex -- los caracteres de control son justo lo que se busca
const UNSAFE = /(?!\r\n)[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Muestra esos caracteres como \u001b, para que quien envió el texto no pueda manejar la terminal. */
export const printable = (text) =>
  String(text).replace(UNSAFE, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

export const withoutControls = (text) => String(text).replace(UNSAFE, '_');
