import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

// Las preguntas van a stderr: stdout queda solo para el resultado.
export async function ask(question, output = process.stderr) {
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

export async function askHidden(question) {
  if (!process.stdin.isTTY) throw new Error('Falta la contraseña: defínela en SECRETO_CLAVE');
  process.stderr.write(question);
  const answer = await ask('', new Writable({ write: (_chunk, _encoding, done) => done() }));
  process.stderr.write('\n');
  return answer;
}
